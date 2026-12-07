import { PRICE_FIELD_DEFINITIONS } from "./price-fields.js";
import { AIAPI_PRICE_KEYS } from "./aiapi-contract.js";
import { SITE_PLUGIN_ORDER } from "../shared/plugin-order.js";

const MODEL_PLAZA_RAW_PRICE_KEYS = [
  "per_request_price", "rate_multiplier", "user_rate_multiplier", "image_rate_multiplier", "video_rate_multiplier"
];
export { AIAPI_EFFECTIVE_PRICE_FIELDS, AIAPI_GROUP_PRICE_FIELDS, AIAPI_PRICE_KEYS } from "./aiapi-contract.js";
export const PUBLIC_PRICING_HOSTS = new Set(["nomissapi.com", "yorhamc.com", "token123.cfd", "liuguang.ai", "dddai.dev"]);
export const CHEAP_ROUTER_PRICING_ENDPOINT = "/api/v1/pricing/public?timezone=Asia%2FShanghai";
export const SIDRUNE_MODEL_PLAZA_ENDPOINT = "/api/v1/model-plaza/public";
export const NODEAI_MODEL_PLAZA_ENDPOINT = "/api/v1/model-plaza";
// New API 系的定价接口都是这一个路径。以前每个站各起一个常量名，值一模一样，
// 新增站点还得再起一个；这里统一成 DEFAULT，其余名字留着是给存量插件 import 用的。
export const DEFAULT_PRICING_ENDPOINT = "/api/pricing";
export const KILLAI_PRICING_ENDPOINT = DEFAULT_PRICING_ENDPOINT;
export const TOKENFLUX_PRICING_ENDPOINT = DEFAULT_PRICING_ENDPOINT;
export const CENTOS_PRICING_ENDPOINT = DEFAULT_PRICING_ENDPOINT;
export const MAOLAO_PRICING_ENDPOINT = DEFAULT_PRICING_ENDPOINT;
export const WINDHUB_PRICING_ENDPOINT = DEFAULT_PRICING_ENDPOINT;
export const STELLAISLE_PRICING_ENDPOINT = DEFAULT_PRICING_ENDPOINT;
export const NEWCODEX_PRICING_ENDPOINT = DEFAULT_PRICING_ENDPOINT;
export const ALLROUTER_PRICING_ENDPOINT = DEFAULT_PRICING_ENDPOINT;
// 分组广场：列表给分组表（ratio、状态、模型清单），逐组详情才是每个模型的真实价。
// 列表本身不带价格，所以它是辅助请求；主请求仍是 /api/pricing。
export const STELLAISLE_PLAZA_ENDPOINT = "/api/group-plaza?page_size=100";
export const STELLAISLE_PLAZA_GROUP_ENDPOINT = "/api/group-plaza/groups/{id}";
export const STELLAISLE_CARPOOL_ENDPOINT = "/api/carpool-market?availability=available&page=1&page_size=100&subscription_exact=false";
export const RELAYROUTER_PRICING_ENDPOINT = DEFAULT_PRICING_ENDPOINT;
export const SEVENAI_MODEL_PLAZA_ENDPOINT = "/api/v1/model-plaza?timezone=Asia%2FShanghai";
export const FUCK_EVERYONE_MODEL_PLAZA_ENDPOINT = "/api/v1/model-plaza";
export const KELAODE_MODEL_PLAZA_ENDPOINT = "/api/v1/model-plaza";
// sub2api 面板的模型广场：初元API、元流、Crab-ai 都是这一个路径，响应用 sub2api profile 解析。
export const SUB2API_MODEL_PLAZA_ENDPOINT = "/api/v1/model-plaza";
export const TRUE_SOTA_MODEL_PRICING_ENDPOINT = "/api/v1/model-pricing";
export const NEXA_CHANNEL_CATALOG_ENDPOINT = "/api/v1/channels/catalog?available_only=true&timezone=Asia%2FShanghai";
export const AIAPI_MODEL_CATALOG_ENDPOINT = "/api/me/model-catalog";
export const ALL_IN_ONE_MODELS_ENDPOINT = "/api/tenant/models";
export const AIAPI_MODEL_CATALOG_FORMAT = "aiapi-model-catalog";
export const HEPINGAN_CHANNELS_ENDPOINT = "/api/v1/channels/available";

