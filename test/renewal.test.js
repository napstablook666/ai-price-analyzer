import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { syncStationPageAuth } from "../src/core/page-auth-sync.js";
import {
  RENEWAL_KINDS,
  cookieAuthRuleId,
  normalizeRenewal,
  readRenewalPath,
  renewalFromProvider,
  renewStationAuth,
  tokenSavePatch,
  applyPageRenewal
} from "../src/core/renewal.js";
import { sitePlugin as fun123SitePlugin } from "../src/site-plugins/providers/fun123.js";
import { getStationCredential, removeStationCredential, setStationCredential, setStationRenewal, updateStationAuth } from "../src/shared/credentials.js";

const NOW = 1800000000000;

function createDeferred() {
  let resolve;
  const promise = new Promise(accept => { resolve = accept; });
  return { promise, resolve };
}

// 真实凭据仓替身：只给 storage.local，让 applyPageRenewal 走真凭据模块、不经 deps 注入。
// 之前两个写坏仓的 bug 就是被注入进来的假仓盖住的，所以这里必须用真的。
function fakeStorageChrome() {
  const data = new Map();
  const area = {
    get: async key => {
      const out = {};
      for (const name of Array.isArray(key) ? key : [key]) if (data.has(name)) out[name] = data.get(name);
      return out;
    },
    set: async patch => {
      for (const [name, value] of Object.entries(patch)) data.set(name, value);
    }
  };
  return { storage: { local: area }, tabs: { create: async () => { throw new Error("续期过程不该创建标签页"); } } };
}

// 最小 chrome 替身：只实现续期真正用到的三个面。tabs.create 留成陷阱，
// 谁在续期里开标签页，测试直接红。
function fakeChrome(cookieValue = "session-value") {
  const rules = new Map();
  // D2 要的是「chrome.tabs.create 调用次数为 0」，所以光让 create 抛错不够（会被
  // .catch 吞掉），还要真的数一遍。
  let tabCreates = 0;
  return {
    cookies: { get: async () => (cookieValue ? { value: cookieValue } : null) },
    declarativeNetRequest: {
      updateSessionRules: async ({ removeRuleIds = [], addRules = [] }) => {
        for (const id of removeRuleIds) rules.delete(id);
        for (const rule of addRules) rules.set(rule.id, rule);
      }
    },
    tabs: { create: async () => { tabCreates += 1; throw new Error("续期过程不该创建标签页"); } },
    rules,
    tabCreates: () => tabCreates
  };
}

function fakeFetch(handlers) {
  const calls = [];
  const fn = async (url, options = {}) => {
    calls.push({ url, options });
    const handler = handlers[url] ?? handlers["*"];
    const value = typeof handler === "function" ? handler(calls.length, options) : handler;
    if (!value) throw new Error(`没准备的请求：${url}`);
    return { ok: value.status < 400, status: value.status, json: async () => value.body };
  };
  fn.calls = calls;
  return fn;
}

function fakeStore() {
  const data = new Map();
  return {
    data,
    getCredential: async id => ({ token: "", identity: "", refreshToken: "", username: "", password: "", ...(data.get(id) || {}) }),
    setCredential: async (id, credential) => { data.set(id, { ...(data.get(id) || {}), ...credential }); },
    setRenewal: async (id, patch) => {
      data.set(id, { ...(data.get(id) || {}), ...patch });
      return data.get(id);
    },
    updateAuth: async (id, patch, _chrome, expected = null) => {
      const existing = { token: "", refreshToken: "", identity: "", ...(data.get(id) || {}) };
      if (expected && ["token", "refreshToken", "identity"].some(key => existing[key] !== (expected[key] || ""))) return null;
      const next = { ...existing, ...patch };
      data.set(id, next);
      return next;
    }
  };
}

const CLAW = { id: "clawcn", baseUrl: "https://claw-cn.org/pricing" };
const COOKIE_RENEWAL = {
  kind: "cookie",
  cookieName: "new_api_has_session",
  refreshPath: "/api/user/auth/refresh",
  expiresAtPath: "data.access_expires_at"
};
const REFRESH_URL = "https://claw-cn.org/api/user/auth/refresh";

test("cookie 续期在 service worker 里跑完，不开标签页，规则 finally 清干净", async () => {
  const chromeApi = fakeChrome("sess");
  const store = fakeStore();
  const request = fakeFetch({ [REFRESH_URL]: { status: 200, body: { data: { access_token: "at-1", access_expires_at: 1800000600 } } } });

  const result = await renewStationAuth(CLAW, COOKIE_RENEWAL, { chrome: chromeApi, fetch: request, now: () => NOW, ...store });

  assert.equal(result.status, "ok");
  assert.equal(result.token, "at-1");
  assert.equal(chromeApi.rules.size, 0);
  assert.equal(chromeApi.tabCreates(), 0);
  assert.equal(store.data.get("clawcn").token, "at-1");
  assert.ok(store.data.get("clawcn").expiresAt > NOW);
  assert.equal(store.data.get("clawcn").renewFailures, 0);
  assert.equal(store.data.get("clawcn").lastRenewedAt, NOW);
});

test("没有登录 cookie 时直接判 needsLogin，一次请求都不发", async () => {
  const chromeApi = fakeChrome(null);
  const store = fakeStore();
  const request = fakeFetch({ "*": { status: 200, body: {} } });

  const result = await renewStationAuth(CLAW, COOKIE_RENEWAL, { chrome: chromeApi, fetch: request, now: () => NOW, ...store });

  assert.equal(result.status, "needsLogin");
  assert.equal(request.calls.length, 0);
  assert.equal(store.data.get("clawcn").renewFailures, 1);
});

