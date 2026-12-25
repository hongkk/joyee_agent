# 试玩录像、导出视频和独立游戏验收

本页记录 Windows 本机 2026-12-24 的复测。原始资料来自用户提供的 2026-12-14 网页快照。本文的用例只衡量录制与独立游戏验收，未将其重复算入 41 类操作、16 项技能或 14 个渠道。

## 网页用法

1. 在 Agent 工作区打开「试玩」，展开底部「诊断」，选择「试玩录像」。若游戏刚改过，先更新预览并核对构建编号。历史构建也能单独录制。
2. 从游戏初始画面开始「采集操作」，完成一组动作后「停止采集」。可选择「让 AI 规划」将请求填进对话，是否发送由用户决定。果冻工程也提供一份起步计划。
3. 可增删、调整和复制步骤，切换 JSON 编辑或导入下载 `plan.json`。相对坐标以左上角为原点，取值 0 至 1。支持点击、单指直线拖动、等待、方向键及 WASD 等游戏按键、检查事件和关键帧。不会记录聊天内容、任意文本、麦克风或桌面。
4. 「试跑」直接执行一次，「录制」先试跑再重新加载执行，生成静音 H.264 MP4。录制在本机独立浏览器中进行，刷新工作台后仍可在「录屏列表」查看进度。只有通过并且成功保存的视频才会出现在「产物」。
5. 「导出视频」可设置最短 5 至 60 秒、六档清晰度及 30 或 60 FPS。计划更长时会执行完计划。未勾选「使用当前试玩计划」时录制初始画面自行运行的过程。默认按浏览器帧时钟逐帧渲染。依赖音频、Worker 或外部计时的游戏可以选择实时采样。
6. 查看「录屏列表」时区分步骤是否通过、是否观察到结算事件、是否保存视频。下载报告可复查每一步的实际时间和接收事件，下载的 MP4 可按 SHA-256 核验。

[完整工作区中的录像抽屉](evidence/playtest/recording-panel.png) · [在产物中播放](evidence/playtest/artifact.png) · [导出视频弹窗](evidence/playtest/export-dialog.png) · [窄屏抽屉](evidence/playtest/compact.png) · [5 秒实录](evidence/playtest/offline-360p.mp4) · [该实录的原始报告](evidence/playtest/recording.json)

**从网页复测通关**。对未修改的 28 颗、12 步果冻示例，选择匹配当前预览的 [AppLovin 计划](evidence/playtest/plan-applovin.json) 或 [Mintegral 计划](evidence/playtest/plan-mintegral.json)。在「试玩录像」里点「导入计划」，选择文件后点「录制」。这两份计划会在本机检查胜利、结算、下载按钮和重试。下载动作由隔离预览拦截。若目标、棋盘或布局已改过，请先调整点击位置和检查步骤。[完整通关录像](evidence/playtest/jelly-ending.mp4) 和 [两渠道结果](evidence/playtest/ending.json) 可直接复查。

工作区截图使用隔离测试工程。为验证 CLI 不可用时仍能回放，专用启动参数把 CLI 路径置空，截图出现的红色提醒是该故障用例的预期表现。测试工程的预览取自已有的果冻发布样例，新建模板的源码摘要与该样例不同，因此会显示历史预览警告。两者都不会改动用户的工作区。

## 参考材料与实现边界

以下偏移以用户旧目录下文件为准，用字符串搜索和以 0 开始的 UTF-16 偏移复核。原站的整包脚本没有在本机工作台中运行。

| 标识 | 证据与用途 |
| --- | --- |
| A | `work/agent-zh.html` 423720 附近的 `turnPlaytest`。有「试玩录像」「重新录制」「在产物中查看」和计划校验、空跑、重新构建的操作顺序。 |
| B | `work/webjs/7d8d00236c1c32e7.js` 188350–189370、235620–237440、242298 附近。回合渲染器筛选完成的试玩命令，要求成功、64 位小写摘要和有效的 `dist/` 路径。视频按摘要查找对应产物版本。 |
| C | `work/agent-zh.html` 119105、378500–380139 附近。录制列表、进度、取消、5–60 秒、六档清晰度与 30/60 FPS 选项。`work/webjs/d54de273c6be8d19.js` 52101 起有 Remix 录制任务创建、活动记录、列表与取消的前端调用。 |
| D | `work/web-analysis.cjs` 中 `rawResult`、`work/web-skills.cjs` 试玩与录屏摘要。历史回执 9/9 步、`endingReached=false` 和低帧率提醒属于过去观察，不能证明已录出视频。 |
| E | 本地 `templates/jelly/JellyBoard.ts`、`scripts/playtest.cjs`、`server/preview.cjs` 与开发任务文档第六节。用于验收用户已有示例与本机修改版。 |
| F | 本地 `@playcraft/ads-tracking` 1.2.2 的 `README.md` 65–90 行、`dist/index.js` 的 `TRACKING_EVENTS` 和 `postTrackingEvent`。区分游戏侧回调、渠道广播和本机宿主事件。 |

