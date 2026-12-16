// 进程集的 JSON / CSV 解析与导出（纯函数，可在 Node 中测试）
import { ALGORITHMS, LIMITS } from './constants.js';
import { FIELDS, FIELD_LABELS, validateProcesses, validateParams } from './processes.js';

export const MAX_FILE_BYTES = 1024 * 1024;

const HEADER_ALIASES = {
  pid: ['pid', 'id', 'name', 'process', 'processid', 'proc', '进程', '进程名', '进程号', '进程id', '名称'],
  arrival: ['arrival', 'arrive', 'arrivaltime', 'arrivetime', 'at', '到达', '到达时间', '到达时刻'],
  service: ['service', 'servicetime', 'burst', 'bursttime', 'bt', 'runtime', 'cputime', '服务', '服务时间', '运行时间', '执行时间', '要求服务时间'],
  priority: ['priority', 'prio', 'pri', '优先级', '优先数', '优先权'],
  ioEvery: ['ioevery', 'ioperiod', 'iointerval', 'io周期', 'io间隔'],
  ioDuration: ['ioduration', 'iotime', 'ioblock', 'io时长', '阻塞时长', 'io阻塞时长'],
};

const ALIAS_TO_FIELD = new Map();
for (const [field, names] of Object.entries(HEADER_ALIASES)) for (const n of names) ALIAS_TO_FIELD.set(n, field);

function headerKey(text) {
  return String(text).replace(/^﻿/, '').trim().toLowerCase().replace(/[\s_\-/()（）]/g, '');
}

export class WorkloadParseError extends Error {
  constructor(errors, warnings = []) {
    super(errors.map((e) => e.message).join('\n'));
    this.name = 'WorkloadParseError';
    this.errors = errors;
    this.warnings = warnings;
  }
}

/** 拆分 CSV 文本为行数组（每行为字段数组，附带源文件行号）。支持引号、转义引号、CRLF。 */
export function splitCsv(text, delimiter) {
  const rows = [];
  let field = '';
  let row = [];
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  const push = () => {
    row.push(field);
    rows.push({ line: rowLine, cells: row, blank: row.every((c) => c.trim() === '') });
    row = [];
    field = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else {
        if (c === '\n') line++;
        field += c;
      }
      continue;
    }
    if (c === '"' && field.trim() === '') { quoted = true; field = ''; continue; }
    if (c === delimiter) { row.push(field); field = ''; continue; }
    if (c === '\r') continue;
    if (c === '\n') { push(); line++; rowLine = line; continue; }
    field += c;
  }
  if (quoted) throw new WorkloadParseError([{ line: rowLine, message: `第 ${rowLine} 行：引号未闭合` }]);
  if (field !== '' || row.length) push();
  return rows;
}

function detectDelimiter(headerLine) {
  const counts = [',', ';', '\t', '，'].map((d) => [d, headerLine.split(d).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

/** 解析 CSV 进程表。返回 { processes, warnings }，出错时抛出 WorkloadParseError（含行号）。 */
export function parseCsv(text) {
  text = String(text).replace(/^﻿/, '');
  if (!text.trim()) throw new WorkloadParseError([{ message: '文件为空' }]);
  const firstContent = text.split(/\r?\n/).find((l) => l.trim() && !l.trim().startsWith('#')) ?? '';
  const delimiter = detectDelimiter(firstContent);
  const rows = splitCsv(text, delimiter).filter((r) => !r.blank && !r.cells[0].trim().startsWith('#'));
  if (rows.length === 0) throw new WorkloadParseError([{ message: '文件中没有数据行' }]);

  const warnings = [];
  const [header, ...body] = rows;
  const columns = header.cells.map((h) => ALIAS_TO_FIELD.get(headerKey(h)) ?? null);
  const unknown = header.cells.filter((h, i) => !columns[i] && h.trim());
  if (unknown.length) warnings.push(`已忽略无法识别的列：${unknown.join('、')}`);
  const duplicated = columns.filter((c, i) => c && columns.indexOf(c) !== i);
  if (duplicated.length) {
    throw new WorkloadParseError([{ line: header.line, message: `第 ${header.line} 行：列 ${[...new Set(duplicated)].join('、')} 重复出现` }]);
  }
  const missing = ['arrival', 'service'].filter((f) => !columns.includes(f));
  if (missing.length) {
    const looksNumeric = header.cells.every((c) => /^\s*-?\d+(\.\d+)?\s*$/.test(c) || /^\s*[A-Za-z]\w*\s*$/.test(c));
    throw new WorkloadParseError([{
      line: header.line,
      message: `第 ${header.line} 行应为表头，缺少列：${missing.join('、')}` +
        (looksNumeric ? '（看起来缺少表头行，请在首行写 pid,arrival,service,priority）' : ''),
    }]);
  }
  if (!columns.includes('pid')) warnings.push('没有 pid 列，已按行号自动命名为 P1、P2…');
  if (body.length === 0) throw new WorkloadParseError([{ message: '只有表头，没有进程数据' }]);
  if (body.length > LIMITS.processes.max) {
    throw new WorkloadParseError([{ message: `共有 ${body.length} 个进程，超过上限 ${LIMITS.processes.max}` }]);
  }

  const errors = [];
  const records = body.map((r, i) => {
    if (r.cells.length !== header.cells.length) {
      errors.push({ line: r.line, message: `第 ${r.line} 行：有 ${r.cells.length} 列，表头为 ${header.cells.length} 列` });
    }
    const rec = {};
    columns.forEach((field, c) => { if (field) rec[field] = (r.cells[c] ?? '').trim(); });
    if (!columns.includes('pid')) rec.pid = 'P' + (i + 1);
    return rec;
  });
  if (errors.length) throw new WorkloadParseError(errors, warnings);
  return finish(records, (i) => body[i].line, (i) => `第 ${body[i].line} 行`, warnings);
}

/** 解析 JSON：进程数组，或 { processes, algorithm?, quantum?, switchCost?, levels?, boost? }。 */
export function parseJson(text) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^﻿/, ''));
  } catch (err) {
    const at = /position (\d+)/.exec(err.message);
    let where = '';
    if (at) {
      const before = String(text).slice(0, Number(at[1]));
      where = `（第 ${before.split('\n').length} 行附近）`;
    }
    throw new WorkloadParseError([{ message: `JSON 语法错误${where}：${err.message}` }]);
  }
  const warnings = [];
  let list = data;
  let params = null;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    if (!Array.isArray(data.processes)) {
      throw new WorkloadParseError([{ message: 'JSON 对象中缺少 processes 数组；也可以直接提供进程数组' }]);
    }
    list = data.processes;
    params = pickParams(data, warnings);
  }
  if (!Array.isArray(list)) throw new WorkloadParseError([{ message: 'JSON 顶层应为进程数组或含 processes 的对象' }]);
  if (list.length === 0) throw new WorkloadParseError([{ message: 'processes 为空' }]);
  if (list.length > LIMITS.processes.max) {
    throw new WorkloadParseError([{ message: `共有 ${list.length} 个进程，超过上限 ${LIMITS.processes.max}` }]);
  }
  const extra = new Set();
  let numericPid = false;
  const records = list.map((item, i) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new WorkloadParseError([{ message: `第 ${i + 1} 个进程不是对象` }]);
    }
    for (const k of Object.keys(item)) if (!FIELDS.includes(k)) extra.add(k);
    const rec = {};
    for (const f of FIELDS) if (item[f] !== undefined) rec[f] = item[f];
    if (typeof rec.pid === 'number') { rec.pid = String(rec.pid); numericPid = true; }
    return rec;
  });
  if (extra.size) warnings.push(`已忽略字段：${[...extra].join('、')}`);
  if (numericPid) warnings.push('数字 pid 已转为字符串');
  const result = finish(records, (i) => i + 1, (i) => `第 ${i + 1} 个进程`, warnings);
  return { ...result, params };
}

