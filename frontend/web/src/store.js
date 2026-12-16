// 全局状态：极简发布订阅 + localStorage 持久化（工作负载、参数、后端地址、生成器设置）
import { DEFAULT_PARAMS, DEFAULT_GENERATOR } from './model/constants.js';
import { THREE_PROCESS_EXAMPLE } from './model/presets.js';
import { DEFAULT_BACKEND } from './api.js';

const KEY = 'os-s2-scheduler/v1';

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? {};
  } catch {
    return {};
  }
}

export function createStore() {
  const saved = load();
  let state = {
    view: 'replay',
    backend: { url: saved.backendUrl ?? DEFAULT_BACKEND, status: 'checking', message: '' },
    workload: {
      processes: Array.isArray(saved.processes) && saved.processes.length ? saved.processes : THREE_PROCESS_EXAMPLE.map((p) => ({ ...p })),
      source: saved.source ?? '三进程示例 A/B/C',
    },
    params: { ...DEFAULT_PARAMS, ...(saved.params ?? {}) },
    generator: { ...DEFAULT_GENERATOR, ...(saved.generator ?? {}) },
    compareMetric: saved.compareMetric ?? 'turnaround',
    sim: { status: 'idle', result: null, replay: null, error: null, request: null, verify: null },
    compare: { status: 'idle', rows: null, error: null },
    experiments: { status: 'idle', data: null, error: null, request: null, label: '' },
  };
  const listeners = new Set();

  function persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        backendUrl: state.backend.url,
        processes: state.workload.processes,
        source: state.workload.source,
        params: state.params,
        generator: state.generator,
        compareMetric: state.compareMetric,
      }));
    } catch { /* 隐私模式等情况下忽略 */ }
  }

  return {
    get: () => state,
    /** patch 为对象（浅合并到对应顶层键）或函数 (state) => partial。 */
    set(patch) {
      const next = typeof patch === 'function' ? patch(state) : patch;
      const changed = Object.keys(next);
      state = { ...state, ...next };
      if (changed.some((k) => ['workload', 'params', 'generator', 'backend', 'compareMetric'].includes(k))) persist();
      for (const fn of listeners) fn(state, changed);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
