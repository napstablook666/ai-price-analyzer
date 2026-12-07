import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { collectStation } from "../src/core/collectors.js";
import { resolveStationCollection } from "../src/core/request-strategy.js";
import { cookiePageAuth, localStoragePageAuth, rechargeOfferAux, registerSiteProvider, unregisterSiteProvider } from "../src/core/provider-registry.js";
import { getLatestSnapshots, getStationRechargeOffers, putSnapshot, putStations } from "../src/shared/db.js";
import { buildComparisonRows } from "../src/core/pricing.js";
import { convertRechargeAmount, currentSiteOrigin, normalizeStation, normalizeUrl } from "../src/shared/schema.js";
import { PAGE_RUNTIME_FETCH_TYPE } from "../src/core/bridge-protocol.js";
import { loadSitePlugins } from "../src/site-plugins/loader.js";
import { runInNewContext } from "node:vm";
import { renderRechargeOfferEvidence, renderRechargeOfferEvidenceHtml } from "../src/shared/recharge-offer-view.js";

const newApi = JSON.parse(readFileSync(new URL("./fixtures/recharge-new-api.json", import.meta.url)));
const sub2 = JSON.parse(readFileSync(new URL("./fixtures/recharge-sub2api.json", import.meta.url)));
const pricing = { success: true, data: [{ model_name: "gpt-4o", model_ratio: 2, completion_ratio: 3, enable_groups: ["default"] }], group_ratio: { default: 1 } };
const response = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, body });

function prepared({ mode = "direct", format = "new-api", auth, post = false, pageAuth = null } = {}) {
  const collection = resolveStationCollection({
    id: "recharge-session", name: "充值会话集成", baseUrl: "https://recharge.example", mode,
    auth: auth || { type: "none" },
    adapter: { endpoint: "/pricing", responseFormat: "auto", method: post ? "POST" : "GET", body: post ? '{"scope":"prices"}' : "" }
  });
  collection.request = {
    ...collection.request, pageAuth, pageHeaders: ["Authorization"], credentials: pageAuth ? "include" : "omit",
    aux: [rechargeOfferAux({ endpoint: "/checkout?token=redact-me", format })]
  };
  return collection;
}
async function collectOffer(body, options = {}) {
  const collection = prepared(options);
  return collectStation(collection.station, {
    collection, retries: 1,
    fetchImpl: async url => response(url.includes("/checkout") ? body : pricing)
  });
}

test("authenticated POST prices keep their body while recharge is GET with the same token", async () => {
  const collection = prepared({ auth: { type: "bearer", token: "fixture-access" }, post: true });
  const seen = [];
  const snapshot = await collectStation(collection.station, {
    collection, retries: 1,
    fetchImpl: async (url, request) => { seen.push({ url, ...request }); return response(url.includes("/checkout") ? newApi : pricing); }
  });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].body, '{"scope":"prices"}');
  assert.equal(seen[1].method, "GET");
  assert.equal(seen[1].body, undefined);
  assert.equal(seen[1].headers.Authorization, "Bearer fixture-access");
  assert.equal(snapshot.normalized.data.length, 1);
  assert.equal(snapshot.rechargeOffer.status, "ok");
  assert.equal(snapshot.rechargeOffer.source.endpoint, "https://recharge.example/checkout");
  assert.equal(snapshot.rechargeOffer.verification, "unverified");
});

test("page requests and successful page capture both collect recharge using the same page auth", async () => {
  for (const capture of [false, true]) {
    const pageAuth = localStoragePageAuth("access_token", "Authorization", "请先登录", "Bearer ");
    const collection = prepared({ mode: "page", pageAuth });
    const seen = [];
    const pageFetch = async request => { seen.push(request); return response(request.url?.includes("/checkout") ? newApi : pricing); };
    pageFetch.supportsCapture = capture;
    const snapshot = await collectStation(collection.station, { collection, pageFetch, fetchImpl: async () => assert.fail("page flow used direct fetch") });
    assert.equal(snapshot.rechargeOffer.status, "ok");
    assert.equal(seen.length, 2);
    assert.equal(Boolean(seen[0].capture), capture);
    assert.equal(seen[1].pageAuth.storageKey, "access_token");
    assert.equal(seen[1].pageAuth.stationId, collection.station.id);
    assert.equal(seen[1].credentials, "include");
    assert.equal(seen[1].method, "GET");
  }
});

