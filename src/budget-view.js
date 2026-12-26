import { historyBuckets, usageBuckets, quoteBudget, settleAccount, comparePlans, priceChange } from './core/budget.js';
import { escapeHtml } from './shared/ui.js';
import { sameSpecification } from './core/pricing.js';

const fields = { requests: '请求次数', input: '非缓存输入', output: '输出', cacheRead: '缓存读', cacheWrite: '缓存写', cacheWrite1h: '缓存写 1h' };
const money = n => Number.isFinite(n) ? `¥${n.toFixed(2)}` : '待确认';
const label = r => `${r.stationName} · ${r.groupName} · ${r.modelName} · ${r.tierName}`;
const key = r => JSON.stringify([r.stationId, r.canonicalModel, r.modelName, r.groupName, r.contextTier ? null : r.tierName, r.sourceCurrency]);
const numberField = (name, title, value = '') => `<label>${title}<input type="number" name="${name}" min="0" step="any" value="${escapeHtml(String(value))}" placeholder="未知"></label>`;
function readNumber(node, name, optional = false) {
  const input = node.querySelector(`[name="${name}"]`);
  if (optional && input.value === '' && !input.validity.badInput) return null;
  if (!input.validity.valid || !Number.isFinite(input.valueAsNumber)) throw Error('请填写非负数值');
  return input.valueAsNumber;
}

function usagePanel(name, usage) {
  const panel = document.createElement('article');
  panel.innerHTML = `<h3>${escapeHtml(name)}</h3><div data-list></div>
    <label>用量来源<select><option>快速估算</option><option>场景模拟</option><option>历史复算</option></select></label>
    <div data-totals><p>初始值来自设置的整月汇总，请按模型分配，单位为 Token。快速估算按平均输入选档。</p>
    <div class="budget-fields">${Object.entries(fields).map(([k,v]) => numberField(k,v,usage[k] ?? 0)).join('')}</div></div>
    <div data-scenario hidden><p>其余输入由普通请求均分，缓存和输出按次数均分。</p><div class="budget-fields">${numberField('count','长请求次数',0)}${numberField('length','长请求每次非缓存输入',300000)}</div></div>
    <div data-history hidden><p>月汇总无法还原逐次历史。仅粘贴本模型的计量数字，每行一次：非缓存输入,输出,缓存读,缓存写,缓存写1h。按当前价格重算，不含历史时段调整，不保存。</p>
    <label>逐次 Token 用量<textarea rows="4" maxlength="500000" placeholder="12000,800,0,0,0"></textarea></label></div>`;
  const mode = panel.querySelector('select');
  mode.onchange = () => {
    panel.querySelector('[data-totals]').hidden = mode.selectedIndex === 2;
    panel.querySelector('[data-scenario]').hidden = mode.selectedIndex !== 1;
    panel.querySelector('[data-history]').hidden = mode.selectedIndex !== 2;
  };
  const buckets = () => {
    if (mode.selectedIndex === 2) return historyBuckets(panel.querySelector('textarea').value);
    const usage = Object.fromEntries(Object.keys(fields).map(k => [k, readNumber(panel,k)]));
    return mode.selectedIndex === 1 ? usageBuckets(usage, readNumber(panel,'count'), readNumber(panel,'length')) : usageBuckets(usage);
  };
  return { panel, buckets, selected: new Set() };
}

