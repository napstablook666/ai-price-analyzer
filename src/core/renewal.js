// 无头续期：整个续期过程跑在 service worker 里，不创建任何标签页。
// 四种 kind 的判定顺序见 docs/plugin-development.md：
//   cookie        站点只给 HttpOnly cookie，refresh 接口校验 Origin；借 declarativeNetRequest
//                 补 Origin/Cookie，POST 换 access token。New-API 家族的
//                 POST /api/user/auth/refresh 就是这一类，只认 cookie 不认登录方式。
//   refresh-token 仓里有 refreshToken，POST 换新 access/refresh token。
//   session-probe 站点没有换 token 的接口，只能带 cookie 探活，只判存亡不换 token。
//   manual-token  用户在面板粘贴的长效令牌，expiresAt 记 null，失效后手动更换。
import { getStationCredential, updateStationAuth } from "../shared/credentials.js";
import { applyKeepaliveResult, KEEPALIVE_DEFAULTS } from "./auth-keepalive.js";
export const RENEWAL_KINDS = Object.freeze(["cookie", "refresh-token", "session-probe", "manual-token"]);

// 与 service-worker.js 的 COOKIE_AUTH_RULE_BASE 同道号段，避免与采集中途的规则撞号。
const COOKIE_AUTH_RULE_BASE = 9300;
// 响应未声明寿命时才使用兜底 TTL，不延长 provider 给出的短寿命。
export const DEFAULT_COOKIE_TTL_MS = 11 * 60 * 1000;
const DEFAULT_REFRESH_TTL_MS = 30 * 60 * 1000;
const DEFAULT_PROBE_TTL_MS = 6 * 60 * 60 * 1000;
const EXPIRY_MARGIN_MS = 60 * 1000;
// 令牌剩余寿命小于保活的 margin 就该真续一次：排期本来就在「到期前 margin」叫醒，
// 执行器还要求「已经过期才续」的话，那一拍只会拿缓存，接着每分钟再来一次。
const RENEW_EARLY_MS = KEEPALIVE_DEFAULTS.marginMs;

export function readRenewalPath(value, path) {
  const keys = String(path || "").split(".").filter(Boolean);
  if (!keys.length) return undefined;
  return keys.reduce((current, key) => (current && typeof current === "object" ? current[key] : undefined), value);
}

export function cookieAuthRuleId(stationId) {
  let hash = 0;
  for (const character of String(stationId)) hash = (hash * 31 + character.codePointAt(0)) % 10000;
  return COOKIE_AUTH_RULE_BASE + hash;
}

// 探活请求头里的 {{token}} / {{identity}} 由仓里对应的字段替换：
// New-API 那类站要 New-Api-User 才认会话，headless 拼不出它就探不了活。
export function resolveProbeHeaders(headers, base) {
  const source = headers && typeof headers === "object" ? headers : {};
  const resolved = {};
  for (const [name, template] of Object.entries(source)) {
    const value = String(template || "")
      .replaceAll("{{token}}", String(base?.token || ""))
      .replaceAll("{{identity}}", String(base?.identity || ""));
    if (value.trim()) resolved[name] = value;
  }
  return resolved;
}

// 面板上「粘令牌」这一步对各站不是同一个东西：长效令牌站要的是它的会话令牌，
// New-API 那类站的探活头（New-Api-User）要的是面板 uid。存错位置不是「没生效」，
// 是采集全 401，所以存档语义按站型分。
// 非手动令牌站不在这里标 ok：填错了得靠真打一次接口才知道，交给续期结果写仓。
export function tokenSavePatch(renewal, token) {
  const config = normalizeRenewal(renewal);
  const value = String(token || "").trim();
  if (config.kind === "manual-token") return { token: value, status: "ok", expiresAt: null };
  const fields = probeFieldNames(config);
  // 只认 uid 的站才写 identity；两个字段都引用的站猜不出来，按 token 存，别乱动 identity。
  if (fields.size === 1 && fields.has("identity")) return { identity: value };
  return { token: value };
}

