import test from "node:test";
import assert from "node:assert/strict";
import { buildPluginPatches, applyPluginPatch, PATCH_MAX_BYTES } from "../src/core/plugin-patch.js";
import { normalizeRegistryPayload } from "../src/core/declarative-plugin.js";

const builtin = (patch, version = "0.30.1") => ({ id: "example", needsCode: true, version, patch });

test("内置插件的数据补丁按 id 建表，版本高于内置版本才生效", () => {
  const { patches, rejected } = buildPluginPatches(
    [builtin({ preset: { rechargeRmb: 7.5 } }), builtin({ preset: { rechargeRmb: 1 } }, "0.30.0")],
    { bundledVersion: "0.30.0" }
  );
  assert.deepEqual([...patches.keys()], ["example"]);
  assert.equal(patches.get("example").preset.rechargeRmb, 7.5);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].reason, /没有高于内置版本/);
});

test("仓库自带的声明式插件不经过补丁通道", () => {
  const { patches } = buildPluginPatches(
    [{ id: "remote", needsCode: false, version: "9.9.9", patch: { preset: { rechargeRmb: 1 } } }],
    { bundledVersion: "0.30.0" }
  );
  assert.equal(patches.size, 0);
});

test("改采集行为的字段整条拒绝，并写明原因", () => {
  const { patches, rejected } = buildPluginPatches(
    [builtin({ preset: { rechargeRmb: 7.5 }, request: { endpoint: "/api/pricing" } })],
    { bundledVersion: "0.30.0" }
  );
  assert.equal(patches.size, 0);
  assert.match(rejected[0].reason, /补丁不能改变采集行为：request/);
});

test("补丁超过上限直接拒绝", () => {
  const huge = "x".repeat(PATCH_MAX_BYTES + 1);
  const { patches, rejected } = buildPluginPatches([builtin({ preset: { rechargeRateNote: huge } })], { bundledVersion: "0.30.0" });
  assert.equal(patches.size, 0);
  assert.match(rejected[0].reason, /补丁过大/);
});

test("应用补丁时 preset 浅合并、别名与价目表整体替换，且不改原对象", () => {
  const sitePlugin = {
    id: "example",
    preset: { name: "示例", rechargeRmb: 10, rechargeTiers: [{ amount: 100, discount: 0.9 }] },
    modelAliases: [{ alias: "旧别名", canonicalId: "old-model" }],
    priceMap: "base-a"
  };
  const patched = applyPluginPatch(sitePlugin, {
    version: "0.30.1",
    preset: { rechargeRmb: 7.5 },
    modelAliases: [{ alias: "新别名", canonicalId: "new-model" }],
    priceMap: "base-b"
  });

  assert.equal(patched.preset.rechargeRmb, 7.5);
  assert.equal(patched.preset.name, "示例");
  assert.deepEqual(patched.preset.rechargeTiers, [{ amount: 100, discount: 0.9 }]);
  assert.deepEqual(patched.modelAliases, [{ alias: "新别名", canonicalId: "new-model" }]);
  assert.equal(patched.priceMap, "base-b");
  assert.equal(sitePlugin.preset.rechargeRmb, 10);
  assert.equal(sitePlugin.modelAliases.length, 1);
  assert.notEqual(patched, sitePlugin);
});

test("没有补丁时原样返回", () => {
  const sitePlugin = { id: "example" };
  assert.equal(applyPluginPatch(sitePlugin, undefined), sitePlugin);
  assert.equal(applyPluginPatch(null, { preset: {} }), null);
});

test("索引解析把补丁挂在内置条目上，旧快照缺版本时回落到 extensionVersion", () => {
  const { entries, rejected } = normalizeRegistryPayload({
    schemaVersion: 1,
    extensionVersion: "0.30.0",
    plugins: [
      { id: "example", name: "示例", needsCode: true, preset: { rechargeRmb: 7.5 } },
      { id: "broken", name: "坏补丁", needsCode: true, request: { endpoint: "/api/pricing" } }
    ]
  });
  assert.equal(entries[0].version, "0.30.0");
  assert.deepEqual(entries[0].patch, { preset: { rechargeRmb: 7.5 } });
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].error, /补丁不能改变采集行为：request/);
});
