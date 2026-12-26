import { escapeHtml } from "./ui.js";

export function authStatusLabel(row) {
  if (row.login) return row.login.label;
  if (row.capability === "page-session") return "采集时复用";
  if (row.capability === "manual-token") return row.credentialSaved ? "令牌已保存" : "待保存令牌";
  if (row.connectionState === "reconnect") return "需要重新连接";
  if (row.missingField === "identity") return "缺 uid，先打开该站采集一次";
  if (row.missingField === "refreshToken") return "等待首次连接";
  if (row.connectionState === "verified") return "已验证";
  if (row.renewFailures > 0) return `暂时不可达（已失败 ${row.renewFailures} 次）`;
  if (row.credentialSaved) return "凭据已保存，待验证";
  return row.lastCheckedAt ? "状态未知" : "尚未检查";
}

export function authStatusSummary(rows) {
  if (rows.some(row => row.login)) {
    const labels = new Map();
    for (const row of rows) {
      const label = authStatusLabel(row);
      labels.set(label, (labels.get(label) || 0) + 1);
    }
    return [...labels].map(([label, count]) => `${count} 项${label}`).join(' · ');
  }
  const counts = { verified: 0, saved: 0, reconnect: 0, unknown: 0, page: 0, manual: 0 };
  for (const row of rows) {
    const key = row.capability === "manual-token" ? "manual" : row.connectionState;
    counts[key in counts ? key : "unknown"]++;
  }
  return [["verified", "已验证"], ["saved", "凭据待验证"], ["reconnect", "需重新连接"], ["unknown", "状态未知"], ["page", "采集时复用"], ["manual", "手动令牌"]]
    .filter(([key]) => counts[key]).map(([key, label]) => `${counts[key]} 项${label}`).join(" · ");
}

function relativeTime(value) {
  if (!Number(value)) return "—";
  const diff = Date.now() - Number(value);
  const abs = Math.abs(diff);
  if (abs < 60_000) return diff >= 0 ? "刚刚" : "1 分钟内";
  const [unit, size] = abs < 3_600_000 ? ["分钟", 60_000] : abs < 86_400_000 ? ["小时", 3_600_000] : ["天", 86_400_000];
  return `${Math.max(1, Math.floor(abs / size))} ${unit}${diff >= 0 ? "前" : "后"}`;
}

function capabilityNote(row) {
  if (row.capability === "manual-token") return "无后台检查；保存令牌不代表验证成功。失效后需重新保存。";
  if (row.capability === "page-session") return `仅在采集时复用页面登录态，无后台检查。${row.sessionReuseReason || ''}`;
  if (row.authScope === 'recharge' && !row.canCheck) return '充值方案在单站采集时复查；报价连接状态不代表充值权限。';
  if (row.capability === "probe-only") return "只检查当前会话，不会换出新令牌；会话失效后需打开站点重新登录。";
  return "后台按插件声明尝试续期；首次连接或刷新凭据失效时仍需打开站点登录。";
}

function tokenForm(row) {
  if (!row.canSetToken) return "";
  const label = row.tokenField === "identity" ? "uid" : "令牌";
  const action = row.credentialSaved ? `更新${label}` : `保存${label}`;
  const placeholder = row.tokenField === "identity" ? "New-Api-User 的 uid" : "粘贴会话令牌";
  return `<details class="auth-token-details"><summary>${action}</summary><form class="auth-token-form" data-auth-token-form="${escapeHtml(row.stationId)}"><input type="password" name="token" autocomplete="off" spellcheck="false" placeholder="${placeholder}" aria-label="${escapeHtml(row.stationName)} ${label}"><button type="submit" class="button button-quiet button-small">保存</button></form></details>`;
}

// 两个入口使用同一套派生状态和动作，不让设置页与比价页给出相反结论。
export function authConnectionMarkup(row) {
  const reconnect = row.login ? row.login.key === 'login' : row.connectionState === 'reconnect';
  const scopeLabel = row.authScope === "recharge" ? "充值方案" : "模型价格";
  const openLabel = row.login?.key === 'verified' ? '打开站点' : reconnect ? '打开站点重新登录' : row.missingField === 'identity' ? '打开站点采集一次' : '去登录';
  const openButton = row.baseUrl ? `<button type="button" class="button button-quiet button-small" data-login-station="${escapeHtml(row.stationId)}" data-login-scope="${row.authScope === 'recharge' ? 'recharge' : 'price'}" data-auth-open="${escapeHtml(row.baseUrl)}" aria-label="${escapeHtml(row.stationName)} · ${openLabel}">${openLabel}</button>` : "";
  const checkButton = row.canCheck ? `<button type="button" class="button button-quiet button-small" data-auth-renew="${escapeHtml(row.stationId)}" aria-label="检查 ${escapeHtml(row.stationName)} 的${scopeLabel}连接">立即检查</button>` : "";
  const credentialLabel = row.capability === "page-session" || row.renewalKind === "cookie" ? "由浏览器管理" : row.credentialSaved ? "已保存" : "尚未保存";
  const fact = (label, value) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`;
  const facts = fact("凭据", credentialLabel)
    + (row.canCheck ? fact("认证检查", relativeTime(row.lastCheckedAt)) + fact(row.renewFailures > 0 ? "下次重试" : "下次检查", row.nextCheckAt ? relativeTime(row.nextCheckAt) : "未排期") : "")
    + fact("最近采集成功", row.lastCollectionSuccessAt ? relativeTime(row.lastCollectionSuccessAt) : "暂无记录");
  return `<div class="auth-status-main"><span class="auth-status-site">${escapeHtml(row.stationName)}</span><span class="auth-status-scope">${scopeLabel}</span><span class="auth-status-label">${escapeHtml(authStatusLabel(row))}</span></div>
    <p class="auth-capability"><span class="auth-status-kind">${escapeHtml(row.capabilityLabel)}</span> · ${escapeHtml(capabilityNote(row))}</p>
    ${row.evidenceNote ? `<p class="auth-evidence">${escapeHtml(row.evidenceNote)}</p>` : ""}
    <dl class="auth-status-facts">${facts}</dl>
    <div class="auth-status-actions">${reconnect || row.missingField ? openButton + checkButton : checkButton + openButton}${tokenForm(row)}</div>`;
}