test("new-api recharge preserves amount bonuses, unknown currency and the one percent fee", async () => {
  const snapshot = await collectOffer(newApi);
  const offer = snapshot.rechargeOffer;
  assert.deepEqual(offer.amounts.map(item => item.amount), [10, 20, 50, 100, 200, 500]);
  assert.equal(offer.amounts[0].currency, null);
  assert.equal(offer.amounts[0].credits, null);
  assert.deepEqual(offer.bonusTiers[0], { amount: 100, bonusAmount: 2, bonusRate: null, currency: null, creditUnit: null });
  assert.equal(offer.channels[0].feeRate, null);
  assert.equal(offer.channels[1].feeRate, 0.01);
  assert.equal(offer.conditions.minAmount, 10);
  assert.equal(offer.conditions.billingPeriod, null);
  assert.equal(snapshot.normalized.__aux, undefined);
  assert.equal(snapshot.recharge, undefined);
});

test("sub2api recharge preserves channel limits, known zero fees, disabled and ratio bonuses", async () => {
  const body = structuredClone(sub2);
  body.data.recharge_bonus_tiers = [{ 50: 0.1 }, { 200: 0.15 }];
  body.data.methods.stripe.enabled = false;
  body.data.methods.wxpay.fee_rate = null;
  const { rechargeOffer: offer } = await collectOffer(body, { format: "sub2api" });
  assert.equal(offer.channels[0].feeRate, 0);
  assert.equal(offer.channels[1].maxAmount, 5000);
  assert.equal(offer.channels[1].enabled, false);
  assert.equal(offer.channels[2].feeRate, null);
  assert.equal(offer.channels[0].currency, "CNY");
  assert.equal(offer.bonusTiers[0].bonusAmount, null);
  assert.equal(offer.bonusTiers[0].bonusRate, 0.1);
  assert.equal(offer.conditions.bonusMode, "rate");
});

test("allowlisted recharge evidence removes account data, bounds lists/text and preserves zero versus null", async () => {
  const body = structuredClone(newApi);
  body.data.access_token = "private-credential";
  body.data.balance = 12345;
  body.data.orders = [{ id: "private-order" }];
  body.data.uid = "private-account";
  body.data.amount_options = Array.from({ length: 1000 }, (_, index) => index + 1);
  body.data.min_topup = 0;
  body.data.recharge_notice = "a".repeat(1000);
  body.data.pay_methods[0].fee_rate = 0;
  body.data.pay_methods[1].min_topup = null;
  const { rechargeOffer: offer, rawMeta, normalized } = await collectOffer(body);
  assert.equal(offer.amounts.length, 100);
  assert.equal(offer.conditions.notice.length, 400);
  assert.equal(offer.conditions.minAmount, 0);
  assert.equal(offer.channels[0].feeRate, 0);
  assert.equal(offer.channels[1].minAmount, null);
  assert.doesNotMatch(JSON.stringify({ offer, rawMeta, normalized }), /private-credential|private-order|private-account|12345|redact-me/);
});

test("recharge authentication, HTTP, business, HTML and network failures preserve usable prices", async () => {
  const cases = [
    [response({}, 401), "needsLogin"], [response({}, 403), "needsLogin"],
    [response({ success: false, message: "未登录" }), "needsLogin"],
    [response("<!doctype html><title>登录</title>"), "needsLogin"],
    [response({}, 503), "failed"], [response({ success: false, message: "busy" }), "failed"],
    [response({ data: { balance: 5 } }), "unsupported"], [new TypeError("Failed to fetch"), "failed"]
  ];
  for (const [result, expected] of cases) {
    const collection = prepared();
    let calls = 0;
    const snapshot = await collectStation(collection.station, {
      collection, retries: 1,
      fetchImpl: async url => { calls++; if (!url.includes("/checkout")) return response(pricing); if (result instanceof Error) throw result; return result; }
    });
    assert.equal(snapshot.normalized.data.length, 1);
    assert.equal(snapshot.status, "success");
    assert.equal(snapshot.rechargeOffer.status, expected);
    assert.equal(snapshot.rechargeOffer.collectedAt, null);
    assert.equal(calls, 2);
  }
});