// 5xx 是可能自己好的失败：首败只记 unknown，连续三次才认定要重新登录。
test("cookie 续期连续 3 次 5xx 才转 needsLogin", async () => {
  const chromeApi = fakeChrome("sess");
  const store = fakeStore();
  const request = fakeFetch({ [REFRESH_URL]: { status: 500, body: {} } });
  const run = () => renewStationAuth(CLAW, COOKIE_RENEWAL, { chrome: chromeApi, fetch: request, now: () => NOW, ...store });

  assert.equal((await run()).status, "unknown");
  assert.equal(store.data.get("clawcn").status, "unknown");
  assert.equal(store.data.get("clawcn").renewFailures, 1);
  await run();
  assert.equal(store.data.get("clawcn").status, "unknown");
  assert.equal(store.data.get("clawcn").renewFailures, 2);
  await run();
  assert.equal(store.data.get("clawcn").status, "needsLogin");
  assert.equal(store.data.get("clawcn").renewFailures, 3);
  assert.equal(store.data.get('clawcn').checkIssue, '检查失败');
});

test("refresh-token 续期带上 origin，401 后保留凭据并等待重新连接", async () => {
  const chromeApi = fakeChrome();
  const store = fakeStore();
  await store.setCredential("kelaode", { token: "", refreshToken: "rt-old" });
  const rules = [];
  chromeApi.declarativeNetRequest.updateSessionRules = async ({ addRules = [] }) => {
    if (addRules.length) rules.push(addRules[0]);
  };
  const request = fakeFetch({
    "https://kelaode.com/api/v1/auth/refresh": () => ({ status: 401, body: {} })
  });

  const result = await renewStationAuth(
    { id: "kelaode", baseUrl: "https://kelaode.com/" },
    { kind: "refresh-token", refreshPath: "/api/v1/auth/refresh", refreshTokenPath: "data.refresh_token", expiresInPath: "data.expires_in" },
    { chrome: chromeApi, fetch: request, now: () => NOW, ...store }
  );

  assert.equal(result.status, "needsLogin");
  assert.equal(request.calls.length, 1);
  assert.equal(store.data.get("kelaode").refreshToken, "rt-old");
  assert.equal(rules[0].condition.urlFilter, "||kelaode.com/api/v1/auth/refresh");
  assert.ok(rules[0].action.requestHeaders.some(header => header.header === "origin" && header.value === "https://kelaode.com"));
  assert.equal(request.calls[0].options.body, JSON.stringify({ refresh_token: "rt-old" }));
});

test("refresh-token 成功时同时换掉 access 与 refresh", async () => {
  const chromeApi = fakeChrome();
  const store = fakeStore();
  await store.setCredential("kelaode", { token: "", refreshToken: "rt-old" });
  const request = fakeFetch({
    "https://kelaode.com/api/v1/auth/refresh": { status: 200, body: { data: { access_token: "at-new", refresh_token: "rt-new", expires_in: 3600 } } }
  });

  const result = await renewStationAuth(
    { id: "kelaode", baseUrl: "https://kelaode.com/" },
    { kind: "refresh-token", refreshPath: "/api/v1/auth/refresh", refreshTokenPath: "data.refresh_token", expiresInPath: "data.expires_in" },
    { chrome: chromeApi, fetch: request, now: () => NOW, ...store }
  );

  assert.equal(result.status, "ok");
  assert.equal(store.data.get("kelaode").token, "at-new");
  assert.equal(store.data.get("kelaode").refreshToken, "rt-new");
  assert.equal(store.data.get("kelaode").expiresAt, NOW + 3600 * 1000 - 60000);
});

test("仓里 token 离到期还早就不打接口", async () => {
  const chromeApi = fakeChrome();
  const store = fakeStore();
  const request = fakeFetch({ "*": { status: 500, body: {} } });

  const result = await renewStationAuth(CLAW, COOKIE_RENEWAL, {
    chrome: chromeApi,
    fetch: request,
    now: () => NOW,
    ...store,
    credential: { token: "cached-access", expiresAt: NOW + 30 * 60 * 1000, status: "ok", lastCheckedAt: NOW - 1000, lastRenewedAt: NOW - 1000 }
  });

  assert.equal(result.status, "ok");
  assert.equal(result.cached, true);
  assert.equal(request.calls.length, 0);
});

test("已经进续期窗口（离到期不到 margin）就真续，不是拿缓存", async () => {
  // 排期是在「到期前 margin」叫醒的；执行器还要求「已经过期才续」的话，那一拍永远只拿缓存，
  // 排期再算一次还是那个过去的时间点，于是变成每分钟一圈。
  const chromeApi = fakeChrome();
  const store = fakeStore();
  store.data.set("clawcn", { token: "old-access", expiresAt: NOW + 60000 });
  const request = fakeFetch({ [REFRESH_URL]: { status: 200, body: { data: { access_token: "at-window", access_expires_at: NOW / 1000 + 1800 } } } });

  const result = await renewStationAuth(CLAW, COOKIE_RENEWAL, {
    chrome: chromeApi,
    fetch: request,
    now: () => NOW,
    ...store,
  });

  assert.equal(result.cached, undefined);
  assert.equal(request.calls.length, 1);
  assert.equal(result.status, "ok");
  assert.equal(store.data.get("clawcn").token, "at-window");
});

test("session-probe 只判存亡，ok 时按探活 TTL 记过期", async () => {
  const chromeApi = fakeChrome();
  const store = fakeStore();
  const request = fakeFetch({ "https://cun.ai/api/user/self": { status: 200, body: { data: { id: 1 } } } });

  const result = await renewStationAuth(
    { id: "cun", baseUrl: "https://cun.ai/pricing" },
    { kind: "session-probe", probePath: "/api/user/self", probeTtlMs: 7200000 },
    { chrome: chromeApi, fetch: request, now: () => NOW, ...store }
  );

  assert.equal(result.status, "ok");
  assert.equal(result.expiresAt, NOW + 7200000);
  assert.equal(request.calls[0].options.credentials, "include");
  assert.equal(store.data.get("cun").status, "ok");
});

