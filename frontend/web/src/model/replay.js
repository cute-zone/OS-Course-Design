// 回放引擎：只根据后端返回的 timeline、events 与输入 processes 重建任意时刻的系统状态。
// 不做任何调度决策——谁在什么时候上 CPU 完全由 events 决定，CPU 的切换/空闲由 timeline 决定。
//
// 游标 cursor = { time, applied }：applied 为已生效的事件条数。
//   时钟回放：applied = 所有 time ≤ t 的事件；事件回放：逐条推进 applied，time 取该事件的时刻。

const CHECKPOINT_EVERY = 64;
const ENQUEUE = new Set(['arrival', 'wake', 'expiry', 'preempt', 'boost']);
const EXPECTED_FROM = { arrival: 'incoming', wake: 'blocked', expiry: 'running', preempt: 'running', boost: 'running' };

function initialState(pids) {
  return {
    applied: 0,
    ready: [],
    running: null,
    runningSince: null,
    status: new Map(pids.map((p) => [p, 'incoming'])),
    level: new Map(pids.map((p) => [p, 0])),
    readySince: new Map(),
    waited: new Map(pids.map((p) => [p, 0])),
    blockedUntil: new Map(),
    blockedSince: new Map(),
    first: new Map(),
    completion: new Map(),
  };
}

function cloneState(s) {
  return {
    applied: s.applied,
    ready: [...s.ready],
    running: s.running,
    runningSince: s.runningSince,
    status: new Map(s.status),
    level: new Map(s.level),
    readySince: new Map(s.readySince),
    waited: new Map(s.waited),
    blockedUntil: new Map(s.blockedUntil),
    blockedSince: new Map(s.blockedSince),
    first: new Map(s.first),
    completion: new Map(s.completion),
  };
}

/** 把单条事件作用到状态上；违背常识的事件序列记入 anomalies（用于校验，不会修正数据）。 */
function applyEvent(s, ev, index, anomalies) {
  const { pid, reason, time } = ev;
  const note = (message) => anomalies?.push({ index, time, pid, reason, message });
  if (reason === 'resetLevels') {
    for (const [p, st] of s.status) if (st !== 'done') s.level.set(p, 0);
    s.applied++;
    return;
  }
  if (!s.status.has(pid)) {
    note(`事件引用了未知进程 ${pid}`);
    s.applied++;
    return;
  }
  if (ENQUEUE.has(reason)) {
    const from = s.status.get(pid);
    if (from !== EXPECTED_FROM[reason]) note(`${reason} 前状态应为 ${EXPECTED_FROM[reason]}，实际为 ${from}`);
    if (s.running === pid) s.running = null;
    s.blockedUntil.delete(pid);
    s.blockedSince.delete(pid);
    s.ready.push(pid);
    s.status.set(pid, 'ready');
    s.level.set(pid, ev.level ?? 0);
    s.readySince.set(pid, time);
  } else if (reason === 'dispatch') {
    const i = s.ready.indexOf(pid);
    if (i < 0) note('dispatch 的进程不在就绪队列中');
    else s.ready.splice(i, 1);
    if (s.running !== null && s.running !== pid) note(`dispatch 时 ${s.running} 仍在运行`);
    if (s.readySince.has(pid)) s.waited.set(pid, s.waited.get(pid) + (time - s.readySince.get(pid)));
    s.readySince.delete(pid);
    s.running = pid;
    s.runningSince = time;
    s.status.set(pid, 'running');
    s.level.set(pid, ev.level ?? 0);
    if (!s.first.has(pid)) s.first.set(pid, time);
  } else if (reason === 'block') {
    if (s.running !== pid) note('block 的进程并未在运行');
    s.running = null;
    s.status.set(pid, 'blocked');
    s.blockedUntil.set(pid, ev.until);
    s.blockedSince.set(pid, time);
  } else if (reason === 'complete') {
    if (s.running !== pid) note('complete 的进程并未在运行');
    s.running = null;
    s.status.set(pid, 'done');
    s.completion.set(pid, time);
  } else {
    note(`未知事件类型 ${reason}`);
  }
  s.applied++;
}

