// 应用入口：路由、后端连接、自动模拟、动作分发
import { createStore } from './store.js';
import { createApi, normalizeBaseUrl, DEFAULT_BACKEND, ApiError } from './api.js';
import { h, button, toast, debounce } from './ui/dom.js';
import { validateProcesses, validateParams, buildRequest } from './model/processes.js';
import { createReplay, verifyReplay } from './model/replay.js';
import { STANDARD_TEN, PRESETS } from './model/presets.js';
import { ALGORITHMS } from './model/constants.js';
import { createWorkloadView } from './ui/workload-view.js';
import { createReplayView } from './ui/replay-view.js';
import { createExperimentsView } from './ui/experiments-view.js';

const store = createStore();
store.set({ workload: { ...store.get().workload, version: 0 } });
const api = createApi({ baseUrl: store.get().backend.url });

// —— 后端连接 ——
let retryTimer = null;
async function checkBackend({ quiet = false } = {}) {
  clearTimeout(retryTimer);
  if (!quiet) store.set({ backend: { ...store.get().backend, status: 'checking' } });
  try {
    await api.ping();
    const wasOffline = store.get().backend.status !== 'online';
    store.set({ backend: { ...store.get().backend, status: 'online', message: '' } });
    if (wasOffline) runSim(true);
    return true;
  } catch (err) {
    store.set({ backend: { ...store.get().backend, status: 'offline', message: err.message } });
    retryTimer = setTimeout(() => checkBackend({ quiet: true }), 5000);
    return false;
  }
}

function markOffline(err) {
  if (err instanceof ApiError && (err.kind === 'offline' || err.kind === 'protocol')) {
    store.set({ backend: { ...store.get().backend, status: 'offline', message: err.message } });
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => checkBackend({ quiet: true }), 5000);
  }
}

// —— 自动模拟 ——
let simAbort = null;
let compareKey = '';
function summarizeErrors(errors) {
  const first = errors.slice(0, 3).map((e) => (e.row >= 0 ? `第 ${e.row + 1} 行：${e.message}` : e.message));
  return first.join('；') + (errors.length > 3 ? `；另有 ${errors.length - 3} 处` : '');
}

async function runSim(force = false) {
  const { workload, params, sim } = store.get();
  const check = validateProcesses(workload.processes);
  if (!check.ok) {
    store.set({ sim: { ...sim, status: 'invalid', error: summarizeErrors(check.errors), key: null }, compare: { status: 'idle', rows: null, error: null } });
    compareKey = '';
    return;
  }
  const pcheck = validateParams(params);
  if (!pcheck.ok) return;
  const request = buildRequest(check.processes, params, params.algorithm);
  const key = JSON.stringify(request);
  if (!force && key === sim.key && sim.status === 'ready') return;
  simAbort?.abort();
  const controller = new AbortController();
  simAbort = controller;
  store.set({ sim: { ...sim, status: 'loading' } });

  const cmpRequest = buildRequest(check.processes, params);
  const cKey = JSON.stringify(cmpRequest);
  if (force || cKey !== compareKey) {
    compareKey = cKey;
    store.set({ compare: { ...store.get().compare, status: 'loading' } });
    api.compare(cmpRequest, { signal: controller.signal })
      .then((rows) => { if (compareKey === cKey) store.set({ compare: { status: 'ready', rows, error: null } }); })
      .catch((err) => { if (!controller.signal.aborted) { compareKey = ''; store.set({ compare: { status: 'error', rows: null, error: err.message } }); } });
  }

  try {
    const result = await api.simulate(request, { signal: controller.signal });
    if (controller.signal.aborted) return;
    const replay = createReplay({ processes: check.processes, result, levels: params.algorithm === 'MLFQ' ? params.levels : null });
    const verify = verifyReplay(replay, result.rows);
    if (!verify.ok) console.warn('回放校验差异', verify);
    store.set({
      sim: { status: 'ready', result, replay, verify, key, processes: check.processes, error: null, request },
      backend: { ...store.get().backend, status: 'online', message: '' },
    });
  } catch (err) {
    if (controller.signal.aborted) return;
    markOffline(err);
    store.set({ sim: { ...store.get().sim, status: 'error', error: err.message, errorKind: err.kind, key: null } });
  }
}
const scheduleSim = debounce(runSim, 180);

