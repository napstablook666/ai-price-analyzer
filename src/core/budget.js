import { MIX_KEYS, promptLength, tierUpperBound, getProxyPriceQuote, workloadCost, resolveRechargeTier } from './pricing.js';
import { rechargePaymentRate, representativeRechargePayment } from '../shared/recharge-payments.js';
import { effectiveRecharge } from './recharge.js';
import { groupBy } from '../shared/group-by.js';

const nonnegative = n => Number.isFinite(n) && n >= 0;

// A bucket contains totals for requests of the same prompt length. No request contents.
export function usageBuckets(usage, longCount = 0, longInput = 0) {
  const { requests, input } = usage;
  if (!Number.isSafeInteger(requests) || requests < 1 || !Number.isSafeInteger(longCount) || longCount < 0 || longCount > requests ||
      !nonnegative(longInput) || !nonnegative(input) || MIX_KEYS.some(k => !nonnegative(usage[k] ?? 0))) throw Error('请检查请求次数和用量');
  const rest = input - longCount * longInput;
  if (rest < 0 || (requests === longCount && rest !== 0)) throw Error('长请求输入与总输入不符');
  return [[requests - longCount, rest], [longCount, longCount * longInput]].filter(([count]) => count).map(([count, tokens]) => ({
    ...Object.fromEntries(MIX_KEYS.map(k => [k, (usage[k] || 0) * (count / requests)])), input: tokens, requests: count
  }));
}

export function historyBuckets(text) {
  const lines = text.trim().split(/\r?\n/);
  if (!text.trim()) throw Error('当前只有汇总用量，不能还原历史分档。请提供逐次计量或改用场景模拟。');
  if (lines.length > 10000) throw Error('单次最多复算 10,000 条计量');
  return lines.map((line, i) => {
    const fields = line.split(',').map(x => x.trim());
    if (fields.length !== 5 || fields.some(x => !/^\d+$/.test(x) || !Number.isSafeInteger(Number(x)))) throw Error(`第 ${i + 1} 行需要五个非负整数`);
    const [input, output, cacheRead, cacheWrite, cacheWrite1h] = fields.map(Number);
    return { requests: 1, input, output, cacheRead, cacheWrite, cacheWrite1h };
  });
}

// Re-evaluate the original normalized tiers, not the tier picked for the dashboard's monthly average.
export function quoteBudget(row, snapshot, station, buckets) {
  if (!row || !snapshot || snapshot.status !== 'success' || row.pricingUnavailable || row.stale || row.incomplete || row.groupAvailable === false ||
      row.billingMode !== 'token' || station?.enabled === false || row.stationId !== snapshot.stationId || row.stationId !== station?.id ||
      !(row.rechargeFactor > 0) || !buckets.length) return null;
  const items = snapshot.normalized.data.filter(item => item.model_name === row.modelName && !item.catalogOnly &&
    (item.proxy_group_name ? item.proxy_group_name === row.groupName : (item.enable_groups?.length ? item.enable_groups : ['Default']).includes(row.groupName)) &&
    (row.contextTier ? item.min_tokens != null || item.max_tokens != null : (item.tier_name || '标准') === row.tierName));
  if (!items.length) return null;
  const rates = items.map(item => {
    const ratio = item.group_ratio ?? snapshot.normalized.group_ratio?.[row.groupName] ?? row.groupRatio;
    const quote = getProxyPriceQuote(item, ratio, row.rechargeFactor, station.basePricePerMillion, station.priceCurrencyVerified ?? snapshot.priceCurrencyVerified, true);
    const upper = tierUpperBound(item, items);
    return { min: Number(item.min_tokens ?? 0), upper, prices: quote.sourceCurrency === row.sourceCurrency ? quote.costPrices : null };
  });
  let amount = 0;
  const breakdown = new Map();
  for (const usage of buckets) {
    const length = promptLength(usage);
    const matches = rates.filter(t => t.min <= length && length < t.upper);
    if (matches.length !== 1 || !matches[0].prices || matches[0].prices.request > 0) return null;
    const cost = workloadCost(matches[0].prices, usage);
    if (!nonnegative(cost)) return null;
    amount += cost;
    const min = matches[0].min;
    breakdown.set(min, (breakdown.get(min) || 0) + usage.requests);
  }
  return { row, amount, breakdown: [...breakdown], tiers: effectiveRecharge(station, snapshot).tiers ?? station.rechargeTiers, payments: station.rechargePayments };
}

