// 站点插件工厂：把「3 个价格基座 + 不同数字」的复制粘贴收成一次调用。
//
// 以前每个 plugin.js 都把同一份 adapter 字面量写两遍（preset 里一遍、prepare 里
// 再遍历一遍），改一个字段要动 104 个文件，还会出现两处不一致。现在 adapter、
// host 列表、路径匹配、prepare 都由这里派生，端点与说明从 preset.json 读。
import { requestPolicy } from "./provider-registry.js";

const DEFAULT_PATHS = ["/"];

// hosts 允许传字符串或数组；manifest 里的小写域名与站点自报的写法可能不同，
// 统一按小写比较，避免 www 大小写导致的匹配漏掉。
function normalizeHosts(hosts, presetId) {
  const list = (Array.isArray(hosts) ? hosts : [hosts]).map(host => String(host || "").trim().toLowerCase()).filter(Boolean);
  if (!list.length) throw new Error(`站点插件 ${presetId || "(无 id)"} 缺少 hosts：defineSitePlugin 需要 manifest 里的域名`);
  return list;
}

// baseUrl 的域名取「插件声明的那个」：用户从 www 进来、站点声明的是裸域时，
// 落到 www 上的 baseUrl 会和声明不符，采回来的报价也会被当成另一个站点。
function originOf(url, hostList) {
  if (!url) return "";
  const protocol = url.protocol || "https:";
  const hostname = String(url.hostname || "").toLowerCase();
  const declared = hostList.includes(hostname)
    ? hostname
    : hostList.find(item => item === hostname.replace(/^www\./, "")) || hostList.find(item => item === `www.${hostname}`) || hostname;
  return `${protocol}//${declared}`;
}

export function defineSitePlugin({
  preset,
  hosts,
  paths = DEFAULT_PATHS,
  baseUrlPath = paths[0] || "/",
  adapter,
  endpoint,
  credentials = "omit",
  requestOptions,
  matchAnyPath = false,
  rationale = "",
  extras = {}
} = {}) {
  if (!preset || typeof preset !== "object") throw new Error("defineSitePlugin 需要 preset");
  if (!preset.id) throw new Error("defineSitePlugin 的 preset 缺少 id");
  if (!adapter || typeof adapter !== "object") throw new Error(`站点插件 ${preset.id} 缺少 adapter`);
  if (!adapter.responseFormat) throw new Error(`站点插件 ${preset.id} 的 adapter 缺少 responseFormat`);

  const hostList = normalizeHosts(hosts, preset.id);
  const pathList = (Array.isArray(paths) && paths.length ? paths : DEFAULT_PATHS).map(String);
  const merged = { ...preset, adapter };
  const mode = merged.mode || "direct";
  const auth = merged.auth || { type: "none" };
  const resolveEndpoint = () => (typeof endpoint === "function" ? endpoint() : endpoint ?? adapter.endpoint);
  // requestOptions 只透传身份、续期、报文字段这类策略，端点与凭证由上面两个参数固定。
  if (requestOptions && typeof requestOptions !== "object") throw new Error(`站点插件 ${preset.id} 的 requestOptions 必须是对象`);
  if (requestOptions?.endpoint !== undefined || requestOptions?.credentials !== undefined) {
    throw new Error(`站点插件 ${preset.id} 的 requestOptions 不许带 endpoint / credentials，用独立参数`);
  }

  return {
    id: merged.id,
    host: hostList[0],
    ...extras,
    preset: merged,
    matches: ({ hostname = "", path = "" } = {}) => hostList.includes(String(hostname).toLowerCase()) && pathList.includes(path),
    ...(matchAnyPath ? { prepareMatches: ({ hostname = "" } = {}) => hostList.includes(String(hostname).toLowerCase()) } : {}),
    // prepare 只补站点相关字段，其余交给调用方传入的 stationInput。
    prepare: (stationInput = {}, context = {}) => ({
      ...stationInput,
      baseUrl: `${originOf(context.url, hostList)}${baseUrlPath}`,
      mode,
      auth,
      adapter: { ...(stationInput.adapter || {}), ...adapter }
    }),
    mode,
    responseFormat: adapter.responseFormat,
    authType: auth.type || "none",
    rationale,
    request: requestPolicy(resolveEndpoint, { ...(requestOptions || {}), credentials })
  };
}
