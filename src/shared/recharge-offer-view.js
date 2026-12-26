const UNKNOWN = "未说明";

function text(value) {
  return value === null || value === undefined || value === "" ? UNKNOWN : String(value);
}

function escape(value) {
  return text(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[character]));
}

function number(value) {
  return value === null || value === undefined || value === "" || !Number.isFinite(Number(value))
    ? UNKNOWN
    : String(value);
}

function boolean(value) {
  return value === true ? "是" : value === false ? "否" : UNKNOWN;
}

function date(value) {
  const timestamp = Number(value);
  return Number.isFinite(timestamp) && timestamp > 0
    ? new Date(timestamp).toLocaleString("zh-CN", { hour12: false })
    : UNKNOWN;
}

function safeEndpoint(value) {
  try {
    const url = new URL(String(value));
    if (!["http:", "https:"].includes(url.protocol) || url.username || url["pass" + "word"]) return null;
    return url.href;
  } catch {
    return null;
  }
}

function amountLabel(amount) {
  if (!amount || typeof amount !== "object") return UNKNOWN;
  const currency = amount.currency ? ` ${amount.currency}` : "";
  const credits = amount.credits === null || amount.credits === undefined
    ? UNKNOWN
    : `${number(amount.credits)}${amount.creditUnit ? ` ${amount.creditUnit}` : ""}`;
  return `${number(amount.amount)}${currency} → ${credits}`;
}

function bonusLabel(tier) {
  if (!tier || typeof tier !== "object") return UNKNOWN;
  const face = number(tier.amount);
  if (tier.bonusAmount !== null && tier.bonusAmount !== undefined) {
    return `${face} → 赠送 ${number(tier.bonusAmount)}${tier.currency ? ` ${tier.currency}` : ""}`;
  }
  if (tier.bonusRate !== null && tier.bonusRate !== undefined) {
    return `${face} → 赠送 ${(Number(tier.bonusRate) * 100).toFixed(2).replace(/\.00$/, "")}%`;
  }
  return `${face} → ${UNKNOWN}`;
}

function detailList(items) {
  return `<ul class="recharge-offer-list">${items.map(([label, value]) => `<li><span>${escape(label)}</span><strong>${value}</strong></li>`).join("")}</ul>`;
}

function statusLabel(offer) {
  if (offer?.issue?.endsWith('-403')) return '权限不足，充值方案未更新';
  if (offer?.issue?.endsWith('-429')) return '请求限流，充值方案未更新';
  return ({ ok: "已采集，待核验", needsLogin: "需要登录，充值方案未更新", failed: "充值采集失败，保留旧记录", stale: "旧记录，待重新采集", unsupported: "接口暂不支持" })[offer?.status] || "尚未采集";
}

function offerMarkup(offer, kind) {
  if (!offer || typeof offer !== "object") {
    return `<p class="recharge-offer-empty">还没有充值方案记录。打开站点并正常采集后，这里会显示充值接口返回的待核验信息。</p>`;
  }
  const attempt = kind?.lastAttempt || offer;
  const success = kind?.lastSuccess || (offer.status === "ok" ? offer : null);
  const displayOffer = offer.status === "ok" ? offer : success || offer;
  const amounts = Array.isArray(displayOffer.amounts) && displayOffer.amounts.length
    ? displayOffer.amounts.map(amountLabel).join("；")
    : UNKNOWN;
  const bonuses = Array.isArray(displayOffer.bonusTiers) && displayOffer.bonusTiers.length
    ? displayOffer.bonusTiers.map(bonusLabel).join("；")
    : UNKNOWN;
  const channels = Array.isArray(displayOffer.channels) && displayOffer.channels.length
    ? displayOffer.channels.map(channel => `${channel.name || channel.type}（${channel.currency ? `${channel.currency}，` : ""}最低 ${number(channel.minAmount)}，最高 ${number(channel.maxAmount)}，启用 ${boolean(channel.enabled)}，手续费 ${channel.feeRate === null || channel.feeRate === undefined ? UNKNOWN : `${Number(channel.feeRate) * 100}%`}）`).join("；")
    : UNKNOWN;
  const conditions = displayOffer.conditions || {};
  const source = safeEndpoint(displayOffer.source?.endpoint);
  const sourceValue = source
    ? `<a href="${escape(source)}" target="_blank" rel="noopener noreferrer">${escape(source)}</a>`
    : UNKNOWN;
  const issue = offer.issue ? `<p class="recharge-offer-issue">${escape(offer.issue)}</p>` : "";
  const retained = success && attempt?.status !== "ok"
    ? `<p class="recharge-offer-retained">上次成功方案：${escape(date(success.collectedAt || success.checkedAt))}。本次未更新充值方案，不影响模型价格采集。</p>`
    : "";
  return `<p class="recharge-offer-status" data-status="${escape(offer.status)}">${escape(statusLabel(offer))} · ${escape(offer.verification || "unverified")}</p>${issue}${retained}${detailList([
    ["充值金额 → 到账额度", escape(amounts)],
    ["赠送", escape(bonuses)],
    ["支付渠道", escape(channels)],
    ["最低充值", number(conditions.minAmount)],
    ["最高充值", number(conditions.maxAmount)],
    ["提示", escape(conditions.notice)],
    ["赠送方式", escape(conditions.bonusMode)],
    ["计费周期", escape(conditions.billingPeriod)],
    ["是否周期性", boolean(conditions.recurring)],
    ["来源", sourceValue],
    ["本次尝试", escape(date(attempt?.checkedAt))],
    ["采集成功", escape(date(success?.collectedAt || success?.checkedAt))]
  ])}`;
}

export function renderRechargeOfferEvidenceHtml(evidence) {
  const kind = evidence && typeof evidence === "object" && ("lastAttempt" in evidence || "lastSuccess" in evidence)
    ? evidence
    : { lastAttempt: evidence, lastSuccess: evidence?.status === "ok" ? evidence : null };
  return offerMarkup(kind.lastAttempt || kind.lastSuccess, kind);
}

export function renderRechargeOfferEvidence(container, evidence) {
  if (!container) return;
  container.innerHTML = renderRechargeOfferEvidenceHtml(evidence);
}