export function normalizeRenewal(renewal) {
  const raw = renewal && typeof renewal === "object" ? renewal : {};
  const probeTtlMs = Number(raw.probeTtlMs);
  const probeHeaders = Object.fromEntries(
    Object.entries(raw.probeHeaders && typeof raw.probeHeaders === "object" ? raw.probeHeaders : {})
      .map(([name, value]) => [String(name), String(value || "")])
      .filter(([name, value]) => name && value)
  );
  return {
    kind: RENEWAL_KINDS.includes(raw.kind) ? raw.kind : "",
    refreshPath: String(raw.refreshPath || ""),
    // 续期请求 body 里放刷新令牌的键名：New-API / sub2api 面板都叫 refresh_token，
    // 但这是站点约定的，不该在代码里写死。
    requestTokenKey: String(raw.requestTokenKey || "refresh_token"),
    probePath: String(raw.probePath || ""),
    probeHeaders,
    cookieName: String(raw.cookieName || ""),
    accessTokenPath: String(raw.accessTokenPath || "data.access_token"),
    expiresAtPath: String(raw.expiresAtPath || ""),
    refreshTokenPath: String(raw.refreshTokenPath || ""),
    expiresInPath: String(raw.expiresInPath || ""),
    probeTtlMs: Number.isFinite(probeTtlMs) && probeTtlMs > 0 ? probeTtlMs : DEFAULT_PROBE_TTL_MS,
    missingMessage: String(raw.missingMessage || "未找到站点登录凭据，请先在当前 Chrome 配置文件登录后重试"),
    failureMessage: String(raw.failureMessage || "站点登录态续期失败，请重新登录")
  };
}

// 站点给的是秒。expires_at 是绝对时间戳，expires_in 是时长，两者不能混。
// 保存 provider 的真实到期时间；短寿命凭据不可被延长成仍有效。
function clampExpiry(expiresAt, now, fallbackTtlMs = DEFAULT_COOKIE_TTL_MS) {
  if (!Number.isFinite(expiresAt)) return now + fallbackTtlMs;
  return Math.max(now, expiresAt - Math.min(EXPIRY_MARGIN_MS, Math.max(0, expiresAt - now) / 10));
}

function expiryFromAbsolute(seconds, now, fallbackTtlMs) {
  const value = Number(seconds);
  return clampExpiry(Number.isFinite(value) && value > 0 ? value * 1000 : NaN, now, fallbackTtlMs);
}

function expiryFromDuration(seconds, now, fallbackTtlMs) {
  const value = Number(seconds);
  return clampExpiry(Number.isFinite(value) && value > 0 ? now + value * 1000 : NaN, now, fallbackTtlMs);
}

function hostPathFilter(origin, requestUrl) {
  return `||${new URL(origin).hostname}${new URL(requestUrl).pathname}`;
}

async function withHeaderRule(chromeApi, station, origin, requestUrl, headers, run) {
  const ruleId = cookieAuthRuleId(station.id);
  await chromeApi.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [ruleId],
    addRules: [{
      id: ruleId,
      priority: 1,
      action: { type: "modifyHeaders", requestHeaders: headers(origin) },
      condition: { urlFilter: hostPathFilter(origin, requestUrl), resourceTypes: ["xmlhttprequest"] }
    }]
  });
  try {
    return await run();
  } finally {
    await Promise.resolve(chromeApi.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] })).catch(() => {});
  }
}

function httpIssue(response) {
  return response.status === 403 ? '权限不足' : response.status === 429 ? '请求限流' : '检查失败';
}
function isUnauthorized(response) {
  return response.status === 401 || response.status === 403;
}

async function renewWithCookie(station, config, ctx) {
  const origin = new URL(station.baseUrl).origin;
  const refreshUrl = new URL(config.refreshPath, origin).toString();
  const cookie = await ctx.chromeApi.cookies.get({ url: refreshUrl, name: config.cookieName }).catch(() => null);
  if (!cookie?.value) return { status: "needsLogin", definitive: true, error: config.missingMessage };
  return withHeaderRule(ctx.chromeApi, station, origin, refreshUrl, () => [
    { header: "origin", operation: "set", value: origin },
    { header: "cookie", operation: "set", value: `${config.cookieName}=${cookie.value}` }
  ], async () => {
    const response = await ctx.request(refreshUrl, { method: "POST", headers: { Accept: "application/json" } });
    if (isUnauthorized(response)) return { status: "needsLogin", unauthorized: true, checkIssue: response.status === 403 ? '权限不足' : null, error: config.failureMessage };
    if (!response.ok) return { status: "unknown", checkIssue: httpIssue(response), error: config.failureMessage };
    const payload = await response.json();
    const token = String(readRenewalPath(payload, config.accessTokenPath) || "").trim();
    if (!token) return { status: "needsLogin", definitive: true, checkIssue: '解析失败', error: config.failureMessage };
    return { token, expiresAt: expiryFromAbsolute(readRenewalPath(payload, config.expiresAtPath), ctx.now), status: "ok" };
  });
}