export const RAW_PRICE_KEYS = new Set([
  "model_ratio", "ratio", "input_ratio", "completion_ratio", "group_ratio",
  ...MODEL_PLAZA_RAW_PRICE_KEYS,
  ...PRICE_FIELD_DEFINITIONS.flatMap(field => field.aliases)
].map(key => key.toLowerCase()));
export const ALL_IN_ONE_PRICE_KEYS = new Set([...RAW_PRICE_KEYS, "cache_read", "cache_creation_price", "cache_creation_1h_price"]);

export function normalizeHostname(value) {
  return String(value || "").toLowerCase().replace(/^www\./, "");
}

export function normalizePath(value) {
  const path = String(value || "/").replace(/\/$/, "");
  return path || "/";
}

function hashPath(value) {
  const hash = String(value || "").replace(/^#/, "").split("?", 1)[0];
  return normalizePath(hash || "/");
}

function stationUrl(station) {
  try { return new URL(String(station?.baseUrl || "")); } catch { return null; }
}

export function stationContext(station) {
  const url = stationUrl(station);
  return { url, hostname: normalizeHostname(url?.hostname), path: normalizePath(url?.pathname), hashPath: hashPath(url?.hash) };
}

const PAGE_SESSION_FAILURE_STATUSES = [401];
const PAGE_SESSION_FAILURE_MESSAGE = "页面会话已失效，请在当前 Chrome 配置文件重新登录后重试";

export function localStoragePageAuth(storageKey, header, missingMessage, scheme = "", sessionFailureStatuses = PAGE_SESSION_FAILURE_STATUSES, refresh = null, storagePaths = null) {
  return {
    source: "localStorage",
    storageKey,
    header,
    ...(scheme ? { scheme } : {}),
    ...(Array.isArray(storagePaths) && storagePaths.length ? { storagePaths } : {}),
    missingMessage,
    sessionFailureStatuses,
    sessionFailureMessage: PAGE_SESSION_FAILURE_MESSAGE,
    ...(refresh ? { refresh } : {})
  };
}

export function cookiePageAuth(sessionFailureStatuses = [401]) {
  return {
    source: "cookie",
    sessionFailureStatuses,
    sessionFailureMessage: PAGE_SESSION_FAILURE_MESSAGE
  };
}
// 站点把登录态只放在 HttpOnly cookie 里、且刷新接口校验 Origin 时用：
// service worker 借 declarativeNetRequest 改写 Origin 与 Cookie 换 access token，全程不开页面。
export function cookieRefreshAuth(options = {}) {
  return {
    cookieName: String(options.cookieName || ""),
    refreshPath: String(options.refreshPath || ""),
    accessTokenPath: options.accessTokenPath || "data.access_token",
    expiresAtPath: options.expiresAtPath || "",
    missingMessage: options.missingMessage || "未找到站点登录 cookie，请先在当前 Chrome 配置文件登录后重试",
    failureMessage: options.failureMessage || PAGE_SESSION_FAILURE_MESSAGE
  };
}

// 站点没有换 token 的接口，只能拿仓里的凭据往一个要登录的地址探一次：
// 200 = 会话还在，401/403 = 要重新登录。探活不换 token，所以只判存亡。
// probeHeaders 里的 {{token}} / {{identity}} 由凭据仓对应字段替换——
// New-API 那类站不带 New-Api-User 头就一律 401，拼不出这个头就会误报 needsLogin。
export function sessionProbeAuth(options = {}) {
  const probeTtlMs = Number(options.probeTtlMs);
  return {
    kind: "session-probe",
    probePath: String(options.probePath || ""),
    probeHeaders: options.probeHeaders && typeof options.probeHeaders === "object" ? { ...options.probeHeaders } : {},
    ...(Number.isFinite(probeTtlMs) && probeTtlMs > 0 ? { probeTtlMs } : {}),
    ...(options.missingMessage ? { missingMessage: String(options.missingMessage) } : {}),
    ...(options.failureMessage ? { failureMessage: String(options.failureMessage) } : {})
  };
}

// 探不了活、也换不了 token 的站：让用户在面板粘一个长效令牌，粘过就当不过期。
export function manualTokenAuth(options = {}) {
  return {
    kind: "manual-token",
    ...(options.missingMessage ? { missingMessage: String(options.missingMessage) } : {}),
    ...(options.failureMessage ? { failureMessage: String(options.failureMessage) } : {})
  };
}

export function requestPolicy(endpoint, options = {}) {
  return {
    endpoint,
    endpointCandidates: options.endpointCandidates || "provider",
    headers: options.headers || {},
    pageHeaders: options.pageHeaders || [],
    credentials: options.credentials || "omit",
    priceKeys: options.priceKeys || RAW_PRICE_KEYS,
    query: options.query || null,
    pageAuth: options.pageAuth || null,
    cookieAuth: options.cookieAuth || null,
    sessionReuse: options.sessionReuse || null,
    // 无头续期声明：没写 cookieAuth 的站（做不了 cookie 换 token）靠它告诉
    // service worker 怎么探活。schema 见 core/renewal.js 的 normalizeRenewal。
    renewal: options.renewal || null,
    preflight: options.preflight || null,
    skipCapture: options.skipCapture === true,
    decodeResponse: typeof options.decodeResponse === "function" ? options.decodeResponse : null,
    // 主报文之外还要取的接口（比如价格在 /api/pricing、分组在另一个市场接口）。
    aux: Array.isArray(options.aux) ? options.aux : []
  };
}
export const RECHARGE_OFFER_AUX_KEY = "rechargeOffer";

export function rechargeOfferAux(options = {}) {
  const endpoint = String(options.endpoint || "").trim();
  const format = options.format;
  const context = options.context || "inherit";
  if (!endpoint) throw new TypeError("rechargeOfferAux requires an endpoint");
  if (!["new-api", "sub2api"].includes(format)) throw new TypeError("rechargeOfferAux format must be new-api or sub2api");
  if (!["inherit", "page"].includes(context)) throw new TypeError("rechargeOfferAux context must be inherit or page");
  const credentials = options.credentials;
  if (credentials !== undefined && !["omit", "same-origin", "include"].includes(credentials)) throw new TypeError("rechargeOfferAux credentials is invalid");
  return {
    key: RECHARGE_OFFER_AUX_KEY,
    purpose: "recharge",
    endpoint,
    format,
    method: "GET",
    body: undefined,
    context,
    ...(credentials ? { credentials } : {}),
    ...(options.pageAuth ? { pageAuth: options.pageAuth } : {}),
    ...(options.sessionReuse ? { sessionReuse: String(options.sessionReuse) } : {}),
    ...(Array.isArray(options.pageHeaders) ? { pageHeaders: options.pageHeaders.filter(value => typeof value === "string") } : {})
  };
}

function publicPricingEndpoint(hostname) {
  if (hostname === "soleapi.com") return "/api/public/models";
  return hostname === "liuguang.ai" ? "/api/models" : "/api/pricing";
}

export function preparePublicPricing(stationInput, { url, hostname }) {
  return {
    ...stationInput,
    baseUrl: url.origin,
    auth: { type: "none" },
    mode: "direct",
    adapter: {
      ...(stationInput.adapter || {}),
      kind: "public-pricing",
      endpoint: publicPricingEndpoint(hostname),
      method: "GET",
      responseFormat: "auto"
    }
  };
}

export function publicPricingProvider(id, hostname, preset = null, rationale = "通过公开价格 API 直连采集") {
  return {
    id,
    host: hostname,
    matches: ({ hostname: current }) => current === hostname,
    prepare: preparePublicPricing,
    mode: "direct",
    authType: "none",
    rationale,
    preset,
    request: requestPolicy(({ hostname: current }) => publicPricingEndpoint(current), { credentials: "omit" })
  };
}

const PROVIDER_ORDER = SITE_PLUGIN_ORDER;
// Keep the exported binding stable: collectors and request strategies read it lazily.
export const PROVIDER_REGISTRY = [];

export function registerSiteProvider(provider) {
  if (!provider?.id || typeof provider.matches !== "function") throw new Error("站点插件缺少有效的 id 或 matches");
  const index = PROVIDER_REGISTRY.findIndex(item => item.id === provider.id);
  if (index >= 0) PROVIDER_REGISTRY[index] = provider;
  else PROVIDER_REGISTRY.push(provider);
  PROVIDER_REGISTRY.sort((left, right) => {
    const leftOrder = PROVIDER_ORDER.indexOf(left.id);
    const rightOrder = PROVIDER_ORDER.indexOf(right.id);
    return (leftOrder < 0 ? PROVIDER_ORDER.length : leftOrder) - (rightOrder < 0 ? PROVIDER_ORDER.length : rightOrder);
  });
  return provider;
}

export function unregisterSiteProvider(id) {
  const index = PROVIDER_REGISTRY.findIndex(item => item.id === id);
  if (index >= 0) PROVIDER_REGISTRY.splice(index, 1);
}

export function retainSiteProviders(providerIds) {
  const retained = providerIds instanceof Set ? providerIds : new Set(providerIds);
  PROVIDER_REGISTRY.splice(0, PROVIDER_REGISTRY.length, ...PROVIDER_REGISTRY.filter(provider => retained.has(provider.id)));
}

export function resetProviderRegistry() {
  PROVIDER_REGISTRY.splice(0, PROVIDER_REGISTRY.length);
}

export function providerForStation(station = {}, { forPrepare = false } = {}) {
  const context = stationContext(station);
  if (!context.url) return null;
  // 精确匹配优先：一个域名能挂多个插件（模型广场和拼车市场就是这种），
  // 只有路径全都对不上时才走插件的 prepareMatches 兜底，免得 A 插件的 prepare 改掉 B 插件的站点。
  const exact = PROVIDER_REGISTRY.find(provider => provider.matches(context, station));
  if (exact || !forPrepare) return exact || null;
  return PROVIDER_REGISTRY.find(provider => provider.prepareMatches && provider.prepareMatches(context, station)) || null;
}

// 插件自带的模型拼写适配：站点把 glm-5.3 写成别的样子时，由插件自己声明映射。
export function modelAliasesForStation(station = {}) {
  const provider = providerForStation(station);
  const aliases = provider?.modelAliases;
  return Array.isArray(aliases) ? aliases : [];
}

export function modelAliasesForStations(stations = []) {
  const result = {};
  for (const station of stations) {
    const aliases = modelAliasesForStation(station);
    if (aliases.length) result[station.id] = aliases;
  }
  return result;
}

export function providerById(id) {
  return PROVIDER_REGISTRY.find(provider => provider.id === id) || null;
}

export function prepareStationInput(stationInput = {}) {
  // 站点记着插件 id 就以它为准：同域名的另一个插件可能先把路径认走。
  const provider = providerById(stationInput.pluginId) || providerForStation(stationInput, { forPrepare: true });
  const prepared = provider?.prepare ? provider.prepare(stationInput, stationContext(stationInput)) : stationInput;
  const priceCurrency = provider?.preservePriceCurrency && prepared.priceCurrency ? prepared.priceCurrency : "CREDITS";
  return {
    ...prepared,
    ...providerRecharge(provider, prepared),
    priceCurrency,
    priceCurrencyVerified: true,
    rechargeRateVerified: provider?.preserveRechargeRateVerification ? prepared.rechargeRateVerified !== false : true
  };
}

// 插件声明了汇率溢价，元价就由插件口径决定（实时汇率 × 溢价）。站点里存着的是上一次算出来的
// rechargeRate 常数，汇率一变它就跟基准价脱钩，所以只在站点自己没填溢价时用插件的值盖掉，
// 顺便丢掉那条过时的推导常数。用户手填过 rechargePremium 的，一切照旧。
function providerRecharge(provider, station) {
  const declared = typeof provider?.preset === "function" ? provider.preset(station) : provider?.preset;
  const premium = Number(declared?.rechargePremium);
  if (!Number.isFinite(premium) || premium <= 0) return {};
  if (Number(station.rechargePremium) > 0) return {};
  const rechargeRmb = Number(declared.rechargeRmb);
  const rechargeCredits = Number(declared.rechargeCredits);
  return {
    rechargeCurrency: declared.rechargeCurrency,
    rechargeRmb,
    rechargeCredits,
    rechargePremium: premium,
    rechargeRate: rechargeCredits > 0 && rechargeRmb > 0 ? rechargeRmb / rechargeCredits : 1
  };
}