test("session-probe 撞 401 判 needsLogin，不清掉已有 token", async () => {
  const chromeApi = fakeChrome();
  const store = fakeStore();
  await store.setCredential("cun", { token: "keep-me" });
  const request = fakeFetch({ "https://cun.ai/api/user/self": { status: 401, body: {} } });

  const result = await renewStationAuth(
    { id: "cun", baseUrl: "https://cun.ai/pricing" },
    { kind: "session-probe", probePath: "/api/user/self" },
    { chrome: chromeApi, fetch: request, now: () => NOW, ...store }
  );

  assert.equal(result.status, "needsLogin");
  assert.equal(store.data.get("cun").token, "keep-me");
  assert.equal(store.data.get("cun").renewFailures, 1);
});

test("manual-token 不联网、未声明到期；没有令牌时保持未知", async () => {
  const chromeApi = fakeChrome();
  const store = fakeStore();
  const request = fakeFetch({ "*": { status: 500, body: {} } });

  const withToken = await renewStationAuth({ id: "self-hosted", baseUrl: "https://relay.example/" },
    { kind: "manual-token" }, { chrome: chromeApi, fetch: request, now: () => NOW, ...store, credential: { token: "sk-long" } });
  const without = await renewStationAuth({ id: "self-hosted-2", baseUrl: "https://relay2.example/" },
    { kind: "manual-token" }, { chrome: chromeApi, fetch: request, now: () => NOW, ...store });

  assert.equal(withToken.status, "ok");
  assert.equal(withToken.expiresAt, null);
  assert.equal(without.status, "unknown");
  assert.equal(store.data.size, 0, "手动令牌不伪造认证检查记录");
  assert.equal(request.calls.length, 0);
});

test("没有 renewal 声明时判 needsLogin，不联网", async () => {
  const chromeApi = fakeChrome();
  const store = fakeStore();
  const request = fakeFetch({ "*": { status: 200, body: {} } });

  const result = await renewStationAuth(CLAW, {}, { chrome: chromeApi, fetch: request, now: () => NOW, ...store });

  assert.equal(result.status, "needsLogin");
  assert.equal(request.calls.length, 0);
});

// uid 还没进仓时（刚装扩展、还没跑过一次页面采集），探活只会拿到 401。
// 这时候要报 unknown，不能把好好的登录态标成 needsLogin，也不能算一次失败。
test("探活头引用的字段还没进仓就跳过探活，判 unknown 且不计失败", async () => {
  const store = fakeStore();
  store.data.set("yuki", { status: "unknown", renewFailures: 0 });
  const fetch = fakeFetch({ "*": { status: 200, body: {} } });
  const result = await renewStationAuth(
    { id: "yuki", baseUrl: "https://yukiapi.com/" },
    { kind: "session-probe", probePath: "/api/user/self", probeHeaders: { "New-Api-User": "{{identity}}" } },
    { chrome: fakeChrome(), fetch, now: () => NOW, ...store }
  );
  assert.equal(result.status, "unknown");
  assert.equal(result.skipped, "identity");
  assert.equal(fetch.calls.length, 0, "缺字段时不该发请求");
  assert.equal(store.data.get("yuki").renewFailures, 0, "跳过不算失败");
});

test("uid 进仓后探活带上 New-Api-User 头，200 判 ok", async () => {
  const store = fakeStore();
  store.data.set("yuki", { identity: "42", status: "unknown", renewFailures: 0 });
  const fetch = fakeFetch({ "https://yukiapi.com/api/user/self": { status: 200, body: { success: true } } });
  const result = await renewStationAuth(
    { id: "yuki", baseUrl: "https://yukiapi.com/" },
    { kind: "session-probe", probePath: "/api/user/self", probeHeaders: { "New-Api-User": "{{identity}}" } },
    { chrome: fakeChrome(), fetch, now: () => NOW, ...store }
  );
  assert.equal(result.status, "ok");
  assert.equal(fetch.calls[0].options.headers["New-Api-User"], "42");
  assert.equal(fetch.calls[0].options.credentials, "include");
});

// 页面采集时顺手把 uid 报上来，之后就不用再为了判存亡开标签页。
test("页面只报 identity 也落仓，且不清掉已有 token", async () => {
  const store = fakeStore();
  store.data.set("cun", { token: "keep-me", username: "u", password: "p" });
  const saved = await applyPageRenewal(
    { stationId: "cun", identity: "7" },
    { chrome: fakeChrome(), now: () => NOW, ...store }
  );
  assert.equal(saved.identity, "7");
  assert.equal(store.data.get("cun").identity, "7");
  assert.equal(store.data.get("cun").token, "keep-me");
  // uid 到手不代表会话还活着，别顺手把状态写成 ok。
  assert.equal(store.data.get("cun").status ?? "unknown", "unknown");
});

test("identity-only 走真实凭据仓也不清 token（不经 deps 注入）", async () => {
  const chrome = fakeStorageChrome();
  await setStationCredential("cun", { token: "keep-me", username: "u", password: "p" }, chrome);
  await applyPageRenewal({ stationId: "cun", identity: "7" }, { chrome, now: () => NOW });
  const stored = await getStationCredential("cun", chrome);
  assert.equal(stored.token, "keep-me");
  assert.equal(stored.identity, "7");
  assert.equal(stored.username, "u");
  assert.equal(stored.password, "p");
});

test("页面换到新 token 时不清掉已存的用户名密码", async () => {
  const chrome = fakeStorageChrome();
  await setStationCredential("cun", { token: "old", username: "u", password: "p" }, chrome);
  await applyPageRenewal({ stationId: "cun", accessToken: "new", expiresAt: NOW + 60000 }, { chrome, now: () => NOW });
  const stored = await getStationCredential("cun", chrome);
  assert.equal(stored.token, "new");
  assert.equal(stored.username, "u");
  assert.equal(stored.password, "p");
});

