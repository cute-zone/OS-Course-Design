// 实验数据分析：排名、排名变化、最优点与拐点、结论文字、CSV/Markdown 生成。
// 输入全部来自后端 /api/compare 与 /api/experiments，这里只做展示层面的统计。
import { ALGORITHMS, METRICS, METRIC_BY_KEY } from './constants.js';
import { toCsv } from './io.js';

/** 数值显示：0.5 的倍数原样显示，其余保留两位小数并去掉多余的 0。 */
export function fmt(n, digits = 2) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (Number.isInteger(n * 2)) return String(n);
  return Number(n.toFixed(digits)).toString();
}

/** 竞赛排名（数值越小越好，并列同名次）。返回 Map(algorithm → rank)。 */
export function rankBy(rows, key) {
  const sorted = [...rows].sort((a, b) => a[key] - b[key]);
  const ranks = new Map();
  sorted.forEach((row, i) => {
    const prev = sorted[i - 1];
    const rank = prev && Math.abs(prev[key] - row[key]) < 1e-9 ? ranks.get(prev.algorithm) : i + 1;
    ranks.set(row.algorithm, rank);
  });
  return ranks;
}

/** 切换开销 0 → 0.5 的变化表（按教学顺序）。delta>0 表示排名下降（名次数字变大）。 */
export function rankShift(baseline, switching, key) {
  const r0 = rankBy(baseline, key);
  const r1 = rankBy(switching, key);
  const after = new Map(switching.map((r) => [r.algorithm, r]));
  return baseline.map((row) => {
    const next = after.get(row.algorithm);
    return {
      algorithm: row.algorithm,
      before: row[key],
      after: next?.[key],
      increase: next ? next[key] - row[key] : null,
      increasePct: next && row[key] ? (next[key] - row[key]) / row[key] : null,
      rankBefore: r0.get(row.algorithm),
      rankAfter: r1.get(row.algorithm),
      delta: r1.get(row.algorithm) - r0.get(row.algorithm),
    };
  });
}

export function argmin(values) {
  let best = -1;
  values.forEach((v, i) => { if (best < 0 || v < values[best] - 1e-12) best = i; });
  return best;
}

/**
 * 拐点（Kneedle 思路）：把曲线归一化到单位正方形，取离首尾连线最远的点。
 * 曲线几乎是直线或常数时返回 -1。
 */
export function kneeIndex(xs, ys) {
  const n = xs.length;
  if (n < 3) return -1;
  const x0 = xs[0], x1 = xs[n - 1];
  const yMin = Math.min(...ys), yMax = Math.max(...ys);
  if (yMax - yMin < 1e-9 || x1 === x0) return -1;
  const nx = xs.map((x) => (x - x0) / (x1 - x0));
  const ny = ys.map((y) => (y - yMin) / (yMax - yMin));
  const dx = nx[n - 1] - nx[0];
  const dy = ny[n - 1] - ny[0];
  const len = Math.hypot(dx, dy);
  let best = -1;
  let bestDist = 0.08; // 偏离小于 8% 视为没有明显拐点
  for (let i = 1; i < n - 1; i++) {
    const dist = Math.abs(dy * (nx[i] - nx[0]) - dx * (ny[i] - ny[0])) / len;
    if (dist > bestDist + 1e-12) { bestDist = dist; best = i; }
  }
  return best;
}

/** RR 扫描：每个指标的最优 quantum 与拐点。 */
export function rrSummary(rr, key) {
  const xs = rr.map((r) => r.quantum);
  const ys = rr.map((r) => r[key]);
  const best = argmin(ys);
  const knee = kneeIndex(xs, ys);
  return {
    key,
    best: best >= 0 ? { quantum: xs[best], value: ys[best] } : null,
    knee: knee >= 0 ? { quantum: xs[knee], value: ys[knee] } : null,
    min: Math.min(...ys),
    max: Math.max(...ys),
  };
}

