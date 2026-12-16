// 实验数据分析：排名、拐点、结论文字与导出
import test from 'node:test';
import assert from 'node:assert/strict';
import { rankBy, rankShift, argmin, kneeIndex, rrSummary, conclusions, experimentsToCsv, metricsToCsv, metricsToMarkdown, fmt, fmtWake, describeMixed, mixedConclusions } from '../web/src/model/analysis.js';
import { inTeachingOrder, ALGORITHMS } from '../web/src/model/constants.js';

const row = (algorithm, turnaround) => ({ algorithm, turnaround, weighted: turnaround / 4, waiting: turnaround - 4, response: turnaround / 2 });

test('fmt：0.5 的倍数原样显示，其余两位小数', () => {
  assert.equal(fmt(4.5), '4.5');
  assert.equal(fmt(7), '7');
  assert.equal(fmt(7.3333333), '7.33');
  assert.equal(fmt(1.8333333, 3), '1.833');
  assert.equal(fmt(null), '—');
});

test('排名：越小越好，并列同名次', () => {
  const r = rankBy([row('A', 3), row('B', 1), row('C', 3), row('D', 2)], 'turnaround');
  assert.deepEqual([...r.entries()].sort(), [['A', 3], ['B', 1], ['C', 3], ['D', 2]]);
});

test('切换开销前后的排名变化', () => {
  const base = [row('FCFS', 10), row('RR', 8), row('SJF', 9)];
  const sw = [row('FCFS', 10.5), row('RR', 12), row('SJF', 9.5)];
  const shift = rankShift(base, sw, 'turnaround');
  const rr = shift.find((s) => s.algorithm === 'RR');
  assert.equal(rr.rankBefore, 1);
  assert.equal(rr.rankAfter, 3);
  assert.equal(rr.delta, 2);
  assert.equal(rr.increase, 4);
  assert.equal(rr.increasePct, 0.5);
});

test('拐点：先陡降后平缓的曲线', () => {
  const xs = Array.from({ length: 20 }, (_, i) => i + 1);
  const ys = xs.map((x) => (x <= 4 ? 40 - x * 8 : 8 - (x - 4) * 0.1));
  assert.equal(xs[kneeIndex(xs, ys)], 4);
  assert.equal(kneeIndex(xs, xs.map(() => 5)), -1, '常数曲线没有拐点');
  assert.equal(kneeIndex(xs, xs.map((x) => x * 2)), -1, '直线没有拐点');
  assert.equal(argmin([3, 1, 1, 2]), 1);
});

test('RR 扫描摘要', () => {
  const rr = Array.from({ length: 20 }, (_, i) => ({ quantum: i + 1, turnaround: Math.abs(i + 1 - 6) + 10, weighted: 1, waiting: 1, response: i + 1 }));
  const s = rrSummary(rr, 'turnaround');
  assert.equal(s.best.quantum, 6);
  assert.equal(s.min, 10);
});

const experiments = {
  baseline: ALGORITHMS.map((a, i) => row(a, 10 + i)),
  switching: ALGORITHMS.map((a, i) => row(a, a === 'RR' ? 30 : 11 + i)),
  rr: Array.from({ length: 20 }, (_, i) => ({ quantum: i + 1, turnaround: 20 - Math.min(i, 5), weighted: 2, waiting: 3, response: 1 + i })),
  loads: {
    cpu: { comparison: ALGORITHMS.map((a, i) => row(a, 10 + i)), mlfq: [[1, 2, 4], [2, 4, 8], [1, 2, 4, 8]].map((levels, i) => ({ levels, ...row('MLFQ', 16 - i) })) },
    io: { comparison: ALGORITHMS.map((a, i) => row(a, a === 'MLFQ' ? 9 : 12 + i)), mlfq: [[1, 2, 4], [2, 4, 8], [1, 2, 4, 8]].map((levels, i) => ({ levels, ...row('MLFQ', 9 + i) })) },
  },
};

test('结论文字由数据驱动', () => {
  const notes = conclusions(experiments, 'turnaround');
  assert.match(notes.switching[0], /RR（第 4 → 7 名）/);
  assert.match(notes.switching.join(''), /增幅最大：RR/);
  assert.equal(notes.rr.length, 4);
  assert.match(notes.rr[0], /q = 6/);
  assert.match(notes.loads.join(''), /MLFQ/);
  assert.match(notes.mlfq[0], /\[1, 2, 4, 8\]/);
  assert.match(notes.mlfq[1], /\[1, 2, 4\]/);
});

test('实验 CSV 含所有分节', () => {
  const csv = experimentsToCsv(experiments, { description: '10 个进程' });
  assert.ok(csv.startsWith('# 10 个进程\r\nsection,'));
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 1 + 1 + 7 + 7 + 20 + 2 * (7 + 3));
  assert.ok(lines.some((l) => l.startsWith('mlfq io,[1 2 4 8],')));
});

