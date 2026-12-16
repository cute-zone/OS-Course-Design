// 回放引擎：只依据后端的 timeline + events 重建状态。真值直接取自 backend/scheduler.js（不在前端重复实现调度）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createReplay, verifyReplay, transitionOf } from '../web/src/model/replay.js';
import { ALGORITHMS } from '../web/src/model/constants.js';

const require = createRequire(import.meta.url);
const { simulate } = require('../../backend/scheduler.js');
const { generate } = require('../../backend/server.js');

const ABC = [
  { pid: 'A', arrival: 0, service: 6, priority: 2, ioEvery: 0, ioDuration: 0 },
  { pid: 'B', arrival: 1, service: 4, priority: 1, ioEvery: 0, ioDuration: 0 },
  { pid: 'C', arrival: 2, service: 1, priority: 3, ioEvery: 0, ioDuration: 0 },
];

function run(algorithm, processes = ABC, opts = {}) {
  const result = simulate({ algorithm, processes, ...opts });
  const levels = algorithm === 'MLFQ' ? opts.levels ?? [1, 2, 4] : null;
  return { result, replay: createReplay({ processes, result, levels }) };
}
const pids = (list) => list.map((p) => p.pid).join('');

test('RR 三进程：任意时刻的 CPU / 就绪队列 / 完成集合', () => {
  const { replay } = run('RR');
  assert.equal(replay.duration, 11);
  const at = (t) => replay.snapshot(replay.atTime(t));
  let s = at(0);
  assert.equal(s.cpu.kind, 'run');
  assert.equal(s.cpu.pid, 'A');
  assert.equal(pids(s.incoming), 'BC');
  s = at(1);
  assert.equal(pids(s.ready), 'B');
  s = at(2);
  assert.equal(s.cpu.pid, 'B');
  assert.equal(pids(s.ready), 'CA', 'A 时间片用完后排在同时刻到达的 C 之后');
  s = at(4.5);
  assert.equal(s.cpu.pid, 'C');
  assert.equal(pids(s.ready), 'AB');
  s = at(5);
  assert.equal(s.cpu.pid, 'A');
  assert.equal(pids(s.done), 'C');
  assert.equal(s.byPid.get('A').ran, 2);
  assert.equal(s.byPid.get('A').left, 4);
  s = at(9.5);
  assert.equal(pids(s.done), 'CB');
  assert.equal(pids(s.ready), '');
  s = at(11);
  assert.equal(s.cpu.kind, 'done');
  assert.equal(s.finished, true);
  assert.equal(pids(s.done), 'CBA');
});

test('事件步进：同一时刻的多条事件逐条生效', () => {
  const { replay } = run('RR');
  const seq = [];
  for (let c = replay.start(); c.applied < replay.events.length; c = replay.nextEvent(c)) {
    const n = replay.nextEvent(c);
    seq.push(`${n.time}:${replay.events[n.applied - 1].reason}`);
  }
  assert.deepEqual(seq.slice(0, 7), ['0:arrival', '0:dispatch', '1:arrival', '2:arrival', '2:expiry', '2:dispatch', '4:expiry']);
  // 停在 t=2 的 expiry 之后、dispatch 之前：A 已回到队尾，CPU 处于调度决策
  const mid = replay.snapshot(replay.atEvent(5));
  assert.equal(mid.time, 2);
  assert.equal(mid.cpu.kind, 'deciding');
  assert.equal(mid.cpu.to, 'B');
  assert.equal(pids(mid.ready), 'BCA');
  assert.equal(mid.current.reason, 'expiry');
  assert.deepEqual(mid.recent.map((e) => e.reason), ['arrival', 'expiry']);
  // 前后步可逆
  assert.deepEqual(replay.prevEvent(replay.nextEvent(replay.atEvent(5))), replay.atEvent(5));
});

test('相邻同进程段合并：timeline 只有一段，但事件仍能还原三次分派', () => {
  const single = [{ pid: 'A', arrival: 0, service: 6, priority: 0, ioEvery: 0, ioDuration: 0 }];
  const { result, replay } = run('RR', single, { quantum: 2 });
  assert.equal(result.timeline.length, 1, '后端把 A 的三段运行合并为一段');
  assert.deepEqual(result.timeline[0], { kind: 'run', pid: 'A', level: 0, start: 0, end: 6 });
  assert.deepEqual(replay.dispatches.map((d) => d.time), [0, 2, 4]);
  const between = replay.snapshot(replay.atEvent(3)); // t=2 expiry 之后
  assert.equal(between.cpu.kind, 'deciding');
  assert.equal(pids(between.ready), 'A');
  const after = replay.snapshot(replay.atEvent(4)); // t=2 再次 dispatch
  assert.equal(after.cpu.kind, 'run');
  assert.equal(after.cpu.since, 2);
  assert.equal(replay.ranAt('A', 3), 3);
  assert.equal(verifyReplay(replay, result.rows).ok, true);
});

