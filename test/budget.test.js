import test from 'node:test';
import assert from 'node:assert/strict';
import { usageBuckets, historyBuckets, quoteBudget, settleAccount, comparePlans, priceChange } from '../src/core/budget.js';
import { budgetChoices } from '../src/budget-view.js';
import { parseOpenRouterData } from '../src/core/openrouter.js';
import { buildComparisonRows, addRecommendationStatus, workloadCost } from '../src/core/pricing.js';
import { connectionInfo } from '../src/shared/plugin-status.js';
import { buildMonthlyCostRankings } from '../src/dashboard-index.js';

const station = { id: 'station', name: 'test', rechargePremium: 1.05, priceCurrencyVerified: true };
const base = { model_name: 'gpt-4o', input_price: 8, output_price: 40, price_currency: 'USD' };
const snapshot = { stationId: station.id, collectedAt: 3, status: 'success', normalized: { data: [
  { ...base, min_tokens: 0, max_tokens: 272000 }, { ...base, min_tokens: 272000, input_price: 16, output_price: 60 }
] } };
const models = parseOpenRouterData({ data: [{ id: 'openai/gpt-4o', pricing: { prompt: '0.000008', completion: '0.000040',
  overrides: [{ min_prompt_tokens: 272000, prompt: '0.000016', completion: '0.000060' }] } }] });
function offer(usage, exchangeRate = 1, source = snapshot) {
  return buildComparisonRows({ stations: [station], snapshots: [source], references: { models, exchangeRate }, usage })[0].offers[0];
}
const monthly = { input: 12000000, output: 1000000, requests: 100 };
test('self comparison: input only, inclusive threshold, same exchange rate and only 5% premium', () => {
  for (const rate of [6.7, 7.4]) for (const input of [271999,272000,272001]) {
    const row = offer({ input, output: 10000, requests: 1 }, rate);
    assert.equal(row.prices.input, input < 272000 ? 8 : 16);
    assert.equal(row.officialQuotedPrices.input, row.prices.input);
    assert.ok(Math.abs(row.diffPercent - 5) < 1e-8);
  }
  assert.equal(offer({ input: 265000, output: 10000, requests: 1 }).officialMonthlyCost, 2.52);
});

test('bucketed workload replays all four distributions, fixed comparator, missing vs explicit zero', () => {
  const row = offer(monthly);
  for (const [count, expected] of [[0,136],[5,149],[10,162],[20,188]]) {
    const buckets = usageBuckets(monthly,count,300000);
    const q = quoteBudget(row,snapshot,station,buckets);
    assert.ok(Math.abs(q.amount / 1.05 - expected) < 1e-8);
    assert.ok(Math.abs(buckets.reduce((a,u) => a + workloadCost({ input:9,output:41 },u),0) - 149) < 1e-8);
  }
  const actual = historyBuckets('300000,10000,0,0,0\n100000,10000,0,0,0');
  assert.ok(Math.abs(quoteBudget(row,snapshot,station,actual).amount / 1.05 - 6.6) < 1e-8);
  assert.throws(() => historyBuckets(''));
  assert.throws(() => historyBuckets('one,2,0,0,0'));
  assert.throws(() => usageBuckets(monthly,100,300000));
  assert.equal(workloadCost({ input: 0 }, { input: 100 }),0);
  assert.equal(workloadCost({}, { input: 100 }),null);
  assert.equal(offer({ ...monthly,cacheRead:1 }).monthlyCost,null);
  assert.equal(quoteBudget(row,snapshot,station,historyBuckets('1,1,1,0,0')),null);
});

test('old quote keeps original timestamp and never gets recommended or ranked', () => {
  const old = offer(monthly,1,{ ...snapshot,status:'error',lastSuccessAt:2 });
  assert.equal(old.collectedAt,2);
  assert.ok(old.stale && !old.recommended);
  assert.equal(buildMonthlyCostRankings([old]).size,0);
  const offers = [80,90,50].map((paid,i) => ({ modelName:'same',monthlyCost:i ? paid : 100, monthlyCostPaid:paid, confidenceScore:90, officialMonthlyCost:120, matchRuleId:'exact',groupAvailable:i!==2 }));
  addRecommendationStatus([{ offers }]);
  assert.deepEqual(offers.map(x=>x.recommended),[true,false,false]);
  assert.deepEqual(buildMonthlyCostRankings(offers).get('same').map(x=>x.monthlyCost),[80,90]);
});

