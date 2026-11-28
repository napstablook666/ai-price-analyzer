// 把站点体检的退役提案落到 plugins/<id>/manifest.json。
// 默认只打印 diff，--write 才落盘；落盘后要跑 npm run plugins:build 并提交 plugins/，
// 摘站是一次真正改变安装列表的提交，不该由 CI 自动完成。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_DIR = path.join(ROOT, "..", "plugins");
const PROPOSAL_FILE = path.join(ROOT, "out", "health", "retire-proposal.json");

function parseArgs(args) {
  const index = args.indexOf("--proposal");
  const file = index >= 0 ? path.resolve(process.cwd(), args[index + 1]) : PROPOSAL_FILE;
  return { file, write: args.includes("--write") };
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

export function applyRetirements(proposals = [], { pluginDir = PLUGIN_DIR } = {}) {
  const applied = [];
  const skipped = [];
  for (const proposal of proposals) {
    const id = String(proposal?.id || "");
    const manifestFile = path.join(pluginDir, id, "manifest.json");
    if (!id || !existsSync(manifestFile)) {
      skipped.push({ id, reason: "plugins 下没有这个目录" });
      continue;
    }
    const manifest = readJson(manifestFile);
    if (manifest.status === "obsolete") {
      skipped.push({ id, reason: "已经标过 obsolete" });
      continue;
    }
    const next = {
      ...manifest,
      status: "obsolete",
      obsoleteReason: String(proposal.reason || "").trim(),
      obsoleteSince: String(proposal.since || "").slice(0, 10)
    };
    applied.push({ id, file: manifestFile, before: manifest, after: next });
  }
  return { applied, skipped };
}

function renderDiff({ id, before, after }) {
  const lines = [`--- plugins/${id}/manifest.json`];
  const next = { ...after };
  for (const [key, value] of Object.entries(next)) {
    if (before[key] === value) continue;
    lines.push(key in before ? `  ${key}: ${JSON.stringify(before[key])} → ${JSON.stringify(value)}` : `  + ${key}: ${JSON.stringify(value)}`);
  }
  return lines.join("\n");
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const options = parseArgs(process.argv.slice(2));
  if (!existsSync(options.file)) {
    console.error(`没有退役提案：${options.file}\n先跑 npm run health:check。`);
    process.exit(1);
  }
  const { proposals } = readJson(options.file);
  if (!proposals.length) {
    console.log("退役提案是空的，没有站点达到 obsolete。");
    process.exit(0);
  }
  const { applied, skipped } = applyRetirements(proposals);
  for (const item of applied) console.log(renderDiff(item));
  for (const item of skipped) console.log(`跳过 ${item.id}：${item.reason}`);
  if (!options.write) {
    console.log(`\n${applied.length} 条待落库。加 --write 写进 manifest，然后跑 npm run plugins:build 并提交 plugins/。`);
    process.exit(0);
  }
  for (const item of applied) writeFileSync(item.file, `${JSON.stringify(item.after, null, 2)}\n`);
  console.log(`\n已写入 ${applied.length} 个 manifest。下一步：cd ../extension && npm run plugins:build && npm run verify`);
}