项目后端入口为 `server/playtest.cjs`。服务读取已构建的本项目产物，沿用 `server/pack.cjs` 的实际文件摘要校验及 `server/preview.cjs` 的宿主拦截。浏览器使用新建的离线上下文和独立 iframe，根页面及游戏页面均从内存返回。录制不需要访问用户浏览器会话，不访问商店或广告平台。计划只含受限动作与数字，网页不能指定命令、外部网址或可执行文件。

本机计划保存在 `PLAYCRAFT_HOME/playtest/<projectId>/plan.json`，运行结果保存在同一工程下的 `<runId>/`。录像报告保留原命令名称和逻辑路径 `dist/recordings/playtest.mp4` 并明确写入 `implementation=playcraft-local`。本机的实际路径包含运行编号。会话直接传递结构化 `turn.playtest`，通过录制编号及视频摘要选择版本。没有复用云端命令解析器或服务器源码。服务器中断时，未写完的记录按失败处理。读取历史时检查视频是否存在、长度和修改时间，若文件有变动会重新计算摘要。播放和下载总是核对 SHA-256。若移走录像，重新加载列表后会撤下播放与下载入口，恢复原文件即可重新访问。

## 验收与预计完成度

计划包含本地 61 个核验项、2 个视觉对照项和 1 个云端协作项。一个核验项按下表的一组断言计，步骤数、同一用例内多次点击和重跑次数均不重复计数。关键项为可信操作、完整试跑、故障定位、真实成片、刷新恢复、两套数值和胜负。

- 功能实测为本地 61/61 通过。含视觉和云端对照的完整分母为 64，已通过 61，部分通过 0，失败 0，阻塞 3，未测 0，合计 95.3%。该比例仅限本页的验收范围。负例以正确拒绝及明确解释为通过标准，不会把有问题的原始 AI 计划记为成功录制。
- 界面还原度未知。原站有空产物面板参考，缺少相同数据状态的回合录像卡和导出视频弹窗，匹配截图 0/2。手动计划编辑器是本地补充。
- 后端替代按 9 项能力计，8 项有独立本机路径并通过测试，约 88.9%。覆盖计划检查、构建选择、隔离浏览器运行、分步报告、封面、编码、进度取消、版本访问。剩余 1 项是云端分支及分布式录制队列，未接平台。对可观察功能的判断置信度中等，私有实现相似度未知。
- 下表实测通过的百分数按对应断言组计算，置信度高。未能拿到原图或后台服务的条目标为未知。

表内「结果」对应 [分项实测数据](evidence/playtest/test-results.json)，「规格」对应 [FFprobe 核验数据](evidence/playtest/output-specs.json)，「实录」对应 [录制报告](evidence/playtest/recording.json)。[证据摘要清单](evidence/playtest/manifest.json) 可校验文件完整性。

