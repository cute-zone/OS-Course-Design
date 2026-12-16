// 左侧控制栏：算法键（附 7 算法均值速览）、参数、调度规则、工作负载摘要
import { h, icon } from './dom.js';
import { ALGORITHMS, ALGORITHM_INFO, METRICS, LIMITS } from '../model/constants.js';
import { validateParams } from '../model/processes.js';
import { fmt } from '../model/analysis.js';
import { demandSvg } from './demand.js';

export function createRail(host, { store, actions }) {
  // —— 算法 ——
  const metricSeg = h('div.seg', { role: 'group', 'aria-label': '速览指标' });
  for (const m of METRICS) {
    metricSeg.append(h('button', { type: 'button', dataset: { k: m.key }, on: { click: () => store.set({ compareMetric: m.key }) } }, m.label.replace('平均', '')));
  }
  const keys = new Map();
  const list = h('ul.algo-list', { role: 'list' });
  for (const a of ALGORITHMS) {
    const meter = h('i');
    const val = h('span.val');
    const btn = h('button.algo-key', { type: 'button', on: { click: () => actions.setParams({ algorithm: a }) } },
      h('span.code', a, h('span.cn', ALGORITHM_INFO[a].name)),
      h('span.meter', meter),
      val,
    );
    keys.set(a, { btn, meter, val });
    list.append(h('li', btn));
  }
  const compareNote = h('span.hint');
  const algoPanel = h('section.panel',
    h('div.panel-head', h('h2', '调度算法')),
    h('div.algo-metric', metricSeg),
    list,
    h('div.algo-meta', compareNote),
  );

  // —— 参数 ——
  const quantumIn = h('input.input', { type: 'number', min: 1, max: LIMITS.quantum.max, step: 1, id: 'p-quantum', inputMode: 'numeric' });
  const quantumErr = h('div.err-text');
  const qDec = h('button.btn', { type: 'button', 'aria-label': 'quantum 减 1' }, icon('minus'));
  const qInc = h('button.btn', { type: 'button', 'aria-label': 'quantum 加 1' }, icon('plus'));
  const quantumParam = h('div.param',
    h('div.param-head', h('label', { for: 'p-quantum' }, '时间片 quantum'), h('span.scope', 'RR')),
    h('div.param-row', h('div.stepper', qDec, quantumIn, qInc)),
    quantumErr,
  );

  const costIn = h('input.range', { type: 'range', min: 0, max: 10, step: 0.5, id: 'p-cost', 'aria-describedby': 'p-cost-out' });
  const costOut = h('output.cost-out', { id: 'p-cost-out', for: 'p-cost' });
  const costParam = h('div.param', { dataset: { relevant: 'true' } },
    h('div.param-head', h('label', { for: 'p-cost' }, '上下文切换开销 switchCost'), h('span.scope', '全部算法')),
    h('div.param-row', costOut, h('div', { style: { flex: '1' } }, costIn, h('div.range-scale', h('span', '0'), h('span', '5'), h('span', '10')))),
  );

  const levelsHost = h('div.levels');
  const levelsErr = h('div.err-text');
  const lvAdd = h('button.btn.icon', { type: 'button', title: '增加一级队列', 'aria-label': '增加一级队列' }, icon('plus'));
  const lvDel = h('button.btn.icon', { type: 'button', title: '删除最低一级队列', 'aria-label': '删除最低一级队列' }, icon('minus'));
  const levelsParam = h('div.param',
    h('div.param-head', h('span.label', '各级时间片 levels'), h('span.scope', 'MLFQ')),
    h('div.param-row', levelsHost, lvDel, lvAdd),
    levelsErr,
  );
  const boostIn = h('input.input', { type: 'number', min: 1, max: LIMITS.boost.max, step: 1, id: 'p-boost', inputMode: 'numeric' });
  const boostErr = h('div.err-text');
  const boostParam = h('div.param',
    h('div.param-head', h('label', { for: 'p-boost' }, '提升周期 boost'), h('span.scope', 'MLFQ')),
    h('div.param-row', boostIn, h('span.hint', '每隔 boost 个时间单位全体回到 Q0')),
    boostErr,
  );
  const paramPanel = h('section.panel', h('div.panel-head', h('h2', '参数')), h('div.panel-body.params', quantumParam, costParam, levelsParam, boostParam));

  // —— 规则 ——
  const ruleTitle = h('div.rule-title');
  const ruleList = h('ol.rules');
  const rulePanel = h('section.panel', h('div.panel-head', h('h2', '调度规则')), h('div.panel-body', ruleTitle, ruleList));

  // —— 工作负载摘要 ——
  const wlText = h('div');
  const wlChart = h('div.demand');
  const wlPanel = h('section.panel',
    h('div.panel-head', h('h2', '工作负载'), h('div.tools', h('a.btn.quiet', { href: '#workload' }, '编辑'))),
    h('div.panel-body.wl-summary', wlText, wlChart),
  );

  host.replaceChildren(algoPanel, paramPanel, rulePanel, wlPanel);

  // —— 参数提交：只把合法值写入 store ——
  let draftLevels = null;
  function commit(patch) {
    const next = { ...store.get().params, ...patch };
    const check = validateParams(next);
    quantumErr.textContent = check.errors.quantum ?? '';
    levelsErr.textContent = check.errors.levels ?? '';
    boostErr.textContent = check.errors.boost ?? '';
    quantumIn.setAttribute('aria-invalid', String(Boolean(check.errors.quantum)));
    boostIn.setAttribute('aria-invalid', String(Boolean(check.errors.boost)));
    levelsHost.querySelectorAll('.level-chip').forEach((c) => c.setAttribute('aria-invalid', String(Boolean(check.errors.levels))));
    if (check.ok) {
      draftLevels = null;
      actions.setParams(patch);
    }
    return check.ok;
  }
  const intOf = (v) => (/^\s*\d+\s*$/.test(v) ? Number(v) : NaN);
  quantumIn.addEventListener('input', () => commit({ quantum: intOf(quantumIn.value) }));
  qDec.addEventListener('click', () => { const q = store.get().params.quantum; if (q > 1) commit({ quantum: q - 1 }); });
  qInc.addEventListener('click', () => { const q = store.get().params.quantum; if (q < LIMITS.quantum.max) commit({ quantum: q + 1 }); });
  costIn.addEventListener('input', () => { costOut.textContent = fmt(Number(costIn.value)); commit({ switchCost: Number(costIn.value) }); });
  boostIn.addEventListener('input', () => commit({ boost: intOf(boostIn.value) }));
  lvAdd.addEventListener('click', () => {
    const lv = draftLevels ?? store.get().params.levels;
    if (lv.length >= LIMITS.levels.maxLength) return;
    const next = [...lv, Math.min(LIMITS.levels.max, (lv[lv.length - 1] || 1) * 2)];
    draftLevels = next;
    if (commit({ levels: next })) renderLevels(next, true);
  });
  lvDel.addEventListener('click', () => {
    const lv = draftLevels ?? store.get().params.levels;
    if (lv.length <= LIMITS.levels.minLength) return;
    const next = lv.slice(0, -1);
    draftLevels = next;
    commit({ levels: next });
    renderLevels(next, true);
  });

  function renderLevels(levels, force = false) {
    if (!force && levelsHost.contains(document.activeElement)) return;
    levelsHost.replaceChildren(...levels.map((q, i) => {
      const input = h('input', { type: 'text', inputMode: 'numeric', value: String(q), 'aria-label': `Q${i} 时间片` });
      input.addEventListener('input', () => {
        const values = [...levelsHost.querySelectorAll('input')].map((el) => intOf(el.value));
        draftLevels = values;
        commit({ levels: values });
      });
      return h('label.level-chip', h('b', 'Q' + i), input);
    }));
    lvAdd.disabled = levels.length >= LIMITS.levels.maxLength;
    lvDel.disabled = levels.length <= LIMITS.levels.minLength;
  }

  function setIfIdle(input, value) {
    if (document.activeElement !== input) input.value = String(value);
  }

  return {
    render(state) {
      const { params, compare, compareMetric, workload } = state;
      const info = ALGORITHM_INFO[params.algorithm];
      // 算法键
      for (const b of metricSeg.children) b.setAttribute('aria-pressed', String(b.dataset.k === compareMetric));
      const rows = compare.rows;
      const values = rows ? rows.map((r) => r[compareMetric]) : [];
      const max = Math.max(...values, 1e-9);
      const min = Math.min(...values);
      for (const a of ALGORITHMS) {
        const k = keys.get(a);
        k.btn.setAttribute('aria-pressed', String(a === params.algorithm));
        const row = rows?.find((r) => r.algorithm === a);
        k.meter.style.width = row ? `${(100 * row[compareMetric]) / max}%` : '0%';
        k.val.textContent = row ? fmt(row[compareMetric]) : '—';
        k.val.classList.toggle('best', Boolean(row) && Math.abs(row[compareMetric] - min) < 1e-9);
        const wake = row?.wakeWait ? (row.wakeWait.count ? `，唤醒等待 ${fmt(row.wakeWait.mean)}（${row.wakeWait.count} 次）` : '，唤醒等待无样本') : '';
        k.btn.title = row ? `${a}：平均周转 ${fmt(row.turnaround)}，带权 ${fmt(row.weighted)}，等待 ${fmt(row.waiting)}，响应 ${fmt(row.response)}${wake}` : a;
      }
      algoPanel.classList.toggle('busy', compare.status === 'loading');
      const metricLabel = METRICS.find((m) => m.key === compareMetric).long;
      compareNote.textContent = compare.status === 'error' ? '均值速览暂不可用：' + compare.error
        : rows ? `条形为当前负载与参数下各算法的${metricLabel}，越短越好` : '连接后端后显示 7 种算法的均值速览';

      // 参数
      setIfIdle(quantumIn, params.quantum);
      if (document.activeElement !== costIn) costIn.value = String(params.switchCost);
      costOut.textContent = fmt(params.switchCost);
      setIfIdle(boostIn, params.boost);
      if (!draftLevels) renderLevels(params.levels);
      const rel = new Set(info.params);
      quantumParam.dataset.relevant = String(rel.has('quantum'));
      levelsParam.dataset.relevant = String(rel.has('levels'));
      boostParam.dataset.relevant = String(rel.has('boost'));
      for (const p of [quantumParam, levelsParam, boostParam]) {
        const scope = p.querySelector('.scope');
        scope.textContent = p.dataset.relevant === 'true' ? `${params.algorithm} 使用中` : `仅 ${p === quantumParam ? 'RR' : 'MLFQ'} 使用`;
      }

      // 规则
      ruleTitle.replaceChildren(h('b', params.algorithm), h('span', info.name), h('span.tag', info.preemptive ? '抢占式' : '非抢占'));
      ruleList.replaceChildren(...info.rules.map((r) => h('li', r)));

      // 工作负载
      const n = workload.processes.length;
      wlText.replaceChildren(h('b', `${n} 个进程`), h('span.hint', `　${workload.source}`));
      wlChart.innerHTML = demandSvg(workload.processes, { width: 266, height: 36, compact: true });
    },
  };
}
