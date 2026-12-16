// 五状态站台：教科书进程状态模型（新建 → 就绪 ⇄ 运行 → 终止，运行 → 阻塞 → 就绪）的实时视图。
// 进程令牌随回放在状态之间移动（FLIP 动画），当前步骤走过的转换边高亮。
import { h, reducedMotion } from './dom.js';
import { paintVars } from './palette.js';
import { REASONS } from '../model/constants.js';
import { transitionOf } from '../model/replay.js';
import { fmt } from '../model/analysis.js';
import { fmtT } from './lanes.js';

const EDGE_OF = { admit: ['incoming', 'ready'], dispatch: ['ready', 'cpu'], requeue: ['cpu', 'ready'], block: ['cpu', 'blocked'], wake: ['blocked', 'ready'], exit: ['cpu', 'done'] };
const EDGE_LABEL = { admit: '到达', dispatch: '分派', requeue: '回队', block: '阻塞', wake: '唤醒', exit: '完成' };

function edgeKey(reason) {
  const t = transitionOf(reason);
  if (!t) return null;
  return Object.keys(EDGE_OF).find((k) => EDGE_OF[k][0] === t[0] && EDGE_OF[k][1] === t[1]) ?? null;
}

export function createStation(host) {
  const arrows = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  arrows.classList.add('station-arrows');
  arrows.setAttribute('aria-hidden', 'true');
  const box = (cls, title, body) => {
    const count = h('span.count.num');
    const el = h('div.state.' + cls, h('div.state-head', h('span', title), count), body);
    el.count = count;
    return el;
  };
  const incomingSlot = h('div.state-body');
  const cpuSlot = h('div.cpu-slot');
  const doneSlot = h('div.state-body');
  const ioSlot = h('div.state-body');
  const levelsHost = h('div.queue-levels');
  const readyHint = h('div.queue-hint');
  const incoming = box('state-incoming', '未到达', incomingSlot);
  const ready = box('state-ready', '就绪队列', levelsHost);
  ready.append(readyHint);
  const cpu = box('state-cpu', 'CPU', cpuSlot);
  const done = box('state-done', '已完成', doneSlot);
  const io = box('state-io', 'I/O 阻塞队列', ioSlot);
  const grid = h('div.station-grid', incoming, ready, cpu, done, io);
  const station = h('div.station', arrows, grid);
  const caption = h('div.station-caption', { 'aria-live': 'polite' });
  host.replaceChildren(station, caption);

  let replay = null;
  let algorithm = 'FCFS';
  let quantum = null;
  let levelSlots = [];
  const tokens = new Map();
  let edgeEls = {};

  function tokenFor(p) {
    let t = tokens.get(p.pid);
    if (!t) {
      t = h('span.token', { dataset: { pid: p.pid } }, h('span.pid', p.pid), h('span.sub'));
      t.addEventListener('animationend', () => t.classList.remove('flash'));
      paintVars(t, p.index);
      tokens.set(p.pid, t);
    }
    return t;
  }

  function subText(p, where) {
    if (where === 'incoming') return '@' + fmtT(p.arrival);
    if (where === 'blocked') return '→' + fmtT(p.blockedUntil);
    if (where === 'done') return '✓' + fmtT(p.completion);
    if (where === 'cpu') return `剩 ${fmtT(p.left)}`;
    switch (algorithm) {
      case 'SJF': return '服务 ' + p.service;
      case 'PRIORITY': return '优先级 ' + p.priority;
      case 'HRRN': return '响应比 ' + fmt((p.waited + p.service) / p.service);
      default: return '剩 ' + fmtT(p.left);
    }
  }

  function setReplay(next, algo, opts = {}) {
    replay = next;
    algorithm = algo;
    quantum = opts.quantum ?? null;
    tokens.clear();
    for (const slot of [incomingSlot, cpuSlot, doneSlot, ioSlot]) slot.replaceChildren();
    const levels = replay?.levels;
    levelSlots = [];
    levelsHost.replaceChildren();
    const n = levels ? levels.length : 1;
    for (let l = 0; l < n; l++) {
      const slot = h('div.state-body');
      levelSlots.push(slot);
      levelsHost.append(levels ? h('div.queue-level', h('b', `Q${l}`), slot) : slot);
    }
    readyHint.textContent = {
      FCFS: '队首在左，按就绪顺序分派',
      SJF: '分派服务时间最短者',
      SRTN: '剩余时间严格更短者可抢占',
      RR: '队首在左，时间片用完回到队尾',
      PRIORITY: '优先级数字最小者先分派',
      HRRN: '分派响应比最高者',
      MLFQ: '高层优先，同层队首在左',
    }[algo] ?? '';
    requestAnimationFrame(drawArrows);
  }

  // —— 转换边 ——
  function drawArrows() {
    const base = station.getBoundingClientRect();
    if (!base.width || getComputedStyle(arrows).display === 'none') return;
    const r = (el) => {
      const b = el.getBoundingClientRect();
      return { l: b.left - base.left, t: b.top - base.top, r: b.right - base.left, b: b.bottom - base.top, w: b.width, h: b.height };
    };
    const I = r(incoming), R = r(ready), C = r(cpu), D = r(done), O = r(io);
    const top = Math.min(R.t, C.t);
    const yMain = top + 46;
    const yReq = top + 98;
    const paths = {
      admit: [[I.r, yMain], [R.l, yMain]],
      dispatch: [[R.r, yMain], [C.l, yMain]],
      requeue: [[C.l, yReq], [R.r, yReq]],
      exit: [[C.r, yMain], [D.l, yMain]],
      block: [[C.l + C.w * 0.62, C.b], [C.l + C.w * 0.62, O.t]],
      wake: [[R.l + R.w * 0.32, O.t], [R.l + R.w * 0.32, R.b]],
    };
    let s = '';
    for (const [key, [[x1, y1], [x2, y2]]] of Object.entries(paths)) {
      const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
      const hx = x2 - dx * 1, hy = y2 - dy * 1;
      const head = dx ? `M${hx} ${hy} l${-dx * 7} -4.5 v9z` : `M${hx} ${hy} l-4.5 ${-dy * 7} h9z`;
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      const label = EDGE_LABEL[key];
      const lw = label.length * 11 + 10;
      const lx = dx ? mx - lw / 2 : mx + 6;
      const ly = dx ? my - 9 : my - 9;
      s += `<g data-edge="${key}"><path class="edge" d="M${x1} ${y1} L${x2 - dx * 6} ${y2 - dy * 6}"/><path class="head" d="${head}"/>` +
        `<rect class="edge-label-bg" x="${lx}" y="${ly}" width="${lw}" height="18" rx="3"/><text class="edge-label" x="${lx + lw / 2}" y="${ly + 13}" text-anchor="middle">${label}</text></g>`;
    }
    arrows.innerHTML = s;
    edgeEls = Object.fromEntries([...arrows.querySelectorAll('[data-edge]')].map((g) => [g.dataset.edge, g]));
    if (lastLit) lightEdges(lastLit);
  }
  new ResizeObserver(() => drawArrows()).observe(station);

  let lastLit = null;
  function lightEdges(lit) {
    lastLit = lit;
    for (const [key, g] of Object.entries(edgeEls)) {
      const on = lit.edges.has(key);
      g.classList.toggle('on', on);
      const text = g.querySelector('text');
      const bg = g.querySelector('rect');
      const label = key === 'requeue' && on && lit.requeueLabel ? lit.requeueLabel : EDGE_LABEL[key];
      if (text.textContent !== label) {
        text.textContent = label;
        const lw = label.length * 11 + 10;
        const cx = Number(text.getAttribute('x'));
        bg.setAttribute('width', lw);
        bg.setAttribute('x', cx - lw / 2);
      }
    }
    ready.classList.toggle('lit', lit.reset);
  }

  function describe(ev, snap) {
    const r = REASONS[ev.reason]?.label ?? ev.reason;
    if (ev.reason === 'resetLevels') return '全体进程重置到 Q0（boost 周期到）';
    const lv = replay.levels && ev.level !== undefined ? `（Q${ev.level}）` : '';
    switch (ev.reason) {
      case 'arrival': return `${ev.pid} 到达，进入就绪队列${lv}`;
      case 'wake': return `${ev.pid} I/O 完成，回到就绪队列${lv}`;
      case 'dispatch': return `${ev.pid} 被分派上 CPU${lv}`;
      case 'expiry': return `${ev.pid} 时间片用完，回到就绪队尾${lv}`;
      case 'preempt': return `${ev.pid} 被抢占，回到就绪队尾${lv}`;
      case 'boost': return `${ev.pid} 因优先级提升离开 CPU，回到 Q0`;
      case 'block': return `${ev.pid} 发起 I/O，阻塞至 t = ${fmtT(ev.until)}`;
      case 'complete': return `${ev.pid} 运行完成`;
      default: return `${ev.pid ?? ''} ${r}`;
    }
  }

  /**
   * @param {object} snap 回放快照
   * @param {{ animate?: boolean, duration?: number, mode?: 'event'|'clock' }} opt
   */
  function update(snap, { animate = true, duration = 320, mode = 'event' } = {}) {
    if (!replay) return;
    const doAnimate = animate && !reducedMotion() && duration > 60;
    const first = new Map();
    if (doAnimate) for (const [pid, t] of tokens) if (t.isConnected) first.set(pid, t.getBoundingClientRect());

    const place = (list, slot, where) => {
      const want = list.map((p) => {
        const t = tokenFor(p);
        t.querySelector('.sub').textContent = subText(p, where);
        return t;
      });
      // 只在顺序或成员变化时才移动节点
      const same = want.length === slot.children.length && want.every((t, i) => slot.children[i] === t);
      if (!same) slot.replaceChildren(...want);
    };
    place(snap.incoming, incomingSlot, 'incoming');
    snap.readyByLevel.forEach((list, l) => place(list, levelSlots[l], 'ready'));
    place(snap.blocked, ioSlot, 'blocked');
    place(snap.done, doneSlot, 'done');

    // CPU 槽
    const c = snap.cpu;
    const kids = [];
    if (c.kind === 'run') {
      const p = snap.byPid.get(c.pid);
      const t = tokenFor(p);
      t.querySelector('.sub').textContent = subText(p, 'cpu');
      kids.push(t);
      const bar = h('div.cpu-progress', h('i', { style: { width: (100 * p.ran / p.service).toFixed(2) + '%' } }));
      paintVars(bar, p.index);
      kids.push(bar);
      const facts = [`已运行 ${fmtT(p.ran)} / ${p.service}`, `本次连续 ${fmtT(snap.time - c.since)}${algorithm === 'RR' && quantum ? ` / q=${quantum}` : ''}`];
      if (replay.levels) facts.push(`Q${c.level} 片长 ${replay.levels[c.level]}`);
      kids.push(h('div.cpu-facts', facts.map((f) => h('span', f))));
    } else if (c.kind === 'switch') {
      kids.push(h('div.switch-band'));
      kids.push(h('div.cpu-other', h('span.big', '上下文切换'), h('span', `${c.from ?? '—'} ⇄ ${c.to ?? '—'}，[${fmtT(c.segment.start)}, ${fmtT(c.segment.end)})`)));
    } else if (c.kind === 'idle') {
      kids.push(h('div.idle-band'));
      kids.push(h('div.cpu-other', h('span.big', 'CPU 空闲'), h('span', '就绪队列为空')));
    } else if (snap.applied === 0) {
      kids.push(h('div.idle-band'));
      kids.push(h('div.cpu-other', h('span.big', '尚未开始'), h('span', '按 → 单步，或按空格播放')));
    } else if (c.kind === 'deciding') {
      kids.push(h('div.idle-band'));
      kids.push(h('div.cpu-other', h('span.big', '调度决策中'), h('span', `下一步分派 ${c.to ?? '—'}`)));
    } else {
      kids.push(h('div.cpu-other', h('span.big', '全部完成'), h('span', `总时长 ${fmtT(snap.duration)}`)));
    }
    cpuSlot.replaceChildren(...kids);

    incoming.count.textContent = snap.incoming.length;
    ready.count.textContent = snap.ready.length;
    cpu.count.textContent = c.kind === 'run' ? '运行中' : '';
    io.count.textContent = snap.blocked.length;
    done.count.textContent = `${snap.done.length}/${snap.procs.length}`;

    // FLIP
    if (doAnimate) {
      for (const [pid, t] of tokens) {
        const a = first.get(pid);
        if (!a || !t.isConnected) continue;
        const b = t.getBoundingClientRect();
        const dx = a.left - b.left, dy = a.top - b.top;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
        t.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration, easing: 'cubic-bezier(.2,.7,.2,1)' });
      }
    }

    // 高亮边与说明
    const evs = mode === 'event' ? (snap.current ? [snap.current] : []) : snap.recent;
    const edges = new Set();
    let requeueLabel = '';
    let reset = false;
    for (const ev of evs) {
      const k = edgeKey(ev.reason);
      if (k) edges.add(k);
      if (k === 'requeue') requeueLabel = { expiry: '时间片用完', preempt: '被抢占', boost: '提升' }[ev.reason];
      if (ev.reason === 'resetLevels') reset = true;
    }
    lightEdges({ edges, requeueLabel, reset });
    if (mode === 'event' && snap.current) {
      const t = tokens.get(snap.current.pid);
      if (t && animate) { t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash'); }
    }
    const head = h('span.now.num', `t = ${fmtT(snap.time)}`);
    if (!evs.length) {
      const idleText = snap.applied === 0 ? '初始状态：所有进程尚未到达' : snap.finished ? '全部进程运行完成' : '此刻没有调度事件';
      caption.replaceChildren(head, h('span', idleText));
    } else {
      caption.replaceChildren(head, h('span', evs.map((e) => describe(e, snap)).join('；')));
    }
  }

  return { setReplay, update, redraw: drawArrows };
}
