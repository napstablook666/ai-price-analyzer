import { probeFieldNames, renewalFromProvider } from "./renewal.js";
import { sanitizePreflightUrl } from "./refresh-preflight.js";

const LABELS = Object.freeze({
  "auto-renew": "后台自动续期",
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
    // refresh-token 通过页面交回成对凭据；仅粘 access token 不能验证或建立续期链。
    canSetToken: ["session-probe", "manual-token"].includes(renewalKind),
    reason: kind === "page-session" ? reason : "",
    evidenceNote: typeof request.renewalEvidence === "string" ? request.renewalEvidence : "",
    declarationMissing: kind === "page-session" && !reason
  };
}

// credentials: include 也用于匿名页面的浏览器校验，不单凭它判定需要登录。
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
    for (const [scope, capability] of Object.entries(authCapabilitiesForProvider(provider))) {
      if (capability?.declarationMissing) issues.push({ stationId, scope, reason: "page-session requires an explicit sessionReuse explanation" });
    }
  }
  return issues;
}

export function authCapabilityStatusForStation(station, provider, saved = {}, nextCheckAt = null, scope = null, now = Date.now()) {
  const request = provider?.request || {};
  const capabilities = authCapabilitiesForProvider(provider);
  const authScope = scope || (capabilities.price.kind !== "public" ? "price" : "recharge");
  const capability = capabilities[authScope];
  if (!capability || capability.kind === "public") return null;
  const recharge = request.aux?.find(spec => spec?.purpose === "recharge");
  const renewal = renewalFromProvider({ request: authScope === "price" ? request : { ...request, ...recharge } });
  const fields = probeFieldNames(renewal);
  const hasIdentity = saved.hasIdentity ?? Boolean(saved.identity);
  const hasToken = saved.hasToken ?? Boolean(saved.token);
  const hasRefreshToken = saved.hasRefreshToken ?? Boolean(saved.refreshToken);
  const missingField = fields.has("identity") && !hasIdentity ? "identity" : fields.has("token") && !hasToken ? "token" : capability.renewalKind === "refresh-token" && !hasRefreshToken ? "refreshToken" : null;
  const credentialSaved = capability.renewalKind === "refresh-token" ? hasRefreshToken
    : capability.renewalKind === "manual-token" ? hasToken
      : capability.kind === "probe-only" ? !missingField && fields.size > 0 : false;
  const expiresAt = Number(saved.expiresAt) > 0 ? Number(saved.expiresAt) : null;
  const lastCheckedAt = Number(saved.lastCheckedAt) > 0 ? Number(saved.lastCheckedAt) : null;
  const lastRenewedAt = Number(saved.lastRenewedAt) > 0 ? Number(saved.lastRenewedAt) : null;
  const verified = capability.canCheck && saved.status === "ok" && !missingField && lastCheckedAt && lastRenewedAt && lastCheckedAt >= lastRenewedAt && expiresAt > now;
  const connectionState = saved.status === "needsLogin" && capability.canCheck ? "reconnect"
    : verified ? "verified"
      : capability.kind === "page-session" ? "page"
        : Number(saved.renewFailures) > 0 ? "unknown" : credentialSaved ? "saved" : "unknown";
  return {
    stationId: station.id,
    stationName: station.name || station.id,
    baseUrl: sanitizePreflightUrl(station.baseUrl),
    status: ["ok", "needsLogin", "unknown"].includes(saved.status) ? saved.status : "unknown",
    renewalKind: capability.renewalKind,
    capability: capability.kind,
    capabilityLabel: capability.label,
    evidenceNote: capability.evidenceNote,
    authScope,
    canCheck: capability.canCheck,
    canSetToken: capability.canSetToken,
    sessionReuseReason: capability.reason,
    credentialSaved,
    connectionState,
    missingField,
    tokenField: fields.size === 1 && fields.has("identity") ? "identity" : "token",
    expiresAt,
    lastCheckedAt,
    lastRenewedAt,
    nextCheckAt: Number(nextCheckAt) > 0 ? Math.floor(Number(nextCheckAt)) : null,
    renewFailures: Number(saved.renewFailures) > 0 ? Math.floor(Number(saved.renewFailures)) : 0
  };
}

export function authCapabilityStatusesForStation(station, provider, saved = {}, nextCheckAt = null) {
  return ["price", "recharge"].map(scope => authCapabilityStatusForStation(station, provider, saved, nextCheckAt, scope)).filter(Boolean);
}
