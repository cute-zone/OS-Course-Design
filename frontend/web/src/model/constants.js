// 领域常量：算法教学顺序、规则说明、指标、事件含义、参数边界（与 backend/scheduler.js 的校验一致）

export const ALGORITHMS = ['FCFS', 'SJF', 'SRTN', 'RR', 'PRIORITY', 'HRRN', 'MLFQ'];

export const ALGORITHM_INFO = {
  FCFS: {
    name: '先来先服务',
    preemptive: false,
    params: [],
    rules: [
      '按进入就绪队列的先后顺序分派，进程一旦上 CPU 就运行到完成或阻塞。',
      '实现简单、无饥饿，但短作业可能排在长作业之后，带权周转时间偏大（护航效应）。',
    ],
  },
  SJF: {
    name: '短作业优先',
    preemptive: false,
    params: [],
    rules: [
      '在调度点选择服务时间最短的就绪进程，非抢占。',
      '服务时间相同时按就绪顺序。平均周转时间通常优于 FCFS，长作业可能饥饿。',
    ],
  },
  SRTN: {
    name: '最短剩余时间优先',
    preemptive: true,
    params: [],
    rules: [
      'SJF 的抢占版本：每个 tick 都检查，若有就绪进程的剩余时间严格更短，就立即抢占当前进程。',
      '被抢占的进程回到就绪队列队尾；剩余时间相同不抢占。',
    ],
  },
  RR: {
    name: '时间片轮转',
    preemptive: true,
    params: ['quantum'],
    rules: [
      '每个进程一次最多连续运行 quantum 个时间单位，用完后回到就绪队列队尾。',
      '同一时刻先处理到达与唤醒，再让时间片耗尽者入队。片长过小切换频繁，过大退化为 FCFS。',
    ],
  },
  PRIORITY: {
    name: '静态优先级',
    preemptive: false,
    params: [],
    rules: [
      '优先级数字越小越优先，静态且非抢占：高优先级进程到达也要等当前进程让出 CPU。',
      '优先级相同按就绪顺序，可编辑进程表中的 priority 列观察效果。',
    ],
  },
  HRRN: {
    name: '高响应比优先',
    preemptive: false,
    params: [],
    rules: [
      '响应比 =（等待时间 + 服务时间）/ 服务时间，只在调度点计算，选最大者，非抢占。',
      '短作业响应比上升快，长作业等得越久响应比越高，可兼顾效率与防饥饿。',
    ],
  },
  MLFQ: {
    name: '多级反馈队列',
    preemptive: true,
    params: ['levels', 'boost'],
    rules: [
      'levels 为从高到低各级队列的时间片（严格递增）。新进程进入 Q0，用完本级时间片降一级，最低级内轮转。',
      '高层队列有进程时抢占低层进程，被抢占者保留已用片长。每隔 boost 个时间单位，全体回到 Q0（防饥饿）。',
    ],
  },
};

export const METRICS = [
  { key: 'turnaround', label: '平均周转', long: '平均周转时间', unit: '' },
  { key: 'weighted', label: '平均带权周转', long: '平均带权周转时间', unit: '' },
  { key: 'waiting', label: '平均等待', long: '平均等待时间', unit: '' },
  { key: 'response', label: '平均响应', long: '平均响应时间', unit: '' },
];

export const METRIC_BY_KEY = Object.fromEntries(METRICS.map((m) => [m.key, m]));

// 事件 reason 的中文描述；transition 指它在五状态模型中走过的边
export const REASONS = {
  arrival: { label: '到达', transition: 'admit' },
  wake: { label: 'I/O 完成，唤醒', transition: 'wake' },
  dispatch: { label: '分派上 CPU', transition: 'dispatch' },
  expiry: { label: '时间片用完', transition: 'requeue' },
  preempt: { label: '被抢占', transition: 'requeue' },
  boost: { label: '优先级提升，回到 Q0', transition: 'requeue' },
  block: { label: '发起 I/O，阻塞', transition: 'block' },
  complete: { label: '运行完成', transition: 'exit' },
  resetLevels: { label: '全体重置到 Q0', transition: 'reset' },
};

export const LIMITS = {
  processes: { min: 1, max: 100 },
  pidLength: 32,
  arrival: { min: 0, max: 10000 },
  service: { min: 1, max: 10000 },
  priority: { min: 0, max: 999 },
  io: { min: 0, max: 10000 },
  quantum: { min: 1, max: 10000 },
  switchCost: { min: 0, max: 10, step: 0.5 },
  levels: { minLength: 2, maxLength: 8, min: 1, max: 10000 },
  boost: { min: 1, max: 10000 },
  generate: {
    count: { min: 1, max: 100 },
    seed: { min: 0, max: 4294967295 },
    arrival: { min: 0, max: 10000 },
    service: { min: 1, max: 10000 },
  },
  bodyBytes: 65536,
};

export const DEFAULT_PARAMS = {
  algorithm: 'RR',
  quantum: 2,
  switchCost: 0,
  levels: [1, 2, 4],
  boost: 20,
};

export const DEFAULT_GENERATOR = {
  count: 10,
  seed: 42,
  arrival: [0, 10],
  service: [1, 10],
  distribution: 'uniform',
};

/** 把 compare / experiments 返回的数组按教学顺序重排（后端按 policies 对象键序返回）。 */
export function inTeachingOrder(rows) {
  return [...rows].sort((a, b) => ALGORITHMS.indexOf(a.algorithm) - ALGORITHMS.indexOf(b.algorithm));
}
