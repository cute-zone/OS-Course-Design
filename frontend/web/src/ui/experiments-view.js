// 量化实验视图：切换开销排名变化、RR 时间片扫描、负载敏感性、MLFQ 参数对比
import { h, esc, button, downloadText, toast, stamp, showTip, hideTip, tipRows } from './dom.js';
import { SERIES, EMPHASIS, PROCESS_COLORS, INK, INK_2, INK_3, PANEL, WELL, RULE } from './palette.js';
import { niceTicks, linear, yGrid, xGrid, baseline, svgOpen } from './charts.js';
import { standaloneSvg, downloadSvgAsPng } from './export.js';
import { METRICS, METRIC_BY_KEY, ALGORITHMS, ALGORITHM_INFO } from '../model/constants.js';
import { rankShift, rankBy, rrSummary, conclusions, experimentsToCsv, fmt, fmtWake, describeMixed } from '../model/analysis.js';
import { toCsv } from '../model/io.js';

const LINE = PROCESS_COLORS[0];
const HALO = `stroke="${PANEL}" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke"`;

export function createExperimentsView(root, { store, actions }) {
  let metric = 'turnaround';
  let hoverQ = null;

  // —— 顶部筛选与运行条 ——
  const metricSeg = h('div.seg', { role: 'group', 'aria-label': '对比指标' },
    ...METRICS.map((m) => h('button', { type: 'button', dataset: { k: m.key } }, m.long)));
  metricSeg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { metric = b.dataset.k; render(store.get()); } });
  const inputInfo = h('div.exp-input');
  const runBtn = button('运行全部实验', { cls: 'solid big', onClick: () => actions.runExperiments() });
  const stdBtn = button('改用 10 进程标准实验集', { onClick: () => actions.useStandardForExperiments() });
  const head = h('section.panel.exp-head',
    inputInfo, h('span.grow'),
    h('div.field', h('span', '对比指标'), metricSeg),
    stdBtn, runBtn,
    button('CSV', { iconName: 'download', title: '导出全部实验数据（CSV）', onClick: exportCsvAll }),
    button('JSON', { iconName: 'download', title: '导出后端原始响应（JSON）', onClick: exportJsonAll }),
  );

  const panel = (cls, title, hint, tools = []) => {
    const body = h('div.chart-wrap');
    const findings = h('ul.findings');
    const el = h('section.panel.' + cls, h('div.panel-head', h('h2', title), hint ? h('span.hint', hint) : null, h('div.tools', ...tools)), body, findings);
    el.body = body;
    el.findings = findings;
    return el;
  };
  const pngBtn = (key, title) => button('PNG', { iconName: 'image', title: `导出“${title}” PNG`, onClick: () => exportPng(key, title) });

  const A = panel('exp-a', '切换开销 0 → 0.5：排名变化', '同一负载，左右两列分别按指标从优到劣排序', [pngBtn('a', '切换开销排名变化')]);
  const Aside = h('section.panel.exp-a-side', h('div.panel-head', h('h2', '7 算法对比表'), h('div.tools', button('CSV', { iconName: 'download', onClick: () => exportSection('a') }))), h('div.table-wrap'));
  const B = panel('exp-b', 'RR 时间片扫描 q = 1–20', '四个指标各自坐标；实心点为最优，空心圈为拐点', [pngBtn('b', 'RR 时间片扫描'), button('CSV', { iconName: 'download', onClick: () => exportSection('b') })]);
  const C = panel('exp-c', '负载敏感性：CPU 密集 vs I/O 密集', 'I/O 组每运行 2 单位阻塞 3 单位；灰底为 MLFQ', [pngBtn('c', '负载敏感性'), button('CSV', { iconName: 'download', onClick: () => exportSection('c') })]);
  const D = panel('exp-d', 'MLFQ 参数对比', '三组 levels × 两种负载', [pngBtn('d', 'MLFQ 参数对比'), button('CSV', { iconName: 'download', onClick: () => exportSection('d') })]);
  const E = panel('exp-e', '混合负载：交互进程的 I/O 唤醒等待', '后端固定六进程样例；唤醒等待 = I/O 结束到重新获得 CPU 的时间，含切换开销', [
    button('在回放中查看', { title: '把这组六进程载入工作负载，用 MLFQ 回放', onClick: replayMixed }),
    pngBtn('e', '混合负载唤醒等待'),
    button('CSV', { iconName: 'download', onClick: () => exportSection('e') }),
  ]);
  const empty = h('section.panel.exp-empty', h('div.empty-state'));
  root.replaceChildren(head, empty, A, Aside, B, C, D, E);
  const PANELS = [A, Aside, B, C, D, E];

  // —— 图 A：斜率图 ——
  function chartA(data, width) {
    const rows = rankShift(data.baseline, data.switching, metric);
    const left = [...rows].sort((a, b) => a.before - b.before || ALGORITHMS.indexOf(a.algorithm) - ALGORITHMS.indexOf(b.algorithm));
    const right = [...rows].sort((a, b) => a.after - b.after || ALGORITHMS.indexOf(a.algorithm) - ALGORITHMS.indexOf(b.algorithm));
    const rowH = 36;
    const top = 44;
    const height = top + rows.length * rowH + 8;
    const side = Math.min(180, width * 0.3);
    const xL = side, xR = width - side;
    const yOf = (list, a) => top + list.findIndex((r) => r.algorithm === a) * rowH + rowH / 2;
    let s = svgOpen(width, height, `切换开销 0 与 0.5 下 7 种算法的${METRIC_BY_KEY[metric].long}排名变化`);
    s += `<text x="${xL}" y="18" text-anchor="middle" font-size="12" font-weight="650" fill="${INK}">切换开销 0</text>`;
    s += `<text x="${xR}" y="18" text-anchor="middle" font-size="12" font-weight="650" fill="${INK}">切换开销 0.5</text>`;
    s += `<line x1="${xL}" x2="${xL}" y1="28" y2="${height - 6}" stroke="${RULE}"/><line x1="${xR}" x2="${xR}" y1="28" y2="${height - 6}" stroke="${RULE}"/>`;
    const order = [...rows].sort((a, b) => (a.delta > 0) - (b.delta > 0));
    for (const r of order) {
      const y0 = yOf(left, r.algorithm), y1 = yOf(right, r.algorithm);
      const drop = r.delta > 0, up = r.delta < 0;
      const color = drop ? EMPHASIS : up ? INK : INK_3;
      const w = drop ? 2.5 : up ? 2 : 1.5;
      s += `<g data-tip="a" data-alg="${r.algorithm}">`;
      s += `<line x1="${xL}" x2="${xR}" y1="${y0}" y2="${y1}" stroke="transparent" stroke-width="16"/>`;
      s += `<line x1="${xL}" x2="${xR}" y1="${y0}" y2="${y1}" stroke="${color}" stroke-width="${w}"/>`;
      s += `<circle cx="${xL}" cy="${y0}" r="4.5" fill="${color}" stroke="${PANEL}" stroke-width="2"/><circle cx="${xR}" cy="${y1}" r="4.5" fill="${color}" stroke="${PANEL}" stroke-width="2"/>`;
      const strong = drop || up ? ' font-weight="700"' : ' font-weight="600"';
      s += `<text x="${xL - 12}" y="${y0 + 4}" text-anchor="end" font-size="12.5" fill="${INK}"><tspan fill="${INK_2}" font-weight="400" style="font-variant-numeric:tabular-nums">${fmt(r.before)}</tspan><tspan dx="8"${strong}>${r.algorithm}</tspan></text>`;
      s += `<text x="${xL - side + 6}" y="${y0 + 4}" font-size="11" fill="${INK_3}">${r.rankBefore}</text>`;
      s += `<text x="${xR + 12}" y="${y1 + 4}" font-size="12.5" fill="${INK}"><tspan${strong}>${r.algorithm}</tspan><tspan dx="8" fill="${INK_2}" font-weight="400" style="font-variant-numeric:tabular-nums">${fmt(r.after)}</tspan></text>`;
      if (r.delta) s += `<text x="${width - 6}" y="${y1 + 4}" text-anchor="end" font-size="11.5" font-weight="700" fill="${drop ? EMPHASIS : INK}">${drop ? '↓' : '↑'}${Math.abs(r.delta)}</text>`;
      s += '</g>';
    }
    s += '</svg>';
    return { svg: s, rows };
  }

  function tableA(rows, switches) {
    const maxPct = Math.max(...rows.map((r) => r.increasePct ?? 0), 1e-9);
    let html = `<table class="data shift-table"><thead><tr><th scope="col">算法</th><th scope="col">开销 0</th><th scope="col">开销 0.5</th><th scope="col">增幅</th>${switches ? '<th scope="col" title="开销 0.5 时 timeline 中上下文切换段的数量">切换次数</th>' : ''}<th scope="col">名次</th></tr></thead><tbody>`;
    for (const r of rows) {
      const cls = r.delta > 0 ? 'up' : r.delta < 0 ? 'down' : '';
      const pctWidth = r.increasePct !== null ? (100 * r.increasePct / maxPct) : (r.increase > 0 ? 100 : 0);
      const bar = `<span class="inc-bar"><i style="width:${pctWidth.toFixed(1)}%"></i></span>`;
      const incText = r.increasePct !== null ? `+${fmt(r.increasePct * 100, 1)}%` : (r.increase > 0 ? `+${fmt(r.increase, 3)}` : '—');
      html += `<tr><td><b>${r.algorithm}</b></td><td>${fmt(r.before, 3)}</td><td>${fmt(r.after, 3)}</td><td class="inc">${bar}${incText}</td>` +
        (switches ? `<td>${switches[r.algorithm]?.count ?? '—'}</td>` : '') +
        `<td class="${cls}">${r.rankBefore} → ${r.rankAfter}${r.delta > 0 ? ` ↓${r.delta}` : r.delta < 0 ? ` ↑${-r.delta}` : ''}</td></tr>`;
    }
    return html + '</tbody></table>';
  }

  // —— 图 B：RR 扫描小多图 ——
  function chartB(data, width, currentQ) {
    const cols = width >= 1000 ? 4 : width >= 560 ? 2 : 1;
    const cw = Math.floor(width / cols);
    const ch = 214;
    const rowsN = Math.ceil(METRICS.length / cols);
    const height = rowsN * ch;
    const m = { l: 46, r: 16, t: 52, b: 34 };
    let s = svgOpen(width, height, 'RR 时间片 1–20 扫描下的四项平均指标');
    const geoms = [];
    METRICS.forEach((met, i) => {
      const ox = (i % cols) * cw, oy = Math.floor(i / cols) * ch;
      const ys = data.rr.map((r) => r[met.key]);
      const lo = Math.min(...ys), hi = Math.max(...ys);
      const pad = (hi - lo) * 0.12 || 1;
      const yt = niceTicks(Math.max(0, lo - pad), hi + pad, 4);
      const x = linear([1, 20], [ox + m.l, ox + cw - m.r]);
      const y = linear([yt.lo, yt.hi], [oy + ch - m.b, oy + m.t]);
      const sum = rrSummary(data.rr, met.key);
      geoms.push({ x, y, key: met.key, ox, oy, cw, ch, m });
      s += `<text x="${ox + 4}" y="${oy + 16}" font-size="13" font-weight="650" fill="${INK}">${met.long}</text>`;
      const kneeText = !sum.knee ? '，无明显拐点' : sum.knee.quantum === sum.best.quantum ? '，即拐点' : `，拐点 q = ${sum.knee.quantum}`;
      s += `<text x="${ox + 4}" y="${oy + 31}" font-size="11.5" fill="${INK_2}">最优 q = ${sum.best.quantum}（${fmt(sum.best.value)}）${kneeText}</text>`;
      s += yGrid(yt.ticks, y, ox + m.l, ox + cw - m.r);
      s += xGrid([1, 5, 10, 15, 20], x, oy + m.t, oy + ch - m.b);
      s += baseline(ox + m.l, ox + cw - m.r, oy + ch - m.b);
      if (currentQ >= 1 && currentQ <= 20) {
        s += `<line x1="${x(currentQ)}" x2="${x(currentQ)}" y1="${oy + m.t}" y2="${oy + ch - m.b}" stroke="${INK_3}" stroke-width="1"/>`;
        s += `<text x="${x(currentQ) + 4}" y="${oy + m.t + 10}" font-size="10" fill="${INK_3}">当前 q</text>`;
      }
      const d = data.rr.map((r, k) => `${k ? 'L' : 'M'}${x(r.quantum).toFixed(1)} ${y(r[met.key]).toFixed(1)}`).join('');
      s += `<path d="${d}" fill="none" stroke="${LINE}" stroke-width="2" stroke-linejoin="round"/>`;
      for (const r of data.rr) s += `<circle cx="${x(r.quantum)}" cy="${y(r[met.key])}" r="2.2" fill="${LINE}"/>`;
      const sameKnee = sum.knee && sum.knee.quantum === sum.best.quantum;
      if (sum.knee && !sameKnee) {
        const kx = x(sum.knee.quantum), ky = y(sum.knee.value);
        s += `<circle cx="${kx}" cy="${ky}" r="7" fill="none" stroke="${INK}" stroke-width="1.6"/>`;
        s += `<text x="${kx}" y="${ky - 12}" text-anchor="middle" font-size="11" font-weight="650" fill="${INK}" ${HALO}>拐点</text>`;
      }
      const bx = x(sum.best.quantum), by = y(sum.best.value);
      s += `<circle cx="${bx}" cy="${by}" r="5.5" fill="${INK}" stroke="${PANEL}" stroke-width="2"/>`;
      if (sameKnee) s += `<circle cx="${bx}" cy="${by}" r="9" fill="none" stroke="${INK}" stroke-width="1.4"/>`;
      const lab = sameKnee ? '最优拐点' : '最优';
      const below = by < oy + m.t + 30;
      s += `<text x="${Math.min(Math.max(bx, ox + m.l + 24), ox + cw - m.r - 24)}" y="${below ? by + 24 : by - 13}" text-anchor="middle" font-size="11" font-weight="650" fill="${INK}" ${HALO}>${lab}</text>`;
      s += `<g data-export="skip" class="hover-${met.key}"></g>`;
      s += `<rect data-hit="b" data-i="${i}" x="${ox + m.l}" y="${oy + m.t}" width="${cw - m.l - m.r}" height="${ch - m.t - m.b}" fill="transparent" data-export="skip"/>`;
    });
    s += '</svg>';
    return { svg: s, geoms };
  }

  // —— 图 C：哑铃图小多图（四项指标各一张，MLFQ 行高亮）——
  function chartC(data, width) {
    const cpu = data.loads.cpu.comparison, io = data.loads.io.comparison;
    const cols = width >= 560 ? 2 : 1;
    const cw = Math.floor(width / cols);
    const rowH = 25, top = 58, m = { l: 80, r: 20 };
    const ch = top + ALGORITHMS.length * rowH + 26;
    const height = 26 + Math.ceil(METRICS.length / cols) * ch;
    let s = svgOpen(width, height, '两种负载下 7 种算法的四项平均指标');
    s += `<circle cx="6" cy="10" r="5" fill="${SERIES.cpu}"/><text x="16" y="14" font-size="12" fill="${INK_2}">CPU 密集</text>`;
    s += `<circle cx="96" cy="10" r="5" fill="${SERIES.io}"/><text x="106" y="14" font-size="12" fill="${INK_2}">I/O 密集</text>`;
    METRICS.forEach((met, i) => {
      const ox = (i % cols) * cw, oy = 26 + Math.floor(i / cols) * ch;
      const k = met.key;
      const max = Math.max(...cpu.map((r) => r[k]), ...io.map((r) => r[k]));
      const xt = niceTicks(0, max, 4);
      const x = linear([0, xt.hi], [ox + m.l, ox + cw - m.r]);
      const rc = rankBy(cpu, k), ri = rankBy(io, k);
      const selected = k === metric;
      s += `<text x="${ox + 4}" y="${oy + 18}" font-size="13" font-weight="${selected ? 750 : 600}" fill="${INK}">${met.long}${selected ? '（当前指标）' : ''}</text>`;
      const mc = cpu.find((r) => r.algorithm === 'MLFQ'), mi = io.find((r) => r.algorithm === 'MLFQ');
      s += `<text x="${ox + 4}" y="${oy + 35}" font-size="11.5" fill="${INK_2}">MLFQ：CPU ${fmt(mc[k])}（第 ${rc.get('MLFQ')} 名），I/O ${fmt(mi[k])}（第 ${ri.get('MLFQ')} 名）</text>`;
      s += xGrid(xt.ticks, x, oy + top - 6, oy + top + ALGORITHMS.length * rowH);
      ALGORITHMS.forEach((a, j) => {
        const c = cpu.find((r) => r.algorithm === a), o = io.find((r) => r.algorithm === a);
        if (!c || !o) return;
        const y = oy + top + j * rowH + rowH / 2;
        const hl = a === 'MLFQ';
        s += `<g data-tip="c" data-alg="${a}" data-k="${k}">`;
        s += `<rect x="${ox}" y="${y - rowH / 2}" width="${cw - 8}" height="${rowH}" fill="${hl ? WELL : 'transparent'}"/>`;
        s += `<text x="${ox + m.l - 12}" y="${y + 4}" text-anchor="end" font-size="11.5" font-weight="${hl ? 750 : 550}" fill="${INK}">${a}</text>`;
        s += `<line x1="${x(c[k])}" x2="${x(o[k])}" y1="${y}" y2="${y}" stroke="${INK_3}" stroke-width="2"/>`;
        s += `<circle cx="${x(c[k])}" cy="${y}" r="4.8" fill="${SERIES.cpu}" stroke="${PANEL}" stroke-width="2"/>`;
        s += `<circle cx="${x(o[k])}" cy="${y}" r="4.8" fill="${SERIES.io}" stroke="${PANEL}" stroke-width="2"/>`;
        s += '</g>';
      });
    });
    s += '</svg>';
    return { svg: s };
  }

  // —— 图 D：MLFQ 分组条形 ——
  function chartD(data, width) {
    const groups = data.loads.cpu.mlfq.map((r, i) => ({ levels: r.levels, cpu: r, io: data.loads.io.mlfq[i] }));
    const top = 34, groupH = 64, m = { l: 92, r: 64 };
    const height = top + groups.length * groupH + 26;
    const max = Math.max(...groups.flatMap((g) => [g.cpu[metric], g.io[metric]]));
    const xt = niceTicks(0, max, 5);
    const x = linear([0, xt.hi], [m.l, width - m.r]);
    let s = svgOpen(width, height, `三组 MLFQ 参数在两种负载下的${METRIC_BY_KEY[metric].long}`);
    s += `<rect x="${m.l}" y="7" width="12" height="10" rx="2" fill="${SERIES.cpu}"/><text x="${m.l + 18}" y="16" font-size="12" fill="${INK_2}">CPU 密集</text>`;
    s += `<rect x="${m.l + 92}" y="7" width="12" height="10" rx="2" fill="${SERIES.io}"/><text x="${m.l + 110}" y="16" font-size="12" fill="${INK_2}">I/O 密集</text>`;
    s += xGrid(xt.ticks, x, top - 4, top + groups.length * groupH);
    const bestCpu = Math.min(...groups.map((g) => g.cpu[metric]));
    const bestIo = Math.min(...groups.map((g) => g.io[metric]));
    groups.forEach((g, i) => {
      const y = top + i * groupH + 10;
      s += `<g data-tip="d" data-i="${i}"><rect x="0" y="${y - 8}" width="${width}" height="${groupH - 4}" fill="transparent"/>`;
      s += `<text x="${m.l - 12}" y="${y + 21}" text-anchor="end" font-size="12.5" font-weight="650" fill="${INK}">[${g.levels.join(', ')}]</text>`;
      for (const [k, yy] of [['cpu', y], ['io', y + 22]]) {
        const v = g[k][metric];
        const best = Math.abs(v - (k === 'cpu' ? bestCpu : bestIo)) < 1e-9;
        s += `<rect x="${m.l}" y="${yy}" width="${Math.max(1, x(v) - m.l)}" height="18" rx="3" fill="${SERIES[k]}"/>`;
        s += `<text x="${x(v) + 6}" y="${yy + 13}" font-size="11.5" font-weight="${best ? 700 : 400}" fill="${best ? INK : INK_2}">${fmt(v)}${best ? ' 最优' : ''}</text>`;
      }
      s += '</g>';
    });
    s += baseline(m.l, m.l, top);
    s += `<line x1="${m.l}" x2="${m.l}" y1="${top - 4}" y2="${top + groups.length * groupH}" stroke="${RULE}"/>`;
    s += '</svg>';
    return { svg: s, groups };
  }

  // —— 图 E：混合负载，唤醒等待与平均响应并排（MLFQ、RR 深色强调）——
  function chartE(mixed, width) {
    const rows = mixed.comparison;
    const cols = width >= 760 ? 2 : 1;
    const cw = Math.floor(width / cols);
    const rowH = 28, top = 44, m = { l: 84, r: 76 };
    const ch = top + rows.length * rowH + 30;
    const height = Math.ceil(2 / cols) * ch;
    const facets = [
      { title: '平均唤醒等待', sub: '每次 I/O 结束到再次获得 CPU，越小越好', value: (r) => (r.wakeWait?.count ? r.wakeWait.mean : null), label: (r) => (r.wakeWait?.count ? `${fmt(r.wakeWait.mean)}（${r.wakeWait.count} 次）` : '无样本') },
      { title: '平均响应时间', sub: '首次获得 CPU 的延迟，越小越好', value: (r) => r.response, label: (r) => fmt(r.response) },
    ];
    const tone = (a) => (a === 'MLFQ' ? INK : a === 'RR' ? INK_2 : '#b8bfc4');
    let s = svgOpen(width, height, '混合负载下 7 种算法的平均唤醒等待与平均响应时间');
    facets.forEach((f, i) => {
      const ox = (i % cols) * cw, oy = Math.floor(i / cols) * ch;
      const vals = rows.map(f.value).filter((v) => v !== null);
      const xt = niceTicks(0, Math.max(...vals, 1), 4);
      const x = linear([0, xt.hi], [ox + m.l, ox + cw - m.r]);
      s += `<text x="${ox + 4}" y="${oy + 16}" font-size="13" font-weight="650" fill="${INK}">${f.title}</text>`;
      s += `<text x="${ox + 4}" y="${oy + 32}" font-size="11.5" fill="${INK_2}">${f.sub}</text>`;
      s += xGrid(xt.ticks, x, oy + top - 4, oy + top + rows.length * rowH);
      rows.forEach((r, j) => {
        const y = oy + top + j * rowH + 5;
        const v = f.value(r);
        const strong = r.algorithm === 'MLFQ' || r.algorithm === 'RR';
        s += `<g data-tip="e" data-alg="${r.algorithm}"><rect x="${ox}" y="${y - 5}" width="${cw - 8}" height="${rowH}" fill="transparent"/>`;
        s += `<text x="${ox + m.l - 12}" y="${y + 13}" text-anchor="end" font-size="12" font-weight="${strong ? 750 : 550}" fill="${INK}">${r.algorithm}</text>`;
        if (v === null) {
          s += `<text x="${ox + m.l + 4}" y="${y + 13}" font-size="11.5" fill="${INK_3}">无样本</text>`;
        } else {
          s += `<rect x="${ox + m.l}" y="${y}" width="${Math.max(1.5, x(v) - ox - m.l)}" height="18" rx="3" fill="${tone(r.algorithm)}"/>`;
          s += `<text x="${x(v) + 6}" y="${y + 13}" font-size="11.5" font-weight="${strong ? 700 : 400}" fill="${strong ? INK : INK_2}" ${HALO}>${f.label(r)}</text>`;
        }
        s += '</g>';
      });
      s += `<line x1="${ox + m.l}" x2="${ox + m.l}" y1="${oy + top - 4}" y2="${oy + top + rows.length * rowH}" stroke="${RULE}"/>`;
    });
    return { svg: s + '</svg>' };
  }

  function replayMixed() {
    const mixed = store.get().experiments.data?.loads?.mixed;
    if (!mixed) return;
    const procs = mixed.processes.map((p) => ({ priority: 0, ioEvery: 0, ioDuration: 0, ...p }));
    actions.setWorkload(procs, '混合负载样例（后端固定六进程）', { params: { ...mixed.params, algorithm: 'MLFQ' } });
    location.hash = '#replay';
  }

  function dataTable(head, rows) {
    return `<details style="padding:0 14px 10px"><summary class="hint" style="cursor:pointer">查看数据表</summary><div class="table-wrap"><table class="data"><thead><tr>${head.map((x) => `<th scope="col">${esc(x)}</th>`).join('')}</tr></thead><tbody>` +
      rows.map((r) => '<tr>' + r.map((c, i) => `<td>${i === 0 ? `<b>${esc(c)}</b>` : esc(typeof c === 'number' ? fmt(c, 3) : c)}</td>`).join('') + '</tr>').join('') + '</tbody></table></div></details>';
  }

  // —— 交互 ——
  let geomsB = [];
  function bindHover() {
    A.body.onpointermove = (e) => {
      const g = e.target.closest?.('[data-tip="a"]');
      if (!g) return hideTip();
      const r = lastShift.find((x) => x.algorithm === g.dataset.alg);
      const pctStr = r.increasePct !== null ? `（+${fmt(r.increasePct * 100, 1)}%）` : '';
      showTip(`<b>${r.algorithm}</b> ${ALGORITHM_INFO[r.algorithm].name}` + tipRows([
        ['开销 0', `${fmt(r.before, 3)}（第 ${r.rankBefore} 名）`], ['开销 0.5', `${fmt(r.after, 3)}（第 ${r.rankAfter} 名）`], ['增幅', `+${fmt(r.increase, 3)}${pctStr}`],
      ]), e.clientX, e.clientY);
    };
    A.body.onpointerleave = hideTip;
    C.body.onpointermove = (e) => {
      const g = e.target.closest?.('[data-tip="c"]');
      if (!g) return hideTip();
      const data = store.get().experiments.data;
      const a = g.dataset.alg;
      const c = data.loads.cpu.comparison.find((r) => r.algorithm === a), o = data.loads.io.comparison.find((r) => r.algorithm === a);
      const k = g.dataset.k;
      showTip(`<b>${a}</b> ${METRIC_BY_KEY[k].long}` + tipRows([['CPU 密集', `${fmt(c[k], 3)}（第 ${rankBy(data.loads.cpu.comparison, k).get(a)} 名）`], ['I/O 密集', `${fmt(o[k], 3)}（第 ${rankBy(data.loads.io.comparison, k).get(a)} 名）`]]), e.clientX, e.clientY);
    };
    C.body.onpointerleave = hideTip;
    D.body.onpointermove = (e) => {
      const g = e.target.closest?.('[data-tip="d"]');
      if (!g) return hideTip();
      const data = store.get().experiments.data;
      const i = Number(g.dataset.i);
      const c = data.loads.cpu.mlfq[i], o = data.loads.io.mlfq[i];
      showTip(`<b>MLFQ [${c.levels.join(', ')}]</b>` + tipRows(METRICS.map((mm) => [mm.label, `CPU ${fmt(c[mm.key])} / I/O ${fmt(o[mm.key])}`])), e.clientX, e.clientY);
    };
    D.body.onpointerleave = hideTip;
    E.body.onpointermove = (e) => {
      const g = e.target.closest?.('[data-tip="e"]');
      if (!g) return hideTip();
      const r = store.get().experiments.data.loads.mixed.comparison.find((x) => x.algorithm === g.dataset.alg);
      showTip(`<b>${r.algorithm}</b> 混合负载` + tipRows([
        ['唤醒次数', String(r.wakeWait?.count ?? 0)], ['平均唤醒等待', fmtWake(r.wakeWait, 3)],
        ...METRICS.map((mm) => [mm.long, fmt(r[mm.key], 3)]),
      ]), e.clientX, e.clientY);
    };
    E.body.onpointerleave = hideTip;
    B.body.onpointermove = (e) => {
      const hit = e.target.closest?.('[data-hit="b"]');
      if (!hit) { setHoverQ(null); return hideTip(); }
      const g = geomsB[Number(hit.dataset.i)];
      const svgEl = B.body.querySelector('svg');
      const rect = svgEl.getBoundingClientRect();
      const px = e.clientX - rect.left;
      let best = 1, dist = Infinity;
      for (let q = 1; q <= 20; q++) { const d = Math.abs(g.x(q) - px); if (d < dist) { dist = d; best = q; } }
      setHoverQ(best);
      const r = store.get().experiments.data.rr[best - 1];
      showTip(`<b>RR q = ${best}</b>` + tipRows(METRICS.map((mm) => [mm.long, fmt(r[mm.key], 3)])), e.clientX, e.clientY);
    };
    B.body.onpointerleave = () => { setHoverQ(null); hideTip(); };
  }
  function setHoverQ(q) {
    if (q === hoverQ) return;
    hoverQ = q;
    const data = store.get().experiments.data;
    for (const g of geomsB) {
      const layer = B.body.querySelector(`.hover-${g.key}`);
      if (!layer) continue;
      if (q === null) { layer.innerHTML = ''; continue; }
      const v = data.rr[q - 1][g.key];
      layer.innerHTML = `<line x1="${g.x(q)}" x2="${g.x(q)}" y1="${g.oy + g.m.t}" y2="${g.oy + g.ch - g.m.b}" stroke="${INK}" stroke-width="1"/>` +
        `<circle cx="${g.x(q)}" cy="${g.y(v)}" r="5" fill="${PANEL}" stroke="${LINE}" stroke-width="2.5"/>`;
    }
  }
  bindHover();

  // —— 导出 ——
  function context() {
    const ex = store.get().experiments;
    const p = ex.input?.params;
    return p ? `${ex.input.processes.length} 个进程（${ex.input.source}），quantum=${p.quantum}，levels=[${p.levels.join(',')}]，boost=${p.boost}` : '';
  }
  async function exportPng(key, title) {
    const el = { a: A, b: B, c: C, d: D, e: E }[key].body.querySelector('svg');
    if (!el) return;
    try {
      const sub = key === 'e' ? describeMixed(store.get().experiments.data.loads.mixed)
        : `${context()}；指标：${key === 'b' ? '四项平均指标' : METRIC_BY_KEY[metric].long}`;
      const { svg, width, height } = standaloneSvg(el, { title, subtitle: sub });
      await downloadSvgAsPng(svg, width, height, `exp-${key}-${stamp()}.png`);
      toast(`已导出“${title}” PNG`);
    } catch (err) {
      toast('导出失败：' + err.message, { kind: 'error' });
    }
  }
  function exportCsvAll() {
    const data = store.get().experiments.data;
    if (!data) return;
    downloadText(experimentsToCsv(data, { description: context() }), `experiments-${stamp()}.csv`, 'text/csv');
    toast('已导出全部实验数据 CSV');
  }
  function exportJsonAll() {
    const ex = store.get().experiments;
    if (!ex.data) return;
    downloadText(JSON.stringify({ request: ex.request, response: ex.raw ?? ex.data }, null, 2), `experiments-${stamp()}.json`, 'application/json');
  }
  function exportSection(key) {
    const data = store.get().experiments.data;
    if (!data) return;
    const head = ['algorithm / config', ...METRICS.map((m) => m.long)];
    const vals = (r) => METRICS.map((m) => r[m.key]);
    let csv;
    if (key === 'a') csv = toCsv(['switchCost', ...head], [...data.baseline.map((r) => [0, r.algorithm, ...vals(r)]), ...data.switching.map((r) => [0.5, r.algorithm, ...vals(r)])]);
    else if (key === 'b') csv = toCsv(['quantum', ...METRICS.map((m) => m.long)], data.rr.map((r) => [r.quantum, ...vals(r)]));
    else if (key === 'c') csv = toCsv(['load', ...head], ['cpu', 'io'].flatMap((l) => data.loads[l].comparison.map((r) => [l, r.algorithm, ...vals(r)])));
    else if (key === 'e') csv = toCsv(['algorithm', ...METRICS.map((m) => m.long), '唤醒次数', '平均唤醒等待'], data.loads.mixed.comparison.map((r) => [r.algorithm, ...vals(r), r.wakeWait?.count ?? '', r.wakeWait?.mean ?? '']));
    else csv = toCsv(['load', 'levels', ...METRICS.map((m) => m.long)], ['cpu', 'io'].flatMap((l) => data.loads[l].mlfq.map((r) => [l, '[' + r.levels.join(' ') + ']', ...vals(r)])));
    downloadText(csv, `exp-${key}-${stamp()}.csv`, 'text/csv');
  }

  let lastShift = [];
  function render(state) {
    const ex = state.experiments;
    for (const b of metricSeg.children) b.setAttribute('aria-pressed', String(b.dataset.k === metric));
    const wl = state.workload;
    const stale = ex.data && ex.inputKey !== actions.experimentKey();
    inputInfo.replaceChildren(
      h('b', ex.data ? `数据：${ex.input.processes.length} 个进程，${ex.input.source}` : `将使用当前工作负载：${wl.processes.length} 个进程`),
      h('span', ex.data
        ? `quantum=${ex.input.params.quantum}，levels=[${ex.input.params.levels.join(', ')}]，boost=${ex.input.params.boost}${stale ? '。工作负载或参数已变化，可重新运行' : ''}`
        : '实验固定比较切换开销 0 与 0.5、q = 1–20、CPU/IO 两组负载与三组 MLFQ 参数'),
    );
    runBtn.textContent = ex.status === 'loading' ? '运行中…' : ex.data ? '重新运行' : '运行全部实验';
    runBtn.disabled = ex.status === 'loading';
    for (const p of PANELS) p.classList.toggle('busy', ex.status === 'loading');

    const show = Boolean(ex.data);
    empty.hidden = show;
    for (const p of PANELS) p.hidden = !show;
    E.hidden = !show || !ex.data?.loads?.mixed;
    if (!show) {
      const box = empty.firstElementChild;
      if (ex.status === 'loading') box.replaceChildren(h('strong', '正在运行实验…'), h('span', '后端会依次计算 2 × 7 次对比、20 次 RR 扫描、两组负载与 6 次 MLFQ 模拟'));
      else if (ex.status === 'error') box.replaceChildren(h('strong', '实验未能完成'), h('div.err-text', ex.error), button('重试', { cls: 'solid', onClick: () => actions.runExperiments() }));
      else box.replaceChildren(h('strong', '还没有实验数据'), h('span', '用当前工作负载一键运行全部进阶实验，或先换成 10 进程标准实验集'), h('div', { style: { display: 'flex', gap: '8px' } }, button('运行全部实验', { cls: 'solid', onClick: () => actions.runExperiments() }), button('使用标准实验集并运行', { onClick: () => actions.useStandardForExperiments() })));
      return;
    }
    const data = ex.data;
    const notes = conclusions(data, metric);
    stdBtn.disabled = state.workload.source === '10 进程标准实验集' && ex.data && ex.inputKey === actions.experimentKey();
    const wA = A.body.clientWidth - 28 || 700;
    const a = chartA(data, Math.max(360, wA));
    lastShift = a.rows;
    A.body.innerHTML = a.svg;
    A.findings.replaceChildren(...notes.switching.map((t) => h('li', t)));
    Aside.querySelector('.table-wrap').innerHTML = tableA(a.rows, data.switches);

    const b = chartB(data, Math.max(320, B.body.clientWidth - 28 || 1100), state.params.quantum);
    geomsB = b.geoms;
    hoverQ = null;
    B.body.innerHTML = b.svg + dataTable(['quantum', ...METRICS.map((m) => m.long)], data.rr.map((r) => ['q=' + r.quantum, ...METRICS.map((m) => r[m.key])]));
    B.findings.replaceChildren(...notes.rr.map((t) => h('li', t)));

    const c = chartC(data, Math.max(320, C.body.clientWidth - 28 || 600));
    C.body.innerHTML = c.svg + dataTable(['算法', ...METRICS.flatMap((m) => [`${m.label}（CPU）`, `${m.label}（I/O）`])],
      ALGORITHMS.map((al) => { const cc = data.loads.cpu.comparison.find((r) => r.algorithm === al), oo = data.loads.io.comparison.find((r) => r.algorithm === al); return [al, ...METRICS.flatMap((m) => [cc[m.key], oo[m.key]])]; }));
    C.findings.replaceChildren(...notes.loads.map((t) => h('li', t)));

    const d = chartD(data, Math.max(320, D.body.clientWidth - 28 || 600));
    D.body.innerHTML = d.svg + dataTable(['levels', ...METRICS.flatMap((m) => [`${m.label}（CPU）`, `${m.label}（I/O）`])],
      d.groups.map((g) => [`[${g.levels.join(', ')}]`, ...METRICS.flatMap((m) => [g.cpu[m.key], g.io[m.key]])]));
    D.findings.replaceChildren(...notes.mlfq.map((t) => h('li', t)));

    const mixed = data.loads.mixed;
    if (mixed) {
      const e = chartE(mixed, Math.max(320, E.body.clientWidth - 28 || 1100));
      E.body.innerHTML = `<p class="hint" style="margin:2px 0 8px">${esc(describeMixed(mixed))}</p>` + e.svg +
        dataTable(['算法', '唤醒次数', '平均唤醒等待', ...METRICS.map((m) => m.long)],
          mixed.comparison.map((r) => [r.algorithm, r.wakeWait?.count ?? 0, fmtWake(r.wakeWait, 3), ...METRICS.map((m) => r[m.key])]));
      E.findings.replaceChildren(...notes.mixed.map((t) => h('li', t)));
    }
  }

  let lastW = 0;
  new ResizeObserver(() => {
    const w = root.clientWidth;
    if (Math.abs(w - lastW) > 8 && store.get().view === 'experiments') { lastW = w; render(store.get()); }
  }).observe(root);

  return { render, onShow: () => render(store.get()) };
}

