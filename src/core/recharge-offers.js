// 充值配置只作待核验展示；计价继续使用既有的核实证据。
const MAX_ITEMS = 100;
const CHANNEL_BY_TYPE = {
  alipay: "alipay", wxpay: "wechat", wechat: "wechat", stripe: "stripe",
  antom: "card", antom_card: "card", antom_wechat: "wechat",
  antom_applepay: "other", antom_googlepay: "other", sunrate: "card",
  ccpayment: "crypto", stablepay: "crypto"
};

export function channelFor(value) {
  return CHANNEL_BY_TYPE[String(value || "").trim().toLowerCase()] || "other";
}

// 开发脚本的既有输出契约；扩展的完整字段由下面的 mapper 单独生成。
export function readNewApiTopupInfo(json) {
  const data = json?.data;
  if (!data || typeof data !== "object") return null;
  const channels = [];
  for (const method of Array.isArray(data.pay_methods) ? data.pay_methods : []) {
    const type = String(method?.type || "").trim();
    if (!type) continue;
    const feeRate = Number(method?.fee_rate);
    const minAmount = Number(method?.min_topup);
    channels.push({
      channel: channelFor(type), type, name: String(method?.name || type),
      ...(Number.isFinite(feeRate) && feeRate > 0 ? { feeRate: feeRate / 100 } : {}),
      ...(Number.isFinite(minAmount) && minAmount > 0 ? { minAmount } : {})
    });
  }
  const bonusTiers = [];
  const bonus = data.amount_bonus && typeof data.amount_bonus === "object" ? data.amount_bonus : {};
  for (const [amount, bonusAmount] of Object.entries(bonus)) {
    const faceAmount = Number(amount);
    const value = Number(bonusAmount);
    if (!Number.isFinite(faceAmount) || faceAmount <= 0 || !Number.isFinite(value)) continue;
    bonusTiers.push({ amount: faceAmount, bonus: value });
  }
  return {
    backend: "new-api", channels,
    bonusTiers: bonusTiers.sort((left, right) => left.amount - right.amount),
    minAmount: Number(data.min_topup) || null,
    notice: String(data.recharge_notice || "").trim().slice(0, 200) || null
  };
}

export function readSub2Checkout(json) {
  const data = json?.data;
  if (!data || typeof data !== "object") return null;
  const channels = [];
  const methods = data.methods && typeof data.methods === "object" ? data.methods : {};
  for (const [type, method] of Object.entries(methods)) {
    const feeRate = Number(method?.fee_rate);
    const minAmount = Number(method?.single_min);
    channels.push({
      channel: channelFor(type), type, name: String(method?.label || method?.name || type),
      currency: String(method?.currency || "").toUpperCase() || null,
      ...(Number.isFinite(feeRate) && feeRate > 0 ? { feeRate: feeRate / 100 } : {}),
      ...(Number.isFinite(minAmount) && minAmount > 0 ? { minAmount } : {})
    });
  }
  const bonusTiers = [];
  const tiers = Array.isArray(data.recharge_bonus_tiers) ? data.recharge_bonus_tiers : [];
  for (const entry of tiers) {
    for (const [amount, rate] of Object.entries(entry && typeof entry === "object" ? entry : {})) {
      const faceAmount = Number(amount);
      const value = Number(rate);
      if (!Number.isFinite(faceAmount) || faceAmount <= 0 || !Number.isFinite(value)) continue;
      bonusTiers.push({ amount: faceAmount, bonusRate: value });
    }
  }
  return {
    backend: "sub2api", channels,
    bonusTiers: bonusTiers.sort((left, right) => left.amount - right.amount),
    minAmount: Number(data.global_min) || null,
    helpText: String(data.help_text || "").trim().slice(0, 200) || null
  };
}

