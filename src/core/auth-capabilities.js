import { probeFieldNames, renewalFromProvider } from "./renewal.js";

const LABELS = Object.freeze({
  "auto-renew": "自动续期",
  "probe-only": "仅检查会话",
  "page-session": "复用页面登录态",
  "manual-token": "手动令牌",
  public: "公开读取"
});

function capabilityForRequest(request) {
  const renewal = renewalFromProvider({ request });
  const renewalKind = renewal?.kind || "";
  const reason = typeof request.sessionReuse === "string" ? request.sessionReuse.trim() : "";
  let kind = "public";
  if (["cookie", "refresh-token"].includes(renewalKind)) kind = "auto-renew";
  else if (renewalKind === "session-probe") kind = "probe-only";
  else if (renewalKind === "manual-token") kind = "manual-token";
  else if (request.pageAuth || reason) kind = "page-session";
  return {
    kind,
    label: LABELS[kind],
    renewalKind: renewalKind || (kind === "page-session" ? "page" : ""),
    canCheck: kind === "auto-renew" || kind === "probe-only",
    canSetToken: ["refresh-token", "session-probe", "manual-token"].includes(renewalKind),
    reason: kind === "page-session" ? reason : "",
    declarationMissing: kind === "page-session" && !reason
  };
}

// credentials: include 也用于匿名页面的浏览器校验，不单凭它判定需要登录。
// 充值辅助项继承主请求的认证声明，仍与公开价格的能力分别报告。
export function authCapabilitiesForProvider(provider) {
  const request = provider?.request || {};
  const recharge = request.aux?.find(spec => spec?.purpose === "recharge");
  return {
    price: capabilityForRequest(request),
    recharge: recharge ? capabilityForRequest({ ...request, ...recharge }) : null
  };
}


export function authCapabilityDeclarationIssues(providers = []) {
  const issues = [];
  for (const item of providers) {
    const provider = item?.sitePlugin || item?.load?.().sitePlugin || item;
    const stationId = String(item?.id || provider?.id || "unknown");
    const capabilities = authCapabilitiesForProvider(provider);
    for (const [scope, capability] of Object.entries(capabilities)) {
      if (capability?.declarationMissing) issues.push({ stationId, scope, reason: "page-session requires an explicit sessionReuse explanation" });
    }
  }
  return issues;
}

export function authCapabilityStatusForStation(station, provider, saved = {}, nextCheckAt = null) {
  const request = provider?.request || {};
  const capabilities = authCapabilitiesForProvider(provider);
  const usePriceAuth = capabilities.price.kind !== "public";
  const capability = usePriceAuth ? capabilities.price : capabilities.recharge;
  if (!capability || capability.kind === "public") return null;
  const recharge = request.aux?.find(spec => spec?.purpose === "recharge");
  const capabilityRequest = usePriceAuth ? request : { ...request, ...recharge };
  const renewal = renewalFromProvider({ request: capabilityRequest });
  const fields = probeFieldNames(renewal);
  const missingField = fields.has("identity") && !String(saved?.identity || "").trim()
    ? "identity"
    : fields.has("token") && !String(saved?.token || "").trim() ? "token" : null;
  const renewalKind = capability.renewalKind;
  return {
    stationId: station.id,
    stationName: station.name || station.id,
    baseUrl: String(station.baseUrl || ""),
    status: String(saved.status || "unknown"),
    renewalKind,
    capability: capability.kind,
    capabilityLabel: capability.label,
    authScope: usePriceAuth ? "price" : "recharge",
    canCheck: capability.canCheck,
    canSetToken: capability.canSetToken,
    sessionReuseReason: capability.reason,
    missingField,
    expiresAt: Number(saved.expiresAt) > 0 ? Number(saved.expiresAt) : null,
    lastCheckedAt: Number(saved.lastCheckedAt) > 0 ? Number(saved.lastCheckedAt) : null,
    lastRenewedAt: Number(saved.lastRenewedAt) > 0 ? Number(saved.lastRenewedAt) : null,
    nextCheckAt: Number(nextCheckAt) > 0 ? Math.floor(Number(nextCheckAt)) : null,
    renewFailures: Number(saved.renewFailures) > 0 ? Math.floor(Number(saved.renewFailures)) : 0
  };
}