| 编号 | 原站页面与操作 | 证据来源 | 前端复用或重写 | 后端原有行为 | 本地实现与代码路径 | 测试步骤 | 预期结果 | 实际结果 | 证据 | 预计完成度 | 剩余缺口 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PT01 | 试玩计划校验及工程隔离 | A、B、D、F | 白名单重写 | 核对输入，按项目执行 | `server/playtest.cjs` | 运行单测中的 10 项 | 校验输入与权限，正确处理渠道事件、报告、字节范围及异常 | 10/10 | `test/playtest.test.cjs` | 100% | 私有计划完整语法未知 |
| PT02 | 计划录入 | A、D | 新增采集及 JSON 编辑器 | 读取可编辑计划 | `portal/playtest.js` 与 `bridge` | 采集受信点击/拖动/按键，导入下载，增删排序恢复，输入错误 JSON | 仅记录允许的动作，输入可校验 | 4/4 | 结果 browser、实录 plan | 100% | 单指直线拖动，不支持多点轨迹 |
| PT03 | 试玩录像、封面 | A、C、D | 原文案及先试跑后录制顺序 | 工作进程运行游戏 | `run` 与 `cover` | 执行六步并生成关键帧，移走及恢复测试录像，重复取封面 | 两轮均通过，报告结算状态，录像与封面可用 | 2/2，报告 6/6 且未观察到结算，移走后列表无下载链接，恢复后摘要一致 | 结果 project | 100% | 游戏随机状态可能使两轮结果不同 |
| PT04 | 故障定位和取消 | C、D | 错误状态重写 | 报告问题步骤，取消当前任务 | `run`、`cancel` 与 `server/runtime.cjs` | 故意让第 4 步失败，读取任务详情，拒绝本项目重复执行并取消，指定不存在的编码器 | 不显示成功视频，任务详情与报告给出一致原因 | 3/3，前三步通过后第 4 步失败，取消及缺失 FFmpeg 均正确报告 | 结果 project.runs、project.taskEvents | 100% | 外部强制退出后需重试 |
| PT05 | 录像查看、播放与下载 | A、B、C | 复用按摘要找版本的规则 | 返回视频与报告 | `media` 与 `portal/playtest.js` | 播放下载并分段读取、取消活动任务、各中断一次状态与列表请求、定位失败断言 | 下载字节一致，取消有终态，恢复后只有一条录像，保留原始错误项供编辑 | 4/4 | 结果 browser | 100% | 文件保存在本机，重连要求原进程持续运行 |
| PT06 | 高分屏输入与画布 | E | 实际视口换算 | 设备预览 | `scripts/browser.cjs`、`openPreview` | 390×844 依次 1/2/3 倍，844×390 两倍，点击真实棋盘 | 均观察到首次挑战事件 | 4/4 | 结果 dpr | 100% | 3 倍视口下示例引擎画布实测上限 2 倍 |
| PT07 | 导出视频弹窗 | C | 按原文案和选项重写 | 创建导出任务 | `portal/playtest.js`、`exportSpec` | 在 JSON 将比例改为横屏，检查弹窗尺寸和取消计划选项，恢复竖屏后选 360p、30 FPS、5 秒并提交 | 按当前编辑值预览尺寸，保留计划比例并生成 H.264 | 1/1，360×704，150 次取帧 | 实录、弹窗截图 | 100% | 本机仅录画面 |
| PT08 | 离线逐帧渲染 | C | 设置与进度重写 | 按帧处理任务 | `recorder` 与 Playwright 时钟 | 六档各渲染 5 秒，用 FFprobe 验宽高帧率及时长 | 全部 150 或 300 次取帧，无主动补帧 | 6/6 | 规格 offline | 100% | 工作线程和音频时钟不保证同步 |
| PT09 | 实时快速采样 | C、D | 本地扩展 | 原服务另有低帧率回执 | `recorder` 与浏览器合成器 | 六档各录 5 秒，检查文件和真实采样速度 | 按要求编码并显示低采样率 | 6/6 | 规格 realtime | 100% | 4K 本轮实测 7.8 帧/秒，建议逐帧 |
| PT10 | 录屏面板响应式 | E | 新增上下及侧栏切换 | 无 | `portal/works.css`、`portal/playtest.css` | 790、500、340 宽，检查面板实际矩形 | 无越界，底部操作可用 | 3/3 | 结果 browser、窄屏图 | 100% | 视觉待核 |
| PT11 | Agent 到产物 | A、B | 回合及产物实际组件 | 查询已完成任务版本 | `portal/works/collection.js`、`portal/chat.js` | 在完整网页填入试玩要求，导入计划并在录制中刷新，按编号进产物并播放 | 草稿含技能，重载后只有一份正确录像，摘要与成片画面匹配 | 3/3，页面错误 0，解码录像确认胜利及重试 | 结果 studio、录像抽屉及产物图 | 100% | 此组主动禁用 CLI，不验证模型回复 |
| PT12 | 果冻屏幕读数 | E | 测试专用图形匹配 | 无 | `scripts/qa-jelly.cjs` | 原版、修改版各用竖屏、两种缩放和横屏，点击后读取数字 | 目标 28、35 与剩余 11、14 | 8/8 | 结果 original、modified | 100% | 仅适合示例字体和布局 |
| PT13 | 结算、下载与重试 | E | 测试专用点击策略 | 本地宿主拦截安装 | `scripts/qa-jelly.cjs`、`scripts/qa-playtest-ending.cjs` | 两版分别走胜、负流程，再点下载和重试，原版通关路径用两渠道录像交叉复核 | 可见结果标题，有本机安装事件，重试回到起始目标 | 4/4 | 结果 original、modified，胜负图和[实录](evidence/playtest/ending.json) | 100% | 未连接广告平台 |
| PT14 | 原站录制卡、弹窗视觉比对 | A、C | 已重写本机界面 | 无 | `portal/playtest.css` | 要求同数据、同窗口并排 | 能逐项比较 | 阻塞 2 | 原图缺失 | 未知 | 获得相同状态原图后复测 |
| PT15 | 云端录屏分支和队列 | C | 入口由本机任务承接 | 平台按团队、分支和队列调度 | `withBrowser` 同时最多两个本机浏览器 | 需要授权的多人环境 | 跨机器队列状态一致 | 阻塞 1 | 只取得客户端调用 | 未知 | 接入云端接口和测试团队后复测 |
| PT16 | 真实模型计划中的回调名 | D、F | 显示断言原名和实际观察值 | 读取 SDK 渠道事件 | `expectation` 与 `matchEvent` | 过早进度断言负例、延后进度断言、Mintegral 交叉复验 | 错误时机必须拒绝，校正后核对真实渠道广播 | 3/3，原计划停止，校正后试跑与录制各 12 步通过 | [回调对照](evidence/playtest/aliases.json) | 100% | 私有后端的别名规则未知 |

