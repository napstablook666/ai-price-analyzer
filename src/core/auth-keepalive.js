// 登录站保活排期：只算时间，不碰 chrome，方便直接测。
// 目标是让保活频率跟着「令牌哪天过期」走，而不是跟着「采集跑了几轮」走：
// 100 个登录站每天也就 100 次，且摊在一天里，不集中在一次采集里开 100 个标签页。
export const KEEPALIVE_DEFAULTS = Object.freeze({
  // 提前多久动手，给失败留一次重试的余量。
  marginMs: 10 * 60 * 1000,
  // 散列槽位粒度：同刻到期的站按站点 id 摊到不同槽，避免整点一起醒。
  slotMs: 5 * 60 * 1000,
  // 临期窗口（margin）内的散列粒度：窗口只有 10 分钟，用 5 分钟槽只剩两个位置。
  marginSlotMs: 30 * 1000,
  slotsPerDay: 288,
  // 再急也不早于 now+1min，免得 alarm 立刻回环。
  minDelayMs: 60 * 1000,
  // 再远也不晚于 now+23h：超过一天不碰，站点会话本身就可能被服务端回收。
  maxDelayMs: 23 * 60 * 60 * 1000,
  // 探不出来过期时间的站退到这一档。浏览器很少连开 23 小时，排到 maxDelayMs
  // 的站永远轮不到，所以「没检查过」的必须先尽快探一次，探过才退到慢档。
  slowPathMs: 6 * 60 * 60 * 1000,
  // 已经过期的站要尽快动手，但也不能全挤在同一分钟，散在 15 分钟内。
  expiredStaggerMs: 15 * 60 * 1000,
  backoffBaseMs: 15 * 60 * 1000,
  maxBackoffMs: 6 * 60 * 60 * 1000,
  // 连续失败到这个次数才认定「要重新登录」，在此之前只是状态未知。
  failureThreshold: 3,
  // 刚试过续期的站在这个窗口内不再重复试：开机、面板轮询、alarm 三处都可能同时叫醒。
  checkWindowMs: 5 * 60 * 1000
});

export const KEEPALIVE_ALARM_PREFIX = "auth-keepalive:";

export function keepaliveAlarmName(stationId) {
  return `${KEEPALIVE_ALARM_PREFIX}${String(stationId || "")}`;
}