test("并发续期时每站的 DNR 规则 id 互不冲突", async () => {
  const active = new Set();
  const chromeApi = {
    cookies: { get: async () => ({ value: "s" }) },
    declarativeNetRequest: {
      updateSessionRules: async ({ removeRuleIds = [], addRules = [] }) => {
        for (const rule of addRules) {
          assert.equal(active.has(rule.id), false, `规则 ${rule.id} 撞号了`);
          active.add(rule.id);
        }
        for (const id of removeRuleIds) active.delete(id);
      }
    },
    tabs: { create: async () => { throw new Error("续期过程不该创建标签页"); } }
  };
  const store = fakeStore();
  const request = fakeFetch({ "*": { status: 200, body: { data: { access_token: "t", access_expires_at: 1800000600 } } } });

  const stations = ["s1", "s2", "s3", "s4"].map(id => ({ id, baseUrl: `https://${id}.example/pricing` }));
  const results = await Promise.all(stations.map(station => renewStationAuth(station, COOKIE_RENEWAL, {
    chrome: chromeApi, fetch: request, now: () => NOW, ...store
  })));

  assert.deepEqual(results.map(result => result.status), ["ok", "ok", "ok", "ok"]);
  assert.equal(new Set(stations.map(station => cookieAuthRuleId(station.id))).size, stations.length);
  assert.equal(active.size, 0);
});

test("normalizeRenewal 收敛非法值，未知 kind 退成空", () => {
  const config = normalizeRenewal({ kind: "telepathy", probeTtlMs: -5, accessTokenPath: "" });
  assert.deepEqual(RENEWAL_KINDS, ["cookie", "refresh-token", "session-probe", "manual-token"]);
  assert.equal(config.kind, "");
  assert.equal(config.probeTtlMs, 6 * 60 * 60 * 1000);
  assert.equal(config.accessTokenPath, "data.access_token");
  assert.match(config.missingMessage, /登录/);
});

test("readRenewalPath 按点号取值，断链返回 undefined", () => {
  assert.equal(readRenewalPath({ data: { access_token: "x" } }, "data.access_token"), "x");
  assert.equal(readRenewalPath({ data: null }, "data.access_token"), undefined);
  assert.equal(readRenewalPath({}, ""), undefined);
});

test("页面交回新凭据原子落仓，先标待验证而非已登录", async () => {
  const store = fakeStore();
  store.data.set("cun", { token: "old", renewFailures: 3, status: "needsLogin" });

  const result = await applyPageRenewal(
    { stationId: "cun", accessToken: "fresh-token", expiresAt: 1800000600000, refreshToken: "rt-9" },
    { now: () => NOW, ...store }
  );

  assert.deepEqual(result, { stationId: "cun", expiresAt: 1800000600000 });
  const saved = store.data.get("cun");
  assert.equal(saved.token, "fresh-token");
  assert.equal(saved.expiresAt, 1800000600000);
  assert.equal(saved.refreshToken, "rt-9");
  assert.equal(saved.renewFailures, 0);
  assert.equal(saved.status, "unknown");
  assert.equal(saved.lastCheckedAt, null);
  assert.equal(saved.lastRenewedAt, null);
});

test("页面回报缺 stationId 或令牌一律不落仓，避免污染别的站", async () => {
  const store = fakeStore();
  store.data.set("cun", { token: "keep" });

  assert.equal(await applyPageRenewal({ accessToken: "x" }, { ...store }), null);
  assert.equal(await applyPageRenewal({ stationId: "cun", accessToken: "   " }, { ...store }), null);
  assert.equal(await applyPageRenewal({ stationId: "cun" }, { ...store }), null);
  assert.equal(await applyPageRenewal(null, { ...store }), null);
  assert.equal(store.data.get("cun").token, "keep");
});

test("页面交回新的 refresh 令牌会重置验证，但保留已有身份与 access 到期时间", async () => {
  const store = fakeStore();
  store.data.set("hepingan", { token: "at-keep", identity: "42", status: "unknown", expiresAt: 1800000600000, lastRenewedAt: NOW - 1000 });

  const result = await applyPageRenewal({ stationId: "hepingan", refreshToken: "rt-seed" }, { now: () => NOW, ...store });

  assert.deepEqual(result, { stationId: "hepingan", identity: "" });
  const saved = store.data.get("hepingan");
  assert.equal(saved.refreshToken, "rt-seed");
  // 新凭据必须重验；access 的到期时间与身份独立保留。
  assert.equal(saved.status, "unknown");
  assert.equal(saved.expiresAt, 1800000600000);
  assert.equal(saved.lastRenewedAt, null);
  assert.equal(saved.identity, "42");
  assert.equal(saved.token, "at-keep");
});
test("页面回报没有过期时间就存 null，不做瞎猜", async () => {
  const store = fakeStore();
  await applyPageRenewal({ stationId: "yuki", accessToken: "t", expiresAt: "not-a-number" }, { now: () => NOW, ...store });
  assert.equal(store.data.get("yuki").expiresAt, null);
  assert.equal(store.data.get("yuki").status, "unknown");
});


// ── D4：新增一个需登录站只加插件目录 ──────────────────────────────────────
// fixture 在插件仓的 .fixtures/fake-login/（manifest.json + plugin.js + models.json），
// 跟真插件目录结构一模一样，只是点前缀让 scripts/plugin-build.mjs 的 listPlugins() 跳过，
// 所以它不进 plugins.json、不进 registry-snapshot、不出现在站点列表。
const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_DIR = path.resolve(process.env.PLUGIN_DIR || path.join(APP_ROOT, "..", "plugins"));
const FIXTURE_DIR = path.join(PLUGIN_DIR, ".fixtures", "fake-login");

