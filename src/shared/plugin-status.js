// Only an explicit check of this scope may assert a live login. Public data is not proof.
export function connectionInfo(row, attempt, now = Date.now()) {
  const price = row.authScope !== 'recharge';
  const currentCheck = price && row.canCheck && Number(row.lastCheckedAt) >= (attempt?.checkedAt || attempt?.collectedAt || 0);
  const login = () => ({ key: 'login', label: (price && row.lastRenewedAt) || row.lastCollectionSuccessAt ? '登录已过期' : '需登录' });
  if (currentCheck && row.checkIssue) return { key: 'error', label: row.checkIssue };
  if (currentCheck && row.connectionState === 'reconnect') return login();
  if (currentCheck && row.connectionState === 'verified' && row.expiresAt > now) return { key: 'verified', label: '已登录' };
  if (attempt && !['success', 'ok', 'partial'].includes(attempt.status)) {
    const reason = [attempt.status, attempt.issue, attempt.error, attempt.reason, attempt.message].join(' ');
    if (/\b403\b|权限不足|forbidden/i.test(reason)) return { key: 'error', label: '权限不足' };
    if (/\b429\b|限流/.test(reason)) return { key: 'error', label: '请求限流' };
    if (/\b401\b|needsLogin|login.required|未登录|请先登录|登录失效|会话已失效/i.test(reason)) return login();
    const label = /解析|parse|response-format/i.test(reason) ? '解析失败'
      : /网络|超时|network|timeout|failed to fetch/i.test(reason) ? '网络异常' : '检查失败';
    return { key: 'error', label };
  }
  if (price && row.connectionState === 'reconnect' && !attempt) return login();
  if (price && row.renewFailures > 0) return { key: 'error', label: '检查失败' };
  if (price && row.canCheck && row.connectionState === 'verified' && row.expiresAt > now) return { key: 'verified', label: '已登录' };
  if (row.capability === 'manual-token') return { key: 'unknown', label: row.credentialSaved ? '令牌待验证' : '需令牌' };
  return { key: 'unknown', label: row.lastCollectionSuccessAt ? '上次采集成功 · 登录待验证' : '未检查' };
}