// FNV-1a：同一站点永远落到同一槽，不同站点散开；不依赖 Math.random，重启后结果不变。
function hashStationId(stationId) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < stationId.length; index += 1) {
    hash ^= stationId.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function keepaliveSlotOffset(stationId, config = KEEPALIVE_DEFAULTS) {
  const slots = Math.max(1, Number(config.slotsPerDay) || 1);
  return (hashStationId(String(stationId || "")) % slots) * (Number(config.slotMs) || 0);
}

// margin 窗口内的散列：窗口只有 margin 宽，按整天的 5 分钟槽取模只剩两个槽位，
// 站多的时候就等于整点一起醒，所以这里按更细的格子摊。同一站点结果固定，重启不变。
function keepaliveMarginOffset(stationId, config) {
  const slotMs = Math.max(1, Number(config.marginSlotMs) || 1);
  const slots = Math.max(1, Math.floor((Number(config.marginMs) || 0) / slotMs));
  return (hashStationId(String(stationId || "")) % slots) * slotMs;
}

function renewalKindOf(entry) {
  return String(entry?.renewalKind || entry?.kind || "");
}

// 入参是凭据仓的每站一条记录：{ stationId, expiresAt, renewFailures, renewalKind }。
// 出参是排好序的 [{ stationId, when, delayMs, attempt }]，只含有必要保活的站。
export function planKeepalive(entries, now = Date.now(), options = {}) {
  const config = { ...KEEPALIVE_DEFAULTS, ...options };
  const currentTime = Number(now);
  const plans = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const stationId = String(entry?.stationId || "");
    if (!stationId) continue;
    // 长效令牌由用户自己粘，没有过期概念，排期没有意义。
    if (renewalKindOf(entry) === "manual-token") continue;

    const attempt = Math.max(0, Math.floor(Number(entry?.renewFailures) || 0));
    let when;
    if (attempt > 0) {
      // 失败退避：15min 起翻倍，封顶 6h，别把打不通的站打成高频重试。
      const lastAttempt = Number(entry?.lastCheckedAt) || currentTime;
      when = lastAttempt + Math.min(config.maxBackoffMs, config.backoffBaseMs * 2 ** (attempt - 1));
    } else {
      const expiresAt = Number(entry?.expiresAt);
      const hasExpiry = Number.isFinite(expiresAt) && expiresAt > 0;
      const stagger = keepaliveSlotOffset(stationId, config);
      // 页面续期只写 lastRenewedAt、老仓也可能只有它：两个都算「上次动手时间」。
      const lastCheckedAt = Number(entry?.lastCheckedAt || entry?.lastRenewedAt);
      const stale = !(lastCheckedAt > 0) || currentTime - lastCheckedAt >= config.slowPathMs;
      // 短寿命也按真实到期点调度，不能靠抬高 expiresAt 来避开回环。
      const checkIntervalMs = hasExpiry && lastCheckedAt > 0 && expiresAt > lastCheckedAt
        ? Math.min(config.checkWindowMs, Math.max(config.minDelayMs, (expiresAt - lastCheckedAt) * 0.8))
        : config.checkWindowMs;
      if (!hasExpiry) {
        // 探不出过期时间的（session-probe）不能按整天散列：排到 maxDelayMs 的那一拍浏览器
        // 很少连开 23 小时，永远轮不到。没查过或很久没查的先尽快探一遍，探过就退到慢档，
        // 免得把站锤成高频。
        when = stale
          ? currentTime + config.minDelayMs + (stagger % config.expiredStaggerMs)
          : lastCheckedAt + config.slowPathMs;
      } else if (expiresAt - config.marginMs <= currentTime) {
        // 已经进续期窗口或已经过期：这一拍就该动手，要么续，要么探一次确认。
        // 刚查过的隔一个去重窗口再醒（checkWindowMs），否则「令牌还没到期、续了也是缓存」
        // 会退化成每分钟一圈；很久没查的直接按过期档尽快动手。
        when = stale
          ? currentTime + config.minDelayMs + (stagger % config.expiredStaggerMs)
          : Math.max(currentTime + config.minDelayMs, lastCheckedAt + Math.max(config.minDelayMs, checkIntervalMs));
      } else {
        // 醒的时间点必须落在「到期前 margin」之后：把散列减在 margin 前面时，令牌一短
        // 就算出已经过去的时间点，目标一过期就被钳成 now+1min，变成每分钟一圈。
        // 所以基准是 expiresAt - margin，散列只在 margin 窗口内部错峰。
        const spread = keepaliveMarginOffset(stationId, config);
        when = expiresAt - config.marginMs + spread;
      }
      // 刚查过的站不早于一个去重窗口再醒：短寿命令牌（margin 几乎等于整条命）否则
      // 会算出「刚续完就到点」，一圈接一圈。这一条对三种分支都成立，退避分支不受影响。
      if (lastCheckedAt > 0) when = Math.max(when, lastCheckedAt + checkIntervalMs);
    }
    when = Math.min(Math.max(when, currentTime + config.minDelayMs), currentTime + config.maxDelayMs);
    plans.push({ stationId, when, delayMs: when - currentTime, attempt });
  }
  plans.sort((left, right) => left.when - right.when || left.stationId.localeCompare(right.stationId));
  return plans;
}

