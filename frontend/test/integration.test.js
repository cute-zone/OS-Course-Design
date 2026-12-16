// 与真实后端 HTTP 联调：默认在随机端口启动 backend/server.js 的 createServer；
// 设置环境变量 BACKEND_URL（例如 http://127.0.0.1:8787）则改为连接已在运行的后端。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createApi, ApiError } from '../web/src/api.js';
import { createReplay, verifyReplay } from '../web/src/model/replay.js';
import { buildRequest } from '../web/src/model/processes.js';
import { ALGORITHMS, DEFAULT_PARAMS } from '../web/src/model/constants.js';
import { THREE_PROCESS_EXAMPLE, STANDARD_TEN } from '../web/src/model/presets.js';

const require = createRequire(import.meta.url);

let api;
let base;
let server;

test.before(async () => {
  if (process.env.BACKEND_URL) {
    base = process.env.BACKEND_URL;
  } else {
    const { createServer } = require('../../backend/server.js');
    server = createServer();
    await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  }
  api = createApi({ baseUrl: base });
});
test.after(() => server?.close());

// 与 backend/scheduler.test.js 中的期望逐字一致
const EXPECTED = {
  FCFS: ['AAAAAABBBBC', [0, 6, 10], [6, 10, 11]],
  SJF: ['AAAAAACBBBB', [0, 7, 6], [6, 11, 7]],
  SRTN: ['ABCBBBAAAAA', [0, 1, 2], [11, 6, 3]],
  RR: ['AABBCAABBAA', [0, 2, 4], [11, 9, 5]],
  PRIORITY: ['AAAAAABBBBC', [0, 6, 10], [6, 10, 11]],
  HRRN: ['AAAAAACBBBB', [0, 7, 6], [6, 11, 7]],
  MLFQ: ['ABCAABBAAAB', [0, 1, 2], [10, 11, 3]],
};

const request = (algorithm, params = {}) => buildRequest(THREE_PROCESS_EXAMPLE, { ...DEFAULT_PARAMS, ...params }, algorithm);

for (const algorithm of ALGORITHMS) {
  test(`三进程示例 ${algorithm}：甘特图、单步状态、指标表与后端测试一致`, async () => {
    const result = await api.simulate(request(algorithm));
    const [order, first, finish] = EXPECTED[algorithm];
    // 1) 甘特图数据：后端 timeline
    assert.equal(result.timeline.map((x) => x.pid.repeat(x.end - x.start)).join(''), order);
    // 2) 单步回放：逐个时间单位读取回放器给出的 CPU 运行进程，应与甘特图逐格一致
    const replay = createReplay({ processes: THREE_PROCESS_EXAMPLE, result, levels: algorithm === 'MLFQ' ? DEFAULT_PARAMS.levels : null });
    let played = '';
    for (let t = 0; t < replay.duration; t++) played += replay.snapshot(replay.atTime(t)).cpu.pid;
    assert.equal(played, order);
    // 3) 指标表：首次运行、完成时刻与公式
    const rows = THREE_PROCESS_EXAMPLE.map(({ pid, arrival, service }, i) => {
      const turnaround = finish[i] - arrival;
      return { pid, first: first[i], completion: finish[i], turnaround, weighted: turnaround / service, waiting: turnaround - service, response: first[i] - arrival };
    });
    assert.deepEqual(result.rows, rows);
    for (const k of ['turnaround', 'weighted', 'waiting', 'response']) {
      assert.equal(result.averages[k], (rows[0][k] + rows[1][k] + rows[2][k]) / 3);
    }
    // 4) 回放自检全部通过
    const v = verifyReplay(replay, result.rows);
    assert.equal(v.ok, true, JSON.stringify(v.mismatches));
  });
}

test('RR 示例时间轴 A[0,2)→B[2,4)→C[4,5)→A[5,7)→B[7,9)→A[9,11)，完成时刻 11、9、5', async () => {
  const result = await api.simulate(request('RR', { quantum: 2 }));
  assert.equal(result.timeline.map((s) => `${s.pid}[${s.start},${s.end})`).join('→'), 'A[0,2)→B[2,4)→C[4,5)→A[5,7)→B[7,9)→A[9,11)');
  assert.deepEqual(result.rows.map((r) => r.completion), [11, 9, 5]);
});

test('切换开销与 I/O 通过 HTTP 回放后仍逐项一致', async () => {
  const processes = THREE_PROCESS_EXAMPLE.map((p, i) => (i === 0 ? { ...p, ioEvery: 2, ioDuration: 3 } : p));
  for (const algorithm of ALGORITHMS) {
    const body = buildRequest(processes, { ...DEFAULT_PARAMS, switchCost: 0.5, boost: 5 }, algorithm);
    const result = await api.simulate(body);
    assert.ok(result.timeline.some((s) => s.kind === 'switch'), `${algorithm} 应出现切换段`);
    const replay = createReplay({ processes, result, levels: algorithm === 'MLFQ' ? body.levels : null });
    const v = verifyReplay(replay, result.rows);
    assert.equal(v.ok, true, algorithm);
    assert.equal(v.wakeChecked, true, `${algorithm}：唤醒等待也参与了核对`);
    assert.ok(result.wakeWait.count > 0);
  }
});

