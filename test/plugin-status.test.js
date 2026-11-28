import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { validatePluginStatus } = await import(pathToFileURL(path.join(root, "scripts", "plugin-build.mjs")).href);
const { proposeRetirements } = await import(pathToFileURL(path.join(root, "scripts", "health-check.mjs")).href);
const { applyRetirements } = await import(pathToFileURL(path.join(root, "scripts", "health-retire.mjs")).href);

const plugin = (manifest) => ({ id: "example", manifest });

test("没有 status 的插件按在架处理", () => {
  assert.doesNotThrow(() => validatePluginStatus(plugin({ host: "example.com" })));
});

test("status 只认 active 与 obsolete", () => {
  assert.throws(() => validatePluginStatus(plugin({ status: "disabled" })), /status 只能是 active 或 obsolete/);
});

test("标了 obsolete 必须写清原因和日期", () => {
  const reason = "站点 2026-03 起公开接口全部 404，域名已停止解析";
  assert.doesNotThrow(() => validatePluginStatus(plugin({ status: "obsolete", obsoleteReason: reason, obsoleteSince: "2026-03-01" })));
  assert.throws(() => validatePluginStatus(plugin({ status: "obsolete", obsoleteSince: "2026-03-01" })), /obsoleteReason/);
  assert.throws(() => validatePluginStatus(plugin({ status: "obsolete", obsoleteReason: reason })), /obsoleteSince/);
  assert.throws(
    () => validatePluginStatus(plugin({ status: "obsolete", obsoleteReason: reason, obsoleteSince: "2026-02-30" })),
    /obsoleteSince/
  );
  assert.throws(
    () => validatePluginStatus(plugin({ status: "obsolete", obsoleteReason: reason, obsoleteSince: "2026-3-1" })),
    /obsoleteSince/
  );
});

test("没标 obsolete 却带停用字段时直接报错，避免状态和说明打架", () => {
  assert.throws(
    () => validatePluginStatus(plugin({ obsoleteReason: "站点 2026-03 起停止服务" })),
    /没标 obsolete/
  );
});

test("连续三期没恢复的站才进退役提案，提案带得出原因和日期", () => {
  const items = [
    { id: "alive", name: "还在的站", klass: "ok" },
    { id: "dead", name: "停了的站", klass: "http-error" }
  ];
  const state = {
    plugins: {
      alive: { level: "green", klass: "ok", since: Date.UTC(2026, 2, 1) },
      dead: { level: "obsolete", klass: "http-error", since: Date.UTC(2026, 2, 20) },
      recovered: { level: "green", klass: "ok", since: Date.UTC(2026, 2, 1) }
    }
  };
  const proposals = proposeRetirements(items, state);
  assert.deepEqual(proposals.map(item => item.id), ["dead"]);
  assert.equal(proposals[0].name, "停了的站");
  assert.equal(proposals[0].since, "2026-03-20");
  assert.match(proposals[0].reason, /站点体检连续三期判为「HTTP\/传输失败」/);
});

test("落库时把提案写进 manifest，已标过的站跳过", () => {
  const pluginDir = fs.mkdtempSync(path.join(os.tmpdir(), "retire-"));
  try {
    fs.mkdirSync(path.join(pluginDir, "dead"), { recursive: true });
    fs.writeFileSync(path.join(pluginDir, "dead", "manifest.json"), JSON.stringify({ id: "dead", host: "dead.example" }));
    fs.mkdirSync(path.join(pluginDir, "done"), { recursive: true });
    fs.writeFileSync(
      path.join(pluginDir, "done", "manifest.json"),
      JSON.stringify({ id: "done", host: "done.example", status: "obsolete", obsoleteReason: "早就停了早就标过", obsoleteSince: "2026-01-01" })
    );

    const { applied, skipped } = applyRetirements(
      [
        { id: "dead", reason: "站点 2026-03 起公开接口全部 404，域名已停止解析", since: "2026-03-20" },
        { id: "done", reason: "重复提案", since: "2026-03-20" },
        { id: "missing", reason: "没有这个插件目录", since: "2026-03-20" }
      ],
      { pluginDir }
    );

    assert.deepEqual(applied.map(item => item.id), ["dead"]);
    assert.deepEqual(skipped.map(item => item.id), ["done", "missing"]);
    assert.equal(applied[0].after.status, "obsolete");
    assert.equal(applied[0].after.obsoleteSince, "2026-03-20");
    assert.equal(applied[0].after.host, "dead.example");
  } finally {
    fs.rmSync(pluginDir, { recursive: true, force: true });
  }
});
