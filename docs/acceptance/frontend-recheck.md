# S2 前端复测记录

2026-12-16，NeriWST。对应 [improvements.md](improvements.md) 中分给前端的第 1–3 项，以及复测中发现的 `start.bat` 问题。

## 自动测试

| 命令 | 结果 |
| --- | --- |
| `node --test --experimental-test-isolation=none backend/scheduler.test.js`（Node 22.24.0） | 21 项通过 |
| `node --test "frontend/test/*.test.js"`（Node 22.24.0） | 63 项通过（原 57 项，新增 6 项） |
| `node docs/acceptance/S2-check.cjs` | 标准与混合负载快照一致，700 次检查通过 |

## 1. I/O 唤醒等待接入（已完成）

- 回放引擎把同一 PID 的每次 `wake` 与其后第一次 `dispatch` 配对，按唤醒次数求平均，与后端 `wakeWait` 逐项核对，并计入「回放校验通过」。
- 调度回放的指标区新增「平均唤醒等待」；没有唤醒时显示“无样本”。事件日志在唤醒后的首次分派旁标出“唤醒后等待 x”。
- 量化实验新增「混合负载」面板，展示 7 种算法的唤醒次数、平均唤醒等待和平均响应，并可一键载入回放；结论句由数据生成。
- 混合负载复测：每种算法 33 次唤醒，MLFQ 平均唤醒等待 2.636（87/33），RR 6.818（225/33），与 [S2-mixed.json](S2-mixed.json) 一致。FCFS 与 PRIORITY 唤醒等待为 0，但平均响应为 160.5，面板会提示唤醒等待需与首次响应一起看。

## 2. 输入框过期错误提示（已修复）

在 [workload-view.js](../../frontend/web/src/ui/workload-view.js) 中，重新校验时同时清除 `aria-invalid` 和 `title`。按原步骤复测：三进程示例第一行服务时间改为 0，出现红框和提示「service 服务时间 应为 1–10000 的整数，当前为 “0”」；改为 7 后，红框、悬浮提示和错误列表全部消失，总服务时间 12，回放总时长 12。

## 3. 导出文件复核（通过）

环境：Chrome 158.0.8127.107（无头模式）。使用标准十进程集、RR q=2。

| 文件 | 核对结果 |
| --- | --- |
| `processes-20261216-1020.json` | 重新导入后 P1–P10 顺序与字段一致，相同参数下四项均值与指标表完全相同 |
| `processes-20261216-1020.csv` | 同上（带 BOM，Excel 打开中文正常） |
| `metrics-RR-20261216-1020.csv` | 10 行进程指标与平均行 |
| `gantt-RR-20261216-1020.png` | 2258×912；标题、参数、坐标轴、10 条泳道、图例完整，中文正常 |
| `exp-a` 至 `exp-e-20261216-1020.png` | 排名斜率图、RR 扫描四联图（最优点与拐点）、负载哑铃图、MLFQ 参数、混合负载；坐标、图例、中文和边缘完整 |
| `experiments-20261216-1020.csv` | 各分节列数一致，末尾追加 `mixed` 分节及唤醒次数、平均唤醒等待两列 |
| `exp-e-20261216-1020.csv`、`experiments-20261216-1020.json` | 混合负载数据与后端原始响应 |

## 4. 一键启动脚本（已修复）

`frontend/start.bat` 中的中文被二次编码成乱码，并且「未检测到 Node.js」那一行丢了换行，`pause` 被并入 `echo`。结果是：电脑没装 Node 时，窗口显示一行乱码后立即关闭。现已重写为 UTF-8（无 BOM）、CRLF 换行，`chcp 65001` 之前的行只用 ASCII 字符；新增的 `frontend/.gitattributes` 固定 `.bat` 使用 CRLF。`node frontend/start.js` 复测：后端端口被占用时会复用已有后端，前端端口自动顺延到 5174。
