import test from "node:test";
import assert from "node:assert/strict";
import { authCapabilitiesForProvider, authCapabilityDeclarationIssues } from "../src/core/auth-capabilities.js";
import { renewalFromProvider } from "../src/core/renewal.js";
import { planKeepalive } from "../src/core/auth-keepalive.js";
import { getStationCredential, setStationRenewal } from "../src/shared/credentials.js";
import { SITE_PLUGIN_CATALOG } from "../src/site-plugins/catalog.js";
import { resetSitePluginLoader } from "../src/site-plugins/loader.js";

const providers = new Map(SITE_PLUGIN_CATALOG.map(entry => [entry.id, entry.load().sitePlugin]));
const CREDENTIAL_KEY = "ai-price-analyzer:tokens";
let workerSequence = 0;

// 只替换 Chrome API、网络和 IndexedDB；消息处理、插件、续期与凭据读写均用产品代码。
async function withAuthWorker(ids, callback) {
  const previous = Object.fromEntries(["chrome", "indexedDB", "IDBKeyRange", "fetch"].map(key => [key, globalThis[key]]));
  const now = Date.now();
  const stations = ids.map(id => ({ ...structuredClone(providers.get(id).preset), id, enabled: true }));
  const stores = {
    kv: new Map([["references", { fetchedAt: now, exchangeRateFetchedAt: now, exchangeRate: 7.3, models: [] }]]),
    stations: new Map(stations.map(station => [station.id, station])),
    snapshots: new Map()
  };
  const local = { [CREDENTIAL_KEY]: Object.fromEntries(ids.map(id => [id, { token: "first-access", refreshToken: "first-refresh", status: "unknown", lastCheckedAt: now, expiresAt: 1 }])) };
  const alarms = new Map();
  const requests = [];
  let listener;
  let status = 200;
  let rotations = 0;
  const event = { addListener() {}, removeListener() {} };
  const request = operation => {
    const result = {};
    queueMicrotask(() => { result.result = structuredClone(operation()); result.onsuccess?.(); });
    return result;
  };
  const database = {
    close() {},
    transaction() {
      const transaction = {
        objectStore(name) {
          const map = stores[name];
          return {
            get: key => request(() => map.get(key)),
            getAll: () => request(() => [...map.values()]),
            put: (value, key) => request(() => map.set(name === "kv" ? key : value.id, structuredClone(value))),
            delete: key => request(() => map.delete(key)),
            index: () => ({ openCursor: () => request(() => null) })
          };
        }
      };
      setTimeout(() => transaction.oncomplete?.(), 0);
      return transaction;
    }
  };
  const storage = {
    async get(key) { return { [key]: structuredClone(local[key]) }; },
    async set(values) { Object.assign(local, structuredClone(values)); },
    async remove(key) { delete local[key]; }
  };
  globalThis.indexedDB = { open() { const result = { result: database }; queueMicrotask(() => result.onsuccess?.()); return result; } };
  globalThis.IDBKeyRange = { lowerBound: value => value, upperBound: value => value };
  globalThis.chrome = {
    runtime: { getURL: path => `chrome-extension://auth-test/${path}`, onMessage: { addListener(fn) { listener = fn; } }, onInstalled: event, onStartup: event, sendMessage() {} },
    storage: { local: storage },
    alarms: { getAll: async () => [...alarms.values()], clear: async name => alarms.delete(name), create(name, options) { alarms.set(name, { name, scheduledTime: options.when }); }, onAlarm: event },
    cookies: { get: async () => ({ value: "browser-session" }) },
    declarativeNetRequest: { updateSessionRules: async () => {} },
    tabs: { onRemoved: event, onUpdated: event, query: async () => [], create: async () => assert.fail("background renewal opened a tab") }
  };
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url, ...options });
    if (!String(url).includes("/auth/refresh")) assert.fail(`unexpected request: ${url}`);
    if (status === 200) rotations++;
    return { ok: status === 200, status, json: async () => ({ data: { access_token: `rotated-access-${rotations}`, refresh_token: `rotated-refresh-${rotations}`, expires_in: 3600 } }) };
  };
  const worker = {
    local, stores, alarms, requests,
    setStatus(value) { status = value; },
    async reboot() { await import(`../src/service-worker.js?auth-capabilities=${workerSequence++}`); },
    async send(type, payload = {}) {
      const result = await new Promise(resolve => listener({ type, ...payload }, {}, resolve));
      assert.equal(result.ok, true, result.error);
      return result.data;
    }
  };
  resetSitePluginLoader();
  try { await worker.reboot(); await callback(worker); }
  finally {
    resetSitePluginLoader();
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
  }
}