/** 二分：返回 arr 中第一个使 pred 为 false 的下标（pred 单调 true→false）。 */
function partition(arr, pred) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pred(arr[mid])) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * @param {{ processes: Array, result: { timeline: Array, events: Array, rows?: Array, algorithm?: string }, levels?: number[] }} input
 */
export function createReplay({ processes, result, levels = null }) {
  const timeline = result.timeline ?? [];
  const events = (result.events ?? []).map((e, index) => ({ ...e, index }));
  const pids = processes.map((p) => p.pid);
  const info = new Map(processes.map((p, index) => [p.pid, { ...p, index }]));
  const duration = timeline.length ? timeline[timeline.length - 1].end : 0;
  const eventTimes = events.map((e) => e.time);

  // 每个进程的运行段与前缀和，用于求任意时刻已运行时长
  const runs = new Map(pids.map((p) => [p, []]));
  timeline.forEach((seg, index) => { if (seg.kind === 'run' && runs.has(seg.pid)) runs.get(seg.pid).push({ ...seg, index }); });
  const runPrefix = new Map();
  for (const [pid, list] of runs) {
    const prefix = [0];
    for (const seg of list) prefix.push(prefix[prefix.length - 1] + (seg.end - seg.start));
    runPrefix.set(pid, prefix);
  }

  // 正向完整推进一遍：建立检查点、各进程状态区间与异常记录
  const anomalies = [];
  const checkpoints = [];
  const lanes = new Map(pids.map((p) => [p, { ready: [], blocked: [], dispatches: [] }]));
  const dispatches = [];
  // I/O 唤醒等待：同一进程的每次 wake 与其后第一次 dispatch 配对（与后端 wakeWait 的定义一致）
  const pendingWake = new Map();
  const wakeWaits = [];
  const wakeWaitByEvent = new Map();
  let state = initialState(pids);
  checkpoints.push(cloneState(state));
  const openReady = new Map();
  events.forEach((ev, i) => {
    if (ev.reason === 'wake') pendingWake.set(ev.pid, ev.time);
    if (ev.reason === 'dispatch') {
      dispatches.push(ev);
      if (pendingWake.has(ev.pid)) {
        const wait = ev.time - pendingWake.get(ev.pid);
        wakeWaits.push({ pid: ev.pid, wake: pendingWake.get(ev.pid), dispatch: ev.time, wait, index: i });
        wakeWaitByEvent.set(i, wait);
        pendingWake.delete(ev.pid);
      }
      if (openReady.has(ev.pid)) {
        const [start, level] = openReady.get(ev.pid);
        if (ev.time > start) lanes.get(ev.pid).ready.push({ start, end: ev.time, level });
        openReady.delete(ev.pid);
      }
      lanes.get(ev.pid)?.dispatches.push(ev.time);
    } else if (ENQUEUE.has(ev.reason)) {
      openReady.set(ev.pid, [ev.time, ev.level ?? 0]);
    } else if (ev.reason === 'block') {
      lanes.get(ev.pid)?.blocked.push({ start: ev.time, end: ev.until });
    } else if (ev.reason === 'resetLevels') {
      for (const [pid, [start, level]] of openReady) {
        if (level !== 0 && ev.time > start) {
          lanes.get(pid).ready.push({ start, end: ev.time, level });
          openReady.set(pid, [ev.time, 0]);
        }
      }
    }
    applyEvent(state, ev, i, anomalies);
    if ((i + 1) % CHECKPOINT_EVERY === 0) checkpoints.push(cloneState(state));
  });
  const finalState = state;

  function restore(applied) {
    const k = Math.min(Math.floor(applied / CHECKPOINT_EVERY), checkpoints.length - 1);
    const s = cloneState(checkpoints[k]);
    for (let i = s.applied; i < applied; i++) applyEvent(s, events[i], i, null);
    return s;
  }

  function appliedAt(time) {
    return partition(eventTimes, (t) => t <= time);
  }

  function segmentAt(time) {
    const i = partition(timeline, (seg) => seg.start <= time) - 1;
    if (i < 0) return null;
    const seg = timeline[i];
    return time < seg.end ? { ...seg, index: i } : null;
  }

  function ranAt(pid, time) {
    const list = runs.get(pid);
    const prefix = runPrefix.get(pid);
    const i = partition(list, (seg) => seg.start < time);
    if (i === 0) return 0;
    const last = list[i - 1];
    return prefix[i - 1] + Math.min(time, last.end) - last.start;
  }

  function lastRunBefore(segIndex) {
    for (let i = segIndex - 1; i >= 0; i--) if (timeline[i].kind === 'run') return timeline[i].pid;
    return null;
  }

  function nextDispatchFrom(applied) {
    for (let i = applied; i < events.length; i++) if (events[i].reason === 'dispatch') return events[i].pid;
    return null;
  }

  /** 构造游标所指时刻的完整快照。 */
  function snapshot(cursor) {
    const applied = Math.max(0, Math.min(events.length, cursor.applied));
    const time = Math.max(0, Math.min(duration, cursor.time));
    const s = restore(applied);
    const procs = pids.map((pid) => {
      const p = info.get(pid);
      const status = s.status.get(pid);
      const ran = ranAt(pid, time);
      return {
        pid,
        index: p.index,
        arrival: p.arrival,
        service: p.service,
        priority: p.priority,
        status,
        level: s.level.get(pid),
        ran,
        left: p.service - ran,
        waited: s.waited.get(pid) + (status === 'ready' ? time - s.readySince.get(pid) : 0),
        first: s.first.get(pid) ?? null,
        completion: s.completion.get(pid) ?? null,
        blockedUntil: s.blockedUntil.get(pid) ?? null,
        readySince: s.readySince.get(pid) ?? null,
      };
    });
    const byPid = new Map(procs.map((p) => [p.pid, p]));

    let cpu;
    const seg = segmentAt(time);
    if (s.running !== null) {
      cpu = { kind: 'run', pid: s.running, level: s.level.get(s.running), since: s.runningSince, segment: seg };
    } else if (!seg) {
      cpu = { kind: procs.every((p) => p.status === 'done') ? 'done' : 'idle', segment: null };
    } else if (seg.kind === 'switch') {
      cpu = { kind: 'switch', from: lastRunBefore(seg.index), to: nextDispatchFrom(applied), segment: seg };
    } else if (seg.kind === 'idle') {
      cpu = { kind: 'idle', segment: seg };
    } else {
      cpu = { kind: 'deciding', to: nextDispatchFrom(applied), segment: seg };
    }

    const ready = s.ready.map((pid) => byPid.get(pid));
    const levelCount = levels ? levels.length : 1;
    const readyByLevel = Array.from({ length: levelCount }, () => []);
    for (const p of ready) readyByLevel[Math.min(levels ? p.level : 0, levelCount - 1)].push(p);

    const current = applied > 0 && events[applied - 1].time === time ? events[applied - 1] : null;
    const recent = [];
    for (let i = applied - 1; i >= 0 && events[i].time === time; i--) recent.unshift(events[i]);

    return {
      time,
      applied,
      duration,
      cpu,
      ready,
      readyByLevel,
      incoming: procs.filter((p) => p.status === 'incoming').sort((a, b) => a.arrival - b.arrival || a.index - b.index),
      blocked: procs.filter((p) => p.status === 'blocked').sort((a, b) => a.blockedUntil - b.blockedUntil || a.index - b.index),
      done: procs.filter((p) => p.status === 'done').sort((a, b) => a.completion - b.completion || a.index - b.index),
      procs,
      byPid,
      current,
      recent,
      finished: applied === events.length && time >= duration,
    };
  }

  // —— 游标运算 ——
  const atTime = (t) => {
    const time = Math.max(0, Math.min(duration, t));
    return { time, applied: appliedAt(time) };
  };
  const atEvent = (applied) => {
    const n = Math.max(0, Math.min(events.length, applied));
    return { time: n === 0 ? 0 : events[n - 1].time, applied: n };
  };
  const nextClock = (c) => atTime(Math.floor(c.time * 2 + 1e-9) / 2 + 0.5);
  const prevClock = (c) => atTime(Math.ceil(c.time * 2 - 1e-9) / 2 - 0.5);
  const nextEvent = (c) => atEvent(c.applied + 1);
  const prevEvent = (c) => atEvent(c.applied - 1);

  return {
    algorithm: result.algorithm,
    processes,
    pids,
    info,
    levels,
    timeline,
    events,
    duration,
    lanes,
    runs,
    dispatches,
    wakeWaits,
    wakeWaitByEvent,
    wakeWait: summarizeWakeWaits(wakeWaits),
    backendWakeWait: result.wakeWait ?? null,
    anomalies,
    finalState,
    snapshot,
    segmentAt,
    ranAt,
    atTime,
    atEvent,
    nextClock,
    prevClock,
    nextEvent,
    prevEvent,
    start: () => ({ time: 0, applied: 0 }),
    end: () => ({ time: duration, applied: events.length }),
  };
}