function rankText(rank, total) {
  return `第 ${rank}/${total} 名`;
}

/** 根据实验数据生成可写进报告的结论句（纯数据驱动，不做主观推断）。 */
export function conclusions(data, key = 'turnaround') {
  const label = METRIC_BY_KEY[key].long;
  const out = { switching: [], rr: [], loads: [], mlfq: [], mixed: mixedConclusions(data.loads?.mixed) };

  const shift = rankShift(data.baseline, data.switching, key);
  const dropped = shift.filter((x) => x.delta > 0).sort((a, b) => b.delta - a.delta);
  const rose = shift.filter((x) => x.delta < 0);
  const rankPart = (x) => `${x.algorithm}（第 ${x.rankBefore} → ${x.rankAfter} 名）`;
  if (dropped.length) out.switching.push(`加入 0.5 切换开销后，${dropped.map(rankPart).join('、')} 的${label}排名下降。`);
  if (rose.length) out.switching.push(`${rose.map(rankPart).join('、')} 排名上升${rose.some((x) => shift.some((y) => y !== x && y.rankAfter === x.rankAfter)) ? '（含并列）' : ''}。`);
  if (!dropped.length && !rose.length) out.switching.push(`加入 0.5 切换开销后，各算法${label}的排名不变。`);
  const byIncrease = [...shift]
    .filter((x) => x.increase > 0)
    .sort((a, b) => (b.increasePct ?? Infinity) - (a.increasePct ?? Infinity) || b.increase - a.increase);
  if (byIncrease[0]) {
    const fmtInc = (x) =>
      x.increasePct === null
        ? `${x.algorithm} ${fmt(x.before)} → ${fmt(x.after)}（+${fmt(x.increase)}）`
        : `${x.algorithm} ${fmt(x.before)} → ${fmt(x.after)}（+${fmt(x.increasePct * 100, 1)}%）`;
    out.switching.push(`增幅最大：${byIncrease.slice(0, 2).map(fmtInc).join('，')}。`);
  }
  if (data.switches) {
    const counts = Object.entries(data.switches).sort((a, b) => b[1].count - a[1].count);
    out.switching.push(`开销 0.5 时上下文切换次数最多的是 ${counts.slice(0, 2).map(([a, v]) => `${a}（${v.count} 次）`).join('、')}，最少的是 ${counts[counts.length - 1][0]}（${counts[counts.length - 1][1].count} 次）。`);
  }

  for (const k of ['turnaround', 'weighted', 'waiting', 'response']) {
    const s = rrSummary(data.rr, k);
    const name = METRIC_BY_KEY[k].long;
    let text = `${name}在 q = ${s.best.quantum} 时最小（${fmt(s.best.value)}）`;
    if (s.knee && s.knee.quantum !== s.best.quantum) text += `，曲线拐点在 q = ${s.knee.quantum}（${fmt(s.knee.value)}）`;
    else if (s.knee) text += '，也是曲线拐点';
    out.rr.push(text + '。');
  }

  const { cpu, io } = data.loads;
  const total = cpu.comparison.length;
  for (const k of ['response', key === 'response' ? 'turnaround' : key]) {
    const rc = rankBy(cpu.comparison, k);
    const ri = rankBy(io.comparison, k);
    const mc = cpu.comparison.find((r) => r.algorithm === 'MLFQ');
    const mi = io.comparison.find((r) => r.algorithm === 'MLFQ');
    if (!mc || !mi) continue;
    out.loads.push(`MLFQ 的${METRIC_BY_KEY[k].long}：CPU 密集 ${fmt(mc[k])}（${rankText(rc.get('MLFQ'), total)}），I/O 密集 ${fmt(mi[k])}（${rankText(ri.get('MLFQ'), total)}）。`);
  }
  const bestIo = [...io.comparison].sort((a, b) => a.response - b.response)[0];
  if (bestIo) out.loads.push(`I/O 密集负载下平均响应时间最短的是 ${bestIo.algorithm}（${fmt(bestIo.response)}）。`);

  for (const load of ['cpu', 'io']) {
    const list = data.loads[load].mlfq;
    const best = list[argmin(list.map((r) => r[key]))];
    out.mlfq.push(`${load === 'cpu' ? 'CPU 密集' : 'I/O 密集'}负载下，${label}最小的 MLFQ 配置为 [${best.levels.join(', ')}]（${fmt(best[key])}）。`);
  }
  return out;
}