test('compare 结果按教学顺序排列', () => {
  const backendOrder = ['MLFQ', 'HRRN', 'PRIORITY', 'RR', 'SRTN', 'SJF', 'FCFS'].map((a) => row(a, 1));
  assert.deepEqual(inTeachingOrder(backendOrder).map((r) => r.algorithm), ALGORITHMS);
});

test('指标表导出 CSV 与 Markdown', () => {
  const processes = [{ pid: 'A', arrival: 0, service: 6, priority: 2 }];
  const result = { rows: [{ pid: 'A', first: 0, completion: 6, turnaround: 6, weighted: 1, waiting: 0, response: 0 }], averages: { turnaround: 6, weighted: 1, waiting: 0, response: 0 } };
  const csv = metricsToCsv(result, processes);
  assert.equal(csv.split('\r\n')[1], 'A,0,6,2,0,6,6,1,0,0');
  const md = metricsToMarkdown(result, processes, 'FCFS');
  assert.match(md, /\| A \| 0 \| 6 \| 2 \| 0 \| 6 \| 6 \| 1 \| 0 \| 0 \|/);
  assert.match(md, /\| 平均 \|/);
});

test('零基准响应时间增加时不误报 +0%', () => {
  const zeroBase = {
    ...experiments,
    baseline: ALGORITHMS.map((a, i) => ({ ...row(a, 10 + i), response: a === 'MLFQ' ? 0 : 1 + i })),
    switching: ALGORITHMS.map((a, i) => ({ ...row(a, 11 + i), response: a === 'MLFQ' ? 0.5 : 1 + i })),
  };
  const notes = conclusions(zeroBase, 'response');
  assert.match(notes.switching.join(''), /MLFQ 0 → 0\.5（\+0\.5）/);
  assert.doesNotMatch(notes.switching.join(''), /\+0%/);
});

const mixed = {
  processes: [
    ...[1, 2, 3].map((i) => ({ pid: 'P' + i, arrival: 0, service: 80, priority: 0, ioEvery: 0, ioDuration: 0 })),
    ...[4, 5, 6].map((i) => ({ pid: 'P' + i, arrival: 0, service: 12, priority: 0, ioEvery: 1, ioDuration: 3 })),
  ],
  params: { quantum: 2, levels: [1, 2, 4], boost: 20, switchCost: 0 },
  comparison: ALGORITHMS.map((a) => ({
    ...row(a, 200),
    response: { FCFS: 160.5, MLFQ: 2.5, RR: 4.5 }[a] ?? 40,
    wakeWait: a === 'PRIORITY' ? { count: 0, mean: null } : { count: 33, mean: { FCFS: 0, MLFQ: 87 / 33, RR: 225 / 33 }[a] ?? 10 },
  })),
};

test('唤醒等待：无样本显示与混合负载描述', () => {
  assert.equal(fmtWake({ count: 0, mean: null }), '无样本');
  assert.equal(fmtWake(undefined), '无样本');
  assert.equal(fmtWake({ count: 33, mean: 87 / 33 }, 3), '2.636');
  assert.equal(fmtWake({ count: 2, mean: 0 }), '0', '立即分派的等待记为 0，不是无样本');
  assert.equal(describeMixed(mixed), '6 个进程：3 个 CPU 进程（服务 80），3 个交互进程（服务 12，每运行 1 阻塞 3），全部在 t=0 到达；quantum=2，levels=[1,2,4]，boost=20，switchCost=0');
});

test('混合负载结论：MLFQ 与 RR 对比、唤醒等待为 0 但响应很差的提醒、无样本算法', () => {
  const notes = mixedConclusions(mixed);
  assert.match(notes[0], /MLFQ 平均唤醒等待 2\.64（33 次唤醒），RR 为 6\.82（33 次），MLFQ 比 RR 低 61\.3%；平均响应分别为 2\.5 与 4\.5/);
  assert.match(notes.join(''), /FCFS 的唤醒等待为 0，但平均响应为 160\.5（第 7\/7 名）/);
  assert.match(notes.join(''), /PRIORITY 没有唤醒样本/);
  assert.deepEqual(conclusions({ ...experiments, loads: { ...experiments.loads, mixed } }).mixed, notes);
  assert.deepEqual(mixedConclusions(undefined), []);
});

test('实验 CSV 追加混合负载分节与唤醒列，各行列数一致', () => {
  const csv = experimentsToCsv({ ...experiments, loads: { ...experiments.loads, mixed } });
  const lines = csv.trim().split('\r\n');
  assert.ok(lines[0].endsWith(',唤醒次数,平均唤醒等待'));
  assert.equal(lines.filter((l) => l.startsWith('mixed,')).length, 7);
  assert.ok(lines.includes('mixed,PRIORITY,200,50,196,40,0,'));
  assert.equal(new Set(lines.map((l) => l.split(',').length)).size, 1);
});
