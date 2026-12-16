// 调度事件日志：虚拟滚动列表，已发生 / 当前 / 未发生三态，点击跳转到该事件
import { h, esc } from './dom.js';
import { processStyle } from './palette.js';
import { REASONS } from '../model/constants.js';
import { fmtT } from './lanes.js';

const ROW_H = 28;

const GLYPH = {
  arrival: '<path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13.5h10" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  wake: '<path d="M12.5 8A4.5 4.5 0 1 1 8 3.5h2.5M9 1.5l2 2-2 2" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  dispatch: '<path d="M4 3v10l8-5z" fill="currentColor"/>',
  expiry: '<circle cx="8" cy="8.5" r="5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 5.5v3h2.5M6.5 1.8h3" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  preempt: '<path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5M13.5 3v10" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  boost: '<path d="M8 13V3.5M4.5 7 8 3.5 11.5 7" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  block: '<rect x="3.5" y="3.5" width="9" height="9" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6.5 6v4M9.5 6v4" stroke="currentColor" stroke-width="1.5"/>',
  complete: '<path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" stroke-width="1.7"/>',
  resetLevels: '<path d="M3 12.5h10M5 9.5l3-3 3 3M5 6l3-3 3 3" fill="none" stroke="currentColor" stroke-width="1.4"/>',
};

function rowText(ev, replay) {
  const reason = REASONS[ev.reason]?.label ?? ev.reason;
  if (ev.reason === 'resetLevels') return `<span>${reason}</span>`;
  const idx = replay.info.get(ev.pid)?.index ?? 0;
  const sw = `<span class="sw" style="background:${processStyle(idx).fill}"></span>`;
  let extra = '';
  if (ev.reason === 'block') extra = `，至 ${fmtT(ev.until)}`;
  else if (ev.reason === 'dispatch' && replay.wakeWaitByEvent?.has(ev.index)) extra = `，唤醒后等待 ${fmtT(replay.wakeWaitByEvent.get(ev.index))}`;
  else if (replay.levels && ev.level !== undefined && ev.reason !== 'boost') extra = ` · Q${ev.level}`;
  return `${sw}<span class="pid">${esc(ev.pid)}</span> ${reason}${extra}`;
}

export function createLog(host, { onPick }) {
  const scroller = h('div.log', { role: 'list', 'aria-label': '调度事件日志' });
  const inner = h('div.log-inner');
  scroller.append(inner);
  const foot = h('div.log-foot');
  host.replaceChildren(scroller, foot);

  let replay = null;
  let cursor = { applied: 0, time: 0 };
  let follow = true;
  const pool = new Map();

  function render() {
    if (!replay) { inner.replaceChildren(); return; }
    const n = replay.events.length;
    inner.style.height = n * ROW_H + 'px';
    const top = scroller.scrollTop;
    const first = Math.max(0, Math.floor(top / ROW_H) - 6);
    const last = Math.min(n, Math.ceil((top + scroller.clientHeight) / ROW_H) + 6);
    const keep = new Set();
    for (let i = first; i < last; i++) {
      keep.add(i);
      let row = pool.get(i);
      const ev = replay.events[i];
      if (!row) {
        row = h('button.log-row', { type: 'button', role: 'listitem', style: { top: i * ROW_H + 'px' } });
        const repeat = i > 0 && replay.events[i - 1].time === ev.time;
        row.innerHTML = `<span class="lt${repeat ? ' rep' : ''}">${fmtT(ev.time)}</span><svg viewBox="0 0 16 16" aria-hidden="true">${GLYPH[ev.reason] ?? ''}</svg><span class="lx">${rowText(ev, replay)}</span>`;
        row.title = `t = ${fmtT(ev.time)}：${row.querySelector('.lx').textContent}`;
        row.addEventListener('click', () => onPick(i + 1));
        pool.set(i, row);
        inner.append(row);
      }
      const applied = i < cursor.applied;
      row.classList.toggle('future', !applied);
      row.classList.toggle('current', i === cursor.applied - 1 && ev.time === cursor.time);
      row.classList.toggle('now-time', applied && ev.time === cursor.time && i !== cursor.applied - 1);
    }
    for (const [i, row] of pool) if (!keep.has(i)) { row.remove(); pool.delete(i); }
  }

  scroller.addEventListener('scroll', () => requestAnimationFrame(render), { passive: true });
  scroller.addEventListener('wheel', () => { follow = false; clearTimeout(scroller.t); scroller.t = setTimeout(() => { follow = true; }, 2500); }, { passive: true });

  function setCursor(c) {
    cursor = c;
    if (replay && follow) {
      const target = Math.max(0, (c.applied - 1) * ROW_H - scroller.clientHeight / 2 + ROW_H);
      if (Math.abs(scroller.scrollTop - target) > ROW_H * 2 || c.applied * ROW_H > scroller.scrollTop + scroller.clientHeight - ROW_H) {
        scroller.scrollTop = target;
      }
    }
    render();
    if (replay) {
      const n = replay.events.length;
      foot.textContent = `已发生 ${c.applied} / ${n} 个事件，点击任一行跳转`;
    }
  }

  return {
    setReplay(next) {
      replay = next;
      for (const row of pool.values()) row.remove();
      pool.clear();
      scroller.scrollTop = 0;
      render();
    },
    setCursor,
  };
}