// 插件源码写的是 @app/... 这类扩展核心导入，构建器把它改写成扩展内相对路径
// （scripts/plugin-build.mjs 的 rewriteImports）。这里照同一条规则改写后落到临时目录，
// 目的就是让测试读的是插件仓库里那份真源码，而不是测试自己另抄一份。
async function loadFixturePlugin() {
  const source = readFileSync(path.join(FIXTURE_DIR, "plugin.js"), "utf8");
  // 临时模块必须落在扩展目录里：src/ 在 D 盘、系统临时目录在 C 盘，
  // 跨盘符算不出相对路径，import 会变成一个不存在的绝对路径。
  const tmpRoot = path.join(APP_ROOT, ".tmp");
  mkdirSync(tmpRoot, { recursive: true });
  const dir = mkdtempSync(path.join(tmpRoot, "renewal-fixture-"));
  const file = path.join(dir, "plugin.mjs");
  const toSrc = path.relative(dir, path.join(APP_ROOT, "src")).split(path.sep).join("/");
  const specifier = toSrc.startsWith(".") ? toSrc : `./${toSrc}`;
  writeFileSync(file, source.replace(/(["'])@app\//g, `$1${specifier}/`), "utf8");
  try {
    return (await import(pathToFileURL(file).href)).sitePlugin;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function scanForLiteral(dir, literal) {
  const hits = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) { hits.push(...scanForLiteral(full, literal)); continue; }
    if (!entry.endsWith(".js")) continue;
    if (readFileSync(full, "utf8").includes(literal)) hits.push(full);
  }
  return hits;
}

test("假站只靠插件目录里的声明就能续期，token 落仓且全程不开标签页", async () => {
  const plugin = await loadFixturePlugin();
  assert.equal(plugin.id, "fake-login");

  const renewal = renewalFromProvider({ request: plugin.request });
  assert.ok(renewal, "插件声明应当能直接换算成无头续期配置");
  assert.equal(renewal.kind, "cookie");
  assert.equal(renewal.refreshPath, "/api/user/auth/refresh");
  assert.equal(renewal.cookieName, "fake_session");

  const chromeApi = fakeChrome("fixture-session");
  const store = fakeStore();
  const request = fakeFetch({
    "https://fake-login.invalid/api/user/auth/refresh": { status: 200, body: { data: { access_token: "fixture-at", access_expires_at: 1800000600 } } }
  });

  const result = await renewStationAuth({ id: "fake-login", baseUrl: "https://fake-login.invalid/" }, renewal, { chrome: chromeApi, fetch: request, now: () => NOW, ...store });

  assert.equal(result.status, "ok");
  assert.equal(result.token, "fixture-at");
  assert.equal(store.data.get("fake-login").token, "fixture-at");
  // 站点给出的 10 分钟寿命只减一分钟余量，不抬高成更晚的过期时间。
  assert.equal(store.data.get("fake-login").expiresAt, 1800000540000);
  assert.equal(chromeApi.rules.size, 0, "临时 header 规则必须清掉");
  assert.equal(chromeApi.tabCreates(), 0);
});

test("假站 fixture 不占真插件的位置：extension/src 里找不到它", async () => {
  // 这条是 D4 的硬保证：如果哪天有人在 src/ 里给这个站补了手写分支，
  // 「只加插件目录」就不再成立，这里立刻红。
  const hits = scanForLiteral(path.join(APP_ROOT, "src"), "fake-login");
  assert.deepEqual(hits, [], `src/ 里不该出现假站的字面量：${hits.join(", ")}`);
});

test("插件两样都没声明就不排无头任务，交回原来的页面路径", () => {
  assert.equal(renewalFromProvider({ request: {} }), null);
  assert.equal(renewalFromProvider({ request: { cookieAuth: { cookieName: "x" } } }), null);
  assert.equal(renewalFromProvider(undefined), null);
});

// 五个 localStorage 站（hepingan / fastaitoken / FrostFox / …）的插件声明里 endpoint、
// body 键名、响应字段都写全了，缺的只是「人得站在页面上」。这几条把换算结果钉住。
const PAGE_REFRESH_PLUGIN = {
  request: {
    pageAuth: {
      refresh: {
        endpoint: "/api/user/auth/refresh",
        requestTokenKey: "refresh_token",
        responsePath: "data",
        accessTokenKey: "access_token",
        refreshTokenKey: "refresh_token",
        expiresInKey: "expires_in"
      }
    }
  }
};
const PAGE_STATION = { id: "hepingan", baseUrl: "https://hepingan.top/pricing" };
const PAGE_REFRESH_URL = "https://hepingan.top/api/user/auth/refresh";

function withoutExpiryKey(refresh) {
  const copy = { ...refresh };
  delete copy.expiresInKey;
  return copy;
}

test("页面续期声明换成无头 refresh-token 配置，三个响应键都带上 responsePath 前缀", () => {
  const renewal = renewalFromProvider(PAGE_REFRESH_PLUGIN);
  assert.equal(renewal.kind, "refresh-token");
  assert.equal(renewal.refreshPath, "/api/user/auth/refresh");
  assert.equal(renewal.requestTokenKey, "refresh_token");
  // 少拼一个前缀，readRenewalPath 就取不到值，续上来的令牌会被当成没有寿命。
  assert.equal(renewal.accessTokenPath, "data.access_token");
  assert.equal(renewal.refreshTokenPath, "data.refresh_token");
  assert.equal(renewal.expiresInPath, "data.expires_in");
});

test("fun123 插件声明 localStorage 登录态与 refresh-token 无头续期", () => {
  const renewal = renewalFromProvider(fun123SitePlugin);
  assert.equal(renewal.kind, "refresh-token");
  assert.equal(renewal.refreshPath, "/api/v1/auth/refresh");
  assert.equal(renewal.requestTokenKey, "refresh_token");
  assert.equal(renewal.accessTokenPath, "data.access_token");
  assert.equal(renewal.refreshTokenPath, "data.refresh_token");
  assert.equal(renewal.expiresInPath, "data.expires_in");
  assert.equal(fun123SitePlugin.request.pageAuth.source, "localStorage");
  assert.equal(fun123SitePlugin.request.pageAuth.storageKey, "auth_token");
  assert.equal(fun123SitePlugin.request.pageAuth.scheme, "Bearer");
});

test("没声明过期字段的站留空 expiresInPath，仍算可无头续期", () => {
  const plugin = { request: { pageAuth: { refresh: withoutExpiryKey(PAGE_REFRESH_PLUGIN.request.pageAuth.refresh) } } };
  const renewal = renewalFromProvider(plugin);
  assert.equal(renewal.kind, "refresh-token");
  assert.equal(renewal.expiresInPath, "");
  assert.equal(renewal.accessTokenPath, "data.access_token");
});

test("cookieOnly 的站不无头续期，仍交回页面路径", () => {
  const plugin = { request: { pageAuth: { refresh: { ...PAGE_REFRESH_PLUGIN.request.pageAuth.refresh, cookieOnly: true } } } };
  assert.equal(renewalFromProvider(plugin), null);
});

test("响应里没有过期字段时按 30 分钟兜底，不会塌成 4 分钟", async () => {
  const renewal = renewalFromProvider({ request: { pageAuth: { refresh: withoutExpiryKey(PAGE_REFRESH_PLUGIN.request.pageAuth.refresh) } } });
  const chromeApi = fakeChrome();
  const store = fakeStore();
  store.data.set("hepingan", { refreshToken: "rt-1" });
  const request = fakeFetch({ [PAGE_REFRESH_URL]: { status: 200, body: { data: { access_token: "at-1", refresh_token: "rt-2" } } } });

  const result = await renewStationAuth(PAGE_STATION, renewal, { chrome: chromeApi, fetch: request, now: () => NOW, ...store });

  assert.equal(result.status, "ok");
  const expiresAt = store.data.get("hepingan").expiresAt;
  // 取不到寿命就整段兜底 30 分钟（clampExpiry 的 NaN 分支不再减余量）。
  assert.equal(expiresAt, NOW + 30 * 60 * 1000);
  // 保活按 expiresAt - margin(10min) 散列，寿命短于 11 分钟就会退化成每分钟一次。
  assert.ok(expiresAt - NOW > 11 * 60 * 1000, "兜底 TTL 不能塌进分钟级回环");
});

test("30 秒短寿命只减 10% 余量，不伪造 11 分钟有效期", async () => {
  const renewal = renewalFromProvider(PAGE_REFRESH_PLUGIN);
  const chromeApi = fakeChrome();
  const store = fakeStore();
  store.data.set("hepingan", { refreshToken: "rt-1" });
  const request = fakeFetch({ [PAGE_REFRESH_URL]: { status: 200, body: { data: { access_token: "at-1", refresh_token: "rt-2", expires_in: 30 } } } });

  const result = await renewStationAuth(PAGE_STATION, renewal, { chrome: chromeApi, fetch: request, now: () => NOW, ...store });

  assert.equal(result.status, "ok");
  assert.equal(store.data.get("hepingan").expiresAt, NOW + 27 * 1000);
});

test("仓里有 refreshToken 就全程不开标签页，轮换后的令牌落仓给下一次用", async () => {
  const renewal = renewalFromProvider(PAGE_REFRESH_PLUGIN);
  const chromeApi = fakeChrome();
  const store = fakeStore();
  store.data.set("hepingan", { refreshToken: "rt-1" });
  // 站点每次续期都换一对，服务端只认最新那把 refresh_token。
  const request = fakeFetch({
    [PAGE_REFRESH_URL]: n => ({ status: 200, body: { data: { access_token: `at-${n}`, refresh_token: `rt-${n + 1}`, expires_in: 3600 } } })
  });

  const first = await renewStationAuth(PAGE_STATION, renewal, { chrome: chromeApi, fetch: request, now: () => NOW, ...store });

  assert.equal(first.status, "ok");
  assert.equal(chromeApi.tabCreates(), 0, "无头续期不该开标签页");
  assert.equal(JSON.parse(request.calls[0].options.body).refresh_token, "rt-1");
  assert.equal(store.data.get("hepingan").refreshToken, "rt-2");

  // 把仓里的过期时间拨到过去，模拟临期后浏览器已经重开，只能拿仓里那把。
  store.data.set("hepingan", { ...store.data.get("hepingan"), expiresAt: NOW - 1 });
  const second = await renewStationAuth(PAGE_STATION, renewal, { chrome: chromeApi, fetch: request, now: () => NOW + 1, ...store });

  assert.equal(second.status, "ok");
  assert.equal(JSON.parse(request.calls[1].options.body).refresh_token, "rt-2");
  assert.equal(store.data.get("hepingan").refreshToken, "rt-3");
  assert.equal(chromeApi.tabCreates(), 0);
});

test("仓里没有 refreshToken 时按跳过处理，不把站标成需要登录", async () => {
  const renewal = renewalFromProvider(PAGE_REFRESH_PLUGIN);
  const chromeApi = fakeChrome();
  const store = fakeStore();
  store.data.set("hepingan", { token: "", status: "ok", renewFailures: 0 });
  const request = fakeFetch({ "*": { status: 500, body: {} } });

  const result = await renewStationAuth(PAGE_STATION, renewal, { chrome: chromeApi, fetch: request, now: () => NOW, ...store });

  assert.equal(result.status, "unknown");
  assert.equal(request.calls.length, 0, "没有令牌就不该打接口");
  const saved = store.data.get("hepingan");
  // 没凭据续期不等于登录过期：状态退回未知、失败计数不动、上次续期时间不写。
  assert.equal(saved.status, "unknown");
  assert.equal(saved.renewFailures, 0);
  assert.equal(saved.lastRenewedAt ?? null, null);
});

test("粘令牌存哪一格按站型决定，非手动令牌站不当场标成已登录", () => {
  // 长效令牌站：粘进去就是它的会话令牌，写 token 并标 ok。
  assert.deepEqual(tokenSavePatch({ kind: "manual-token" }, " sk-long "), { token: "sk-long", status: "ok", expiresAt: null });

  // New-API 那类站要的是面板 uid（New-Api-User: {{identity}}）：存进 token 位采集照样 401。
  assert.deepEqual(
    tokenSavePatch({ kind: "session-probe", probePath: "/api/user/self", probeHeaders: { "New-Api-User": "{{identity}}" } }, "42"),
    { identity: "42" }
  );

  // cookie 站和拿不准的站：写 token，状态留给续期结果，这里一个字都不标。
  assert.deepEqual(tokenSavePatch({ kind: "cookie", cookieName: "session" }, "sk-cookie"), { token: "sk-cookie" });
  assert.deepEqual(tokenSavePatch(null, "sk-unknown"), { token: "sk-unknown" });
  assert.deepEqual(tokenSavePatch({ kind: "" }, "sk-unknown"), { token: "sk-unknown" });

  // 探活头同时引用两个字段的站退回写 token，别猜。
  assert.deepEqual(tokenSavePatch({ kind: "session-probe", probeHeaders: { A: "{{identity}}", B: "{{token}}" } }, "v"), { token: "v" });
});

function pageStorage(values = {}) {
  const data = new Map(Object.entries(values));
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)) };
}

function pageAuthChrome(localValues = {}, sessionValues = {}) {
  const chromeApi = fakeStorageChrome();
  chromeApi.declarativeNetRequest = fakeChrome().declarativeNetRequest;
  const local = pageStorage(localValues);
  const session = pageStorage(sessionValues);
  let open = true;
  chromeApi.tabs.query = async () => open ? [{ id: 7, url: "https://fun123.ai/usage", active: true }] : [];
  chromeApi.scripting = { executeScript: async ({ func, args, world }) => {
    assert.equal(world, "ISOLATED");
    return [{ result: structuredClone(runInNewContext(`(${func.toString()})(...args)`, { localStorage: local, sessionStorage: session, args })) }];
  } };
  return { chromeApi, local, session, close: () => { open = false; }, reopen: () => { open = true; } };
}

const FUN_STATION = { id: "fun123", baseUrl: "https://fun123.ai" };
const FUN_PAGE_AUTH = fun123SitePlugin.request.pageAuth;
const FUN_RENEWAL = renewalFromProvider(fun123SitePlugin);

for (const seeded of [false, true]) {
  test(`首次 cookie 续期${seeded ? "有空记录" : "无记录"}，删除后成功响应不重建凭据`, async () => {
    const chromeApi = fakeStorageChrome();
    Object.assign(chromeApi, fakeChrome());
    if (seeded) await setStationRenewal(CLAW.id, { status: "unknown" }, chromeApi);
    let finish;
    const started = createDeferred();
    const pending = renewStationAuth(CLAW, COOKIE_RENEWAL, {
      chrome: chromeApi, now: () => NOW,
      fetch: async () => { started.resolve(); return new Promise(resolve => { finish = resolve; }); }
    });
    await started.promise;
    await removeStationCredential(CLAW.id, chromeApi);
    finish({ ok: true, status: 200, json: async () => ({ data: { access_token: "late-cookie-access", access_expires_at: NOW / 1000 + 3600 } }) });
    assert.deepEqual(await pending, { status: "unknown", skipped: "superseded" });
    assert.equal((await getStationCredential(CLAW.id, chromeApi)).token, "");
    const legitimate = await renewStationAuth(CLAW, COOKIE_RENEWAL, {
      chrome: chromeApi, now: () => NOW,
      fetch: fakeFetch({ "*": { status: 200, body: { data: { access_token: "first-valid-access", access_expires_at: NOW / 1000 + 3600 } } } })
    });
    assert.equal(legitimate.status, "ok");
    assert.equal((await getStationCredential(CLAW.id, chromeApi)).token, "first-valid-access");
  });
}

test("删除时正在读取旧页面，不把页面凭据接回已删除站点", async () => {
  const page = pageAuthChrome({ auth_token: "page-at", refresh_token: "page-rt" });
  const execute = page.chromeApi.scripting.executeScript;
  const started = createDeferred();
  const resume = createDeferred();
  page.chromeApi.scripting.executeScript = async options => {
    const result = await execute(options);
    started.resolve();
    await resume.promise;
    return result;
  };
  const pending = syncStationPageAuth(FUN_STATION, FUN_PAGE_AUTH, { chrome: page.chromeApi });
  await started.promise;
  await removeStationCredential(FUN_STATION.id, page.chromeApi);
  resume.resolve();
  assert.equal(await pending, false);
  assert.equal((await getStationCredential(FUN_STATION.id, page.chromeApi)).refreshToken, "");
});
test("登录页面自动交回完整凭据但不冒充验证；后台轮换后成对同步回网页", async () => {
  const page = pageAuthChrome({ auth_token: "page-at", refresh_token: "page-rt", token_expires_at: String(NOW + 86400000) });
  const deps = { chrome: page.chromeApi, now: () => NOW };
  assert.equal(await syncStationPageAuth(FUN_STATION, FUN_PAGE_AUTH, deps), true);
  const seeded = await getStationCredential("fun123", page.chromeApi);
  assert.equal(seeded.token, "page-at");
  assert.equal(seeded.refreshToken, "page-rt");
  assert.equal(seeded.pageRefreshToken, "page-rt");
  assert.equal(seeded.status, "unknown");
  assert.equal(seeded.lastCheckedAt, null);
  assert.equal(seeded.expiresAt, NOW + 86400000);
  const request = fakeFetch({ "*": { status: 200, body: { data: { access_token: "next-at", refresh_token: "next-rt", expires_in: 86400 } } } });
  assert.equal((await renewStationAuth(FUN_STATION, FUN_RENEWAL, { ...deps, fetch: request })).status, "ok");
  assert.equal(await syncStationPageAuth(FUN_STATION, FUN_PAGE_AUTH, deps), true);
  const renewed = await getStationCredential("fun123", page.chromeApi);
  assert.equal(page.local.getItem("auth_token"), renewed.token);
  assert.equal(page.local.getItem("refresh_token"), renewed.refreshToken);
  assert.equal(Number(page.local.getItem("token_expires_at")), renewed.expiresAt);
  assert.equal(renewed.pageRefreshToken, "next-rt");
  assert.equal(renewed.status, "ok");
  assert.equal(renewed.lastRenewedAt, NOW);
  assert.equal(await syncStationPageAuth(FUN_STATION, FUN_PAGE_AUTH, deps), false, "相同页面凭据不抹掉验证结果");
});

test("关页后可连续无头轮换；旧页面重新打开及迟到消息都不覆盖新 refresh token", async () => {
  const page = pageAuthChrome({ auth_token: "at-0", refresh_token: "rt-0" });
  const deps = { chrome: page.chromeApi, now: () => NOW };
  await syncStationPageAuth(FUN_STATION, FUN_PAGE_AUTH, deps);
  page.close();
  assert.equal(await syncStationPageAuth(FUN_STATION, FUN_PAGE_AUTH, deps), false);
  const request = fakeFetch({ "*": n => ({ status: 200, body: { data: { access_token: `at-${n}`, refresh_token: `rt-${n}`, expires_in: 3600 } } }) });
  await renewStationAuth(FUN_STATION, FUN_RENEWAL, { ...deps, fetch: request, force: true });
  await renewStationAuth(FUN_STATION, FUN_RENEWAL, { ...deps, fetch: request, force: true });
  assert.equal(JSON.parse(request.calls[1].options.body).refresh_token, "rt-1");
  assert.equal(await applyPageRenewal({ stationId: "fun123", accessToken: "at-0", refreshToken: "rt-0" }, deps), null);
  assert.equal((await getStationCredential("fun123", page.chromeApi)).refreshToken, "rt-2");
  page.reopen();
  assert.equal(await syncStationPageAuth(FUN_STATION, FUN_PAGE_AUTH, deps), true);
  assert.equal(page.local.getItem("auth_token"), "at-2");
  assert.equal(page.local.getItem("refresh_token"), "rt-2");
  assert.equal((await getStationCredential("fun123", page.chromeApi)).status, "ok");
});

test("新登录替换旧账号凭据并重新验证；标签页关闭或注入失败不创建页面", async () => {
  const page = pageAuthChrome({ auth_token: "at-0", refresh_token: "rt-0" });
  const deps = { chrome: page.chromeApi };
  await syncStationPageAuth(FUN_STATION, FUN_PAGE_AUTH, deps);
  await updateStationAuth("fun123", { token: "at-1", refreshToken: "rt-1", status: "ok", lastRenewedAt: NOW }, page.chromeApi);
  page.local.setItem("auth_token", "account-b-at");
  page.local.setItem("refresh_token", "account-b-rt");
  await syncStationPageAuth(FUN_STATION, FUN_PAGE_AUTH, deps);
  const saved = await getStationCredential("fun123", page.chromeApi);
  assert.equal(saved.token, "account-b-at");
  assert.equal(saved.refreshToken, "account-b-rt");
  assert.equal(saved.status, "unknown");
  assert.equal(saved.lastRenewedAt, null);
  page.chromeApi.scripting.executeScript = async () => { throw new Error("tab closed"); };
  assert.equal(await syncStationPageAuth(FUN_STATION, FUN_PAGE_AUTH, deps), false);
  assert.equal((await getStationCredential("fun123", page.chromeApi)).refreshToken, "account-b-rt");
  assert.equal(await syncStationPageAuth(FUN_STATION, null, deps), false);
});

test("按声明读取 sessionStorage JSON 路径，写回保留其他账号字段", async () => {
  const page = pageAuthChrome({}, { user: JSON.stringify({ session: { access: "a-0", refresh: "r-0" }, theme: "dark" }) });
  const config = { source: "localStorage", storageKey: "user", storagePaths: ["session.access"], refresh: { refreshTokenPath: "session.refresh" } };
  const deps = { chrome: page.chromeApi };
  await syncStationPageAuth(FUN_STATION, config, deps);
  await updateStationAuth("fun123", { token: "a-1", refreshToken: "r-1" }, page.chromeApi);
  await syncStationPageAuth(FUN_STATION, config, deps);
  assert.deepEqual(JSON.parse(page.session.getItem("user")), { session: { access: "a-1", refresh: "r-1" }, theme: "dark" });
  assert.equal(page.local.getItem("user"), null);
});

test("读取和写回之间发生重新登录时，不覆盖网页的新会话", async () => {
  const page = pageAuthChrome({ auth_token: "a-0", refresh_token: "r-0" });
  const deps = { chrome: page.chromeApi };
  await syncStationPageAuth(FUN_STATION, FUN_PAGE_AUTH, deps);
  await updateStationAuth("fun123", { token: "a-1", refreshToken: "r-1" }, page.chromeApi);
  const execute = page.chromeApi.scripting.executeScript;
  let injections = 0;
  page.chromeApi.scripting.executeScript = async options => {
    const result = await execute(options);
    if (++injections === 1) {
      page.local.setItem("auth_token", "new-login-at");
      page.local.setItem("refresh_token", "new-login-rt");
    }
    return result;
  };
  assert.equal(await syncStationPageAuth(FUN_STATION, FUN_PAGE_AUTH, deps), false);
  assert.equal(page.local.getItem("refresh_token"), "new-login-rt");
  assert.equal((await getStationCredential("fun123", page.chromeApi)).refreshToken, "r-1");
});