test("undeclared and manual JSON stations add no recharge requests", async () => {
  for (const manual of [false, true]) {
    const collection = prepared();
    if (manual) collection.station.adapter.rawJson = JSON.stringify(pricing);
    else collection.request.aux = [];
    let calls = 0;
    const snapshot = await collectStation(collection.station, { collection, fetchImpl: async () => { calls++; return response(pricing); } });
    assert.equal(calls, manual ? 0 : 1);
    assert.equal(snapshot.rechargeOffer, undefined);
  }
});

test("public direct price remains available when the optional page recharge session is absent", async () => {
  const collection = prepared();
  const missingMessage = "请先在当前 Chrome 配置文件登录飓星API后重试";
  collection.request.aux = [rechargeOfferAux({ endpoint: "/checkout", format: "new-api", context: "page", pageAuth: localStoragePageAuth("uid", "New-Api-User", missingMessage) })];
  const noContext = await collectStation(collection.station, { collection, fetchImpl: async () => response(pricing) });
  assert.equal(noContext.normalized.data.length, 1);
  assert.equal(noContext.rechargeOffer.status, "failed");
  assert.equal(noContext.rechargeOffer.issue, "page-context-unavailable");
  for (const message of [missingMessage, "该站需要你先完成认证"]) {
    collection.request.aux[0].pageAuth.missingMessage = message;
    const snapshot = await collectStation(collection.station, {
      collection, fetchImpl: async () => response(pricing),
      pageFetch: async () => { throw new Error(`${message}（access=empty）`); }
    });
    assert.equal(snapshot.normalized.data.length, 1);
    assert.equal(snapshot.rechargeOffer.status, "needsLogin");
    assert.equal(snapshot.rechargeOffer.issue, "auth-required");
  }
});