// —— 动作 ——
let undoSnapshot = null;
const actions = {
  setWorkload(processes, source, { undoable = true, undoMessage, params, focusLast = false } = {}) {
    const prev = store.get().workload;
    const prevParams = store.get().params;
    const patch = { workload: { processes: processes.map((p) => ({ ...p })), source, version: (prev.version ?? 0) + 1, focusLast } };
    if (params) patch.params = { ...prevParams, ...params };
    store.set(patch);
    if (undoable) {
      undoSnapshot = { workload: prev, params: prevParams };
      toast(undoMessage ?? `已载入：${source}（${processes.length} 个进程）`, {
        action: { label: '撤销', run: () => { if (undoSnapshot) { store.set({ workload: { ...undoSnapshot.workload, version: store.get().workload.version + 1, focusLast: false }, params: undoSnapshot.params }); undoSnapshot = null; } } },
      });
    }
  },
  editCell(row, field, value) {
    const wl = store.get().workload;
    const processes = wl.processes.map((p, i) => {
      if (i !== row) return p;
      const v = field === 'pid' ? value : (/^\s*\d+\s*$/.test(value) ? Number(value) : value);
      return { ...p, [field]: v };
    });
    store.set({ workload: { ...wl, processes, focusLast: false, source: wl.source.endsWith('（已修改）') ? wl.source : wl.source + '（已修改）' } });
  },
  setParams(patch) {
    store.set({ params: { ...store.get().params, ...patch } });
  },
  async generate(options) {
    store.set({ generator: options });
    const data = await api.generate(options).catch((err) => { markOffline(err); throw err; });
    actions.setWorkload(data.processes.map((p) => ({ ...p, ioEvery: 0, ioDuration: 0 })),
      `随机生成 seed=${options.seed}，${options.distribution}，到达 ${options.arrival.join('–')}，服务 ${options.service.join('–')}`);
  },
  resimulate() {
    checkBackend().then((ok) => ok && runSim(true));
  },
  experimentKey() {
    const { workload, params } = store.get();
    const check = validateProcesses(workload.processes);
    if (!check.ok) return null;
    const r = buildRequest(check.processes, params);
    return JSON.stringify({ p: r.processes, q: r.quantum, l: r.levels, b: r.boost });
  },
  async runExperiments() {
    const { workload, params, experiments } = store.get();
    const check = validateProcesses(workload.processes);
    if (!check.ok) {
      toast('工作负载有错误，无法运行实验：' + summarizeErrors(check.errors), { kind: 'error' });
      return;
    }
    const request = buildRequest(check.processes, params);
    const inputKey = actions.experimentKey();
    store.set({ experiments: { ...experiments, status: 'loading', error: null } });
    try {
      const data = await api.experiments(request);
      // 额外取 7 次开销 0.5 的模拟，统计上下文切换次数，佐证“高频切换算法受开销影响更大”
      try {
        const runs = await Promise.all(ALGORITHMS.map((algorithm) => api.simulate({ ...request, algorithm, switchCost: 0.5 })));
        data.switches = Object.fromEntries(runs.map((r) => {
          const sw = r.timeline.filter((seg) => seg.kind === 'switch');
          return [r.algorithm, { count: sw.length, time: sw.reduce((t, seg) => t + seg.end - seg.start, 0) }];
        }));
      } catch { /* 切换次数只是补充信息 */ }
      store.set({
        experiments: { status: 'ready', data, error: null, request, inputKey, input: { processes: check.processes, params: { ...params }, source: workload.source } },
      });
      toast('实验完成：7 算法 × 切换开销、RR 扫描 20 档、两组负载、3 组 MLFQ 参数');
    } catch (err) {
      markOffline(err);
      store.set({ experiments: { ...store.get().experiments, status: 'error', error: err.message } });
    }
  },
  useStandardForExperiments() {
    actions.setWorkload(STANDARD_TEN, PRESETS.standard.label);
    actions.runExperiments();
  },
  setBackend(url) {
    let normalized;
    try {
      normalized = normalizeBaseUrl(url);
    } catch {
      toast('后端地址格式无效，请输入如 http://127.0.0.1:8787', { kind: 'error' });
      return Promise.resolve(false);
    }
    api.baseUrl = normalized;
    store.set({ backend: { ...store.get().backend, url: normalized } });
    compareKey = '';
    return checkBackend().then((ok) => {
      if (ok) { togglePop(false); toast(`已连接后端 ${normalized}`); }
      return ok;
    });
  },
};