async function renewWithRefreshToken(station, config, base, ctx) {
  // 仓里还没有 refresh 令牌（页面没访问过、或在别处登的）：这不是「登录过期」，是
  // 「还没有可续期的凭据」。按跳过处理，别把站标成 needsLogin，等页面把令牌交上来。
  if (!base.refreshToken) return { status: "unknown", skipped: true, error: config.missingMessage };
  const origin = new URL(station.baseUrl).origin;
  const url = new URL(config.refreshPath, origin).toString();
  return withHeaderRule(ctx.chromeApi, station, origin, url, current => [
    { header: "origin", operation: "set", value: current },
    { header: "referer", operation: "set", value: `${current}/` }
  ], async () => {
    const response = await ctx.request(url, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ [config.requestTokenKey]: base.refreshToken })
    });
    if (isUnauthorized(response)) return { status: "needsLogin", unauthorized: true, checkIssue: response.status === 403 ? '权限不足' : null, error: config.failureMessage };
    if (!response.ok) return { status: "unknown", checkIssue: httpIssue(response), error: config.failureMessage };
    const payload = await response.json();
    const token = String(readRenewalPath(payload, config.accessTokenPath) || "").trim();
    if (!token) return { status: "needsLogin", definitive: true, checkIssue: '解析失败', error: config.failureMessage };
    return {
      token,
      refreshToken: String(readRenewalPath(payload, config.refreshTokenPath) || base.refreshToken),
      // 站点没给过期时间就按兜底 TTL 算：宁可早醒一次，不要落进分钟级回环。
      expiresAt: config.expiresInPath
        ? expiryFromDuration(readRenewalPath(payload, config.expiresInPath), ctx.now, DEFAULT_REFRESH_TTL_MS)
        : expiryFromAbsolute(readRenewalPath(payload, config.expiresAtPath || config.expiresInPath), ctx.now, DEFAULT_REFRESH_TTL_MS),
      status: "ok"
    };
  });
}

// 探活头认哪几个仓字段：「哪个字段不能缺」和「粘进来的值该存哪一格」是同一个问题，
// 两边都从这里读，别各写一套。
export function probeFieldNames(config) {
  const fields = new Set();
  for (const template of Object.values(config?.probeHeaders || {})) {
    if (String(template).includes("{{identity}}")) fields.add("identity");
    if (String(template).includes("{{token}}")) fields.add("token");
  }
  return fields;
}

// 探活头里引用的字段还没进仓（比如还没跑过一次页面采集，uid 没报到 service worker），
// 这时候打过去只会拿到 401，把好好的登录态标成 needsLogin。宁可先不知道。
function unresolvedProbeField(config, base) {
  const fields = probeFieldNames(config);
  if (fields.has("identity") && !base.identity) return "identity";
  if (fields.has("token") && !base.token) return "token";
  return "";
}

async function probeSession(station, config, base, ctx) {
  const missing = unresolvedProbeField(config, base);
  if (missing) return { ...base, status: base.status === "needsLogin" ? "needsLogin" : "unknown", skipped: missing };
  const origin = new URL(station.baseUrl).origin;
  const url = new URL(config.probePath, origin).toString();
  const headers = { Accept: "application/json", ...resolveProbeHeaders(config.probeHeaders, base) };
  let response;
  try {
    response = await ctx.request(url, { method: "GET", credentials: "include", headers });
  } catch {
    return { status: 'unknown', checkIssue: '网络异常', error: config.failureMessage };
  }
  if (response.ok) return { ...base, status: "ok", expiresAt: ctx.now + config.probeTtlMs };
  if (isUnauthorized(response)) return { ...base, status: 'needsLogin', unauthorized: true, checkIssue: response.status === 403 ? '权限不足' : null, error: config.missingMessage };
  return { status: 'unknown', checkIssue: httpIssue(response), error: config.failureMessage };
}

