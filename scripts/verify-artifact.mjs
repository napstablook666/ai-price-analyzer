// 发版产物自检：把「下载下来的东西是不是一份能装的完整扩展」变成可执行的检查。
//
// 为什么要有：2026-11-27 连着发了 v0.27.1 / v0.27.2 / v0.27.3 三个补丁版，
// 每轮的 fix(release) 都是「打出来的包里少东西」——先是 rust-dist 的 wasm 产物没进包，
// 接着是 update.json 的文件表没覆盖运行时依赖。当时的验收是「工作流绿了」，
// 而工作流只证明 zip 造出来了，不证明 zip 里装对。这里补的就是那一步。
//
// 检查口径（唯一的真相是 update.json 的文件表）：
//   压缩包里的每个文件都必须出现在文件表里、摘要一致；
//   文件表里的每个键都必须在压缩包里。
// 两个方向都查：少打包和多打包都不算通过。update.bat / update.ps1 只进包不进表，单独放行。
//
// 用法：
//   node scripts/verify-artifact.mjs --dir dist                    # CI：dist/ 里放 zip / update.json / SHA256SUMS.txt
//   node scripts/verify-artifact.mjs --dir ~/Downloads/release     # 下载下来的产物直接验
//   node scripts/verify-artifact.mjs --dir dist --source dist/source
// 有问题时退出码非 0。

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { inflateRawSync } from "node:zlib";

import { verifyUpdateSignature } from "../src/core/self-update.js";

// 这两个文件只进包、不进 update.json 的文件表：扩展不去写自己。
const NOT_IN_MANIFEST = new Set(["update.bat", "update.ps1"]);

export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