// 外部边界：每次调用都重新打开连接，数据留在相同的浏览器存储里。
async function withBrowserBoundary(callback, { existingTabs = [] } = {}) {
  const previous = Object.fromEntries(["chrome", "indexedDB", "IDBKeyRange", "fetch"].map(key => [key, globalThis[key]]));
  const stores = { kv: new Map(), stations: new Map(), snapshots: new Map() };
  const transactions = [], directRequests = [], pageRequests = [], created = [], removed = [];
  const local = {};
  const request = operation => {
    const result = {};
    queueMicrotask(() => { result.result = structuredClone(operation()); result.onsuccess?.(); });
    return result;
  };
  const database = {
    close() {},
    transaction(names) {
      transactions.push(names);
      const transaction = {
        objectStore(name) {
          const map = stores[name];
          return {
            get(key) { return request(() => map.get(key)); },
            getAll() { return request(() => [...map.values()]); },
            put(value, key) { return request(() => { map.set(name === "kv" ? key : value.id, structuredClone(value)); }); },
            delete(key) { return request(() => map.delete(key)); },
            index(index) {
              return {
                openCursor(query = null, direction = "next") {
                  const rows = [...map.values()].filter(value => !query || (query.type === "upper" ? value[index] < query.value : value[index] >= query.value))
                    .sort((a, b) => a[index] - b[index]);
                  if (direction === "prev") rows.reverse();
                  const result = {};
                  let position = 0;
                  const emit = () => queueMicrotask(() => {
                    const value = rows[position];
                    result.result = value ? { value: structuredClone(value), continue() { position++; emit(); }, delete() { map.delete(value.id); } } : null;
                    result.onsuccess?.();
                  });
                  emit();
                  return result;
                }
              };
            }
          };
        }
      };
      setTimeout(() => transaction.oncomplete?.(), 0);
      return transaction;
    }
  };
  let listener;
  const event = { addListener() {}, removeListener() {} };
  const tabs = new Map(existingTabs.map(tab => [tab.id, tab]));
  const boundary = { stores, transactions, directRequests, pageRequests, created, removed, local, pageResult: response(newApi), cookie: { value: "fixture-cookie" } };
  const storage = {
    async get(key) { return { [key]: structuredClone(local[key]) }; },
    async set(values) { Object.assign(local, structuredClone(values)); },
    async remove(key) { delete local[key]; }
  };
  globalThis.indexedDB = { open() { const result = { result: database }; queueMicrotask(() => result.onsuccess?.()); return result; } };
  globalThis.IDBKeyRange = { upperBound(value) { return { type: "upper", value }; }, lowerBound(value) { return { type: "lower", value }; } };
  globalThis.fetch = async (url, options) => {
    directRequests.push({ url, ...options });
    const body = url.endsWith("/refresh") ? { access_token: "fixture-cookie-access", expires_at: Date.now() / 1000 + 3600 } : url.includes("/checkout") ? newApi : pricing;
    return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => body };
  };
  globalThis.chrome = {
    runtime: { onMessage: { addListener(fn) { listener = fn; } }, onStartup: event, onInstalled: event, getURL: path => `chrome-extension://test/${path}`, sendMessage() {} },
    alarms: { getAll: async () => [], clear: async () => true, create() {}, onAlarm: event },
    storage: { local: storage },
    cookies: { get: async () => boundary.cookie },
    declarativeNetRequest: { updateSessionRules: async () => {} },
    tabs: {
      onUpdated: event, onRemoved: event,
      query: async () => [...tabs.values()],
      get: async id => tabs.get(id),
      async create(options) { const tab = { id: 100 + created.length, url: options.url, status: "complete" }; tabs.set(tab.id, tab); created.push(tab); return tab; },
      async remove(id) { removed.push(id); tabs.delete(id); },
      sendMessage(id, message, callback) { if (message.type === PAGE_RUNTIME_FETCH_TYPE) pageRequests.push(message.request); callback({ ok: true, response: boundary.pageResult }); }
    },
    scripting: { executeScript: async () => [{ result: { current: true, version: 999 } }] }
  };
  boundary.send = (type, payload = {}) => new Promise(resolve => listener({ type, ...payload }, {}, resolve));
  try { await callback(boundary); }
  finally {
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
  }
}

let workerSequence = 0;
test("saved recharge offers survive new DB connections, failures and late completions, and leave pricing unchanged", async () => {
  await withBrowserBoundary(async ({ stores }) => {
    const snapshot = await collectOffer(newApi);
    const now = Date.now();
    snapshot.id = "success";
    snapshot.rechargeOffer.checkedAt = snapshot.rechargeOffer.collectedAt = now - 3000;
    await putSnapshot(snapshot);
    const first = (await getStationRechargeOffers([snapshot.stationId]))[snapshot.stationId].lastSuccess;
    assert.equal(first.channels[1].feeRate, 0.01);
    const failure = { ...snapshot.rechargeOffer, status: "needsLogin", checkedAt: now, collectedAt: null, issue: "auth-401" };
    await putSnapshot({ ...snapshot, id: "failed", rechargeOffer: failure });
    await putSnapshot({ ...snapshot, id: "older", rechargeOffer: { ...first, checkedAt: now - 4000 } });
    const stored = (await getStationRechargeOffers([snapshot.stationId]))[snapshot.stationId];
    assert.deepEqual(stored.lastSuccess, first);
    assert.deepEqual(stored.lastAttempt, failure);
    assert.equal(stored.lastSuccess.collectedAt, now - 3000);
    assert.doesNotMatch(JSON.stringify(stored), /redact-me|access_token|balance|orders/);
    const saved = await getLatestSnapshots([snapshot.stationId]);
    assert.equal(saved[0].normalized.data.length, 1);
    const station = normalizeStation({ ...prepared().station, priceCurrency: "USD", rechargeRate: 1, rechargeRateVerified: true });
    const competitor = normalizeStation({ ...station, id: "competitor", rechargeRate: 2 });
    for (const rate of [6.6, 7.3]) {
      const inputs = { stations: [station, competitor], references: { exchangeRate: rate, models: [] }, usage: { calls: 100, inputTokens: 1000, outputTokens: 1000 } };
      const snapshots = [snapshot, { ...snapshot, stationId: competitor.id, id: "competitor" }];
      const baseline = buildComparisonRows({ ...inputs, snapshots: snapshots.map(({ rechargeOffer, ...plain }) => plain) });
      const actual = buildComparisonRows({ ...inputs, snapshots });
      assert.ok(actual.length > 0);
      assert.deepEqual(actual, baseline);
    }
    stores.stations.set(station.id, station);
    await putStations([]);
    assert.equal((await getStationRechargeOffers([station.id]))[station.id], null);
  });
});