// 页面侧续期成功后把新令牌报上来，这里落仓。页面关掉、worker 被回收都不影响。
// stationId 由 service worker 注入 pageAuth 时带上；空 id 一律不写，避免污染别的站。
// 插件声明 → 无头续期配置。插件自己写了 renewal 就用它（session-probe /
// refresh-token / manual-token）；没写就看有没有 cookie 换 token 的配置；
// 两样都没有就不排无头任务，交回原来的页面路径。
// 放在这里而不是 service-worker 里，是为了让「只加一个插件目录」能被测试直接
// 从插件声明跑到续期落仓，不用另造一份映射逻辑。
export function renewalFromProvider(provider) {
  const request = provider?.request || {};
  if (request.renewal) return normalizeRenewal(request.renewal);
  const cookieAuth = request.cookieAuth;
  if (cookieAuth?.refreshPath) {
    return {
      kind: "cookie",
      cookieName: cookieAuth.cookieName,
      refreshPath: cookieAuth.refreshPath,
      accessTokenPath: cookieAuth.accessTokenPath,
      expiresAtPath: cookieAuth.expiresAtPath,
      missingMessage: cookieAuth.missingMessage,
      failureMessage: cookieAuth.failureMessage
    };
  }
  // 页面续期声明也能无头跑：接口、body 键名、响应字段插件里都写全了，缺的只是
  // 「人得站在页面上」。cookieOnly 的站换令牌只认页面 cookie，那种仍走开标签页。
  const pageRefresh = request.pageAuth?.refresh;
  if (!pageRefresh?.endpoint || pageRefresh.cookieOnly === true) return null;
  // 页面的响应字段都挂在 responsePath 底下（data.access_token），三个键都要拼上前缀，
  // 少拼一个就读不到值，续上来的令牌会被当成「没有过期时间」。
  const pathOf = key => [
    ...String(pageRefresh.responsePath || "data").split("."),
    ...String(key || "").split(".").filter(Boolean)
  ].filter(Boolean).join(".");
  return normalizeRenewal({
    kind: "refresh-token",
    refreshPath: pageRefresh.endpoint,
    requestTokenKey: pageRefresh.requestTokenKey,
    accessTokenPath: pathOf(pageRefresh.accessTokenKey),
    refreshTokenPath: pathOf(pageRefresh.refreshTokenKey),
    // 没声明过期字段的站（all-in-one）留空，续期时按兜底 TTL 算。
    expiresInPath: pageRefresh.expiresInKey ? pathOf(pageRefresh.expiresInKey) : "",
    missingMessage: pageRefresh.missingMessage,
    failureMessage: pageRefresh.failureMessage
  });
}

export async function applyPageRenewal(payload, deps = {}) {
  const data = payload && typeof payload === "object" ? payload : {};
  const stationId = String(data.stationId || "");
  const token = String(data.accessToken || "").trim();
  const identity = String(data.identity || "").trim();
  const refreshToken = String(data.refreshToken || "").trim();
  if (!stationId || (!token && !identity && !refreshToken)) return null;
  const chromeApi = deps.chrome || globalThis.chrome;
  const readCredential = deps.getCredential || getStationCredential;
  const saveAuth = deps.updateAuth || updateStationAuth;
  const stored = deps.credential || await readCredential(stationId, chromeApi) || {};
  // 已知的旧页面版本不能撤销仓里已经完成的无头轮换。
  if (refreshToken && stored.refreshToken && refreshToken === stored.pageRefreshToken && refreshToken !== stored.refreshToken) return null;
  const changed = (token && token !== stored.token) || (identity && identity !== stored.identity) || (refreshToken && refreshToken !== stored.refreshToken);
  const patch = {
    ...(token ? { token } : {}),
    ...(identity ? { identity } : {}),
    ...(refreshToken ? { refreshToken, pageRefreshToken: refreshToken } : {})
  };
  // 页面交回的字段只是凭据来源，不是后台验证。相同字段不反复抹掉验证结果。
  if (changed) Object.assign(patch, { status: "unknown", lastCheckedAt: null, lastRenewedAt: null, renewFailures: 0 });
  if (token && (token !== stored.token || Number(data.expiresAt) > 0)) patch.expiresAt = Number(data.expiresAt) > 0 ? Number(data.expiresAt) : null;
  const saved = await saveAuth(stationId, patch, chromeApi, stored);
  if (saved === null) return null;
  return { stationId, ...(token ? { expiresAt: saved?.expiresAt ?? null } : { identity }) };
}