## 真实模型计划的断言时机

原始测试构建 `8ccbd0080b94` 的游戏目标为 35，步数上限为 15。首次模型计划在第 5 步等待 `onPlaycraftChallengeStart`，最初的执行器只识别渠道名。修正方式是按实际渠道映射，并在报告中同时存储 `assertion.requested` 与 `observed`。对 SDK 回调别名仅接受匹配渠道的 `trackingEvent`。鼠标点击、游戏画面变化、本机宿主安装请求均不能替代渠道消息。

| 原始断言 | AppLovin 实际广播 | Mintegral 实际广播 |
| --- | --- | --- |
| `onPlaycraftTrackingInit` | `LOADING` | `action1` |
| `onPlaycraftTrackingLoading` / `onPlaycraftTrackingLoaded` | `LOADED` / `DISPLAYED` | 无单独映射 |
| `onPlaycraftChallengeStart` | `CHALLENGE_STARTED` | `action2` |
| `onPlaycraftChallengeProgress` | `CHALLENGE_PASS_25`、`CHALLENGE_PASS_50` 或 `CHALLENGE_PASS_75` | 无单独映射 |
| `onPlaycraftChallengeSuccess` | `CHALLENGE_SOLVED` | `action3` |
| `onPlaycraftChallengeFailed` | `CHALLENGE_FAILED` | 无单独映射 |
| `onPlaycraftChallengeFinish` | `ENDCARD_SHOWN` | `action5` |
| `onPlaycraftInstall` | `CTA_CLICKED` | `action4` |
| `onPlaycraftRetry` | `CHALLENGE_RETRY` | 无单独映射 |

独立脚本核对原构建 SHA-256 后复制字节进行复验，保留了原始报告。别名修正后第 5 步命中 `CHALLENGE_STARTED`，第 6 步仍失败，因为第一次消除 4/35 尚未达到 25% 进度阈值。仅将这项检查移动到第三次点击后，其他动作及等待时长保持一致。试跑和录像各通过 12/12 步，进度消息为 `CHALLENGE_PASS_25`，未观察到结算。Mintegral 上前五步命中 `action2`。[修正时机后的录像](evidence/playtest/jelly-replay.mp4) 和 [原计划、纠正计划及逐步凭据](evidence/playtest/aliases.json) 可相互核对。这里的结果只证明本地运行时事件，真实广告平台是否入库未知。

## 画面与视频核验

[修改后初始目标](evidence/playtest/jelly-before.png) · [点击后剩余步数](evidence/playtest/jelly-after.png) · [真实胜利](evidence/playtest/jelly-win.png) · [真实失败](evidence/playtest/jelly-loss.png)

独立脚本使用 Playwright 截取 iframe，以同机浏览器字体与画面像素比对。先完成识别，再与传入期望比较。初始画面展示目标，首次有效操作才展示剩余步数。步数上限据此按余量加一核验，未将源码中的常量当成画面读数。胜负同时核对结算牌背景与标题，避免棋盘上的黄色果冻触发误判。本地消消乐每次至少消两颗，35 颗、18 步的配置在玩法不变时无法耗尽步数后仍低于目标。失利验收使用 28/12 和 35/15 两组。

随机掉落会影响失败路径。复测中 35/15 曾因新果冻连成大组而提前通关。测试脚本会优先点最小的组，再按重力预测接下来两步可选的对子。如果仍然获胜，将实际结果保留在 `attempts`，只通过「再玩一次」继续，最多尝试五局。无法识别画面、按钮失效或重试未恢复目标等错误直接判失败。