test("production collect wiring reuses a user page or cleans only its temporary recharge page", async () => {
  for (const userPage of [false, true]) {
    await withBrowserBoundary(async boundary => {
      const worker = await import(`../src/service-worker.js?recharge-session=${workerSequence++}`);
      registerSiteProvider({
        id: "recharge-wiring", matches: context => context.hostname === "recharge.example", openTemporaryPage: true,
        request: { ...prepared().request, endpointCandidates: "configured", aux: [rechargeOfferAux({ endpoint: "/checkout", format: "new-api", context: "page", credentials: "include", pageAuth: cookiePageAuth() })] }
      });
      try {
        const result = await boundary.send("TEST_STATION", { station: prepared().station });
        assert.equal(result.ok, true, result.error);
        assert.equal(result.data.snapshot.rechargeOffer.status, "ok");
        assert.equal(boundary.directRequests.length, 1);
        assert.equal(boundary.directRequests[0].credentials, "omit");
        assert.equal(boundary.pageRequests[0].credentials, "include");
        assert.equal(boundary.pageRequests[0].pageAuth.stationId, "recharge-session");
        assert.equal(boundary.created.length, userPage ? 0 : 1);
        assert.deepEqual(boundary.removed, userPage ? [] : [100]);
        boundary.pageResult = response({}, 401);
        const expired = await worker.collect(prepared().station);
        assert.equal(expired.normalized.data.length, 1);
        assert.equal(expired.rechargeOffer.status, "needsLogin");
      } finally { unregisterSiteProvider("recharge-wiring"); }
    }, { existingTabs: userPage ? [{ id: 9, url: "https://recharge.example/account", status: "complete" }] : [] });
  }
});

test("cookie refresh credentials are shared with recharge after worker reconstruction", async () => {
  await withBrowserBoundary(async boundary => {
    let worker = await import(`../src/service-worker.js?recharge-session=${workerSequence++}`);
    registerSiteProvider({
      id: "recharge-cookie", matches: context => context.hostname === "recharge.example",
      request: { ...prepared().request, endpointCandidates: "configured", cookieAuth: { cookieName: "session", refreshPath: "/refresh", accessTokenPath: "access_token", expiresAtPath: "expires_at" } }
    });
    try {
      for (let round = 0; round < 2; round++) {
        const snapshot = await worker.collect(prepared().station);
        assert.equal(snapshot.rechargeOffer.status, "ok");
        worker = await import(`../src/service-worker.js?recharge-session=${workerSequence++}`);
      }
      assert.equal(boundary.directRequests.filter(request => request.url.endsWith("/refresh")).length, 1);
      assert.ok(boundary.directRequests.filter(request => request.url.includes("/checkout")).every(request => request.headers.Authorization === "Bearer fixture-cookie-access"));
    } finally { unregisterSiteProvider("recharge-cookie"); }
  });
});