const renewalTasks = new Map();

export function renewStationAuth(station, renewal, deps = {}) {
  const key = String(station.id);
  if (renewalTasks.has(key)) return renewalTasks.get(key);
  const task = executeRenewal(station, renewal, deps);
  renewalTasks.set(key, task);
  void task.finally(() => {
    if (renewalTasks.get(key) === task) renewalTasks.delete(key);
  }).catch(() => {});
  return task;
}

async function executeRenewal(station, renewal, deps) {
  const now = Number((deps.now || Date.now)());
  const chromeApi = deps.chrome || globalThis.chrome;
  const request = deps.fetch || globalThis.fetch.bind(globalThis);
  const stored = deps.credential || await (deps.getCredential || getStationCredential)(station.id, chromeApi) || {};
  const saveAuth = deps.updateAuth || updateStationAuth;
  const config = normalizeRenewal(renewal);
  const base = {
    token: String(stored.token || ""), identity: String(stored.identity || ""),
    refreshToken: String(stored.refreshToken || ""),
    expiresAt: Number(stored.expiresAt) > 0 ? Number(stored.expiresAt) : null
  };
  const persist = async result => {
    const failures = Number(stored.renewFailures) || 0;
    const succeeded = result.status === "ok" && !result.skipped;
    const definitive = result.unauthorized || result.definitive;
    const outcome = succeeded
      ? { status: "ok", renewFailures: 0, lastRenewedAt: now }
      : result.skipped ? { status: "unknown", renewFailures: failures }
        : definitive ? { status: "needsLogin", renewFailures: failures + 1 }
          : applyKeepaliveResult({ renewFailures: failures }, false, now);
    const patch = {
      ...outcome, lastCheckedAt: now,
      // 调度器连续失败后停止重试，但网络错误不是登录过期的证据。仅保留预定义分类。
      checkIssue: result.checkIssue || (!definitive && !succeeded && !result.skipped ? '检查失败' : null),
      // 失败保留原始过期时间和可恢复凭据；不把网络失败当作令牌丢失。
      ...(succeeded ? {
        expiresAt: result.expiresAt ?? null,
        ...(result.token ? { token: result.token } : {}),
        ...(result.refreshToken ? { refreshToken: result.refreshToken } : {})
      } : {})
    };
    const saved = await saveAuth(station.id, patch, chromeApi, stored);
    return saved === null ? { status: "unknown", skipped: "superseded" } : { ...result, status: outcome.status };
  };
  if (config.kind === "manual-token") return { ...base, status: base.token ? "ok" : "unknown", skipped: "manual" };
  if (!config.kind) return persist({ status: "needsLogin", definitive: true });
  // 缓存仅代表已有验证仍在有效期内，不制造一次新验证。
  if (!deps.force && stored.status === "ok" && stored.lastCheckedAt && stored.lastRenewedAt && base.token && base.expiresAt - now > RENEW_EARLY_MS && config.kind !== "session-probe") {
    return { ...base, status: "ok", cached: true };
  }
  const ctx = { chromeApi, request: (url, options) => request(url, { ...options, signal: AbortSignal.timeout(30000) }), now };
  let result;
  try {
    if (config.kind === "session-probe") result = await probeSession(station, config, base, ctx);
    else result = await (config.kind === "cookie" ? renewWithCookie(station, config, ctx) : renewWithRefreshToken(station, config, base, ctx));
  } catch (error) {
    // 不记录网络库的任意异常正文（可能含凭据、私有响应）；前两次保留未知并退避。
    result = { status: 'unknown', checkIssue: error instanceof SyntaxError ? '解析失败' : '网络异常' };
  }
  return persist(result);
}
