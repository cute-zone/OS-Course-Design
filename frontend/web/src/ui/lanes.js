// 逻辑分析仪式甘特图：顶部 CPU 总线（run / switch / idle 严格区分，MLFQ 按队列分层），
// 下方每个进程一条状态泳道（运行=满格色块，就绪=中线，I/O 阻塞=底部纹理）。
import { esc, h, showTip, hideTip, tipRows } from './dom.js';
import { processStyle, svgDefs, INK, INK_2, INK_3, PANEL, WELL, RULE, RULE_SOFT, FONT } from './palette.js';
import { escXml } from './export.js';

const LABEL_W = 132;
const AXIS_H = 30;
const LANE_H = 24;
const CPU_GAP = 12;
const PAD_L = 26;
const PAD_R = 30;
const STATUS_TEXT = { incoming: '未到达', ready: '就绪', running: '运行', blocked: 'I/O', done: '完成' };

const textWidth = (s, size = 11) => [...String(s)].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e80 ? size : size * 0.6), 0);

function niceStep(raw) {
  const steps = [0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000];
  return steps.find((s) => s >= raw) ?? 50000;
}

export function fmtT(t) {
  return Number.isInteger(t) ? String(t) : t.toFixed(1);
}

/**
 * @param {HTMLElement} host
 * @param {{ onSeek: (t:number, phase:'start'|'move'|'end') => void }} opts
 */