通关录像另按原始棋盘从上到下点击，避免重排未操作的组。初版计划中若提前通关，后面的棋盘点击有时会碰到下载按钮，导致多次本机安装请求。已调整为避开结算按钮的同组坐标，并额外核对每轮恰好一次宿主安装和一次对应渠道点击。AppLovin 试跑和录制均为 31/31，Mintegral 均为 30/30。两渠道的试跑及成片均观察到结算。对录制得到的两个关键帧还原文字，依次读出「挑战成功！」和重试后的 `0 / 28`。Mintegral 没有独立的重试渠道事件，该渠道依靠关键帧验证重试。

另在实际 `/agent` 页面中导入同一份 AppLovin 计划，录制中刷新，进入产物面板播放并读取已解码视频。保存的 [网页实录](evidence/playtest/jelly-ending.mp4) 时长 10.133 秒，视频第 8.054 秒识别为「挑战成功！」，第 9.993 秒识别为 `0 / 28`。相应摘要和识别结果见 `test-results.json` 的 `studio`。网页复验与两渠道独立脚本分开运行，实际取帧速度和录像摘要各自记录。

| 短边 | 输出尺寸 | 目标帧率 | 离线取帧 / 主动补帧 | 5 秒视频离线耗时 | 实时模式取帧速度 |
| --- | --- | ---: | ---: | ---: | ---: |
| 360p | 360×640 | 30 | 150 / 0 | 11.7 秒 | 27.8 |
| 480p | 480×854 | 60 | 300 / 0 | 21.4 秒 | 37.3 |
| 720p | 720×1280 | 30 | 150 / 0 | 13.1 秒 | 27.4 |
| 1080p | 1080×1920 | 60 | 300 / 0 | 26.3 秒 | 32.6 |
| 1440p | 1440×2560 | 30 | 150 / 0 | 23.8 秒 | 17.4 |
| 2160p | 2160×3840 | 60 | 300 / 0 | 77.1 秒 | 7.8 |

FFprobe 对每个文件均读出指定的编码帧率，只有视频流。逐帧模式时长均为 5 秒，每帧各自截图，静止画面的相邻帧可能相同。实时模式本轮时长为 5.000 至 5.017 秒，采样不足会补用上一帧。实际取帧速度随本机负载而变化。报告将采样速度、补帧数和编码帧率分别列出。清晰度决定输出尺寸，不会增加游戏内部低分辨率贴图的细节。

## 复测

使用本机 Chrome 或 Edge、`playwright-core`，录制还需要支持 H.264 的 FFmpeg，视频矩阵检查另需 FFprobe。浏览器与编码器可由启动环境的 `CHROME_PATH`、`FFMPEG_PATH` 指定。运行时无需指向用户的浏览器资料。测试均设置独立工作区并使用随机本机端口，测试副本在 `.local/playtest/`。浏览器用例从 `release/JellyPop-6-channels.zip` 读取样例并逐包核对摘要，运行新版 35/15 时传入 `.local` 下独立测试构建目录。

```powershell
node --test test/playtest.test.cjs
node scripts/qa-playtest.cjs
node scripts/qa-playtest-browser.cjs
node scripts/qa-playtest-studio.cjs
node scripts/qa-playtest-studio.cjs ending
node scripts/qa-playtest-dpr.cjs
node scripts/qa-playtest-ending.cjs
node scripts/qa-playtest-aliases.cjs
node scripts/qa-playtest-aliases.cjs .local/acceptance/playtest/7d1afcf71362/9e4d16d42942/report.json
node scripts/qa-playtest-video.cjs
node scripts/qa-playtest-video.cjs all realtime
node scripts/qa-jelly-browser.cjs release 28 12 both
node scripts/qa-jelly-browser.cjs .local/codex-probe/demo-pE3CeV/builds/cb96ecc7c166 35 15 both
```

含 `.local` 的两条命令指向这次隔离回归使用的输入。换机后需指向新的 35/15 测试构建与包含同样计划的运行报告。无参数别名脚本可对发布样例复验断言时机。`scripts/qa-playtest-browser.cjs` 挂载实际预览和录制组件来检测不同容器宽度，`scripts/qa-playtest-studio.cjs` 从实际 `/agent` 启动。两者的截图用途不同。

测试中修复过头部诊断展开造成的遮挡、抽屉高度随内容增长、DPR 与浏览器启动比例不一致引起的点击丢失、结算标题颜色误判、状态请求中断后任务跟踪停止，以及实时录制帧率不足。所有相应用例都在修复后重新执行。
