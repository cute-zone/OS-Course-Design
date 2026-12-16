// JSON / CSV 解析、校验与导出
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, parseJson, parseWorkloadFile, exportCsv, exportJson, splitCsv, WorkloadParseError } from '../web/src/model/io.js';
import { validateProcesses, validateParams, buildRequest, nextPid } from '../web/src/model/processes.js';
import { THREE_PROCESS_EXAMPLE } from '../web/src/model/presets.js';

const ABC = [
  { pid: 'A', arrival: 0, service: 6, priority: 2, ioEvery: 0, ioDuration: 0 },
  { pid: 'B', arrival: 1, service: 4, priority: 1, ioEvery: 0, ioDuration: 0 },
  { pid: 'C', arrival: 2, service: 1, priority: 3, ioEvery: 0, ioDuration: 0 },
];

/** 断言抛出 WorkloadParseError，且某条错误信息匹配 pattern。 */
function rejects(fn, pattern) {
  let error;
  try { fn(); } catch (err) { error = err; }
  assert.ok(error instanceof WorkloadParseError, '应抛出 WorkloadParseError，实际：' + error);
  assert.ok(error.errors.some((e) => pattern.test(e.message)), `错误信息应匹配 ${pattern}：${error.errors.map((e) => e.message).join(' | ')}`);
  return error;
}

test('CSV：标准表头', () => {
  const { processes, warnings } = parseCsv('pid,arrival,service,priority\nA,0,6,2\nB,1,4,1\nC,2,1,3\n');
  assert.deepEqual(processes, ABC);
  assert.deepEqual(warnings, []);
});

test('CSV：BOM、CRLF、空行、注释、列顺序任意、缺省 priority', () => {
  const text = '﻿# 三进程示例\r\nservice,pid,arrival\r\n\r\n6,A,0\r\n4,B,1\r\n# 注释行\r\n1,C,2\r\n';
  const { processes } = parseCsv(text);
  assert.deepEqual(processes.map((p) => [p.pid, p.arrival, p.service, p.priority]), [['A', 0, 6, 0], ['B', 1, 4, 0], ['C', 2, 1, 0]]);
});

test('CSV：中文表头、分号与制表符分隔、引号字段', () => {
  assert.equal(parseCsv('进程;到达时间;服务时间;优先级\nA;0;6;2').processes[0].service, 6);
  assert.equal(parseCsv('pid\tarrival\tservice\nA\t3\t2').processes[0].arrival, 3);
  const quoted = parseCsv('pid,arrival,service\n"Job, ""1""",0,5\n');
  assert.equal(quoted.processes[0].pid, 'Job, "1"');
});

test('CSV：I/O 列与别名', () => {
  const { processes } = parseCsv('name,arrival_time,burst_time,priority,io_every,io_duration\nX,0,5,1,2,3');
  assert.deepEqual(processes[0], { pid: 'X', arrival: 0, service: 5, priority: 1, ioEvery: 2, ioDuration: 3 });
});

test('CSV：无 pid 列时自动命名并给出提示；未知列被忽略', () => {
  const { processes, warnings } = parseCsv('arrival,service,备注\n0,3,x\n1,2,y');
  assert.deepEqual(processes.map((p) => p.pid), ['P1', 'P2']);
  assert.ok(warnings.some((w) => w.includes('P1')));
  assert.ok(warnings.some((w) => w.includes('备注')));
});

test('CSV：非法输入给出带行号的错误', () => {
  rejects(() => parseCsv(''), /文件为空/);
  rejects(() => parseCsv('pid,arrival\nA,0'), /缺少列：service/);
  rejects(() => parseCsv('A,0,6\nB,1,4'), /缺少表头行|缺少列/);
  rejects(() => parseCsv('pid,arrival,service\n'), /没有进程数据/);
  rejects(() => parseCsv('pid,arrival,service\nA,-1,6'), /第 2 行：arrival/);
  rejects(() => parseCsv('pid,arrival,service\nA,0,0'), /第 2 行：service 服务时间 应为 1–10000/);
  rejects(() => parseCsv('pid,arrival,service\nA,0,2.5'), /service/);
  rejects(() => parseCsv('pid,arrival,service\nA,0,abc'), /“abc”/);
  rejects(() => parseCsv('pid,arrival,service\nA,0,1\nA,1,2'), /第 3 行：pid “A” 与第 1 行重复/);
  rejects(() => parseCsv('pid,arrival,service\nA,0,1,9'), /有 4 列，表头为 3 列/);
  rejects(() => parseCsv('pid,arrival,service,ioEvery,ioDuration\nA,0,5,2,0'), /同时为 0/);
  rejects(() => parseCsv('pid,arrival,service\n"A,0,1'), /引号未闭合/);
  rejects(() => parseCsv('pid,arrival,arrival,service\nA,0,0,1'), /重复出现/);
  const many = 'pid,arrival,service\n' + Array.from({ length: 101 }, (_, i) => `P${i},0,1`).join('\n');
  rejects(() => parseCsv(many), /超过上限 100/);
});

test('CSV：多处错误一次性全部报告', () => {
  const err = rejects(() => parseCsv('pid,arrival,service\n,0,1\nB,x,1\nC,0,99999'), /pid 不能为空/);
  assert.equal(err.errors.length, 3);
  assert.deepEqual(err.errors.map((e) => e.line), [2, 3, 4]);
});