test('compare：7 行，前端按教学顺序展示，每行带 wakeWait', async () => {
  const rows = await api.compare(buildRequest(THREE_PROCESS_EXAMPLE, DEFAULT_PARAMS));
  assert.deepEqual(rows.map((r) => r.algorithm), ALGORITHMS);
  assert.ok(rows.every((r) => r.wakeWait && r.wakeWait.count === 0 && r.wakeWait.mean === null), '无 I/O 时为无样本');
  const rr = rows.find((r) => r.algorithm === 'RR');
  assert.equal(rr.turnaround, (11 + 8 + 3) / 3);
});

test('10 进程标准实验集与后端 generate({}) 完全相同', async () => {
  const { processes } = await api.generate({});
  assert.deepEqual(processes, STANDARD_TEN.map(({ pid, arrival, service, priority }) => ({ pid, arrival, service, priority })));
  const again = await api.generate({ count: 5, seed: 7, arrival: [0, 3], service: [2, 4], distribution: 'triangular' });
  assert.equal(again.processes.length, 5);
  assert.ok(again.processes.every((p) => p.arrival <= 3 && p.service >= 2 && p.service <= 4));
});

test('experiments：数据形状完整并按教学顺序', async () => {
  const data = await api.experiments(buildRequest(STANDARD_TEN, DEFAULT_PARAMS));
  assert.deepEqual(data.baseline.map((r) => r.algorithm), ALGORITHMS);
  assert.deepEqual(data.switching.map((r) => r.algorithm), ALGORITHMS);
  assert.deepEqual(data.rr.map((r) => r.quantum), Array.from({ length: 20 }, (_, i) => i + 1));
  for (const load of ['cpu', 'io']) {
    assert.deepEqual(data.loads[load].comparison.map((r) => r.algorithm), ALGORITHMS);
    assert.deepEqual(data.loads[load].mlfq.map((r) => r.levels), [[1, 2, 4], [2, 4, 8], [1, 2, 4, 8]]);
  }
  const mixed = data.loads.mixed;
  assert.equal(mixed.processes.length, 6);
  assert.deepEqual(mixed.comparison.map((r) => r.algorithm), ALGORITHMS, '混合负载也按教学顺序');
  assert.ok(mixed.comparison.every((r) => r.wakeWait.count === 33));
  for (const a of ALGORITHMS) {
    const b = data.baseline.find((r) => r.algorithm === a);
    const s = data.switching.find((r) => r.algorithm === a);
    assert.ok(s.turnaround >= b.turnaround, `${a}：加切换开销后平均周转不应减少`);
  }
});

test('后端 400 的原因原样呈现给用户', async () => {
  await assert.rejects(api.simulate({ ...request('RR'), quantum: 0 }), (err) => err instanceof ApiError && err.kind === 'rejected' && err.status === 400 && /quantum/.test(err.message));
  const dup = { ...request('FCFS'), processes: [THREE_PROCESS_EXAMPLE[0], THREE_PROCESS_EXAMPLE[0]] };
  await assert.rejects(api.simulate(dup), /PID 应非空且唯一/);
  await assert.rejects(api.simulate({ ...request('FCFS'), algorithm: 'LOTTERY' }), /未知算法/);
  await assert.rejects(api.generate({ distribution: 'normal' }), /分布名称错误/);
});

test('后端放行本机前端来源的 CORS', async () => {
  const res = await fetch(base + '/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5173' }, body: '{"count":1}' });
  assert.equal(res.headers.get('access-control-allow-origin'), 'http://127.0.0.1:5173');
});

test('请求体超过 64KB：前端预先拦截；后端 413 也能正确提示', async () => {
  const huge = { ...request('RR'), processes: Array.from({ length: 100 }, (_, i) => ({ pid: 'P'.repeat(30) + i, arrival: 0, service: 1, priority: 0, note: 'x'.repeat(600) })) };
  await assert.rejects(api.post('/api/simulate', huge), (err) => err.kind === 'too-large' && /64 KB/.test(err.message));
  const fake = createApi({ baseUrl: base, fetchImpl: async () => new Response(JSON.stringify({ error: '请求过大' }), { status: 413 }) });
  await assert.rejects(fake.simulate(request('RR')), (err) => err.kind === 'too-large' && /请求过大/.test(err.message));
});

test('后端未启动、超时、非 JSON 响应时给出可操作的提示', async () => {
  const net = await import('node:net');
  const port = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  const offline = createApi({ baseUrl: `127.0.0.1:${port}` });
  await assert.rejects(offline.ping(), (err) => err.kind === 'offline' && /node backend\/server\.js/.test(err.message));
  const hang = createApi({ baseUrl: base, timeout: 50, fetchImpl: (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))) });
  await assert.rejects(hang.ping(), (err) => err.kind === 'timeout');
  const html = createApi({ baseUrl: base, fetchImpl: async () => new Response('<html>', { status: 200 }) });
  await assert.rejects(html.ping(), (err) => err.kind === 'protocol');
});
