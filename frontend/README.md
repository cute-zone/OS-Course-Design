# 调度台：S2 处理机调度模拟与量化评价（前端）

前端只负责输入、可视化与回放。所有调度计算、随机生成、多算法对比和实验数据都通过 HTTP 调用 `backend/`。
页面零依赖，使用原生 HTML、CSS 和 ES Modules，无需构建，也不加载任何外部 CDN；字体随仓库提供，离线环境同样可用。

## 启动

需要 Node.js 22 及以上版本（推荐 24），不需要 `npm install`。

**方式一：一键同时启动前后端并打开浏览器（推荐）**

* Windows：直接双击 [frontend/start.bat](start.bat)（或在终端运行 `frontend\start.bat`）
* macOS / Linux / 通用终端：

```sh
node frontend/start.js
```

**方式二：前后端分终端启动**

```sh
node backend/server.js      # 后端 http://127.0.0.1:8787
node frontend/server.js     # 前端 http://127.0.0.1:5173
```

然后用浏览器打开 <http://127.0.0.1:5173/>。端口被占用时可以换一个：`node frontend/server.js --port 5174`（一键启动会自动顺延空闲端口，也可加 `--no-open` 不自动弹浏览器）。
后端只接受 `localhost` 或 `127.0.0.1` 来源的页面访问，所以请用这两个地址之一打开前端。后端地址可以在右上角修改；后端未启动时，页面顶部会给出提示，并每 5 秒自动重连。

也可以在 `frontend/` 目录内运行 `npm run dev`（一键启动前后端）、`npm start`（仅前端）和 `npm test`。`frontend/package.json` 中的 `"type": "module"` 只作用于 `frontend/`，不影响后端的 CommonJS。

## 测试

```sh
node --test "frontend/test/*.test.js"          # 在仓库根目录
cd frontend && npm test                         # 或在 frontend/ 内
BACKEND_URL=http://127.0.0.1:8787 npm test      # 改为连接已经在运行的后端
```

共 63 项测试，包括：

| 文件 | 覆盖内容 |
| --- | --- |
| `io.test.js` | JSON 与 CSV 解析（BOM、CRLF、注释、中文表头、分号和制表符分隔、引号、别名），带行号的非法输入报错，导出后可无损再导入，参数校验 |
| `replay.test.js` | 回放引擎：RR 任意时刻的状态、同一时刻多事件逐条推进、相邻同进程段合并、I/O 阻塞与唤醒、MLFQ 降级与 `resetLevels`、上下文切换双方；7 种算法 × 随机负载 × 切换开销 × I/O 共 168 组与后端 `rows` 逐项一致；I/O 唤醒等待（wake 与其后第一次 dispatch 配对）与后端 `wakeWait` 一致，混合负载样例 RR 225/33、MLFQ 87/33 |
| `integration.test.js` | 真实 HTTP 联调：三进程示例在 7 种算法下的甘特图、逐格回放、指标表与 `backend/scheduler.test.js` 完全一致；RR 时间轴 `A[0,2)→B[2,4)→C[4,5)→A[5,7)→B[7,9)→A[9,11)`；compare 与 experiments 的数据形状（含 `wakeWait` 与 `loads.mixed`）；400、413、断连、超时、非 JSON 响应与 CORS |
| `analysis.test.js` | 排名与并列、切换开销前后的名次变化、零基准增幅、拐点检测、混合负载结论与“无样本”显示、结论文字、CSV 与 Markdown 导出 |
| `server.test.js` | 静态服务器的 MIME 类型、目录穿越防护、404 与 405，以及页面不依赖外部资源 |

联调测试默认在随机端口启动 `backend/server.js` 的 `createServer()`，没有修改后端任何文件。

## 三个视图

1. **工作负载**：可以手动新增、编辑和删除进程行（Tab 在单元格间移动，在最后一格按 Enter 新增一行）；一键载入「三进程示例 A/B/C」或「10 进程标准实验集」；导入 JSON 或 CSV（也可以把文件直接拖进页面）；导出 JSON 或 CSV；随机生成可设置 count、seed、arrival 与 service 区间，分布选 uniform 或 triangular。
2. **调度回放**：
   - 左栏选择算法，按 FCFS → SJF → SRTN → RR → PRIORITY → HRRN → MLFQ 的教学顺序排列。每个算法旁的条形显示当前负载下的均值速览（来自 `/api/compare`）。当前算法用到的参数会突出显示，下方附有它的调度规则。
   - 甘特图为逻辑分析仪式布局：顶部 CPU 总线严格区分运行、上下文切换（斜纹）和空闲（虚线，不画色块）。MLFQ 的 CPU 总线按 Q0/Q1/Q2 分层，每个进程有一条状态泳道。悬停可以看到区间 `[start, end)`、时长与队列；点击或拖动可以定位时刻。
   - 播放器支持按事件或按 0.5 时钟步进，提供播放、暂停、上一步、下一步、回到开始、跳到结束、0.5×–8× 倍速和时间轴拖动。快捷键：空格播放，← → 单步，Home / End 跳到首尾，E / C 切换节奏。
   - 五状态站台把教科书的进程状态模型做成实时视图：进程令牌在未到达、就绪队列（MLFQ 分层）、CPU、I/O 阻塞（含唤醒时刻）和已完成之间移动，每一步发生的状态转换箭头会亮起。
   - 事件日志高亮当前步骤，点击任一行即可跳转到该事件。
   - 指标表列出单进程指标、四项均值和平均 I/O 唤醒等待（没有唤醒时显示“无样本”），可以导出 CSV，也可以复制为 Markdown 表格；甘特图可以导出 PNG。事件日志中，唤醒后的第一次分派会标出“唤醒后等待 x”。
