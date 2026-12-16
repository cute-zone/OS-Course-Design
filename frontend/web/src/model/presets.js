// 预置工作负载。STANDARD_TEN 与后端 generate({})（seed 42、count 10、uniform）逐项相同，
// 由 test/integration.test.js 对照真实接口校验，离线时也能载入。

export const THREE_PROCESS_EXAMPLE = [
  { pid: 'A', arrival: 0, service: 6, priority: 2, ioEvery: 0, ioDuration: 0 },
  { pid: 'B', arrival: 1, service: 4, priority: 1, ioEvery: 0, ioDuration: 0 },
  { pid: 'C', arrival: 2, service: 1, priority: 3, ioEvery: 0, ioDuration: 0 },
];

export const STANDARD_TEN = [
  { pid: 'P1', arrival: 2, service: 1, priority: 3 },
  { pid: 'P2', arrival: 2, service: 4, priority: 1 },
  { pid: 'P3', arrival: 4, service: 2, priority: 5 },
  { pid: 'P4', arrival: 10, service: 9, priority: 3 },
  { pid: 'P5', arrival: 7, service: 9, priority: 3 },
  { pid: 'P6', arrival: 0, service: 2, priority: 5 },
  { pid: 'P7', arrival: 10, service: 9, priority: 3 },
  { pid: 'P8', arrival: 1, service: 6, priority: 2 },
  { pid: 'P9', arrival: 10, service: 9, priority: 1 },
  { pid: 'P10', arrival: 9, service: 5, priority: 1 },
].map((p) => ({ ...p, ioEvery: 0, ioDuration: 0 }));

export const PRESETS = {
  three: { label: '三进程示例 A/B/C', processes: THREE_PROCESS_EXAMPLE },
  standard: { label: '10 进程标准实验集', processes: STANDARD_TEN },
};