// 只读中央目录：不解压整包就能拿到文件名、压缩方式与偏移，够做清单比对。
export function readZipEntries(buffer) {
  const EOCD = 0x06054b50;
  let eocd = -1;
  // 注释最长 65535 字节，从尾部往前找结束记录。
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 66000); index -= 1) {
    if (buffer.readUInt32LE(index) === EOCD) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new Error("不是有效的 zip：找不到中央目录结尾");

  const total = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  for (let index = 0; index < total; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error(`zip 中央目录第 ${index} 条损坏`);
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    entries.push({ name, method, compressedSize, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

export function readZipEntry(buffer, entry) {
  const nameLength = buffer.readUInt16LE(entry.localOffset + 26);
  const extraLength = buffer.readUInt16LE(entry.localOffset + 28);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  const raw = buffer.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return inflateRawSync(raw);
  throw new Error(`${entry.name}：不支持的压缩方式 ${entry.method}`);
}

export function readSha256Sums(text) {
  const sums = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/);
    if (match) sums.set(match[2], match[1]);
  }
  return sums;
}

// 纯函数：给清单和包体，返回发现的全部问题。文件系统相关的事放在 main 里做，
// 这样测试能直接用内存里的 zip 断言每条判定。
export async function inspectArtifact({
  manifest,
  zipBuffer,
  expectedVersion,
  rustDistProducts = [],
  verifySignature = verifyUpdateSignature
}) {
  const problems = [];
  const notes = [];

  if (manifest.version !== expectedVersion) {
    problems.push(`update.json 版本是 ${manifest.version}，期望 ${expectedVersion}`);
  }
  if (!/^\d+\.\d+\.\d+$/.test(manifest.minShell || "")) {
    problems.push(`update.json 缺合法的 minShell（旧版本会拿不到升级路径），当前是 ${JSON.stringify(manifest.minShell)}`);
  }
  if (!Array.isArray(manifest.deleted)) problems.push("update.json 的 deleted 必须是数组");

  const zipName = `ai-relay-price-extension-v${expectedVersion}.zip`;
  const actualZipHash = sha256(zipBuffer);
  if (manifest.zip?.sha256 !== actualZipHash) {
    problems.push(`zip 摘要与 update.json 不符：实际 ${actualZipHash.slice(0, 12)}…，清单 ${String(manifest.zip?.sha256).slice(0, 12)}…`);
  }
  if (manifest.zip?.size !== zipBuffer.length) {
    problems.push(`zip 大小与 update.json 不符：实际 ${zipBuffer.length}，清单 ${manifest.zip?.size}`);
  }
  const zipUrl = String(manifest.zip?.url || "");
  if (!zipUrl.includes(`/download/v${expectedVersion}/`) || !zipUrl.endsWith(zipName)) {
    problems.push(`update.json 的下载地址不对：${zipUrl}`);
  }

  let entries;
  try {
    entries = readZipEntries(zipBuffer);
  } catch (error) {
    problems.push(`读 zip 失败：${error.message}`);
    return { problems, notes, packedCount: 0 };
  }
  const packed = entries.filter(entry => !entry.name.endsWith("/"));
  const packedNames = new Set(packed.map(entry => entry.name));
  const manifestFiles = manifest.files && typeof manifest.files === "object" ? manifest.files : {};

  // 包里的 manifest.json 版本要对：装上去之后扩展自报的版本不能和发布版错开。
  const packedManifest = packed.find(entry => entry.name === "manifest.json");
  if (!packedManifest) {
    problems.push("包里没有 manifest.json：这个包装不上");
  } else {
    const inner = JSON.parse(readZipEntry(zipBuffer, packedManifest).toString("utf8"));
    if (inner.version !== expectedVersion) {
      problems.push(`包内 manifest.json 版本是 ${inner.version}，期望 ${expectedVersion}`);
    }
  }

  // 方向一：包里有的，文件表必须有且摘要一致。
  let digestMismatch = 0;
  for (const entry of packed) {
    if (NOT_IN_MANIFEST.has(entry.name)) continue;
    if (!(entry.name in manifestFiles)) {
      problems.push(`包里有文件表没登记的文件：${entry.name}`);
      continue;
    }
    const actual = sha256(readZipEntry(zipBuffer, entry));
    if (actual !== manifestFiles[entry.name] && digestMismatch < 5) {
      digestMismatch += 1;
      problems.push(`${entry.name} 的摘要与文件表不符`);
    }
  }

  // 方向二：文件表有的，包里必须有。v0.27.1 就是这条抓出来的（rust-dist 没进包）。
  for (const name of Object.keys(manifestFiles)) {
    if (packedNames.has(name)) continue;
    problems.push(`文件表登记了但包里没有：${name}`);
  }

  // 构建出来的 wasm 产物必须同时进包和进表，少一个都不算完。
  for (const product of rustDistProducts) {
    const entryName = `rust-dist/${product}/index.js`;
    if (!packedNames.has(entryName)) problems.push(`构建出的 wasm 产物没进包：${entryName}`);
    if (!(entryName in manifestFiles)) problems.push(`构建出的 wasm 产物没进文件表：${entryName}`);
  }

  if (!packedNames.has("update.ps1")) problems.push("包里没有 update.ps1：用户拿不到自动更新脚本");

  // 验签复用扩展自己的实现，避免脚本与运行时两边口径分叉。
  const signatureOk = await verifySignature(manifest);
  if (!signatureOk) problems.push("update.json 签名验证失败（公钥对不上或 payload 被改过）");

  return { problems, notes, packedCount: packed.length };
}

function parseArgs(argv) {
  const args = { dir: "dist", version: "", source: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--dir") args.dir = argv[++index];
    else if (token === "--version") args.version = argv[++index];
    else if (token === "--source") args.source = argv[++index];
    else if (token === "--help" || token === "-h") {
      console.log("用法：node scripts/verify-artifact.mjs [--dir dist] [--version v0.31.0] [--source dist/source]");
      process.exit(0);
    } else {
      throw new Error(`未知参数：${token}`);
    }
  }
  return args;
}

function readdirNames(path) {
  return readdirSync(path, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dir = resolve(args.dir);
  const problems = [];
  const notes = [];

  if (!existsSync(dir)) {
    console.error(`产物目录不存在：${dir}`);
    process.exit(1);
  }
  const manifestPath = join(dir, "update.json");
  if (!existsSync(manifestPath)) {
    console.error(`缺少 update.json：${manifestPath}`);
    process.exit(1);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const expectedVersion = (args.version || manifest.version || "").replace(/^v/, "");
  if (!expectedVersion) {
    console.error("拿不到版本号：给 --version，或让 update.json 带 version");
    process.exit(1);
  }

  const zipPath = join(dir, `ai-relay-price-extension-v${expectedVersion}.zip`);
  if (!existsSync(zipPath)) {
    console.error(`缺少扩展包：${zipPath}`);
    process.exit(1);
  }
  const zipBuffer = readFileSync(zipPath);

  // 有源码树时，把「构建出的 wasm 产物」列出来交给纯函数比对。
  let rustDistProducts = [];
  if (args.source) {
    const rustDist = join(resolve(args.source), "rust-dist");
    if (existsSync(rustDist)) {
      rustDistProducts = readdirNames(rustDist).filter(product => existsSync(join(rustDist, product, "index.js")));
    } else {
      notes.push(`--source 下没有 rust-dist/，跳过 wasm 产物覆盖检查：${rustDist}`);
    }
  }

  const result = await inspectArtifact({ manifest, zipBuffer, expectedVersion, rustDistProducts });
  problems.push(...result.problems);
  notes.push(...result.notes);

  // SHA256SUMS.txt 和两份 update.ps1 只在真目录里才查得到。
  const sumsPath = join(dir, "SHA256SUMS.txt");
  if (!existsSync(sumsPath)) {
    problems.push("缺少 SHA256SUMS.txt");
  } else {
    const sums = readSha256Sums(readFileSync(sumsPath, "utf8"));
    const sourceZipName = `ai-price-analyzer-v${expectedVersion}-source.zip`;
    for (const [name, expected] of sums) {
      const candidate = [join(dir, name), join(dir, "..", name)].find(path => existsSync(path));
      if (!candidate) {
        problems.push(`SHA256SUMS.txt 里的文件不存在：${name}`);
        continue;
      }
      if (sha256(readFileSync(candidate)) !== expected) problems.push(`${name} 的 sha256 与 SHA256SUMS.txt 不符`);
    }
    if (!sums.has(`ai-relay-price-extension-v${expectedVersion}.zip`)) problems.push("SHA256SUMS.txt 没登记扩展包");
    if (!sums.has(sourceZipName)) problems.push("SHA256SUMS.txt 没登记源码包");
  }

  const ps1InDir = join(dir, "update.ps1");
  const ps1InSource = join(dir, "source", "update.ps1");
  if (existsSync(ps1InDir) && existsSync(ps1InSource) && sha256(readFileSync(ps1InDir)) !== sha256(readFileSync(ps1InSource))) {
    problems.push("发布用的 update.ps1 与包里的 update.ps1 内容不一致");
  }

  if (problems.length > 0) {
    console.error(`产物自检失败，${problems.length} 处：`);
    for (const line of problems) console.error(`  ${line}`);
    process.exit(1);
  }

  console.log(
    `产物自检通过：v${expectedVersion}，${result.packedCount} 个文件与文件表双向对齐，签名有效，` +
      `包内 manifest.json 版本一致${notes.length ? `（${notes.join("；")}）` : ""}`
  );
}

if (process.argv[1] && import.meta.url === new URL(`file:///${process.argv[1].replace(/\\/g, "/")}`).href) {
  main().catch(error => {
    console.error(error?.stack || String(error));
    process.exit(1);
  });
}