test("first deployed recharge declarations keep public prices anonymous and inherit Jiji page auth", async () => {
  const [stella, jiji] = await loadSitePlugins(["stellaisle", "jiji"]);
  const stellaOffer = stella.request.aux.find(spec => spec.purpose === "recharge");
  assert.equal(stella.preset.mode, "direct");
  assert.equal(stella.preset.auth.type, "none");
  assert.equal(stella.request.credentials, "omit");
  assert.equal(stellaOffer.endpoint, "/api/user/topup/info");
  assert.equal(stellaOffer.pageAuth.header, "New-Api-User");
  const jijiOffer = jiji.request.aux.find(spec => spec.purpose === "recharge");
  assert.equal(jijiOffer.endpoint, "/api/v1/payment/checkout-info");
  assert.equal(jijiOffer.pageAuth, undefined);
  assert.ok(jijiOffer.pageHeaders.includes("Authorization"));
  assert.ok(jiji.request.pageAuth.refresh);
});

function stationConfigHarness(evidence) {
  const source = readFileSync(new URL("../src/options.js", import.meta.url), "utf8");
  const station = normalizeStation({ ...prepared().station, name: "很长的充值站点名称".repeat(12), rechargeTiers: [] });
  const nodes = new Map();
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, {
      value: selector === "#exchange-rate" ? "7.3" : "", dataset: {}, innerHTML: "", textContent: "", checked: false, hidden: false,
      replaceChildren() { this.innerHTML = ""; }
    });
    return nodes.get(selector);
  };
  const context = {
    state: { stations: [station], rechargeOffers: { [station.id]: evidence } }, $: node,
    convertRechargeAmount, currentSiteOrigin, normalizeUrl, URL, renderRechargeOfferEvidence
  };
  const blocks = [
    source.slice(source.indexOf("function nonNegativeNumber("), source.indexOf("function formatRechargeAmount(")),
    source.slice(source.indexOf("function configRechargeRate("), source.indexOf("function stationRechargeSummary(")),
    source.slice(source.indexOf("function renderTierRows("), source.indexOf("// 空白行")),
    source.slice(source.indexOf("function fillStationConfigDialog("), source.indexOf("function openStationConfig("))
  ];
  assert.ok(blocks.every(block => block.length > 50));
  runInNewContext(blocks.join("\n"), context);
  context.fillStationConfigDialog(station);
  return { html: node("#config-recharge-evidence-body").innerHTML, station, node };
}

function evidenceValue(html, label) {
  const item = html.match(new RegExp(`<span>${label}</span><strong>([\\s\\S]*?)</strong>`));
  assert.ok(item, label);
  return item[1];
}