test('JSON：数组、对象、附带参数、数字 pid', () => {
  assert.deepEqual(parseJson(JSON.stringify(THREE_PROCESS_EXAMPLE)).processes, ABC);
  const obj = parseJson(JSON.stringify({ algorithm: 'MLFQ', quantum: 3, switchCost: 0.5, levels: [2, 4], boost: 9, processes: [{ pid: 7, arrival: '1', service: 2 }] }));
  assert.equal(obj.processes[0].pid, '7');
  assert.equal(obj.processes[0].arrival, 1);
  assert.deepEqual(obj.params, { algorithm: 'MLFQ', quantum: 3, switchCost: 0.5, levels: [2, 4], boost: 9 });
  assert.ok(obj.warnings.some((w) => w.includes('数字 pid')));
});

test('JSON：后端 /api/generate 的响应可以直接导入', () => {
  const { processes, params } = parseJson('{"processes":[{"pid":"P1","arrival":2,"service":1,"priority":3}]}');
  assert.equal(processes.length, 1);
  assert.equal(params, null);
});

test('JSON：无效参数被忽略而不是导致失败', () => {
  const { params, warnings } = parseJson(JSON.stringify({ algorithm: 'LOTTERY', levels: [4, 2], quantum: 2, processes: ABC }));
  assert.deepEqual(params, { quantum: 2 });
  assert.ok(warnings.some((w) => w.includes('LOTTERY')));
  assert.ok(warnings.some((w) => w.includes('levels')));
});

test('JSON：非法输入', () => {
  rejects(() => parseJson('{"processes": [}'), /JSON 语法错误/);
  rejects(() => parseJson('{"items": []}'), /缺少 processes/);
  rejects(() => parseJson('[]'), /processes 为空/);
  rejects(() => parseJson('"text"'), /顶层应为/);
  rejects(() => parseJson('[1, 2]'), /第 1 个进程不是对象/);
  rejects(() => parseJson('[{"pid":"A","arrival":0}]'), /第 1 个进程：service/);
  rejects(() => parseJson('[{"pid":"","arrival":0,"service":1}]'), /pid 不能为空/);
  rejects(() => parseJson('[{"pid":"' + 'x'.repeat(33) + '","arrival":0,"service":1}]'), /32/);
  rejects(() => parseJson('[{"pid":"A","arrival":0,"service":1,"priority":1000}]'), /priority/);
  rejects(() => parseJson('[{"pid":"A","arrival":10001,"service":1}]'), /arrival/);
});

test('按扩展名或内容自动选择解析器', () => {
  assert.equal(parseWorkloadFile('w.json', JSON.stringify(ABC)).processes.length, 3);
  assert.equal(parseWorkloadFile('w.csv', 'pid,arrival,service\nA,0,1').processes.length, 1);
  assert.equal(parseWorkloadFile('noext', '[{"pid":"A","arrival":0,"service":1}]').processes.length, 1);
  assert.equal(parseWorkloadFile('noext', 'pid,arrival,service\nA,0,1').processes.length, 1);
  rejects(() => parseWorkloadFile('big.csv', 'x'.repeat(1024 * 1024 + 1)), /超过 1 MB/);
});

test('导出 CSV / JSON 可以无损再导入', () => {
  const procs = [...ABC, { pid: 'D, "io"', arrival: 3, service: 5, priority: 0, ioEvery: 2, ioDuration: 3 }];
  assert.deepEqual(parseCsv(exportCsv(procs)).processes, procs);
  const json = exportJson(procs, { algorithm: 'RR', quantum: 2, switchCost: 0.5, levels: [1, 2, 4], boost: 20 });
  const back = parseJson(json);
  assert.deepEqual(back.processes, procs);
  assert.equal(back.params.algorithm, 'RR');
  assert.ok(exportCsv(procs).startsWith('pid,arrival,service,priority,ioEvery,ioDuration\r\n'));
});

test('splitCsv 记录源文件行号（含跨行引号字段）', () => {
  const rows = splitCsv('a,b\n"x\ny",1\nz,2', ',');
  assert.deepEqual(rows.map((r) => r.line), [1, 2, 4]);
  assert.equal(rows[1].cells[0], 'x\ny');
});

test('参数校验与后端约束一致', () => {
  const ok = { quantum: 2, switchCost: 0, levels: [1, 2, 4], boost: 20 };
  assert.equal(validateParams(ok).ok, true);
  assert.ok(validateParams({ ...ok, quantum: 0 }).errors.quantum);
  assert.ok(validateParams({ ...ok, switchCost: 0.3 }).errors.switchCost);
  assert.ok(validateParams({ ...ok, switchCost: 10.5 }).errors.switchCost);
  assert.equal(validateParams({ ...ok, switchCost: 10 }).ok, true);
  assert.ok(validateParams({ ...ok, levels: [1] }).errors.levels);
  assert.ok(validateParams({ ...ok, levels: [2, 2] }).errors.levels);
  assert.ok(validateParams({ ...ok, levels: [1, 2, 3, 4, 5, 6, 7, 8, 9] }).errors.levels);
  assert.ok(validateParams({ ...ok, boost: 0 }).errors.boost);
});

test('请求体：I/O 未启用时省略字段，算法可选', () => {
  const body = buildRequest(validateProcesses(ABC).processes, { quantum: 2, switchCost: 0, levels: [1, 2, 4], boost: 20 }, 'RR');
  assert.deepEqual(body.processes[0], { pid: 'A', arrival: 0, service: 6, priority: 2 });
  assert.equal(body.algorithm, 'RR');
  assert.equal('algorithm' in buildRequest([], { quantum: 2, switchCost: 0, levels: [1, 2], boost: 1 }), false);
});

test('新增行的 pid 不重复', () => {
  assert.equal(nextPid(ABC), 'D');
  assert.equal(nextPid([{ pid: 'P1' }, { pid: 'P2' }]), 'P3');
  assert.equal(nextPid([{ pid: 'P3' }]), 'P2');
});