// 浏览器起起来的那一刻，alarm 多半还没到点，关了几天的机器更是这样。开机、装好、
// 面板打开这三处都先问一遍：现在哪些站该立刻续。
// 只挑「现在就该动手」的，不是「所有登录站」——退避中的、刚试过的、长效令牌的都不掺和，
// 否则每次开机把所有站锤一遍。
export function dueStationIds(entries, now = Date.now(), options = {}) {
  const config = { ...KEEPALIVE_DEFAULTS, ...options };
  const currentTime = Number(now);
  const due = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const stationId = String(entry?.stationId || "");
    if (!stationId) continue;
    if (renewalKindOf(entry) === "manual-token") continue;

    // 排期给失败站的退避时间永远在「现在」之后（15min 起翻倍），所以只要有过失败记录
    // 就交给 alarm 去叫，这里别插一脚把退避打穿。
    if (Math.max(0, Math.floor(Number(entry?.renewFailures) || 0)) > 0) continue;

    // 页面续期只写 lastRenewedAt、不写 lastCheckedAt，老仓也可能只有 lastRenewedAt：
    // 两个都看，否则刚在页面上续过一轮的站，开机这一拍会立刻再续一遍。
    const lastCheckedAt = Number(entry?.lastCheckedAt || entry?.lastRenewedAt);
    if (lastCheckedAt > 0 && currentTime - lastCheckedAt < config.checkWindowMs) continue;

    const expiresAt = Number(entry?.expiresAt);
    const hasExpiry = Number.isFinite(expiresAt) && expiresAt > 0;
    // 没查过的、状态不是 ok 的、以及「减去 margin 已经到点」的，都属于现在该动手。
    const needed = String(entry?.status || "") !== "ok" || !hasExpiry || expiresAt - config.marginMs <= currentTime;
    if (needed) due.push(stationId);
  }
  return due;
}

// 一次保活跑完后的仓状态补丁。成功清零退避；失败累加，够次数才转 needsLogin。
export function applyKeepaliveResult(entry, succeeded, now = Date.now(), options = {}) {
  const config = { ...KEEPALIVE_DEFAULTS, ...options };
  const attempt = Math.max(0, Math.floor(Number(entry?.renewFailures) || 0));
  if (succeeded) return { status: "ok", renewFailures: 0, lastRenewedAt: Number(now) };
  const nextAttempt = attempt + 1;
  return {
    status: nextAttempt >= config.failureThreshold ? "needsLogin" : "unknown",
    renewFailures: nextAttempt
  };
}
// alarm 数量有上限，超出的站按批合并。批号只是名字，名单要跟批号一起存：
// 排期每次重算次序都会变，靠批号回切当前排期会错位。
export function planKeepaliveSweeps(plans, options = {}) {
  const config = { ...KEEPALIVE_DEFAULTS, ...options };
  const limit = Math.max(0, Math.floor(Number(config.alarmLimit) || 0));
  const size = Math.max(1, Math.floor(Number(config.sweepSize) || 1));
  const overflow = (Array.isArray(plans) ? plans : []).slice(limit);
  const sweeps = [];
  for (let start = 0; start < overflow.length; start += size) {
    const batch = overflow.slice(start, start + size);
    sweeps.push({
      name: `${KEEPALIVE_ALARM_PREFIX}sweep:${start / size}`,
      when: Number(batch[0]?.when) || 0,
      stationIds: batch.map(plan => String(plan?.stationId || ""))
    });
  }
  return sweeps;
}

// 批次该叫醒哪几个站。名单是排期那一刻存下来的，优先用它：
// 排期随时重算，靠批号回切当前排期会把不该醒的站叫醒、把该醒的站推到尾巴丢掉。
// 名单丢了（重装、存储被清）才退回按当前排期算。
export function resolveSweepStationIds(roster, alarmName, plans, options = {}) {
  const config = { ...KEEPALIVE_DEFAULTS, ...options };
  const limit = Math.max(0, Math.floor(Number(config.alarmLimit) || 0));
  const size = Math.max(1, Math.floor(Number(config.sweepSize) || 1));
  const stored = roster?.[String(alarmName || "")];
  if (Array.isArray(stored) && stored.length) return stored.filter(id => typeof id === "string" && id);
  const index = Number(String(alarmName || "").slice(`${KEEPALIVE_ALARM_PREFIX}sweep:`.length));
  if (!Number.isInteger(index) || index < 0) return [];
  return (Array.isArray(plans) ? plans : [])
    .slice(limit + index * size, limit + (index + 1) * size)
    .map(plan => String(plan?.stationId || ""));
}

// 仓里这条能不能当「登录态还活着」。过期时间缺失不等于永不过期：
// 只有用户自己粘的长效令牌是那样，别的站缺过期时间只是「还没测出来」。
export function authConfirmedFromRenewal(renewal, kind, now = Date.now()) {
  if (!renewal || renewal.status !== "ok") return false;
  if (String(kind || "") === "manual-token") return true;
  const expiresAt = Number(renewal.expiresAt);
  return Number.isFinite(expiresAt) && expiresAt > 0 && expiresAt > Number(now);
}