function pickParams(data, warnings) {
  const params = {};
  if (data.algorithm !== undefined) {
    if (ALGORITHMS.includes(data.algorithm)) params.algorithm = data.algorithm;
    else warnings.push(`未知算法 “${data.algorithm}” 已忽略`);
  }
  for (const key of ['quantum', 'switchCost', 'levels', 'boost']) if (data[key] !== undefined) params[key] = data[key];
  if (Object.keys(params).length === 0) return null;
  const probe = validateParams({ quantum: 2, switchCost: 0, levels: [1, 2, 4], boost: 20, ...params });
  for (const [key, message] of Object.entries(probe.errors)) {
    warnings.push(`参数 ${key} 无效已忽略：${message}`);
    delete params[key];
  }
  return Object.keys(params).length ? params : null;
}

function finish(records, lineOf, whereOf, warnings) {
  const { ok, processes, errors } = validateProcesses(records);
  if (!ok) {
    throw new WorkloadParseError(errors.map((e) => ({
      line: e.row >= 0 ? lineOf(e.row) : undefined,
      field: e.field,
      message: e.row >= 0 ? `${whereOf(e.row)}：${e.message}` : e.message,
    })), warnings);
  }
  return { processes, warnings };
}

/** 根据文件名与内容自动选择解析器。 */
export function parseWorkloadFile(name, text) {
  if (text.length > MAX_FILE_BYTES) throw new WorkloadParseError([{ message: '文件超过 1 MB，请确认选择的是进程表' }]);
  const ext = String(name).toLowerCase().split('.').pop();
  if (ext === 'json') return parseJson(text);
  if (ext === 'csv' || ext === 'txt' || ext === 'tsv') return { ...parseCsv(text), params: null };
  const trimmed = String(text).trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) return parseJson(text);
  return { ...parseCsv(text), params: null };
}

function csvCell(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) || s !== s.trim() ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCsv(header, rows) {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function exportCsv(processes) {
  return toCsv(FIELDS, processes.map((p) => FIELDS.map((f) => p[f] ?? 0)));
}

/** 导出为可直接 POST 给 /api/simulate 的 JSON（附带当前参数，便于团队复现）。 */
export function exportJson(processes, params) {
  const body = {};
  if (params) {
    body.algorithm = params.algorithm;
    body.quantum = params.quantum;
    body.switchCost = params.switchCost;
    body.levels = params.levels;
    body.boost = params.boost;
  }
  body.processes = processes.map((p) => Object.fromEntries(FIELDS.map((f) => [f, p[f] ?? 0])));
  return JSON.stringify(body, null, 2) + '\n';
}

export const FORMAT_HELP = {
  csv: 'pid,arrival,service,priority,ioEvery,ioDuration\nA,0,6,2,0,0\nB,1,4,1,0,0\nC,2,1,3,0,0',
  json: '[\n  {"pid":"A","arrival":0,"service":6,"priority":2},\n  {"pid":"B","arrival":1,"service":4,"priority":1}\n]',
};

export { FIELD_LABELS };
