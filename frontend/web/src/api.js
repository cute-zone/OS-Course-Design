// 后端 HTTP 客户端：浏览器与 Node（测试）共用。只负责请求与错误归类，不做任何调度计算。
import { LIMITS, inTeachingOrder } from './model/constants.js';

export const DEFAULT_BACKEND = 'http://127.0.0.1:8787';

export class ApiError extends Error {
  /**
   * @param {'offline'|'timeout'|'rejected'|'too-large'|'protocol'|'not-found'} kind
   */
  constructor(kind, message, { status, detail } = {}) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.detail = detail;
  }
}

export function normalizeBaseUrl(url) {
  let text = String(url ?? '').trim();
  if (!text) return DEFAULT_BACKEND;
  if (!/^https?:\/\//i.test(text)) text = 'http://' + text;
  const parsed = new URL(text);
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

const encoder = new TextEncoder();

export function createApi({ baseUrl = DEFAULT_BACKEND, fetchImpl = globalThis.fetch, timeout = 20000 } = {}) {
  let base = normalizeBaseUrl(baseUrl);

  async function post(path, body, { signal } = {}) {
    const payload = JSON.stringify(body);
    const bytes = encoder.encode(payload).length;
    if (bytes > LIMITS.bodyBytes) {
      throw new ApiError('too-large', `请求体 ${(bytes / 1024).toFixed(1)} KB，超过后端 64 KB 上限，请减少进程数`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('timeout')), timeout);
    const onAbort = () => controller.abort(signal.reason);
    signal?.addEventListener('abort', onAbort, { once: true });
    let res;
    try {
      res = await fetchImpl(base + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        signal: controller.signal,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      if (controller.signal.aborted) {
        throw new ApiError('timeout', `后端 ${base} 在 ${timeout / 1000} 秒内没有响应，负载可能过大`);
      }
      throw new ApiError('offline', `无法连接后端 ${base}。请在仓库根目录运行 node backend/server.js，或在右上角修改后端地址。`, { detail: err?.message });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    let data;
    try {
      data = await res.json();
    } catch {
      throw new ApiError('protocol', `后端返回的不是 JSON（HTTP ${res.status}），请确认地址指向调度后端`, { status: res.status });
    }
    if (res.status === 413) throw new ApiError('too-large', `后端拒绝：${data?.error ?? '请求过大'}（单次请求上限 64 KB）`, { status: 413 });
    if (res.status === 404) throw new ApiError('not-found', `后端没有接口 ${path}，请确认后端版本`, { status: 404 });
    if (!res.ok) throw new ApiError('rejected', data?.error ?? `HTTP ${res.status}`, { status: res.status });
    return data;
  }

  return {
    get baseUrl() { return base; },
    set baseUrl(url) { base = normalizeBaseUrl(url); },
    post,
    generate: (options = {}, init) => post('/api/generate', options, init),
    simulate: (request, init) => post('/api/simulate', request, init),
    compare: async (request, init) => inTeachingOrder(await post('/api/compare', request, init)),
    experiments: async (request, init) => {
      const data = await post('/api/experiments', request, init);
      return {
        ...data,
        baseline: inTeachingOrder(data.baseline),
        switching: inTeachingOrder(data.switching),
        loads: Object.fromEntries(Object.entries(data.loads).map(([k, v]) => [k, { ...v, comparison: inTeachingOrder(v.comparison) }])),
      };
    },
    /** 连通性探测：生成 1 个进程，耗时极短。 */
    ping: (init) => post('/api/generate', { count: 1 }, init).then(() => true),
  };
}