function numeric(value) {
  if (value === null || value === undefined || typeof value === "boolean" || typeof value === "object" || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function text(value, limit = 200) {
  return typeof value === "string" ? value.trim().slice(0, limit) || null : null;
}

function currency(value) {
  const code = text(value, 3)?.toUpperCase();
  return code && /^[A-Z]{3}$/.test(code) ? code : null;
}

function boolean(value) {
  return typeof value === "boolean" ? value : null;
}

function endpointWithoutCredentials(endpoint) {
  try {
    const url = new URL(endpoint);
    return `${url.origin}${url.pathname}`;
  } catch {
    return String(endpoint || "").split(/[?#]/, 1)[0].slice(0, 240);
  }
}

export function createRechargeOffer(spec, endpoint, status, issue = null, checkedAt = Date.now()) {
  return {
    schemaVersion: 1, status, checkedAt, collectedAt: status === "ok" ? checkedAt : null,
    source: { endpoint: endpointWithoutCredentials(endpoint), format: spec.format },
    verification: "unverified", amounts: [], bonusTiers: [], channels: [],
    conditions: { minAmount: null, maxAmount: null, notice: null, bonusMode: null, billingPeriod: null, recurring: null },
    issue
  };
}

export function parseRechargeOffer(body, spec, endpoint, checkedAt = Date.now()) {
  if (body?.success === false || (body?.code !== undefined && ![0, 200, "0", "200"].includes(body.code))) {
    const needsLogin = [401, 403, "401", "403"].includes(body?.code)
      || /登录|登入|会话|unauthenticated|unauthorized|sign.?in|log.?in/i.test(String(body?.message || body?.msg || ""));
    const code = Number(body?.code);
    const issue = code === 403 || code === 429 ? `http-${code}` : needsLogin ? 'auth-required' : 'business-error';
    return createRechargeOffer(spec, endpoint, needsLogin ? 'needsLogin' : 'failed', issue, checkedAt);
  }
  if (typeof body === "string") {
    const needsLogin = /登录|登入|sign.?in|log.?in/i.test(body)
      || (/<html|<!doctype/i.test(body) && /登录|登入|sign.?in|log.?in/i.test(body));
    return createRechargeOffer(spec, endpoint, needsLogin ? "needsLogin" : "unsupported", needsLogin ? "auth-required" : "response-format", checkedAt);
  }
  const data = body?.data;
  const newApi = spec.format === "new-api";
  const knownKeys = newApi
    ? ["pay_methods", "amount_options", "amount_bonus", "min_topup", "enable_online_topup"]
    : ["methods", "recharge_bonus_tiers", "global_min", "recharge_fee_rate"];
  if (!data || typeof data !== "object" || Array.isArray(data) || !["new-api", "sub2api"].includes(spec.format) || !knownKeys.some(key => Object.hasOwn(data, key))) {
    return createRechargeOffer(spec, endpoint, "unsupported", "response-format", checkedAt);
  }
  const offer = createRechargeOffer(spec, endpoint, "ok", null, checkedAt);
  const amountCurrency = currency(spec.currency);
  const creditUnit = text(spec.creditUnit, 40);
  if (newApi && Array.isArray(data.amount_options)) {
    offer.amounts = data.amount_options.slice(0, MAX_ITEMS).map(numeric)
      .filter(amount => amount !== null && amount > 0)
      .map(amount => ({ amount, currency: amountCurrency, credits: null, creditUnit }));
  }
  const bonusEntries = newApi
    ? Object.entries(data.amount_bonus && typeof data.amount_bonus === "object" && !Array.isArray(data.amount_bonus) ? data.amount_bonus : {}).slice(0, MAX_ITEMS)
    : (Array.isArray(data.recharge_bonus_tiers) ? data.recharge_bonus_tiers : []).slice(0, MAX_ITEMS)
      .flatMap(entry => entry && typeof entry === "object" && !Array.isArray(entry) ? Object.entries(entry).slice(0, MAX_ITEMS) : []).slice(0, MAX_ITEMS);
  offer.bonusTiers = bonusEntries.map(([amount, bonus]) => ({
    amount: numeric(amount), bonusAmount: newApi ? numeric(bonus) : null,
    bonusRate: newApi ? null : numeric(bonus), currency: amountCurrency, creditUnit
  })).filter(tier => tier.amount !== null && tier.amount > 0 && (tier.bonusAmount !== null || tier.bonusRate !== null))
    .sort((a, b) => a.amount - b.amount);
  const methods = newApi
    ? (Array.isArray(data.pay_methods) ? data.pay_methods : []).slice(0, MAX_ITEMS).map(method => [method?.type, method])
    : Object.entries(data.methods && typeof data.methods === "object" && !Array.isArray(data.methods) ? data.methods : {}).slice(0, MAX_ITEMS);
  offer.channels = methods.filter(([type, method]) => text(type, 40) && method && typeof method === "object" && !Array.isArray(method)).map(([type, method]) => {
    const fee = numeric(method.fee_rate);
    return {
      type: text(type, 40), name: text(method.label || method.name || type, 120),
      currency: currency(method.currency) || amountCurrency,
      feeRate: fee === null ? null : fee / 100,
      minAmount: numeric(newApi ? method.min_topup : method.single_min),
      maxAmount: numeric(newApi ? null : method.single_max),
      enabled: boolean(method.enabled) ?? (newApi && data.enable_online_topup === false ? false : null)
    };
  });
  offer.conditions = {
    minAmount: numeric(newApi ? data.min_topup : data.global_min),
    maxAmount: numeric(newApi ? null : data.global_max),
    notice: text(newApi ? data.recharge_notice : data.help_text, 400),
    bonusMode: offer.bonusTiers.length ? (newApi ? "amount" : "rate") : null,
    billingPeriod: null, recurring: null
  };
  return offer;
}