3. **量化实验**：一键调用 `/api/experiments`，包括切换开销 0 → 0.5 的排名变化斜率图（附切换次数和增幅）、RR 时间片 q = 1–20 四项指标的小多图（自动标出最优点和拐点）、CPU 密集与 I/O 密集负载的哑铃图，三组 MLFQ 参数在两种负载下的对比，以及后端固定六进程混合负载下 7 种算法的平均唤醒等待与平均响应（可一键载入回放）。每张图都可以导出 PNG 和 CSV，也可以导出全部数据的 CSV 或后端原始 JSON。图下的结论句由数据自动生成，可以直接写进报告。

## 与后端保持一致的做法

- 前端不实现任何调度算法。谁在什么时刻上 CPU 由后端 `events` 决定，CPU 处于运行、切换还是空闲由 `timeline` 决定；回放引擎 `web/src/model/replay.js` 只负责把它们按时钟重建成任意时刻的状态。
- 后端会合并相邻的同进程运行段，回放以事件为准，所以甘特图上的 ▾ 调度点刻度能显示被合并段内部的重新分派。
- 每次模拟后，前端会用事件流复算首次运行时刻、完成时刻、等待时间和 I/O 唤醒等待，与后端 `rows`、`wakeWait` 逐项核对，并逐段检查 `timeline` 与事件推出的 CPU 状态。全部一致时，指标表下方显示「回放校验通过」。
- `/api/compare` 和 `/api/experiments` 返回的算法顺序是 MLFQ → FCFS，前端统一重排为教学顺序。

## 文件格式

CSV 首行为表头，列顺序任意，可以用逗号、分号或制表符分隔，表头也可以写中文：

```csv
pid,arrival,service,priority,ioEvery,ioDuration
A,0,6,2,0,0
B,1,4,1,0,0
C,2,1,3,0,0
```

JSON 可以是进程数组，也可以是带 `processes` 的对象。对象中的 `algorithm`、`quantum`、`switchCost`、`levels`、`boost` 会在导入时一并恢复。导出的 JSON 可以直接 POST 给 `/api/simulate`，方便团队复现实验。

## 目录

```
frontend/
  package.json        仅作用于 frontend/ 的 type: module 与 start / test 脚本
  server.js           零依赖静态服务器，只托管 web/
  web/
    index.html
    styles/app.css    视觉系统（色彩、字体、布局、组件）
    assets/fonts/     Archivo 可变字体（SIL OFL，见 OFL.txt）
    src/
      main.js         路由、后端连接、自动模拟、动作分发
      api.js          后端客户端（超时、断连、400 / 413 归类）
      store.js        状态与本地持久化
      model/          常量、进程校验、JSON / CSV、回放引擎、实验分析（纯函数，可在 Node 中测试）
      ui/             各视图与组件：泳道甘特图、五状态站台、事件日志、指标表、实验图表、导出
  test/               node --test
```

## 视觉设计说明（供报告“交互设计与可视化”一节参考）

- **颜色只属于进程。** 界面骨架只用墨色和冷灰，8 色分类色板经过色觉缺陷模拟校验，相邻颜色可以区分。第 9 个及以后的进程叠加斜线或点阵纹理，并始终带 pid 标签，不靠颜色单独区分身份。
- **字体：** Archivo 可变字体，利用宽度轴形成层次：算法名用宽体，作为界面锚点；密集数字用等宽数字对齐。中文使用系统字体。
- **隐喻：** 甘特图借用逻辑分析仪的通道视图，用信号高低表示进程状态（满格为运行，中线为就绪，底纹为 I/O）；回放站台直接采用教材中的五状态模型。
- **动效：** 只回应时间推进和用户操作。令牌移动使用 FLIP 动画，系统开启“减少动态效果”时自动关闭。