test("station configuration renders all persisted offer conditions and retains complete evidence after authentication or network failure", async () => {
  await withBrowserBoundary(async () => {
    const snapshot = await collectOffer(newApi);
    const collectedAt = Date.UTC(2026, 10, 19, 8, 30);
    const success = {
      ...snapshot.rechargeOffer, checkedAt: collectedAt, collectedAt,
      conditions: { minAmount: 0, maxAmount: 900, notice: "充值赠送说明", bonusMode: "amount", billingPeriod: "monthly", recurring: false }
    };
    await putSnapshot({ ...snapshot, id: "ui-success", rechargeOffer: success });
    const saved = (await getStationRechargeOffers([snapshot.stationId]))[snapshot.stationId];
    assert.equal(saved.lastAttempt.status, "ok");
    const lastAttempt = structuredClone(saved.lastAttempt);
    const lastSuccess = structuredClone(saved.lastSuccess);
    assert.notStrictEqual(lastAttempt, lastSuccess);
    const view = stationConfigHarness({ lastAttempt, lastSuccess });
    assert.match(view.html, /已采集，待核验/);
    assert.equal(evidenceValue(view.html, "最低充值"), "0");
    assert.doesNotMatch(view.html, /本次未更新充值方案/);
    assert.equal(evidenceValue(view.html, "最高充值"), "900");
    assert.equal(evidenceValue(view.html, "提示"), "充值赠送说明");
    assert.match(evidenceValue(view.html, "赠送方式"), /amount|金额/);
    assert.match(evidenceValue(view.html, "计费周期"), /monthly|月/);
    assert.equal(evidenceValue(view.html, "是否周期性"), "否");
    assert.equal(view.node("#station-config-title").textContent, `站点配置 · ${view.station.name}`);
    assert.match(evidenceValue(view.html, "支付渠道"), /1%/);
    assert.doesNotMatch(view.html, /private-|redact-me|access_token|refresh_token|订单|余额/);
    const original = Object.fromEntries(["充值金额 → 到账额度", "赠送", "支付渠道", "最低充值", "最高充值", "提示", "赠送方式", "计费周期", "是否周期性", "来源", "采集成功"].map(label => [label, evidenceValue(view.html, label)]));
    for (const [index, status] of ["needsLogin", "failed"].entries()) {
      const attempt = { ...success, status, checkedAt: collectedAt + (index + 1) * 86400000, collectedAt: null, amounts: [], bonusTiers: [], channels: [], conditions: {}, issue: status === "needsLogin" ? "auth-401" : "network-error" };
      await putSnapshot({ ...snapshot, id: `ui-${status}`, rechargeOffer: attempt });
      const current = (await getStationRechargeOffers([snapshot.stationId]))[snapshot.stationId];
      const html = stationConfigHarness(current).html;
      assert.match(html, status === "needsLogin" ? /需要登录/ : /失败/);
      assert.match(html, /上次成功|旧记录/);
      assert.match(html, /本次未更新充值方案/);
      for (const [label, value] of Object.entries(original)) assert.equal(evidenceValue(html, label), value, `${status}: ${label}`);
      assert.notEqual(evidenceValue(html, "本次尝试"), evidenceValue(html, "采集成功"));
      assert.match(html, /模型价格/);
    }
    assert.match(stationConfigHarness(null).html, /还没有|尚未采集/);
    const markup = readFileSync(new URL("../options.html", import.meta.url), "utf8");
    assert.match(markup, /<details\b[^>]*>[\s\S]*?<summary[^>]*>充值方案[\s\S]*?id="config-recharge-evidence-body"[\s\S]*?<\/details>/);
  });
});

test("recharge view preserves unknown fields and known zero values and escapes untrusted display text", async () => {
  const { rechargeOffer } = await collectOffer(newApi);
  const unknown = renderRechargeOfferEvidenceHtml(rechargeOffer);
  for (const label of ["最高充值", "计费周期", "是否周期性"]) assert.equal(evidenceValue(unknown, label), "未说明");
  const offer = structuredClone(rechargeOffer);
  offer.amounts = [{ amount: 0, currency: "CNY", credits: 0, creditUnit: "CREDITS" }];
  offer.conditions = { minAmount: 0, maxAmount: null, notice: '<img src=x onerror="alert(1)">', bonusMode: null, billingPeriod: null, recurring: false };
  offer.channels = [{ name: '<svg onload="alert(1)">', type: "other", currency: "CNY", minAmount: 0, maxAmount: null, enabled: false, feeRate: 0 }];
  offer.source.endpoint = "javascript:alert(1)";
  const html = renderRechargeOfferEvidenceHtml(offer);
  assert.equal(evidenceValue(html, "最低充值"), "0");
  assert.equal(evidenceValue(html, "是否周期性"), "否");
  assert.match(evidenceValue(html, "充值金额 → 到账额度"), /0 CNY.*0 CREDITS/);
  assert.match(evidenceValue(html, "支付渠道"), /手续费 0%/);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img|<svg|href="javascript:|redact-me/);
  assert.equal(evidenceValue(html, "来源"), "未说明");
  offer.channels[0].name = "A&B支付";
  const ampersand = renderRechargeOfferEvidenceHtml(offer);
  assert.match(evidenceValue(ampersand, "支付渠道"), /A&amp;B支付/);
  assert.doesNotMatch(ampersand, /&amp;amp;/);
});
