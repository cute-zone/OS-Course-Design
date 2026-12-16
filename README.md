# OS-Course-Design

## S2 处理机调度模拟与量化评价

**✅ 后端已完工** · 2026-12-16 · [后端复测记录](docs/acceptance/README.md#后端完工复测)

以优秀档为目标。按前后端分工，接口变更、测试结果和联调问题记录在 [conversation #1](https://github.com/cute-zone/OS-Course-Design/issues/1)。

| 成员 | 范围 | 实现与交付 |
| --- | --- | --- |
| cute-zone | 后端 `backend/` | 进程模型、时钟、调度框架、全部七种算法、I/O 与切换开销、随机生成、指标统计、实验数据、接口及自动化测试 |
| NeriWST | 前端 `frontend/` | 手动录入、文件解析、随机参数表单、算法参数控制、单步播放、就绪队列、甘特图、指标表、实验曲线、错误提示及界面测试 |

[验收记录与实验数据](docs/acceptance/README.md) · [改进思路与复测标准](docs/acceptance/improvements.md)

### 开发与验收顺序

1. 步骤 01–03。后端统一模型和时钟，提供调度框架。前端按下方 JSON 格式传入进程，按时间轴和事件回放，避免重复实现调度逻辑。
2. 步骤 04。后端按 FCFS → SJF → SRTN → RR → PRIORITY → HRRN → MLFQ 的顺序逐个验算。每次用相同的三个进程核对执行顺序、首次运行时刻、完成时刻、各项指标和均值，边界测试和已有回归测试通过后再继续。
3. 步骤 05。前端使用下方算例逐项核对七种算法的甘特图、单步状态与表格。空闲、切换和运行独立展示。双方在 #1 记录差异，修复后复测。
4. 步骤 06–08。后端提供固定 10 个进程的七算法对比、RR 时间片扫描、切换开销和负载实验。前端展示对比表、曲线和 MLFQ 参数差异。双方记录可复现的输入、配置、截图和结论。
5. 报告按模块撰写。cute-zone 负责模型、时钟方案比较、算法与测试，NeriWST 负责交互设计、可视化与演示。双方共同分析实验结果，各自总结，cute-zone 汇总。

### I/O 唤醒等待接口

- `POST /api/simulate` 的顶层和 `POST /api/compare` 的每一行都返回 `wakeWait`。其中 `count` 为唤醒次数，`mean` 为唤醒到同一进程首次重新获得 CPU 的平均等待时间，含切换开销。没有唤醒时返回 `{"count":0,"mean":null}`，请显示“无样本”。立即分派的等待为 0。
- `POST /api/experiments` 仍按原格式传入工作负载。新增的 `loads.mixed` 独立使用固定六进程样例，返回 `processes`、`params` 和 `comparison`。每行可读取 `algorithm`、`response`、`wakeWait.count` 和 `wakeWait.mean`。参数沿用请求中的 quantum、levels、boost 和 switchCost，省略时使用默认值。
- 自定义混合负载可直接调用 `/api/compare`。原有 CPU 和 I/O 两组实验及指标表保持不变。

### 启动与接口

使用 Node.js 24，无需安装第三方依赖。在仓库根目录分别运行以下命令。

```sh
node --test --test-isolation=none backend/scheduler.test.js
node backend/server.js
```

前端位于 `frontend/`，零依赖。Windows 下可直接双击 `frontend/start.bat`（或运行 `node frontend/start.js`）一键同时启动前后端并打开 `http://127.0.0.1:5173/`；也可在后端启动后另开终端运行 `node frontend/server.js`。前端测试命令为 `node --test "frontend/test/*.test.js"`，其中联调测试会自行在随机端口启动后端。详见 [frontend/README.md](frontend/README.md)。

前端从本机 HTTP 开发服务器访问 `http://127.0.0.1:8787`，使用 POST 和 `Content-Type: application/json`。参数不合法时返回 400 和 `{"error":"原因"}`。

| 路径 | 请求 | 响应 |
| --- | --- | --- |
| `/api/generate` | `{"count":10,"seed":42,"arrival":[0,10],"service":[1,10],"distribution":"uniform"}`，也可传 `{}` 使用默认值。支持 uniform、triangular | `{processes}`，可直接用于对比和实验 |
| `/api/simulate` | 下方示例，algorithm 从步骤 04 中选择 | `{algorithm,rows,averages,timeline,events}` |
| `/api/compare` | 同模拟请求，省略 algorithm | 七行 `{algorithm,turnaround,weighted,waiting,response}`，数值为平均值 |
| `/api/experiments` | 同对比请求，传入固定 10 个进程 | baseline 和 switching 为开销 0 和 0.5 的对比表。rr 为时间片 1–20 的均值及 quantum。loads.cpu 和 loads.io 各含 comparison 与 mlfq，后者附 levels |

```json
{
  "algorithm": "RR", "quantum": 2, "switchCost": 0, "levels": [1,2,4], "boost": 20,
  "processes": [
    {"pid":"A","arrival":0,"service":6,"priority":2},
    {"pid":"B","arrival":1,"service":4,"priority":1},
    {"pid":"C","arrival":2,"service":1,"priority":3}
  ]
}
```

- 进程数 1–100。pid 为唯一非空字符串，arrival 为非负整数，service 为正整数。可选 ioEvery、ioDuration 同时为正整数，表示每运行若干单位后阻塞的时长。负载实验固定使用 CPU 无阻塞和每运行 2 单位阻塞 3 单位两组。
- 时间以外部单位展示，内部每 tick 为 0.5。switchCost 为 0–10 的半单位倍数，仅从一个进程直接切到另一进程时计费。切换结束时重新选取。静态优先级非抢占，数字越小越优先。同值按就绪顺序，先处理到达与唤醒，再让时间片耗尽者入队。
- MLFQ 的 levels 是从高到低各队列的递增时间片，用完降一级，最低级轮转。高层抢占时保留已用片长，每隔 boost 个时间单位全体回到最高级。
- rows 每行含 pid、first、completion、turnaround、weighted、waiting、response。averages 给出后四项均值。等待时间排除 I/O 阻塞。timeline 使用左闭右开区间 start、end，kind 为 run、idle 或 switch，运行段附 pid 和 level（从 0 起）。events 按 time 排列，reason 取 arrival、wake、dispatch、expiry、preempt、block、complete、boost、resetLevels。相邻同进程运行段可能合并，单步播放以事件和时钟为准。
- 示例 RR 时间轴为 A[0,2) → B[2,4) → C[4,5) → A[5,7) → B[7,9) → A[9,11)。三个进程按输入顺序完成时刻为 11、9、5。

## 任务书摘录

  S2    处理机调度模拟与量化评价    L3 进阶
任务要求
01  实现至少 7 种调度算法：FCFS、SJF、SRTN（最短剩余时间优先）、RR（时间片轮转）、静态优先级、HRRN（高响应比优先）、MLFQ（多级反馈队列）。
02  进程信息支持三种输入方式：手动输入、从文件读入、随机生成（可指定进程数、到达时间与运行时间分布）。
03  输出甘特图与指标表：周转时间、带权周转时间、平均周转时间、平均带权周转时间、平均等待时间、平均响应时间。
04  必须做机理建模而非只算公式：引入上下文切换开销、时间片大小对 RR 的影响、MLFQ 的降级与时间片递增规则。
05  提供图形化界面或可交互的 Web 页面，能逐步演示调度过程。
交付分档
▎ 基础档（及格—中等）：7 种算法正确实现，指标计算无误，能输出甘特图与对比表
▎ 进阶档（良好—优秀）：加入切换开销与时间片扫描实验（时间片 1–20 画曲线找拐点）+ 负载敏感性分析（CPU 密集 vs IO 密集）+ 对 MLFQ 参数做对比
参考资源
▎ 语言与可视化：Python + matplotlib（最快出图）；C++ + Qt（界面漂亮）；Web（HTML + ECharts，演示效果好）。
▎ 参考：《操作系统概念》第 5、6 章；任何一本教材的调度算法章节。
实施步骤
01  先定数据模型：进程 = (pid, 到达时间, 服务时间, 优先级, 已运行时间, 剩余时间, 状态, 首次运行时刻, 完成时刻)。所有算法都基于同一模型，避免各写一套。
02  选择时钟推进方式并说明取舍：①逐 tick 推进（简单、能模拟抢占与开销）；②事件驱动（快、但难模拟时间片）。推荐①，并在报告里对比两者的复杂度——这是现成的方案比较素材。
03  实现调度器框架：就绪队列 + 当前进程 + tick 循环 + 完成回收，各算法只实现「选谁」与「是否抢占」两个钩子，避免代码重复。
04  逐个实现算法，每实现一个用同一组输入手工验算 3 个进程的结果，确认指标公式正确（尤其是带权周转时间 = 周转时间 / 服务时间）。
05  实现指标统计与甘特图：甘特图按时间轴画色块，标注进程号；指标表按算法分行，便于横向对比。
06  做第一次实验：固定 10 个进程，跑全部算法，比较平均周转时间与平均带权周转时间，观察 SJF 优于 FCFS、RR 随片长变化的规律。
07  做第二次实验（进阶）：给 RR 扫时间片 1–20，画平均周转时间曲线找拐点；再给所有算法加 0.5 单位的切换开销，看排名是否变化。
08  做第三次实验：构造 CPU 密集与 IO 密集两组负载（IO 可用「运行一段时间后阻塞若干 tick」模拟），验证 MLFQ 对交互型进程的偏好。
常见陷阱
▎ 用浮点表示时间会累积误差，导致「同一进程两次运行结果不同」；统一用整数 tick。
▎ SRTN 的抢占判定必须在每个 tick 检查，只在进程到达时检查会漏掉「新进程到达但未抢占」的情况。
▎ HRRN 的响应比 =（等待时间 + 服务时间）/ 服务时间，只在调度点计算，不要在循环里反复更新。
▎ MLFQ 的降级规则、时间片递增规则、优先级提升（防饥饿）三者必须同时定义清楚，否则结果无法复现。
▎ 甘特图不要把空闲时间画成进程块，这是最常见的图表错误。