// Amounts for balance, minimum and face are in station credits. Only cash and cost are RMB.
export function settleAccount(quote, { balance, minimum } = {}) {
  const factor = quote.row.rechargeFactor;
  const face = quote.amount / factor;
  const rateFor = amount => {
    const payment = representativeRechargePayment(quote.payments, amount);
    const paidRate = rechargePaymentRate(payment);
    const tier = resolveRechargeTier(quote.tiers, amount);
    return paidRate !== null ? { rate: paidRate, pack: payment.faceAmount } : { rate: factor * (tier?.discount ?? 1), pack: tier?.amount };
  };
  const cost = face * rateFor(face).rate;
  const unknown = { face, cost, cash: null, remaining: null };
  if (!nonnegative(balance)) return unknown;
  if (balance >= face) return { face, cost, cash: 0, remaining: balance - face };
  if (!nonnegative(minimum)) return unknown;
  const needed = Math.max(minimum, face - balance);
  const { rate, pack } = rateFor(needed);
  const purchased = pack > 0 ? Math.ceil(needed / pack) * pack : needed;
  return { face, cost, cash: purchased * rate, remaining: balance + purchased - face };
}

// Enumerate assignments, not independent minima: adding a model can change the whole account's discount.
export function comparePlans(quotes, inputs, migration = 0) {
  const options = groupBy(quotes, q => q.row.canonicalModel);
  const groups = [...options.values()];
  if (groups.length > 12 || groups.reduce((n,g) => n * g.length, 1) > 5000) throw Error('组合过多，请缩小到 12 个模型、5,000 种分配以内');
  const best = [null, null, null];
  const assigned = new Map();
  function visit(i) {
    if (i < groups.length) {
      for (const quote of groups[i]) {
        const id = quote.row.stationId;
        const before = assigned.get(id);
        if (!before && assigned.size === 2) continue;
        if (before && (before.row.rechargeFactor !== quote.row.rechargeFactor || before.row.sourceCurrency !== quote.row.sourceCurrency)) continue;
        assigned.set(id, { ...quote, amount: (before?.amount ?? 0) + quote.amount, rows: [...(before?.rows || []), quote.row] });
        visit(i + 1);
        if (before) assigned.set(id,before); else assigned.delete(id);
      }
      return;
    }
    if (!assigned.size) return;
    const accounts = [...assigned].map(([id,q]) => ({ rows:q.rows, ...settleAccount(q,inputs.get(id)) }));
    const cost = accounts.reduce((sum,a) => sum + a.cost,0);
    const cash = accounts.every(a => nonnegative(a.cash)) ? accounts.reduce((sum,a) => sum + a.cash,0) : null;
    const prior = best[accounts.length];
    if (!prior || cost < prior.cost || (cost === prior.cost && (cash ?? Infinity) < (prior.cash ?? Infinity))) best[accounts.length] = { accounts,cost,cash };
  }
  visit(0);
  const [,single,dual] = best;
  const saving = single && dual ? single.cost - dual.cost : null;
  return { single, dual, saving, months: saving > 0 ? migration / saving : null };
}

// Compare source rates only, never an FX/usage change, a failed collection or an unavailable field.
export function priceChange(previous, row) {
  if (!row || row.stale || row.incomplete || row.pricingUnavailable || row.groupAvailable === false || !row.collectedAt ||
      !previous || previous.at >= row.collectedAt || previous.tier !== row.tierName || previous.currency !== row.sourceCurrency) return [];
  if (JSON.stringify(previous.range) !== JSON.stringify(row.contextRange)) return [];
  return MIX_KEYS.filter(k => nonnegative(previous.prices?.[k]) && nonnegative(row.quotedPrices?.[k]) && previous.prices[k] !== row.quotedPrices[k]);
}
