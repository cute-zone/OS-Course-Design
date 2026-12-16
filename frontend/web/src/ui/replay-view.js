// 调度回放视图：组合控制栏、甘特图、播放器、五状态站台、事件日志与指标表
import { h, icon, button, downloadText, copyText, toast, stamp, reducedMotion } from './dom.js';
import { createRail } from './rail.js';
import { createLanes, legendHtml, fmtT } from './lanes.js';
import { createStation } from './station.js';
import { createLog } from './log.js';
import { createMetrics } from './metrics.js';
import { downloadSvgAsPng } from './export.js';
import { metricsToCsv, metricsToMarkdown, fmt } from '../model/analysis.js';
import { ALGORITHM_INFO } from '../model/constants.js';

const SPEEDS = [0.5, 1, 2, 4, 8];

export function createReplayView(root, { store, actions }) {
  const rail = h('aside.rail', { 'aria-label': '算法与参数' });

  // 甘特图面板
  const zoomOut = h('span.zoom-out');
  const lanesHost = h('div');
  const emptyHost = h('div.empty-state', { hidden: true });
  const lanesTitle = h('h2', '甘特图');
  const lanesPanel = h('section.panel.lanes-panel',
    h('div.panel-head', lanesTitle, h('div.lanes-legend', { html: legendHtml() }),
      h('div.tools',
        button('', { iconName: 'minus', cls: 'icon quiet', title: '缩小时间轴', onClick: () => setZoom(lanes.zoomBy(1 / 1.6)) }),
        zoomOut,
        button('', { iconName: 'plus', cls: 'icon quiet', title: '放大时间轴', onClick: () => setZoom(lanes.zoomBy(1.6)) }),
        button('适应宽度', { iconName: 'fit', cls: 'quiet', title: '时间轴适应宽度', onClick: () => setZoom(lanes.zoomFit()) }),
        button('PNG', { iconName: 'image', title: '导出甘特图 PNG', onClick: exportGantt }),
      )),
    lanesHost, emptyHost,
  );

  // 播放器
  const playBtn = h('button.btn.solid.play', { type: 'button', title: '播放 / 暂停（空格）', 'aria-label': '播放' });
  const tBig = h('span.t', '0');
  const tTotal = h('span.t-total');
  const stepInfo = h('span.t-label');
  const scrub = h('input', { type: 'range', min: 0, max: 1, step: 0.5, value: 0, 'aria-label': '时间轴位置' });
  const scrubMeta = h('div.scrub-meta', h('span', '0'), h('span.kbd', { html: '<kbd>空格</kbd> 播放　<kbd>←</kbd> <kbd>→</kbd> 单步　<kbd>E</kbd> / <kbd>C</kbd> 切换节奏' }), h('span'));
  const modeSeg = h('div.seg', { role: 'group', 'aria-label': '回放节奏' },
    h('button', { type: 'button', dataset: { mode: 'event' }, title: '每步一个调度事件（E）' }, '按事件'),
    h('button', { type: 'button', dataset: { mode: 'clock' }, title: '每步 0.5 个时间单位（C）' }, '按时钟 0.5'),
  );
  const speedSeg = h('div.seg', { role: 'group', 'aria-label': '倍速' }, ...SPEEDS.map((s) => h('button', { type: 'button', dataset: { speed: s } }, s + '×')));
  const transport = h('div.transport',
    h('div.group',
      button('', { iconName: 'reset', cls: 'icon', title: '回到开始（Home）', onClick: () => go(replay?.start(), false) }),
      button('', { iconName: 'prev', cls: 'icon', title: '上一步（←）', onClick: () => step(-1) }),
      playBtn,
      button('', { iconName: 'next', cls: 'icon', title: '下一步（→）', onClick: () => step(1) }),
      button('', { iconName: 'end', cls: 'icon', title: '跳到结束（End）', onClick: () => go(replay?.end(), false) }),
    ),
    h('div.clock', h('span.t-label', 't ='), tBig, tTotal),
    h('div.group', modeSeg),
    h('div.group', speedSeg),
    h('div.scrub', scrub, scrubMeta),
  );
  const transportPanel = h('section.panel.transport-panel', transport);

  const stationHost = h('div');
  const stationPanel = h('section.panel.station-panel',
    h('div.panel-head', h('h2', '进程状态'), h('span.hint', '五状态模型：令牌随回放移动，亮起的箭头是这一步发生的状态转换')),
    stationHost);

  const logHost = h('div');
  logHost.className = 'log-host';
  const logPanel = h('section.panel.log-panel', h('div.log-fill', h('div.panel-head', h('h2', '调度事件'), stepInfo), logHost));

  const metricsHost = h('div');
  const metricsPanel = h('section.panel.metrics-panel',
    h('div.panel-head', h('h2', '指标'),
      h('div.tools',
        button('CSV', { iconName: 'download', title: '导出指标 CSV', onClick: exportCsv }),
        button('复制 Markdown', { iconName: 'copy', title: '复制为 Markdown 表格，可直接粘贴进报告', onClick: copyMd }),
      )),
    metricsHost);

  root.replaceChildren(rail, h('div.replay-main', lanesPanel, transportPanel,
    h('div.replay-lower', h('div.replay-left', stationPanel, metricsPanel), logPanel)));

  const railCtl = createRail(rail, { store, actions });
  const lanes = createLanes(lanesHost, { onSeek: (t, phase) => { pause(); go(replay.atTime(t), phase === 'start'); } });
  const station = createStation(stationHost);
  const log = createLog(logHost, { onPick: (applied) => { pause(); setMode('event'); go(replay.atEvent(applied), true); } });
  const metrics = createMetrics(metricsHost);

  let replay = null;
  let result = null;
  let cursor = { time: 0, applied: 0 };
  let mode = 'event';
  let speed = 1;
  let playing = false;
  let timer = null;
  let raf = 0;
  let lastKey = '';

  function setZoom(z) {
    zoomOut.textContent = `${fmt(z, 1)}×`;
  }
  setZoom(1);

  function setMode(m) {
    mode = m;
    for (const b of modeSeg.children) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
    if (m === 'clock' && replay) cursor = replay.atTime(cursor.time);
    if (playing) { pause(); play(); }
    renderReadout();
  }
  function setSpeed(s) {
    speed = s;
    for (const b of speedSeg.children) b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === s));
  }
  modeSeg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.mode); });
  speedSeg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setSpeed(Number(b.dataset.speed)); });
  setMode('event');
  setSpeed(1);

  function stepDuration() {
    return mode === 'event' ? 900 / speed : 500 / speed;
  }

  function renderReadout() {
    if (!replay) return;
    tBig.textContent = fmtT(cursor.time);
    tTotal.textContent = `/ ${fmtT(replay.duration)}`;
    stepInfo.textContent = `${cursor.applied} / ${replay.events.length}`;
    stepInfo.className = 'hint num';
    if (document.activeElement !== scrub) scrub.value = String(cursor.time);
    playBtn.replaceChildren(icon(playing ? 'pause' : 'play'));
    playBtn.setAttribute('aria-label', playing ? '暂停' : '播放');
  }

  let lastFull = '';
  function go(c, animate = true, { force = false } = {}) {
    if (!replay || !c) return;
    cursor = c;
    const key = `${c.applied}|${Math.floor(c.time * 2)}`;
    lanes.setCursor(c.time, { instant: !animate || mode === 'clock' && playing });
    if (force || key !== lastFull) {
      lastFull = key;
      // 状态按 0.5 网格取值（事件时刻都是 0.5 的倍数），游标本身可以连续移动
      const snap = replay.snapshot({ applied: c.applied, time: Math.floor(c.time * 2 + 1e-9) / 2 });
      lanes.setStatus(snap);
      station.update(snap, { animate, duration: Math.min(360, stepDuration() * 0.8), mode });
      log.setCursor(c);
      metrics.update(snap);
    }
    renderReadout();
  }

  function step(dir) {
    if (!replay) return;
    pause();
    const next = mode === 'event'
      ? (dir > 0 ? replay.nextEvent(cursor) : replay.prevEvent(cursor))
      : (dir > 0 ? replay.nextClock(cursor) : replay.prevClock(cursor));
    go(next, true);
  }

  function atEnd() {
    return cursor.applied >= replay.events.length && cursor.time >= replay.duration;
  }

  function play() {
    if (!replay || playing) return;
    if (atEnd()) go(replay.start(), false);
    playing = true;
    if (mode === 'event') {
      const tick = () => {
        if (!playing) return;
        if (atEnd()) { pause(); return; }
        go(replay.nextEvent(cursor), true);
        timer = setTimeout(tick, stepDuration());
      };
      tick();
    } else {
      let last = performance.now();
      let t = cursor.time;
      const frame = (now) => {
        if (!playing) return;
        t = Math.min(replay.duration, t + ((now - last) / 1000) * speed);
        last = now;
        go(replay.atTime(t), !reducedMotion());
        if (t >= replay.duration) { pause(); go(replay.end(), false, { force: true }); return; }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    }
    renderReadout();
  }

  function pause() {
    playing = false;
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    renderReadout();
  }

  playBtn.addEventListener('click', () => (playing ? pause() : play()));
  scrub.addEventListener('input', () => { pause(); go(replay?.atTime(Number(scrub.value)), false); });

  document.addEventListener('keydown', (e) => {
    if (store.get().view !== 'replay' || !replay) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]') || e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (k === ' ') { e.preventDefault(); playing ? pause() : play(); }
    else if (k === 'ArrowRight') { e.preventDefault(); step(1); }
    else if (k === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (k === 'Home') { e.preventDefault(); pause(); go(replay.start(), false); }
    else if (k === 'End') { e.preventDefault(); pause(); go(replay.end(), false); }
    else if (k === 'e' || k === 'E') setMode('event');
    else if (k === 'c' || k === 'C') setMode('clock');
  });

  function describeParams(params) {
    const parts = [`switchCost=${params.switchCost}`];
    if (params.algorithm === 'RR') parts.unshift(`quantum=${params.quantum}`);
    if (params.algorithm === 'MLFQ') parts.unshift(`levels=[${params.levels.join(',')}]`, `boost=${params.boost}`);
    return parts.join('，');
  }

  async function exportGantt() {
    if (!replay) return;
    const { params, workload } = store.get();
    const title = `${result.algorithm} ${ALGORITHM_INFO[result.algorithm].name} 甘特图`;
    const subtitle = `${workload.processes.length} 个进程（${workload.source}），${describeParams(params)}；平均周转 ${fmt(result.averages.turnaround, 3)}，平均带权周转 ${fmt(result.averages.weighted, 3)}，平均等待 ${fmt(result.averages.waiting, 3)}，平均响应 ${fmt(result.averages.response, 3)}`;
    try {
      const { svg, width, height } = lanes.exportSvg({ title, subtitle });
      await downloadSvgAsPng(svg, width, height, `gantt-${result.algorithm}-${stamp()}.png`);
      toast('已导出甘特图 PNG');
    } catch (err) {
      toast('导出失败：' + err.message, { kind: 'error' });
    }
  }
  function exportCsv() {
    if (!result) return;
    downloadText(metricsToCsv(result, store.get().sim.processes), `metrics-${result.algorithm}-${stamp()}.csv`, 'text/csv');
    toast('已导出指标 CSV');
  }
  async function copyMd() {
    if (!result) return;
    const { params } = store.get();
    const ok = await copyText(metricsToMarkdown(result, store.get().sim.processes, `${result.algorithm}（${describeParams(params)}）`));
    toast(ok ? '已复制 Markdown 表格' : '复制失败，请检查浏览器剪贴板权限', { kind: ok ? 'info' : 'error' });
  }

  function showEmpty(title, detail, actionsList = []) {
    lanesHost.hidden = true;
    emptyHost.hidden = false;
    emptyHost.replaceChildren(...[h('strong', title), detail ? h('div.err-text', detail) : null, h('div', { style: { display: 'flex', gap: '8px' } }, ...actionsList)].filter(Boolean));
  }

  return {
    render(state, changed) {
      railCtl.render(state);
      const sim = state.sim;
      lanesPanel.classList.toggle('busy', sim.status === 'loading');
      const stale = sim.status === 'invalid' || sim.status === 'error' || !sim.result;
      for (const p of [transportPanel, stationPanel, logPanel, metricsPanel]) p.classList.toggle('stale', stale);
      metricsPanel.classList.toggle('busy', sim.status === 'loading');
      if (sim.status === 'invalid') {
        showEmpty('工作负载需要修正', sim.error, [h('a.btn.solid', { href: '#workload' }, '前往工作负载')]);
      } else if (sim.status === 'error' && !sim.result) {
        showEmpty(sim.errorKind === 'offline' ? '后端未连接' : '模拟失败', sim.error, [button('重试', { cls: 'solid', onClick: () => actions.resimulate() })]);
      } else if (sim.status === 'error') {
        showEmpty('模拟失败', sim.error, [button('重试', { cls: 'solid', onClick: () => actions.resimulate() })]);
      } else if (!sim.result) {
        showEmpty('正在连接后端…', '', []);
      } else {
        lanesHost.hidden = false;
        emptyHost.hidden = true;
      }
      const key = sim.result ? sim.key : '';
      if (sim.result && key !== lastKey) {
        lastKey = key;
        const keepTime = replay && sim.result !== result ? cursor.time : 0;
        pause();
        result = sim.result;
        replay = sim.replay;
        lanesTitle.textContent = `${result.algorithm} 甘特图`;
        lanes.setData(replay, { algorithm: result.algorithm });
        station.setReplay(replay, result.algorithm, { quantum: state.params.quantum });
        log.setReplay(replay);
        metrics.setResult(result, sim.processes, sim.verify);
        scrub.max = String(replay.duration);
        scrubMeta.lastElementChild.textContent = fmtT(replay.duration);
        lastFull = '';
        const start = mode === 'clock' || keepTime ? replay.atTime(Math.min(keepTime, replay.duration)) : replay.start();
        go(start, false, { force: true });
        requestAnimationFrame(() => station.redraw());
      }
      void changed;
    },
    onShow() {
      requestAnimationFrame(() => { station.redraw(); if (replay) lanes.zoomBy(1); });
    },
    get playing() { return playing; },
  };
}