/** 唤醒等待的显示文字：没有样本时为“无样本”。 */
export function fmtWake(w, digits = 2) {
  return w && w.count ? fmt(w.mean, digits) : '无样本';
}

/** 混合负载的工作负载描述（由数据生成，不写死）。 */
export function describeMixed(mixed) {
  if (!mixed) return '';
  const ps = mixed.processes;
  const groups = new Map();
  for (const p of ps) {
    const io = p.ioEvery > 0;
    const key = io ? `io|${p.service}|${p.ioEvery}|${p.ioDuration}` : `cpu|${p.service}`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  const parts = [...groups].map(([key, n]) => {
    const [kind, service, every, dur] = key.split('|');
    return kind === 'io' ? `${n} 个交互进程（服务 ${service}，每运行 ${every} 阻塞 ${dur}）` : `${n} 个 CPU 进程（服务 ${service}）`;
  });
  const arrivals = [...new Set(ps.map((p) => p.arrival))];
  const when = arrivals.length === 1 ? `全部在 t=${arrivals[0]} 到达` : '到达时刻不同';
  const pr = mixed.params ?? {};
  const params = [pr.quantum !== undefined && `quantum=${pr.quantum}`, pr.levels && `levels=[${pr.levels.join(',')}]`, pr.boost !== undefined && `boost=${pr.boost}`, pr.switchCost !== undefined && `switchCost=${pr.switchCost}`].filter(Boolean).join('，');
  return `${ps.length} 个进程：${parts.join('，')}，${when}；${params}`;
}

export function mixedConclusions(mixed) {
  if (!mixed?.comparison?.length) return [];
  const rows = mixed.comparison;
  const out = [];
  const m = rows.find((r) => r.algorithm === 'MLFQ');
  const rr = rows.find((r) => r.algorithm === 'RR');
  if (m && rr) {
    let cmp = '';
    if (m.wakeWait?.count && rr.wakeWait?.count && rr.wakeWait.mean > 0) {
      const d = (rr.wakeWait.mean - m.wakeWait.mean) / rr.wakeWait.mean;
      cmp = d > 0 ? `，MLFQ 比 RR 低 ${fmt(d * 100, 1)}%` : d < 0 ? `，MLFQ 比 RR 高 ${fmt(-d * 100, 1)}%` : '，两者相同';
    }
    out.push(`MLFQ 平均唤醒等待 ${fmtWake(m.wakeWait)}（${m.wakeWait?.count ?? 0} 次唤醒），RR 为 ${fmtWake(rr.wakeWait)}（${rr.wakeWait?.count ?? 0} 次）${cmp}；平均响应分别为 ${fmt(m.response)} 与 ${fmt(rr.response)}。`);
  }
  const sampled = rows.filter((r) => r.wakeWait?.count);
  const none = rows.filter((r) => !r.wakeWait?.count);
  if (sampled.length > 1) {
    const minWake = Math.min(...sampled.map((r) => r.wakeWait.mean));
    const resp = rankBy(rows, 'response');
    const half = Math.ceil(rows.length / 2);
    const misleading = sampled.filter((r) => Math.abs(r.wakeWait.mean - minWake) < 1e-9 && resp.get(r.algorithm) > half);
    if (misleading.length) {
      out.push(`${misleading.map((r) => `${r.algorithm} 的唤醒等待为 ${fmt(r.wakeWait.mean)}，但平均响应为 ${fmt(r.response)}（第 ${resp.get(r.algorithm)}/${rows.length} 名）`).join('；')}。唤醒等待只反映 I/O 结束后的响应，需要与首次响应一起看。`);
    }
  }
  if (none.length) out.push(`${none.map((r) => r.algorithm).join('、')} 没有唤醒样本。`);
  return out;
}

const METRIC_KEYS = METRICS.map((m) => m.key);
const METRIC_HEAD = METRICS.map((m) => m.long);

/** 把实验结果合并成一份分节 CSV。 */
export function experimentsToCsv(data, context = {}) {
  const rows = [];
  for (const r of data.baseline) rows.push(['baseline (switchCost=0)', r.algorithm, ...METRIC_KEYS.map((k) => r[k])]);
  for (const r of data.switching) rows.push(['switching (switchCost=0.5)', r.algorithm, ...METRIC_KEYS.map((k) => r[k])]);
  for (const r of data.rr) rows.push(['rr sweep', 'q=' + r.quantum, ...METRIC_KEYS.map((k) => r[k])]);
  for (const load of ['cpu', 'io']) {
    for (const r of data.loads[load].comparison) rows.push([`load ${load}`, r.algorithm, ...METRIC_KEYS.map((k) => r[k])]);
    for (const r of data.loads[load].mlfq) rows.push([`mlfq ${load}`, '[' + r.levels.join(' ') + ']', ...METRIC_KEYS.map((k) => r[k])]);
  }
  for (const r of data.loads.mixed?.comparison ?? []) {
    rows.push(['mixed', r.algorithm, ...METRIC_KEYS.map((k) => r[k]), r.wakeWait?.count ?? '', r.wakeWait?.mean ?? '']);
  }
  const width = 2 + METRIC_KEYS.length + 2;
  const padded = rows.map((r) => [...r, ...Array(width - r.length).fill('')]);
  const comment = context.description ? '# ' + context.description.replace(/[\r\n]+/g, ' ') + '\r\n' : '';
  return comment + toCsv(['section', 'algorithm / config', ...METRIC_HEAD, '唤醒次数', '平均唤醒等待'], padded);
}

export function comparisonToCsv(rows) {
  return toCsv(['algorithm', ...METRIC_HEAD], rows.map((r) => [r.algorithm, ...METRIC_KEYS.map((k) => r[k])]));
}

const ROW_HEAD = ['pid', 'arrival', 'service', 'priority', 'first', 'completion', 'turnaround', 'weighted', 'waiting', 'response'];

function joinRows(rows, processes) {
  const byPid = new Map(processes.map((p) => [p.pid, p]));
  return rows.map((r) => ({ ...byPid.get(r.pid), ...r }));
}

export function metricsToCsv(result, processes) {
  const rows = joinRows(result.rows, processes).map((r) => ROW_HEAD.map((k) => r[k]));
  rows.push(['平均', '', '', '', '', '', result.averages.turnaround, result.averages.weighted, result.averages.waiting, result.averages.response]);
  return toCsv(ROW_HEAD, rows);
}

export function metricsToMarkdown(result, processes, title = '') {
  const head = ['进程', '到达', '服务', '优先级', '首次运行', '完成', '周转', '带权周转', '等待', '响应'];
  const lines = [];
  if (title) lines.push(`**${title}**`, '');
  lines.push('| ' + head.join(' | ') + ' |', '|' + head.map(() => ' ---: ').join('|') + '|');
  for (const r of joinRows(result.rows, processes)) {
    lines.push('| ' + ROW_HEAD.map((k) => (k === 'pid' ? r[k] : fmt(r[k], 3))).join(' | ') + ' |');
  }
  const a = result.averages;
  lines.push(`| 平均 | | | | | | ${fmt(a.turnaround, 3)} | ${fmt(a.weighted, 3)} | ${fmt(a.waiting, 3)} | ${fmt(a.response, 3)} |`);
  return lines.join('\n') + '\n';
}

export { ALGORITHMS };