test("generated plugins declare accurate price/recharge capabilities and fail on new missing declarations", () => {
  assert.deepEqual(authCapabilityDeclarationIssues(SITE_PLUGIN_CATALOG), []);
  for (const id of ["aiapi", "leaflow", "nexavlinks"]) {
    const provider = providers.get(id);
    const capability = authCapabilitiesForProvider(provider).price;
    assert.equal(capability.kind, "page-session", id);
    assert.equal(capability.canCheck, false);
    assert.ok(capability.reason.length > 10);
    assert.equal(renewalFromProvider(provider), null);
  }
  assert.equal(authCapabilitiesForProvider(providers.get("jiji")).price.kind, "auto-renew");
  assert.equal(authCapabilitiesForProvider(providers.get("clawcn")).price.kind, "auto-renew");
  assert.equal(authCapabilitiesForProvider(providers.get("cun")).price.kind, "probe-only");
  assert.equal(authCapabilitiesForProvider(providers.get("fastaitoken")).price.kind, "manual-token");
  for (const id of ["hyperroute", "jetapi"]) assert.equal(authCapabilitiesForProvider(providers.get(id)).price.kind, "public");
  const stella = authCapabilitiesForProvider(providers.get("stellaisle"));
  assert.equal(stella.price.kind, "public");
  assert.equal(stella.recharge.kind, "page-session");
  const omitted = { id: "missing-declaration", request: { pageAuth: { source: "cookie" } } };
  assert.deepEqual(authCapabilityDeclarationIssues([omitted]).map(issue => [issue.stationId, issue.scope]), [["missing-declaration", "price"]]);
  const entries = [...providers].flatMap(([stationId, provider]) => {
    const renewal = renewalFromProvider(provider);
    return renewal ? [{ stationId, renewalKind: renewal.kind }] : [];
  });
  const plans = planKeepalive(entries);
  for (const id of ["aiapi", "leaflow", "nexavlinks", "stellaisle", "fastaitoken"]) assert.equal(plans.some(plan => plan.stationId === id), false);
  for (const id of ["jiji", "clawcn", "cun"]) assert.equal(plans.some(plan => plan.stationId === id), true);
});

test("GET_DASHBOARD exposes capabilities and recharge scope without exposing stored credentials", async () => {
  await withAuthWorker(["jiji", "cun", "aiapi", "leaflow", "nexavlinks", "fastaitoken", "stellaisle", "hyperroute"], async worker => {
    const dashboard = await worker.send("GET_DASHBOARD");
    const rows = new Map(dashboard.authStatus.map(row => [row.stationId, row]));
    assert.equal(rows.get("jiji").capability, "auto-renew");
    assert.equal(rows.get("cun").capability, "probe-only");
    assert.equal(rows.get("fastaitoken").capability, "manual-token");
    assert.equal(rows.get("fastaitoken").canCheck, false);
    for (const id of ["aiapi", "leaflow", "nexavlinks", "stellaisle"]) {
      assert.equal(rows.get(id).capability, "page-session");
      assert.equal(rows.get(id).canCheck, false);
      assert.equal(rows.get(id).canSetToken, false);
    }
    assert.equal(rows.get("stellaisle").authScope, "recharge");
    assert.equal(rows.get("aiapi").authScope, "price");
    assert.equal(rows.has("hyperroute"), false);
    assert.doesNotMatch(JSON.stringify(dashboard.authStatus), /first-access|first-refresh|refreshToken/);
    assert.equal(worker.requests.length, 0);
  });
});

test("refresh rotation survives worker recreation and separates temporary failure from rejected credentials", async () => {
  await withAuthWorker(["jiji", "aiapi", "leaflow", "fastaitoken"], async worker => {
    await worker.send("AUTH_RENEW_NOW", { stationId: "jiji" });
    assert.equal((await getStationCredential("jiji")).refreshToken, "rotated-refresh-1");
    await worker.reboot();
    assert.equal((await getStationCredential("jiji")).token, "rotated-access-1");
    await setStationRenewal("jiji", { expiresAt: 1, lastCheckedAt: Date.now() });
    await worker.send("AUTH_RENEW_NOW", { stationId: "jiji" });
    assert.equal(JSON.parse(worker.requests[1].body).refresh_token, "rotated-refresh-1");
    assert.equal((await getStationCredential("jiji")).refreshToken, "rotated-refresh-2");
    assert.ok([...worker.alarms.keys()].some(name => name === "auth-keepalive:jiji"));
    for (const id of ["aiapi", "leaflow", "fastaitoken"]) assert.equal(worker.alarms.has(`auth-keepalive:${id}`), false);
    await setStationRenewal("jiji", { expiresAt: 1 });
    worker.setStatus(503);
    await worker.send("AUTH_RENEW_NOW", { stationId: "jiji" });
    assert.equal((await getStationCredential("jiji")).status, "unknown");
    worker.setStatus(401);
    await worker.send("AUTH_RENEW_NOW", { stationId: "jiji" });
    assert.equal((await getStationCredential("jiji")).status, "needsLogin");
    assert.equal((await getStationCredential("jiji")).refreshToken, "rotated-refresh-2");
  });
});
