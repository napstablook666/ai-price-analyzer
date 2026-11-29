// 发版产物自检的回归测试：每条判定都要能抓到一种真实发生过的坏包。
//
// 为什么拿内存里的 zip 测：v0.27.1 的教训是「工作流绿了但包是残的」，
// 这类问题只能在打包产物本身上复现。测试自己在内存里拼一个最小 zip，
// 想少哪个文件就少哪个，不用等真实构建。

import assert from "node:assert/strict";
import { test } from "node:test";

import { inspectArtifact, readSha256Sums, readZipEntries, sha256 } from "../scripts/verify-artifact.mjs";

const VERSION = "0.31.0";

// 只写 stored（method 0）条目：测试不需要压缩，只要一个结构合法的 zip。
function buildZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = Buffer.from(name, "utf8");
    const data = Buffer.from(content, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBytes, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);

    offset += local.length + nameBytes.length + data.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  const total = Object.keys(files).length;
  eocd.writeUInt16LE(total, 8);
  eocd.writeUInt16LE(total, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, eocd]);
}

function baseFiles() {
  return {
    "manifest.json": JSON.stringify({ manifest_version: 3, version: VERSION }),
    "src/service-worker.js": "// 假的 service worker\n",
    "rust-dist/billing-tiers-rs/index.js": "// 假的 wasm 胶水\n",
    "update.ps1": "param()\n"
  };
}

function manifestFor(files, zipBuffer, overrides = {}) {
  const table = {};
  for (const [name, content] of Object.entries(files)) {
    if (name === "update.ps1" || name === "update.bat") continue;
    table[name] = sha256(Buffer.from(content, "utf8"));
  }
  return {
    version: VERSION,
    minShell: "0.9.0",
    publishedAt: "2026-11-29T00:00:00Z",
    zip: {
      url: `https://example.com/releases/download/v${VERSION}/ai-relay-price-extension-v${VERSION}.zip`,
      size: zipBuffer.length,
      sha256: sha256(zipBuffer)
    },
    files: table,
    deleted: [],
    signature: "c2ln",
    ...overrides
  };
}

async function inspect(files, overrides = {}, options = {}) {
  const zipBuffer = buildZip(files);
  return inspectArtifact({
    manifest: manifestFor(files, zipBuffer, overrides),
    zipBuffer,
    expectedVersion: VERSION,
    verifySignature: async () => true,
    ...options
  });
}

test("完好的包不报问题", async () => {
  const result = await inspect(baseFiles());
  assert.deepEqual(result.problems, []);
  assert.equal(result.packedCount, 4);
});

test("文件表登记了但包里没有：v0.27.1 的 wasm 产物没进包", async () => {
  const files = baseFiles();
  const zipBuffer = buildZip(files);
  // 手工把退款单里多写一条，模拟「文件表覆盖了运行时依赖，但打包步骤漏了它」。
  const manifest = manifestFor(files, zipBuffer);
  manifest.files["rust-dist/price-fields-rs/index.js"] = sha256(Buffer.from("x"));
  const result = await inspectArtifact({ manifest, zipBuffer, expectedVersion: VERSION, verifySignature: async () => true });
  assert.ok(result.problems.some(line => line.includes("文件表登记了但包里没有：rust-dist/price-fields-rs/index.js")));
});

test("包里有文件表没登记的文件", async () => {
  const files = { ...baseFiles(), "src/extra.js": "// 多出来的\n" };
  const zipBuffer = buildZip(files);
  const manifest = manifestFor(baseFiles(), zipBuffer);
  const result = await inspectArtifact({ manifest, zipBuffer, expectedVersion: VERSION, verifySignature: async () => true });
  assert.ok(result.problems.some(line => line.includes("包里有文件表没登记的文件：src/extra.js")));
});

test("文件内容与摘要不符", async () => {
  const files = baseFiles();
  const manifest = manifestFor(files, buildZip(files));
  const tampered = { ...files, "src/service-worker.js": "// 被改过的\n" };
  const zipBuffer = buildZip(tampered);
  // 摘要仍按原内容登记，包体已经变了。
  const result = await inspectArtifact({ manifest, zipBuffer, expectedVersion: VERSION, verifySignature: async () => true });
  assert.ok(result.problems.some(line => line.includes("src/service-worker.js 的摘要与文件表不符")));
});

test("包内 manifest.json 版本与发布版本不一致", async () => {
  const files = { ...baseFiles(), "manifest.json": JSON.stringify({ version: "0.30.0" }) };
  const zipBuffer = buildZip(files);
  const manifest = manifestFor(baseFiles(), zipBuffer);
  const result = await inspectArtifact({ manifest, zipBuffer, expectedVersion: VERSION, verifySignature: async () => true });
  assert.ok(result.problems.some(line => line.includes("包内 manifest.json 版本是 0.30.0")));
});

test("构建出来的 wasm 产物没进包，单独报一条", async () => {
  const result = await inspect(baseFiles(), {}, { rustDistProducts: ["billing-tiers-rs", "exchange-rate-rs"] });
  assert.ok(result.problems.some(line => line.includes("构建出的 wasm 产物没进包：rust-dist/exchange-rate-rs/index.js")));
});

test("缺 update.ps1 时包不完整", async () => {
  const files = baseFiles();
  delete files["update.ps1"];
  const result = await inspect(files);
  assert.ok(result.problems.some(line => line.includes("包里没有 update.ps1")));
});

test("签名失败、版本不符、minShell 缺失都会被列出来", async () => {
  const files = baseFiles();
  const result = await inspect(
    files,
    { version: "0.30.9", minShell: "", deleted: "nope" },
    { verifySignature: async () => false }
  );
  const joined = result.problems.join("\n");
  assert.ok(joined.includes("签名验证失败"));
  assert.ok(joined.includes("update.json 版本是 0.30.9"));
  assert.ok(joined.includes("minShell"));
  assert.ok(joined.includes("deleted 必须是数组"));
});

test("zip 摘要与大小要和清单对得上", async () => {
  const files = baseFiles();
  const zipBuffer = buildZip(files);
  const manifest = manifestFor(files, zipBuffer, { zip: { url: "x", size: 1, sha256: "f".repeat(64) } });
  const result = await inspectArtifact({ manifest, zipBuffer, expectedVersion: VERSION, verifySignature: async () => true });
  const joined = result.problems.join("\n");
  assert.ok(joined.includes("zip 摘要与 update.json 不符"));
  assert.ok(joined.includes("zip 大小与 update.json 不符"));
  assert.ok(joined.includes("下载地址不对"));
});

test("中央目录能读出来，SHA256SUMS 解析认两种分隔", async () => {
  const entries = readZipEntries(buildZip(baseFiles()));
  assert.deepEqual(entries.map(entry => entry.name).sort(), Object.keys(baseFiles()).sort());
  const sums = readSha256Sums(`${"a".repeat(64)}  one.zip\n${"b".repeat(64)} *two.zip\n坏行\n`);
  assert.equal(sums.get("one.zip"), "a".repeat(64));
  assert.equal(sums.get("two.zip"), "b".repeat(64));
  assert.equal(sums.size, 2);
});