test('I/O 阻塞与唤醒：阻塞队列带唤醒时刻，CPU 空闲不算进程色块', () => {
  const procs = [{ pid: 'A', arrival: 0, service: 6, priority: 2, ioEvery: 2, ioDuration: 3 }];
  const { result, replay } = run('RR', procs);
  assert.deepEqual(result.timeline.map((s) => `${s.kind}[${s.start},${s.end})`), ['run[0,2)', 'idle[2,5)', 'run[5,7)', 'idle[7,10)', 'run[10,12)']);
  const s3 = replay.snapshot(replay.atTime(3));
  assert.equal(s3.cpu.kind, 'idle');
  assert.equal(s3.blocked.length, 1);
  assert.equal(s3.blocked[0].blockedUntil, 5);
  assert.equal(s3.byPid.get('A').status, 'blocked');
  const s5 = replay.snapshot(replay.atTime(5));
  assert.equal(s5.cpu.pid, 'A');
  assert.equal(s5.blocked.length, 0);
  assert.deepEqual(replay.lanes.get('A').blocked, [{ start: 2, end: 5 }, { start: 7, end: 10 }]);
  assert.equal(s5.byPid.get('A').waited, 0, '阻塞时间不计入等待');
  assert.equal(verifyReplay(replay, result.rows).ok, true);
});

test('MLFQ：上下文切换、降级与 resetLevels 全体回到 Q0', () => {
  const { result, replay } = run('MLFQ', ABC, { switchCost: 0.5, boost: 4 });
  assert.ok(result.events.some((e) => e.reason === 'resetLevels' && e.time === 4));
  // t=4：C 完成后触发 resetLevels，随后进入 0.5 的上下文切换（C → A）
  const beforeReset = replay.snapshot(replay.atEvent(result.events.findIndex((e) => e.reason === 'resetLevels')));
  assert.equal(beforeReset.time, 4);
  assert.deepEqual(beforeReset.readyByLevel.map(pids), ['', 'AB', ''], 'reset 前 A、B 都在 Q1');
  const afterReset = replay.snapshot(replay.atTime(4));
  assert.deepEqual(afterReset.readyByLevel.map(pids), ['AB', '', ''], 'reset 后全体回到 Q0，保持就绪顺序');
  assert.equal(afterReset.cpu.kind, 'switch');
  assert.equal(afterReset.cpu.from, 'C');
  assert.equal(afterReset.cpu.to, 'A');
  assert.deepEqual([afterReset.cpu.segment.start, afterReset.cpu.segment.end], [4, 4.5]);
  // 降级：A 在 Q0 用完 1 个单位后到 Q1
  const t1 = replay.snapshot(replay.atTime(1));
  assert.equal(t1.byPid.get('A').level, 1);
  assert.equal(t1.cpu.kind, 'switch');
  // boost 事件：运行中的进程被放回 Q0
  const boost = result.events.find((e) => e.reason === 'boost');
  assert.equal(boost.level, 0);
  assert.equal(verifyReplay(replay, result.rows).ok, true);
});

test('MLFQ 运行段的层级与 timeline 一致', () => {
  const { result, replay } = run('MLFQ', ABC, { switchCost: 0.5, boost: 4 });
  for (const seg of result.timeline.filter((s) => s.kind === 'run')) {
    const snap = replay.snapshot(replay.atTime(seg.start));
    assert.equal(snap.cpu.pid, seg.pid);
    assert.equal(snap.cpu.level, seg.level);
  }
});

test('上下文切换：切换段期间 CPU 无运行进程，并能指出切换双方', () => {
  const { result, replay } = run('FCFS', ABC, { switchCost: 1 });
  const sw = result.timeline.filter((s) => s.kind === 'switch');
  assert.equal(sw.length, 2);
  const s = replay.snapshot(replay.atTime(sw[0].start + 0.5));
  assert.equal(s.cpu.kind, 'switch');
  assert.equal(s.cpu.from, 'A');
  assert.equal(s.cpu.to, 'B');
  assert.equal(pids(s.ready), 'BC');
});

test('时钟游标以 0.5 为步长，夹在 [0, duration]', () => {
  const { replay } = run('RR');
  assert.deepEqual(replay.nextClock({ time: 0, applied: 0 }).time, 0.5);
  assert.deepEqual(replay.nextClock({ time: 1.3, applied: 0 }).time, 1.5);
  assert.deepEqual(replay.prevClock({ time: 1.3, applied: 0 }).time, 1);
  assert.equal(replay.prevClock(replay.start()).time, 0);
  assert.equal(replay.nextClock(replay.end()).time, 11);
  assert.equal(replay.atTime(2).applied, 6, 't=2 时已生效 6 个事件（含 C 到达、A 用完、B 分派）');
});