/** 与后端相同的汇总口径：没有唤醒时 mean 为 null（界面显示“无样本”）。 */
export function summarizeWakeWaits(list) {
  return { count: list.length, mean: list.length ? list.reduce((t, w) => t + w.wait, 0) / list.length : null };
}

/**
 * 回放自检：用事件流复算首次运行、完成时刻、等待时间，并逐段核对 timeline 与事件推出的 CPU 状态，
 * 与后端 rows 对照。全部一致说明前端展示与后端结果完全吻合。
 */
export function verifyReplay(replay, rows) {
  const mismatches = [];
  const final = replay.finalState;
  for (const row of rows ?? []) {
    const pairs = [
      ['first', final.first.get(row.pid)],
      ['completion', final.completion.get(row.pid)],
      ['waiting', final.waited.get(row.pid)],
    ];
    for (const [field, actual] of pairs) {
      if (actual !== row[field]) mismatches.push({ pid: row.pid, field, expected: row[field], actual });
    }
    const info = replay.info.get(row.pid);
    const ran = replay.ranAt(row.pid, replay.duration);
    if (info && ran !== info.service) mismatches.push({ pid: row.pid, field: 'service', expected: info.service, actual: ran });
  }
  // 单次正向扫描：在每段 timeline 的起点，把不晚于该时刻的事件全部生效后核对 CPU 状态
  const s = initialState(replay.pids);
  const events = replay.events;
  let ei = 0;
  let segmentChecks = 0;
  for (const seg of replay.timeline) {
    while (ei < events.length && events[ei].time <= seg.start) applyEvent(s, events[ei], ei++, null);
    segmentChecks++;
    if (seg.kind === 'run' && (s.running !== seg.pid || (replay.levels && s.level.get(s.running) !== seg.level))) {
      mismatches.push({ pid: seg.pid, field: 'timeline', expected: `run ${seg.pid}@${seg.start}`, actual: s.running ?? '无运行进程' });
    }
    if (seg.kind !== 'run' && s.running !== null) {
      mismatches.push({ pid: s.running, field: 'timeline', expected: `${seg.kind}@${seg.start}`, actual: `run ${s.running}` });
    }
    if (seg.kind === 'idle' && s.ready.length) {
      mismatches.push({ pid: null, field: 'timeline', expected: `idle@${seg.start} 时就绪队列为空`, actual: s.ready.join(',') });
    }
  }
  const bw = replay.backendWakeWait;
  let wakeChecked = false;
  if (bw) {
    wakeChecked = true;
    const mine = replay.wakeWait;
    const sameMean = bw.mean === null ? mine.mean === null : mine.mean !== null && Math.abs(bw.mean - mine.mean) < 1e-9;
    if (bw.count !== mine.count || !sameMean) {
      mismatches.push({ pid: null, field: 'wakeWait', expected: `${bw.count} 次，均值 ${bw.mean}`, actual: `${mine.count} 次，均值 ${mine.mean}` });
    }
  }
  return {
    wakeChecked,
    ok: mismatches.length === 0 && replay.anomalies.length === 0,
    mismatches,
    anomalies: replay.anomalies,
    checked: (rows?.length ?? 0) * 4 + segmentChecks,
  };
}

/** 事件在五状态模型上的转换边。 */
export function transitionOf(reason) {
  switch (reason) {
    case 'arrival': return ['incoming', 'ready'];
    case 'wake': return ['blocked', 'ready'];
    case 'dispatch': return ['ready', 'cpu'];
    case 'expiry':
    case 'preempt':
    case 'boost': return ['cpu', 'ready'];
    case 'block': return ['cpu', 'blocked'];
    case 'complete': return ['cpu', 'done'];
    default: return null;
  }
}
