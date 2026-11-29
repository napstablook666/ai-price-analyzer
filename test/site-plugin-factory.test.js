import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineSitePlugin } from "../src/core/site-plugin-factory.js";
import { DEFAULT_PRICING_ENDPOINT } from "../src/core/provider-registry.js";
import { paymentsFor, withPayments } from "../scripts/recharge-apply.mjs";

const EXTENSION_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGINS_ROOT = path.resolve(process.env.PLUGIN_DIR || path.join(EXTENSION_ROOT, "..", "plugins"));

const PRESET = { id: "demo", name: "示例站", baseUrl: "https://demo.example/pricing", enabled: true, mode: "direct" };
const ADAPTER = { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map" };

const makePlugin = (overrides = {}) => defineSitePlugin({
  preset: PRESET,
  hosts: ["demo.example"],
  paths: ["/pricing"],
  adapter: ADAPTER,
  endpoint: DEFAULT_PRICING_ENDPOINT,
  ...overrides
});

test("工厂按 hosts + paths 判定命中", () => {
  const plugin = makePlugin();
  assert.equal(plugin.matches({ hostname: "demo.example", path: "/pricing" }), true);
  assert.equal(plugin.matches({ hostname: "DEMO.example", path: "/pricing" }), true, "域名比较不区分大小写");
  assert.equal(plugin.matches({ hostname: "demo.example", path: "/" }), false, "路径不在列表里就不算命中");
  assert.equal(plugin.matches({ hostname: "other.example", path: "/pricing" }), false);
  assert.equal(plugin.prepareMatches, undefined, "默认不给 prepareMatches，添加站点时靠 matches 判路径");
});

test("matchAnyPath 只看域名", () => {
  const plugin = makePlugin({ matchAnyPath: true });
  assert.equal(plugin.matches({ hostname: "demo.example", path: "/whatever" }), false, "matches 仍然要求路径命中");
  assert.equal(plugin.prepareMatches({ hostname: "demo.example" }), true);
  assert.equal(plugin.prepareMatches({ hostname: "demo.example", path: "/whatever" }), true);
  assert.equal(plugin.prepareMatches({ hostname: "other.example" }), false);
});

test("prepare 的 baseUrl 落在插件声明的域名上", () => {
  const plugin = makePlugin({ hosts: ["demo.example", "www.demo.example"], baseUrlPath: "/pricing" });
  assert.equal(plugin.prepare({}, { url: new URL("https://www.demo.example/pricing?tab=all") }).baseUrl, "https://www.demo.example/pricing");
  assert.equal(plugin.prepare({}, { url: new URL("https://m.demo.example/pricing") }).baseUrl, "https://m.demo.example/pricing", "未声明的子域保持原样");
});

test("用户从 www 进来、插件声明裸域时，baseUrl 归一成裸域", () => {
  const plugin = makePlugin({ hosts: ["demo.example"] });
  assert.equal(plugin.prepare({}, { url: new URL("https://www.demo.example/pricing") }).baseUrl, "https://demo.example/pricing");
  assert.equal(plugin.prepare({}, { url: new URL("http://demo.example/pricing") }).baseUrl, "http://demo.example/pricing");
});

test("prepare 不覆盖调用方已经带上的字段", () => {
  const plugin = makePlugin();
  const prepared = plugin.prepare({ name: "我起的名字", adapter: { priceMap: { base: "tokenflux" } } }, { url: new URL("https://demo.example/pricing") });
  assert.equal(prepared.name, "我起的名字");
  assert.deepEqual(prepared.adapter.priceMap, { base: "tokenflux" });
  assert.equal(prepared.adapter.responseFormat, "price-map", "adapter 由插件决定，调用方只能补字段");
});

test("工厂把 requestOptions 拼进 request，但不许带 endpoint / credentials", () => {
  const plugin = makePlugin({ requestOptions: { query: { tab: "all" } }, credentials: "include" });
  assert.equal(plugin.request.credentials, "include");
  assert.deepEqual(plugin.request.query, { tab: "all" });
  assert.throws(() => makePlugin({ requestOptions: { credentials: "omit" } }), /requestOptions 不许带/);
});

test("工厂拒绝缺 preset、缺 adapter、缺 responseFormat 的插件", () => {
  assert.throws(() => defineSitePlugin({ hosts: ["demo.example"], adapter: ADAPTER }), /需要 preset/);
  assert.throws(() => defineSitePlugin({ preset: { name: "无 id" }, hosts: ["demo.example"], adapter: ADAPTER }), /缺少 id/);
  assert.throws(() => defineSitePlugin({ preset: PRESET, hosts: ["demo.example"], adapter: { kind: "x" } }), /缺少 responseFormat/);
  assert.throws(() => defineSitePlugin({ preset: PRESET, hosts: [], adapter: ADAPTER }), /缺少 hosts/);
});

test("preset.json 与 plugin.js 的分工在已迁移插件里成立", () => {
  const migrated = readdirSync(PLUGINS_ROOT, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .filter(id => existsSync(path.join(PLUGINS_ROOT, id, "preset.json")));
  assert.ok(migrated.length > 0, "至少要有一个数据化插件");
  for (const id of migrated) {
    const preset = JSON.parse(readFileSync(path.join(PLUGINS_ROOT, id, "preset.json"), "utf8"));
    assert.equal(preset.adapter, undefined, `plugins/${id}/preset.json 不许写 adapter`);
    assert.equal(preset.id, id, `plugins/${id}/preset.json 的 id 必须等于目录名`);
    const source = readFileSync(path.join(PLUGINS_ROOT, id, "plugin.js"), "utf8");
    assert.match(source, /defineSitePlugin\(/, `plugins/${id}/plugin.js 应该走工厂`);
    assert.match(source, /import preset from "\.\/preset\.json" with \{ type: "json" \};/, `plugins/${id}/plugin.js 必须导入自己的 preset.json`);
    for (const match of source.matchAll(/from "([^"]+)"/g)) {
      const specifier = match[1];
      assert.ok(specifier === "./preset.json" || specifier.startsWith("@app/"), `plugins/${id}/plugin.js 只许引 ./preset.json 与 @app/*，实际写了 ${specifier}`);
    }
  }
});

test("充值报价写进 preset.json 时位置稳定、重复写不出变化", () => {
  const preset = { id: "demo", name: "示例站", rechargeRateVerified: true, rechargeRateNote: "1 美元 = ¥7.3", enabled: true };
  const payments = [{ channel: "alipay", faceAmount: 10, payAmount: 10, currency: "CNY", at: "2026-11-19" }];
  const once = withPayments(preset, payments);
  const keys = Object.keys(once);
  assert.equal(keys[keys.indexOf("rechargeRateNote") + 1], "rechargePayments", "报价紧跟充值口径说明");
  assert.equal(once.rechargePaymentsVerified, true);
  assert.deepEqual(withPayments(once, payments), once, "第二次写入必须完全一致");
});

test("收银台报美元时按站点自报汇率折人民币，没报汇率就留空", () => {
  const record = {
    collectedAt: "2026-11-19T10:00:00Z",
    status: { parsed: { exchangeRate: 7.3 } },
    payments: [
      { channel: "stripe", faceAmount: 10, payAmount: 10, currency: "USD", status: "paid" },
      { channel: "alipay", faceAmount: 10, payAmount: 10, currency: "CNY", status: "EXPIRED" }
    ]
  };
  const payments = paymentsFor(record);
  assert.equal(payments[0].paidRmb, 73);
  assert.equal(payments[0].at, "2026-11-19");
  assert.equal(payments[1].paidRmb, undefined, "非 paid 状态不折算");
  assert.equal(paymentsFor({ ...record, status: {} })[0].paidRmb, undefined, "站点没报汇率就不折算");
});