// —— 顶栏 ——
const views = {
  workload: createWorkloadView(document.getElementById('view-workload'), { store, actions }),
  replay: createReplayView(document.getElementById('view-replay'), { store, actions }),
  experiments: createExperimentsView(document.getElementById('view-experiments'), { store, actions }),
};

const backendHost = document.getElementById('backend');
const backendDot = h('span.dot');
const backendText = h('span.num');
const backendBtn = h('button.backend-btn', { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, backendDot, backendText);
const urlIn = h('input.input', { type: 'text', spellcheck: false, 'aria-label': '后端地址' });
const popMsg = h('p');
const pop = h('div.pop', { role: 'dialog', 'aria-label': '后端地址', hidden: true },
  h('h3', '后端地址'),
  popMsg,
  h('div.row', urlIn, button('连接', { cls: 'solid', onClick: () => actions.setBackend(urlIn.value) })),
  h('p.hint', { style: { margin: '10px 0 0' }, html: `默认 <code>${DEFAULT_BACKEND}</code>。后端只允许 localhost / 127.0.0.1 来源的页面访问。` }),
  h('div', { style: { marginTop: '10px' } }, button('恢复默认', { cls: 'quiet', onClick: () => { urlIn.value = DEFAULT_BACKEND; actions.setBackend(DEFAULT_BACKEND); } })),
);
urlIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') actions.setBackend(urlIn.value); if (e.key === 'Escape') togglePop(false); });
function togglePop(open = pop.hidden) {
  pop.hidden = !open;
  backendBtn.setAttribute('aria-expanded', String(open));
  if (open) { urlIn.value = store.get().backend.url; urlIn.focus(); urlIn.select(); }
}
backendBtn.addEventListener('click', () => togglePop());
document.addEventListener('click', (e) => { if (!pop.hidden && !backendHost.contains(e.target)) togglePop(false); });
backendHost.append(backendBtn, pop);

const notice = document.getElementById('notice');
const stepStatus = Object.fromEntries([...document.querySelectorAll('[data-status]')].map((el) => [el.dataset.status, el]));

function renderChrome(state) {
  const b = state.backend;
  backendDot.dataset.state = b.status;
  const host = b.url.replace(/^https?:\/\//, '');
  backendText.textContent = { online: `后端 ${host}`, offline: `后端未连接 ${host}`, checking: `连接中 ${host}` }[b.status] ?? host;
  popMsg.textContent = b.status === 'online' ? '已连接，所有计算均由后端完成。' : b.status === 'offline' ? b.message : '正在检测…';
  if (b.status === 'offline') {
    notice.hidden = false;
    notice.replaceChildren(
      h('strong', '后端未连接'),
      h('span', { html: `无法访问 <code>${b.url.replace(/[<>&"]/g, '')}</code>。在仓库根目录运行 <code>node backend/server.js</code>，页面会每 5 秒自动重连。` }),
      button('立即重试', { onClick: () => checkBackend() }),
    );
  } else notice.hidden = true;

  const wl = state.workload;
  const v = validateProcesses(wl.processes);
  stepStatus.workload.textContent = v.ok ? `${wl.processes.length} 个进程` : `${v.errors.length} 处需修正`;
  const p = state.params;
  stepStatus.replay.textContent = p.algorithm + (p.algorithm === 'RR' ? ` q=${p.quantum}` : p.algorithm === 'MLFQ' ? ` [${p.levels.join(',')}]` : '') + (p.switchCost ? ` 开销 ${p.switchCost}` : '');
  const ex = state.experiments;
  stepStatus.experiments.textContent = ex.status === 'loading' ? '运行中' : ex.data ? (ex.inputKey === actions.experimentKey() ? '已完成' : '输入已变化') : '未运行';
  for (const a of document.querySelectorAll('.step')) {
    if (a.dataset.view === state.view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

// —— 路由 ——
function route() {
  const view = (location.hash.replace('#', '') || 'replay');
  const name = views[view] ? view : 'replay';
  for (const el of document.querySelectorAll('.view')) el.hidden = el.dataset.view !== name;
  store.set({ view: name });
  views[name].onShow?.();
  if (name === 'experiments' && store.get().experiments.status === 'idle' && store.get().backend.status === 'online' && validateProcesses(store.get().workload.processes).ok) {
    actions.runExperiments();
  }
}
window.addEventListener('hashchange', route);

store.subscribe((state, changed) => {
  renderChrome(state);
  views[state.view]?.render(state, changed);
  if (changed.includes('workload') || changed.includes('params')) scheduleSim();
});

renderChrome(store.get());
route();
checkBackend();