test('balance, consumption and minimum purchase are separate', () => {
  const q = { amount:80,row:{rechargeFactor:2},tiers:[{amount:50,discount:0.8}] };
  assert.deepEqual(settleAccount(q,{balance:10,minimum:5}),{face:40,cost:64,cash:80,remaining:20});
  assert.equal(settleAccount(q).cash,null);
  assert.equal(settleAccount(q,{balance:40}).cash,0);
});

test('price checks never authenticate recharge or turn a network error into an expired session', () => {
  const row = { authScope:'price', canCheck:true, lastCheckedAt:2,lastRenewedAt:2,expiresAt:5,connectionState:'verified' };
  assert.equal(connectionInfo(row,null,3).key,'verified');
  assert.equal(connectionInfo({...row,authScope:'recharge'},null,3).key,'unknown');
  for (const [error,label] of [['401','登录已过期'],['403','权限不足'],['429','请求限流'],['timeout','网络异常'],['解析','解析失败']]) {
    assert.equal(connectionInfo(row,{collectedAt:4,status:'error',error},4).label,label);
  }
  assert.equal(connectionInfo({...row,connectionState:'reconnect',checkIssue:'网络异常'},null,3).label,'网络异常');
  assert.equal(connectionInfo({authScope:'recharge'},{status:'needsLogin',issue:'auth-403'}).label,'权限不足');
  assert.equal(connectionInfo({authScope:'recharge'},{status:'failed',issue:'http-429'}).label,'请求限流');
  assert.equal(connectionInfo({capability:'manual-token',credentialSaved:true},null).key,'unknown');
});

test('budget picker accepts same-spec canonical offers, excludes variants, unknown currency and ambiguous duplicates', () => {
  const row = { ...offer(monthly), canonicalModel: 'GPT-4o', matchRuleId:'canonical', primaryOfficialName:'openai/gpt-4o' };
  assert.equal(budgetChoices([row]).size,1);
  assert.equal(budgetChoices([row,row]).size,0);
  for (const patch of [{modelName:'gpt-4o:batch'},{stale:true},{pricingUnavailable:true},{confidenceScore:59},{groupAvailable:false}]) {
    assert.equal(budgetChoices([{...row,...patch}]).size,0);
  }
});
test('two accounts vs one: exhaustive assignment, shared balance and recharge tier, ties and no solution', () => {
  const q = (canonicalModel, stationId, amount) => ({ row:{ stationId,canonicalModel,rechargeFactor:1 }, amount, tiers:[{ amount:50,discount:1 },{ amount:100,discount:0.8 }] });
  const inputs = new Map([['A',{balance:10,minimum:20}],['B',{balance:10,minimum:20}]]);
  const x = q('x','A',30), y = q('y','B',20);
  const result = comparePlans([x,q('x','B',70),q('y','A',40),y],inputs,12);
  assert.equal(result.single.cost,56);
  assert.equal(result.single.cash,80);
  assert.equal(result.single.accounts[0].remaining,40);
  assert.equal(result.dual.cost,50);
  assert.equal(result.months,2);
  assert.equal(comparePlans([x,y],inputs).single,null);
  assert.equal(comparePlans([x,y,q('z','C',10)],inputs).dual,null);
  assert.equal(comparePlans([x,y,q('y','A',20)],inputs).saving,0);
  for (let n=1;n<=9;n++) {
    const groups = ['a','b','c'].map((m,i) => ['A','B','C'].map((s,j) => ({...q(m,s,(i+2)*(j+n)%13),tiers:[]})));
    const actual = comparePlans(groups.flat(),inputs);
    const expected = [Infinity,Infinity,Infinity];
    for (const a of groups[0]) for (const b of groups[1]) for (const c of groups[2]) {
      const k = new Set([a,b,c].map(r => r.row.stationId)).size;
      if (k<=2) expected[k]=Math.min(expected[k],a.amount+b.amount+c.amount);
    }
    assert.deepEqual([actual.single.cost,actual.dual.cost],expected.slice(1));
  }
});

test('price watch requires newer successful evidence for the same source tier', () => {
  const prior = { at:1,prices:{input:4},currency:'USD',tier:'standard' };
  const row = { collectedAt:2,quotedPrices:{input:0},sourceCurrency:'USD',tierName:'standard' };
  assert.deepEqual(priceChange(prior,row),['input']);
  assert.deepEqual(priceChange({ ...prior, range: [0, 272000] }, { ...row, contextRange: [272000, null] }), []);
  for (const extra of [{stale:true},{incomplete:true},{tierName:'long'},{collectedAt:1},{pricingUnavailable:true},{quotedPrices:{input:null}}]) assert.deepEqual(priceChange(prior,{...row,...extra}),[]);
});
