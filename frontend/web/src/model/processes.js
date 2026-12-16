// 进程集与调度参数的输入校验（只做格式与范围检查，与后端 model() 的约束保持一致）
import { LIMITS } from './constants.js';

export const FIELDS = ['pid', 'arrival', 'service', 'priority', 'ioEvery', 'ioDuration'];

export const FIELD_LABELS = {
  pid: 'pid',
  arrival: 'arrival 到达时间',
  service: 'service 服务时间',
  priority: 'priority 优先级',
  ioEvery: 'ioEvery I/O 周期',
  ioDuration: 'ioDuration I/O 时长',
};

/** 把输入值解析为整数；空串返回 fallback；非法返回 NaN。 */
export function parseInteger(value, fallback = NaN) {
  if (typeof value === 'number') return Number.isInteger(value) ? value : NaN;
  if (value === undefined || value === null) return fallback;
  const text = String(value).trim();
  if (text === '') return fallback;
  if (!/^[+-]?\d+(\.0+)?$/.test(text)) return NaN;
  return Number(text);
}

function rangeMessage(label, { min, max }, raw) {
  const shown = raw === undefined || raw === null || raw === '' ? '空' : `“${raw}”`;
  return `${label} 应为 ${min}–${max} 的整数，当前为 ${shown}`;
}

/**
 * 校验一组进程。返回 { ok, processes, errors }。
 * errors: [{ row, field, message }]，row 从 0 起；processes 为规范化后的数值对象（仅在 ok 时完整可用）。
 */
export function validateProcesses(rows) {
  const errors = [];
  const processes = [];
  if (!Array.isArray(rows) || rows.length === 0) {
    errors.push({ row: -1, field: null, message: '至少需要 1 个进程' });
    return { ok: false, processes, errors };
  }
  if (rows.length > LIMITS.processes.max) {
    errors.push({ row: -1, field: null, message: `进程数为 ${rows.length}，后端上限为 ${LIMITS.processes.max}` });
  }
  const seen = new Map();
  rows.forEach((raw, row) => {
    const pid = raw?.pid === undefined || raw?.pid === null ? '' : String(raw.pid);
    if (!pid.trim()) errors.push({ row, field: 'pid', message: 'pid 不能为空' });
    else if (pid.length > LIMITS.pidLength) errors.push({ row, field: 'pid', message: `pid 不能超过 ${LIMITS.pidLength} 个字符` });
    else if (seen.has(pid)) errors.push({ row, field: 'pid', message: `pid “${pid}” 与第 ${seen.get(pid) + 1} 行重复` });
    if (pid.trim() && !seen.has(pid)) seen.set(pid, row);

    const value = {};
    for (const [field, limits, fallback] of [
      ['arrival', LIMITS.arrival, NaN],
      ['service', LIMITS.service, NaN],
      ['priority', LIMITS.priority, 0],
      ['ioEvery', LIMITS.io, 0],
      ['ioDuration', LIMITS.io, 0],
    ]) {
      const n = parseInteger(raw?.[field], fallback);
      if (!Number.isInteger(n) || n < limits.min || n > limits.max) {
        errors.push({ row, field, message: rangeMessage(FIELD_LABELS[field], limits, raw?.[field]) });
      }
      value[field] = n;
    }
    if (Number.isInteger(value.ioEvery) && Number.isInteger(value.ioDuration) && !!value.ioEvery !== !!value.ioDuration) {
      errors.push({
        row,
        field: value.ioEvery ? 'ioDuration' : 'ioEvery',
        message: 'ioEvery 与 ioDuration 需同时为 0（不启用）或同时为正整数',
      });
    }
    processes.push({ pid, ...value });
  });
  return { ok: errors.length === 0, processes, errors };
}

/** 校验调度参数。返回 { ok, errors: { field: message } }。 */
export function validateParams(params) {
  const errors = {};
  const { quantum, switchCost, levels, boost } = params;
  if (!Number.isInteger(quantum) || quantum < LIMITS.quantum.min || quantum > LIMITS.quantum.max) {
    errors.quantum = `quantum 应为 ${LIMITS.quantum.min}–${LIMITS.quantum.max} 的整数`;
  }
  if (typeof switchCost !== 'number' || !Number.isInteger(switchCost * 2) || switchCost < 0 || switchCost > 10) {
    errors.switchCost = 'switchCost 应在 0–10 之间且为 0.5 的整数倍';
  }
  if (!Array.isArray(levels) || levels.length < LIMITS.levels.minLength || levels.length > LIMITS.levels.maxLength) {
    errors.levels = `levels 需要 ${LIMITS.levels.minLength}–${LIMITS.levels.maxLength} 级`;
  } else if (!levels.every((n, i) => Number.isInteger(n) && n >= 1 && n <= LIMITS.levels.max && (i === 0 || n > levels[i - 1]))) {
    errors.levels = 'levels 各级时间片须为 1–10000 的整数，且从高到低严格递增';
  }
  if (!Number.isInteger(boost) || boost < LIMITS.boost.min || boost > LIMITS.boost.max) {
    errors.boost = `boost 应为 ${LIMITS.boost.min}–${LIMITS.boost.max} 的整数`;
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

/** 生成发给后端的进程数组：I/O 未启用时省略这两个字段，让请求体更短。 */
export function toRequestProcesses(processes) {
  return processes.map(({ pid, arrival, service, priority, ioEvery, ioDuration }) => {
    const p = { pid, arrival, service, priority };
    if (ioEvery || ioDuration) Object.assign(p, { ioEvery, ioDuration });
    return p;
  });
}

export function buildRequest(processes, params, algorithm) {
  const body = {
    quantum: params.quantum,
    switchCost: params.switchCost,
    levels: [...params.levels],
    boost: params.boost,
    processes: toRequestProcesses(processes),
  };
  return algorithm ? { algorithm, ...body } : body;
}

/** 为新增行生成一个不重复的 pid。 */
export function nextPid(processes) {
  const used = new Set(processes.map((p) => String(p.pid)));
  const letters = processes.length > 0 && processes.every((p) => /^[A-Z]$/.test(String(p.pid)));
  if (letters) {
    for (let c = 65; c <= 90; c++) if (!used.has(String.fromCharCode(c))) return String.fromCharCode(c);
  }
  for (let i = processes.length + 1; ; i++) if (!used.has('P' + i)) return 'P' + i;
}

export function hasIo(processes) {
  return processes.some((p) => Number(p.ioEvery) > 0 || Number(p.ioDuration) > 0);
}