test('七种算法 × 随机负载 × 切换开销 × I/O：回放复算与后端 rows 逐项一致', () => {
  let checked = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const processes = generate({ seed, count: 8 }).processes.map((p, i) => ({ ...p, ioEvery: i % 3 === 1 ? 2 : 0, ioDuration: i % 3 === 1 ? 3 : 0 }));
    for (const algorithm of ALGORITHMS) {
      for (const switchCost of [0, 0.5, 2]) {
        const { result, replay } = run(algorithm, processes, { switchCost, boost: 6, quantum: 3 });
        const v = verifyReplay(replay, result.rows);
        assert.equal(v.ok, true, `${algorithm} seed=${seed} cost=${switchCost}: ${JSON.stringify(v.mismatches[0] ?? v.anomalies[0])}`);
        checked++;
      }
    }
  }
  assert.equal(checked, 8 * 7 * 3);
});

test('校验能发现被篡改的数据', () => {
  const { result } = run('RR');
  const tampered = { ...result, events: result.events.filter((e, i) => i !== 1) }; // 删掉 A 的第一次 dispatch
  const replay = createReplay({ processes: ABC, result: tampered });
  const v = verifyReplay(replay, result.rows);
  assert.equal(v.ok, false);
  const wrongRows = result.rows.map((r) => (r.pid === 'B' ? { ...r, waiting: r.waiting + 1 } : r));
  const v2 = verifyReplay(createReplay({ processes: ABC, result }), wrongRows);
  assert.equal(v2.ok, false);
  assert.deepEqual(v2.mismatches.map((m) => [m.pid, m.field]), [['B', 'waiting']]);
});

test('I/O 唤醒等待：由 wake 与其后第一次 dispatch 配对，与后端 wakeWait 一致', () => {
  // 与 backend/scheduler.test.js 的算例相同：X 在 2 阻塞、3 唤醒，Y 运行 2.5–3.5，X 在 4 才重新上 CPU
  const procs = [
    { pid: 'X', arrival: 0, service: 3, priority: 0, ioEvery: 2, ioDuration: 1 },
    { pid: 'Y', arrival: 2, service: 4, priority: 0, ioEvery: 0, ioDuration: 0 },
  ];
  const { result, replay } = run('RR', procs, { quantum: 1, switchCost: 0.5 });
  assert.deepEqual(result.wakeWait, { count: 1, mean: 1 });
  assert.deepEqual(replay.wakeWaits.map(({ pid, wake, dispatch, wait }) => ({ pid, wake, dispatch, wait })), [{ pid: 'X', wake: 3, dispatch: 4, wait: 1 }]);
  assert.deepEqual(replay.wakeWait, { count: 1, mean: 1 });
  assert.equal(replay.wakeWaitByEvent.get(replay.wakeWaits[0].index), 1);
  const v = verifyReplay(replay, result.rows);
  assert.equal(v.ok, true);
  assert.equal(v.wakeChecked, true);
  // 没有 I/O：无样本
  const plain = run('RR');
  assert.deepEqual(plain.replay.wakeWait, { count: 0, mean: null });
  assert.equal(verifyReplay(plain.replay, plain.result.rows).ok, true);
});

test('混合负载样例：回放复算的唤醒等待与后端逐项一致（RR 225/33，MLFQ 87/33）', () => {
  const { experiments } = require('../../backend/server.js');
  const mixed = experiments({ processes: ABC }).loads.mixed;
  const procs = mixed.processes.map((p) => ({ priority: 0, ...p }));
  for (const algorithm of ALGORITHMS) {
    const { result, replay } = run(algorithm, procs, mixed.params);
    assert.equal(replay.wakeWait.count, 33, algorithm);
    assert.deepEqual(result.wakeWait.count, 33);
    assert.ok(Math.abs(replay.wakeWait.mean - result.wakeWait.mean) < 1e-9, algorithm);
    assert.equal(verifyReplay(replay, result.rows).ok, true, algorithm);
  }
  assert.ok(Math.abs(run('RR', procs, mixed.params).replay.wakeWait.mean - 225 / 33) < 1e-9);
  assert.ok(Math.abs(run('MLFQ', procs, mixed.params).replay.wakeWait.mean - 87 / 33) < 1e-9);
});

test('后端 wakeWait 与事件流不符时校验报错', () => {
  const procs = [{ pid: 'A', arrival: 0, service: 6, priority: 2, ioEvery: 2, ioDuration: 3 }];
  const { result } = run('RR', procs);
  const replay = createReplay({ processes: procs, result: { ...result, wakeWait: { count: 2, mean: 0.5 } } });
  const v = verifyReplay(replay, result.rows);
  assert.equal(v.ok, false);
  assert.deepEqual(v.mismatches.map((m) => m.field), ['wakeWait']);
});

test('事件到五状态模型转换边的映射', () => {
  assert.deepEqual(transitionOf('arrival'), ['incoming', 'ready']);
  assert.deepEqual(transitionOf('preempt'), ['cpu', 'ready']);
  assert.deepEqual(transitionOf('block'), ['cpu', 'blocked']);
  assert.deepEqual(transitionOf('wake'), ['blocked', 'ready']);
  assert.equal(transitionOf('resetLevels'), null);
});