export function createLanes(host, { onSeek }) {
  const scroll = h('div.lanes-scroll');
  const grid = h('div.lanes-grid');
  const corner = h('div.lanes-corner');
  const axis = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  axis.classList.add('lanes-axis');
  const labels = h('div.lanes-labels');
  const plot = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  plot.classList.add('lanes-plot');
  plot.setAttribute('role', 'img');
  grid.append(corner, axis, labels, plot);
  scroll.append(grid);
  host.replaceChildren(scroll);

  let replay = null;
  let meta = {};
  let zoom = 1; // 1 = 适应宽度
  let geo = null;
  let cursorTime = 0;
  let laneLabels = new Map();
  let lastStatus = new Map();

  function layout() {
    const n = replay.pids.length;
    const levels = replay.levels;
    const cpuH = levels ? levels.length * 16 + 12 : 42;
    const avail = Math.max(240, scroll.clientWidth - LABEL_W - 2);
    const fitPpu = (avail - PAD_L - PAD_R) / Math.max(replay.duration, 1);
    const ppu = fitPpu * zoom;
    const plotW = Math.max(avail, Math.ceil(PAD_L + PAD_R + replay.duration * ppu));
    const lanesTop = cpuH + CPU_GAP;
    const plotH = lanesTop + n * LANE_H + 6;
    return { cpuH, ppu, plotW, plotH, lanesTop, levels, x: (t) => PAD_L + t * ppu };
  }

  function ticks(g) {
    const major = niceStep(64 / g.ppu);
    const out = [];
    for (let t = 0; t <= replay.duration + 1e-9; t += major) out.push(Number(t.toFixed(4)));
    const minor = g.ppu * 0.5 >= 6 ? 0.5 : g.ppu >= 6 ? 1 : null;
    return { major, list: out, minor };
  }

  function renderAxis(g, tk) {
    let s = '';
    if (tk.minor && tk.minor < tk.major) {
      for (let t = 0; t <= replay.duration + 1e-9; t += tk.minor) {
        s += `<line x1="${g.x(t)}" x2="${g.x(t)}" y1="${AXIS_H - 5}" y2="${AXIS_H}" stroke="${RULE}"/>`;
      }
    }
    for (const t of tk.list) {
      s += `<line x1="${g.x(t)}" x2="${g.x(t)}" y1="${AXIS_H - 9}" y2="${AXIS_H}" stroke="${INK_3}"/>`;
      s += `<text x="${g.x(t)}" y="${AXIS_H - 13}" text-anchor="middle" font-size="11" fill="${INK_2}" font-family="${FONT}" style="font-variant-numeric:tabular-nums">${fmtT(t)}</text>`;
    }
    s += `<g class="ghost" visibility="hidden"><line y1="0" y2="${AXIS_H}" stroke="${INK_3}"/><rect y="2" height="16" rx="3" fill="${PANEL}" stroke="${INK_3}"/><text y="14" text-anchor="middle" font-size="11" fill="${INK_2}" font-family="${FONT}"></text></g>`;
    s += `<g class="lanes-cursor flag"><path d="M-5 ${AXIS_H - 6} L5 ${AXIS_H - 6} L0 ${AXIS_H}z" fill="${INK}"/><rect x="-22" y="1" width="44" height="18" rx="3" fill="${INK}"/><text y="14" text-anchor="middle" font-size="11" font-weight="650" fill="${PANEL}" font-family="${FONT}">0</text></g>`;
    axis.setAttribute('width', g.plotW);
    axis.setAttribute('height', AXIS_H);
    axis.innerHTML = s;
  }

  function plotMarkup(g, tk, { forExport = false } = {}) {
    const P = forExport ? 'xp' : 'lp';
    const { cpuH, lanesTop, plotH, plotW, levels } = g;
    const x = g.x;
    let s = svgDefs(P);
    // 网格
    for (const t of tk.list) s += `<line x1="${x(t)}" x2="${x(t)}" y1="0" y2="${plotH}" stroke="${RULE_SOFT}"/>`;
    // CPU 总线底
    s += `<rect x="${x(0)}" y="0" width="${x(replay.duration) - x(0)}" height="${cpuH}" fill="${WELL}"/>`;
    s += `<line x1="0" x2="${plotW}" y1="${cpuH + 0.5}" y2="${cpuH + 0.5}" stroke="${RULE}"/>`;
    if (levels) {
      for (let l = 1; l < levels.length; l++) s += `<line x1="${x(0)}" x2="${x(replay.duration)}" y1="${6 + l * 16 - 1}" y2="${6 + l * 16 - 1}" stroke="${RULE_SOFT}"/>`;
    }
    // CPU 段
    replay.timeline.forEach((seg, i) => {
      const x0 = x(seg.start);
      const w = Math.max(0.8, x(seg.end) - x0);
      const tip = forExport ? '' : ` data-tip="seg" data-i="${i}"`;
      if (seg.kind === 'run') {
        const st = processStyle(replay.info.get(seg.pid)?.index ?? 0);
        const y = levels ? 6 + seg.level * 16 : 6;
        const hh = levels ? 13 : cpuH - 12;
        const gap = w > 3 ? 1 : 0;
        s += `<g${tip}><rect x="${x0 + gap / 2}" y="${y}" width="${w - gap}" height="${hh}" rx="2" fill="${st.fill}"/>`;
        if (st.variant) s += `<rect x="${x0 + gap / 2}" y="${y}" width="${w - gap}" height="${hh}" rx="2" fill="url(#${P}-t${st.variant})"/>`;
        const label = esc(seg.pid);
        const fs = levels ? 10 : 12;
        if (w > textWidth(seg.pid, fs) + 6) {
          s += `<text x="${x0 + w / 2}" y="${y + hh / 2 + fs * 0.36}" text-anchor="middle" font-size="${fs}" font-weight="650" fill="${st.text}" font-family="${FONT}">${label}</text>`;
        }
        s += '</g>';
      } else if (seg.kind === 'switch') {
        s += `<g${tip}><rect x="${x0}" y="6" width="${w}" height="${cpuH - 12}" fill="url(#${P}-sw)" stroke="${INK_2}" stroke-width=".6"/></g>`;
      } else {
        const mid = cpuH / 2;
        s += `<g${tip}><rect x="${x0}" y="4" width="${w}" height="${cpuH - 8}" fill="transparent"/>`;
        s += `<line x1="${x0 + 1}" x2="${x0 + w - 1}" y1="${mid}" y2="${mid}" stroke="${INK_3}" stroke-dasharray="1.5 3"/>`;
        if (w > 34) s += `<text x="${x0 + w / 2}" y="${mid - 5}" text-anchor="middle" font-size="11" fill="${INK_3}" font-family="${FONT}">空闲</text>`;
        s += '</g>';
      }
    });
    // 调度点（dispatch）刻度：揭示被合并的相邻同进程段内部的重新分派
    if (replay.dispatches.length < g.plotW / 4) {
      for (const d of replay.dispatches) {
        const xx = x(d.time);
        s += `<path d="M${xx - 3} 0 L${xx + 3} 0 L${xx} 4z" fill="${INK}"/>`;
      }
    }
    // 进程泳道
    replay.pids.forEach((pid, i) => {
      const y0 = lanesTop + i * LANE_H;
      const st = processStyle(i);
      const lane = replay.lanes.get(pid);
      const info = replay.info.get(pid);
      if (i % 2 === 1) s += `<rect x="0" y="${y0}" width="${plotW}" height="${LANE_H}" fill="#eef0ed"/>`;
      const mid = y0 + LANE_H / 2;
      // 到达刻度
      s += `<line x1="${x(info.arrival)}" x2="${x(info.arrival)}" y1="${y0 + 4}" y2="${y0 + LANE_H - 4}" stroke="${INK_3}" stroke-width="1.2"/>`;
      lane.ready.forEach((r, k) => {
        s += `<g${forExport ? '' : ` data-tip="ready" data-p="${i}" data-i="${k}"`}><rect x="${x(r.start)}" y="${y0 + 3}" width="${Math.max(1, x(r.end) - x(r.start))}" height="${LANE_H - 6}" fill="transparent"/>`;
        s += `<line x1="${x(r.start)}" x2="${x(r.end)}" y1="${mid}" y2="${mid}" stroke="${st.fill}" stroke-width="2" stroke-linecap="round"/></g>`;
      });
      lane.blocked.forEach((b, k) => {
        s += `<g${forExport ? '' : ` data-tip="blocked" data-p="${i}" data-i="${k}"`}><rect x="${x(b.start)}" y="${y0 + 3}" width="${Math.max(1, x(b.end) - x(b.start))}" height="${LANE_H - 6}" fill="transparent"/>`;
        s += `<rect x="${x(b.start)}" y="${y0 + LANE_H - 9}" width="${Math.max(1, x(b.end) - x(b.start))}" height="5" fill="url(#${P}-io)"/></g>`;
        if (x(b.end) - x(b.start) > 26) s += `<text x="${x(b.start) + 3}" y="${y0 + LANE_H - 11}" font-size="9" fill="${INK_3}" font-family="${FONT}">I/O</text>`;
      });
      replay.runs.get(pid).forEach((seg) => {
        const k = seg.index;
        const x0 = x(seg.start);
        const w = Math.max(0.8, x(seg.end) - x0);
        s += `<g${forExport ? '' : ` data-tip="seg" data-i="${k}"`}><rect x="${x0}" y="${y0 + 5}" width="${w}" height="${LANE_H - 10}" rx="1.5" fill="${st.fill}"/>`;
        if (st.variant) s += `<rect x="${x0}" y="${y0 + 5}" width="${w}" height="${LANE_H - 10}" rx="1.5" fill="url(#${P}-t${st.variant})"/>`;
        if (levels && w > 20) s += `<text x="${x0 + w / 2}" y="${mid + 3.5}" text-anchor="middle" font-size="9.5" font-weight="650" fill="${st.text}" font-family="${FONT}">Q${seg.level}</text>`;
        s += '</g>';
      });
      const done = replay.finalState.completion.get(pid);
      if (done !== undefined) s += `<path d="M${x(done)} ${y0 + 4} v${LANE_H - 8}" stroke="${INK}" stroke-width="2"/>`;
    });
    if (!forExport) {
      s += `<g class="lanes-cursor" data-export="skip"><line x1="0" x2="0" y1="0" y2="${plotH}" stroke="${INK}" stroke-width="1.5"/></g>`;
      s += `<line class="ghost-line" data-export="skip" x1="0" x2="0" y1="0" y2="${plotH}" stroke="${INK_3}" visibility="hidden"/>`;
    }
    return s;
  }

  function renderLabels(g) {
    laneLabels = new Map();
    lastStatus = new Map();
    const parts = [];
    const cpu = h('div.lane-label.cpu', { style: { height: g.cpuH + 'px' } }, h('span.cpu-name', 'CPU'));
    if (g.levels) {
      const qs = h('div.qs', { style: { marginTop: '0' } });
      g.levels.forEach((q, l) => qs.append(h('span', `Q${l} · q=${q}`)));
      cpu.append(qs);
    }
    parts.push(cpu, h('div', { style: { height: CPU_GAP + 'px' } }));
    replay.pids.forEach((pid, i) => {
      const st = processStyle(i);
      const sw = h('span.sw', { style: { background: st.fill } });
      const row = h('div.lane-label', { style: { height: LANE_H + 'px' }, title: pid }, sw, h('span.pid', pid), h('span.st', ''));
      if (i % 2 === 1) row.style.background = '#eef0ed';
      laneLabels.set(pid, row);
      parts.push(row);
    });
    labels.replaceChildren(...parts);
    labels.style.width = LABEL_W + 'px';
    corner.style.height = AXIS_H + 'px';
  }

  function render() {
    if (!replay) return;
    hideTip();
    const g = layout();
    geo = g;
    const tk = ticks(g);
    grid.style.gridTemplateColumns = `${LABEL_W}px ${g.plotW}px`;
    renderAxis(g, tk);
    plot.setAttribute('width', g.plotW);
    plot.setAttribute('height', g.plotH);
    plot.setAttribute('viewBox', `0 0 ${g.plotW} ${g.plotH}`);
    plot.setAttribute('aria-label', `${meta.algorithm ?? ''} 甘特图，总时长 ${replay.duration}`);
    plot.innerHTML = plotMarkup(g, tk);
    renderLabels(g);
    setCursor(cursorTime, { instant: true });
  }

  function setCursor(time, { instant = false } = {}) {
    cursorTime = time;
    if (!geo) return;
    const xx = geo.x(time);
    for (const el of [plot.querySelector('.lanes-cursor'), axis.querySelector('.lanes-cursor')]) {
      if (!el) continue;
      el.classList.toggle('instant', instant);
      el.style.transform = `translateX(${xx}px)`;
    }
    const flag = axis.querySelector('.flag text');
    if (flag) flag.textContent = fmtT(time);
    // 播放时让游标保持在可视区域内
    const viewL = scroll.scrollLeft;
    const viewW = scroll.clientWidth - LABEL_W;
    if (xx < viewL + 20 || xx > viewL + viewW - 40) scroll.scrollLeft = Math.max(0, xx - viewW * 0.3);
  }

  function setStatus(snap) {
    for (const p of snap.procs) {
      const row = laneLabels.get(p.pid);
      if (!row || lastStatus.get(p.pid) === p.status) continue;
      lastStatus.set(p.pid, p.status);
      row.querySelector('.st').textContent = STATUS_TEXT[p.status] ?? '';
      row.classList.toggle('is-running', p.status === 'running');
    }
  }

  // —— 交互：悬停提示、点击/拖动定位 ——
  function timeFromEvent(ev) {
    const rect = plot.getBoundingClientRect();
    const t = (ev.clientX - rect.left - PAD_L) / geo.ppu;
    return Math.max(0, Math.min(replay.duration, Math.round(t * 2) / 2));
  }

  function tipFor(target) {
    const kind = target.dataset.tip;
    if (kind === 'seg') {
      const seg = replay.timeline[Number(target.dataset.i)];
      const d = seg.end - seg.start;
      const head = seg.kind === 'run' ? `<b>${esc(seg.pid)}</b> 运行${replay.levels ? `（Q${seg.level}，片长 ${replay.levels[seg.level]}）` : ''}`
        : seg.kind === 'switch' ? '<b>上下文切换</b>' : '<b>CPU 空闲</b>';
      return head + tipRows([['区间', `[${fmtT(seg.start)}, ${fmtT(seg.end)})`], ['时长', fmtT(d)]]);
    }
    const pid = replay.pids[Number(target.dataset.p)];
    const lane = replay.lanes.get(pid);
    if (kind === 'ready') {
      const r = lane.ready[Number(target.dataset.i)];
      return `<b>${esc(pid)}</b> 在就绪队列等待` + tipRows([
        ['区间', `[${fmtT(r.start)}, ${fmtT(r.end)})`], ['时长', fmtT(r.end - r.start)], ...(replay.levels ? [['所在队列', 'Q' + r.level]] : []),
      ]);
    }
    const b = lane.blocked[Number(target.dataset.i)];
    return `<b>${esc(pid)}</b> I/O 阻塞` + tipRows([['区间', `[${fmtT(b.start)}, ${fmtT(b.end)})`], ['唤醒时刻', fmtT(b.end)]]);
  }

  function showGhost(t) {
    const ghost = axis.querySelector('.ghost');
    const line = plot.querySelector('.ghost-line');
    if (t === null) {
      ghost?.setAttribute('visibility', 'hidden');
      line?.setAttribute('visibility', 'hidden');
      return;
    }
    const xx = geo.x(t);
    ghost.setAttribute('visibility', 'visible');
    ghost.querySelector('line').setAttribute('x1', xx);
    ghost.querySelector('line').setAttribute('x2', xx);
    const label = fmtT(t);
    const w = textWidth(label) + 12;
    const rect = ghost.querySelector('rect');
    rect.setAttribute('x', xx - w / 2);
    rect.setAttribute('width', w);
    ghost.querySelector('text').setAttribute('x', xx);
    ghost.querySelector('text').textContent = label;
    line.setAttribute('x1', xx);
    line.setAttribute('x2', xx);
    line.setAttribute('visibility', 'visible');
  }

  let dragging = false;
  function bindPointer(el) {
    el.addEventListener('pointerdown', (ev) => {
      if (!replay || ev.button !== 0) return;
      dragging = true;
      el.setPointerCapture(ev.pointerId);
      onSeek(timeFromEvent(ev), 'start');
    });
    el.addEventListener('pointermove', (ev) => {
      if (!replay || !geo) return;
      const t = timeFromEvent(ev);
      if (dragging) { onSeek(t, 'move'); hideTip(); return; }
      showGhost(t);
      const target = ev.target.closest?.('[data-tip]');
      if (target) showTip(tipFor(target), ev.clientX, ev.clientY);
      else hideTip();
    });
    const end = (ev) => {
      if (dragging) onSeek(timeFromEvent(ev), 'end');
      dragging = false;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', () => { dragging = false; });
    el.addEventListener('pointerleave', () => { hideTip(); showGhost(null); });
  }
  bindPointer(plot);
  bindPointer(axis);

  const ro = new ResizeObserver(() => {
    if (!replay) return;
    const w = scroll.clientWidth;
    if (w && geo && Math.abs(w - (geo.lastWidth ?? 0)) > 4) {
      geo.lastWidth = w;
      render();
      geo.lastWidth = w;
    }
  });
  ro.observe(scroll);

  /** 生成可导出的独立 SVG（含标签列、坐标轴、图例与标题）。 */
  function exportSvg({ title, subtitle }) {
    const g = layout();
    const tk = ticks(g);
    const pad = 20;
    const head = 52;
    const legendH = 34;
    const width = LABEL_W + g.plotW + pad * 2;
    const height = head + AXIS_H + g.plotH + legendH + pad * 2;
    const ox = pad + LABEL_W;
    const oy = pad + head;
    let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${escXml(FONT)}">`;
    s += `<rect width="100%" height="100%" fill="${PANEL}"/>`;
    s += `<text x="${pad}" y="${pad + 16}" font-size="17" font-weight="700" fill="${INK}">${escXml(title)}</text>`;
    s += `<text x="${pad}" y="${pad + 36}" font-size="12" fill="${INK_2}">${escXml(subtitle)}</text>`;
    // 坐标轴
    s += `<g transform="translate(${ox},${oy})">`;
    for (const t of tk.list) {
      s += `<line x1="${g.x(t)}" x2="${g.x(t)}" y1="${AXIS_H - 9}" y2="${AXIS_H}" stroke="${INK_3}"/>`;
      s += `<text x="${g.x(t)}" y="${AXIS_H - 13}" text-anchor="middle" font-size="11" fill="${INK_2}">${fmtT(t)}</text>`;
    }
    s += `<line x1="0" x2="${g.plotW}" y1="${AXIS_H}" y2="${AXIS_H}" stroke="${RULE}"/></g>`;
    // 标签列
    s += `<g transform="translate(${pad},${oy + AXIS_H})">`;
    s += `<text x="8" y="${g.levels ? 14 : g.cpuH / 2 + 5}" font-size="13" font-weight="750" fill="${INK}">CPU</text>`;
    if (g.levels) g.levels.forEach((q, l) => { s += `<text x="${LABEL_W - 8}" y="${6 + l * 16 + 10}" text-anchor="end" font-size="10" fill="${INK_3}">Q${l} q=${q}</text>`; });
    replay.pids.forEach((pid, i) => {
      const y = g.lanesTop + i * LANE_H;
      const st = processStyle(i);
      if (i % 2 === 1) s += `<rect x="0" y="${y}" width="${LABEL_W}" height="${LANE_H}" fill="#eef0ed"/>`;
      s += `<rect x="8" y="${y + 7}" width="10" height="10" rx="2" fill="${st.fill}"/>`;
      s += `<text x="25" y="${y + 16}" font-size="12" font-weight="650" fill="${INK}">${escXml(pid)}</text>`;
    });
    s += '</g>';
    s += `<g transform="translate(${ox},${oy + AXIS_H})">${plotMarkup(g, tk, { forExport: true })}</g>`;
    // 图例
    const ly = oy + AXIS_H + g.plotH + 22;
    const items = [
      ['run', '运行'], ['switch', '上下文切换'], ['idle', 'CPU 空闲'], ['ready', '就绪等待'], ['io', 'I/O 阻塞'], ['dispatch', '调度点'], ['done', '完成'],
    ];
    let lx = pad;
    s += `<g transform="translate(0,${ly})">${svgDefs('lg')}`;
    for (const [k, label] of items) {
      s += legendGlyph(k, lx, 'lg');
      s += `<text x="${lx + 28}" y="4" font-size="12" fill="${INK_2}">${label}</text>`;
      lx += 28 + textWidth(label, 12) + 22;
    }
    s += '</g></svg>';
    return { svg: s, width, height };
  }

  return {
    setData(next, m = {}) {
      replay = next;
      meta = m;
      if (!replay) {
        axis.innerHTML = '';
        plot.innerHTML = '';
        labels.replaceChildren();
        geo = null;
        return;
      }
      render();
    },
    setCursor,
    setStatus,
    zoomBy(f) {
      zoom = Math.max(1, Math.min(64, zoom * f));
      render();
      return zoom;
    },
    zoomFit() {
      zoom = 1;
      render();
      return zoom;
    },
    get zoom() { return zoom; },
    exportSvg,
  };
}

/** 图例小图形：页面图例与导出图片共用。 */
export function legendGlyph(kind, x, prefix) {
  const y = -6;
  switch (kind) {
    case 'run': return `<rect x="${x}" y="${y}" width="22" height="12" rx="2" fill="${'#2f6fd6'}"/>`;
    case 'switch': return `<rect x="${x}" y="${y}" width="22" height="12" fill="url(#${prefix}-sw)" stroke="${INK_2}" stroke-width=".6"/>`;
    case 'idle': return `<line x1="${x}" x2="${x + 22}" y1="0" y2="0" stroke="${INK_3}" stroke-dasharray="1.5 3"/>`;
    case 'ready': return `<line x1="${x + 1}" x2="${x + 21}" y1="0" y2="0" stroke="${'#2f6fd6'}" stroke-width="2" stroke-linecap="round"/>`;
    case 'io': return `<rect x="${x}" y="-2.5" width="22" height="5" fill="url(#${prefix}-io)"/>`;
    case 'dispatch': return `<path d="M${x + 6} -4 L${x + 16} -4 L${x + 11} 3z" fill="${INK}"/>`;
    case 'done': return `<path d="M${x + 11} -6 v12" stroke="${INK}" stroke-width="2"/>`;
    default: return '';
  }
}

export function legendHtml() {
  const items = [['run', '运行'], ['switch', '上下文切换'], ['idle', 'CPU 空闲'], ['ready', '就绪等待'], ['io', 'I/O 阻塞'], ['dispatch', '调度点'], ['done', '完成']];
  return items.map(([k, label]) => `<span><svg viewBox="0 -7 22 14">${svgDefs('lgh' + k)}${legendGlyph(k, 0, 'lgh' + k)}</svg>${label}</span>`).join('');
}