export function budgetChoices(rows, threshold = 60) {
  const choices = new Map();
  for (const row of rows) {
    if (row.stationCategory === 'public' || row.billingMode !== 'token' || row.stale || row.incomplete || row.groupAvailable === false ||
        !sameSpecification(row) || !(row.confidenceScore >= threshold) || row.pricingUnavailable) continue;
    const id = key(row);
    choices.set(id, choices.has(id) ? null : row);
  }
  for (const [id,row] of choices) if (!row) choices.delete(id);
  return choices;
}
export function createBudget(dialog, open) {
  const get = name => dialog.querySelector(`[data-${name}]`);
  const models = get('model'), offers = get('offer'), results = get('results');
  const workloads = new Map(), accounts = new Map();
  let rows = [], data, choices = new Map();
  function updateOffers() {
    const options = [];
    for (const [id, row] of choices) if (row.canonicalModel === models.value) options.push(new Option(label(row), id));
    offers.replaceChildren(...options);
    get('add').disabled = !options.length;
  }
  function populate() {
    const current = models.value;
    choices = budgetChoices(rows, data.settings.evidenceThreshold);
    const names = new Set([...choices.values()].map(r => r.canonicalModel));
    models.replaceChildren(...[...names].map(name => new Option(name, name)));
    if (names.has(current)) models.value = current;
    updateOffers();
    results.textContent = names.size ? '仅列出精确匹配、证据达标的有效文本分组。请确认账号有权使用所选分组。' : '暂无可试算报价，请先采集付费站点并核对模型匹配。';
  }
  open.disabled = true;
  open.onclick = () => { populate(); dialog.showModal(); };
  models.onchange = updateOffers;
  dialog.oninput = () => { results.textContent = ''; };
  dialog.onclose = () => {
    for (const area of dialog.querySelectorAll('textarea')) area.value = '';
    results.textContent = '';
  };
  get('add').onclick = () => {
    const id = offers.value, row = choices.get(id);
    if (!row) return;
    const model = row.canonicalModel;
    if (!workloads.has(model)) {
      const panel = usagePanel(model, data.settings.usage || {});
      workloads.set(model, panel);
      get('workloads').append(panel.panel);
    }
    const { panel, selected } = workloads.get(model);
    if (selected.has(id)) return;
    selected.add(id);
    const account = row.stationId;
    if (!accounts.has(account)) {
      const box = document.createElement('article');
      box.innerHTML = `<strong>${escapeHtml(row.stationName)} · 账户面值（${escapeHtml(row.sourceCurrency)}）</strong><div class="budget-fields">${numberField('balance','期初余额')}${numberField('minimum','最低充值（无限制填 0）')}</div>`;
      accounts.set(account, box);
      get('accounts').append(box);
    }
    const chip = document.createElement('button');
    chip.className = 'button button-quiet';
    chip.textContent = `${label(row)} ×`;
    chip.title = '移除此报价';
    chip.onclick = () => {
      selected.delete(id);
      chip.remove();
      if (!selected.size) { panel.remove(); workloads.delete(model); }
      if (![...workloads.values()].some(w => [...w.selected].some(k => JSON.parse(k)[0] === account))) {
        accounts.get(account).remove(); accounts.delete(account);
      }
      results.textContent = '';
    };
    panel.querySelector('[data-list]').append(chip);
    results.textContent = '';
  };
  const storageKey = 'pricing.watch.v1';
  let watched = new Map();
  try { watched = new Map(JSON.parse(localStorage.getItem(storageKey) || '[]')); } catch { /* no saved watches */ }
  const point = row => ({ at: row.collectedAt, currency: row.sourceCurrency, tier: row.tierName, range: row.contextRange, prices: row.quotedPrices });
  function checkChanges() {
    const changes = [];
    if (watched.size) for (const row of budgetChoices(rows, data.settings.evidenceThreshold).values()) {
      const previous = watched.get(key(row));
      for (const field of priceChange(previous,row)) {
        changes.push(`${label(row)} ${fields[field]} ${previous.prices[field]} → ${row.quotedPrices[field]} ${row.sourceCurrency}/百万`);
      }
    }
    get('alert').textContent = `已关注 ${watched.size} 项 · 打开或刷新比价页时与关注时的同档原价比较。再次关注可更新基线。${changes.join('；')}`;
    open.textContent = changes.length ? `账单试算 · ${changes.length} 项变化` : '账单试算';
  }
  function saveWatches(next) {
    try {
      localStorage.setItem(storageKey, JSON.stringify([...next]));
      watched = next;
      checkChanges();
    } catch { get('alert').textContent = '本地存储不可用，未保存关注'; }
  }
  get('forget').onclick = () => saveWatches(new Map());
  get('watch').onclick = () => {
    const next = new Map(watched);
    for (const w of workloads.values()) for (const id of w.selected) {
      const row = choices.get(id);
      if (row && !row.pricingUnavailable && row.collectedAt) next.set(id,point(row));
    }
    saveWatches(next);
  };
  get('calculate').onclick = () => {
    results.textContent = '';
    try {
      if (!workloads.size) throw Error('请先加入要试算的报价');
      const inputs = new Map([...accounts].map(([id, box]) => [id, { balance: readNumber(box,'balance',true), minimum: readNumber(box,'minimum',true) }]));
      const quotes = [];
      for (const w of workloads.values()) {
        const usage = w.buckets();
        for (const id of w.selected) {
          const row = choices.get(id);
          if (!row) throw Error('所选报价失效，请移除旧选项后重新选择');
          const quote = quoteBudget(row, data.snapshots.find(s => s.stationId === row.stationId), data.stations.find(s => s.id === row.stationId), usage);
          if (!quote) throw Error(`${label(row)}：价格缺项或分档无法确定，不参与比较`);
          quotes.push(quote);
        }
      }
      results.innerHTML = quotes.map(q => {
        const bill = settleAccount(q, inputs.get(q.row.stationId));
        return `<article><strong>${escapeHtml(label(q.row))}</strong><br>${q.breakdown.map(([min,count]) => `输入 ≥ ${min} 档：${count} 次`).join(' · ')}<br>消耗 ${money(bill.cost)} · 需付现金 ${money(bill.cash)} · 期末面值 ${bill.remaining?.toFixed(3) ?? '待确认'}</article>`;
      }).join('') + '<p>以上为单项独立试算。现金按可重复购买同一档估算，未知余额或最低充值不按零处理。</p>';
      if (workloads.size > 1) {
        const migration = readNumber(dialog,'migration');
        const { single, dual, saving, months } = comparePlans(quotes,inputs,migration);
        const render = (title,plan) => {
          if (!plan) return `<p>${title}：所选报价无法覆盖全部模型</p>`;
          return `<article><strong>${title} · 月消耗 ${money(plan.cost)} · 需付现金 ${money(plan.cash)}</strong>${plan.accounts.map(a =>
            `<p>${a.rows.map(r => escapeHtml(label(r))).join('、')} · 期末面值 ${a.remaining?.toFixed(3) ?? '待确认'}</p>`).join('')}</article>`;
        };
        const verdict = saving === null ? '缺少可比较方案' : saving > 0 ? `双站每月少消耗 ${money(saving)}，一次性迁移费 ${money(migration)}，约 ${months.toFixed(2)} 个月回本` : saving === 0 ? '两方案月消耗持平' : `单站每月少消耗 ${money(-saving)}`;
        results.insertAdjacentHTML('afterbegin', `<h3>组合选站 · 按月消耗最低</h3><p>假设上述用量每月重复，同一站点配置共享余额和充值。现金不含迁移费。</p>${render('单站',single)}${render('双站',dual)}<p>${verdict}</p>`);
      }
    } catch (e) { results.textContent = e.message; }
  };
  return { update(nextRows, nextData) {
    rows = nextRows; data = nextData;
    open.disabled = false;
    checkChanges();
    if (dialog.open) populate();
  } };
}
