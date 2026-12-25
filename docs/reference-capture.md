# HTML 参考与构建画面采集

本机服务用项目已有的 Playwright 和本机 Chrome 或 Edge，对获授权的单 HTML、带资源目录的 HTML 或 ZIP 可玩包和用户自己的构建执行相同操作。采集器负责截图、输入和事件记录。评分、附件存储和是否继续迭代由上层处理。

## 入口与输出

- `server/reference-capture.cjs` 导出 `captureHtml(bytes, options)`、`captureBundle(bundle, options)` 和 `captureBuild(buildDir, options)`。三者都返回 Promise。HTML 使用 Buffer 或 Uint8Array，按 UTF-8 加载。
- 资源目录和 ZIP 先经 `server/reference-package.cjs` 的 `unpackPackage(bytes)` 检查。`captureBundle` 接收其返回的 `html`、`entry`、`files` 和 `warnings`。入口名不含目录，静态文件使用以入口目录为根的 `Map<string, Buffer>`。路径区分大小写，支持空格和中文，查询参数不参与查找。相对导入及以 `/` 开头的包内资源都只映射到这份内存副本。解包器会跳过独立音频，采集器也会再次筛除独立音频。
- `buildDir` 由服务端从已核实的本项目构建编号取得，须为本地绝对目录。优先读取 `manifest.json` 里的 `previews`，再查 `artifacts`。同组优先选择 AppLovin HTML，并核对文件名、长度和 SHA-256。清单损坏或文件变更会中止。也可以直接传入无清单的 `build/web-mobile` 目录。
- `server/reference-capture-source.cjs` 在启动浏览器前将允许的文件读入内存。浏览器请求只在内存映射中按键查找。调用方不能把用户提供的 URL、目录名或任意工程目录传给构建入口。

| 参数 | 使用方式 |
| --- | --- |
| `width`、`height` | 默认 390 × 844。各边 100–2160 CSS 像素，每帧最多 420 万像素，合计最多 3200 万像素。 |
| `actions` | 默认点击两次、拖动一次。显式传 `[]` 仅观察。最多 12 个动作，按时间顺序排列，互不重叠。 |
| 动作字段 | `type` 为 `tap` 或 `drag`，`x`、`y` 为 0–1 相对坐标，左上角为原点。拖动还需 `toX`、`toY`。点击默认 110 ms，范围 1–2000 ms。拖动默认 350 ms，范围 80–2000 ms。 |
| `times` | 可选的递增整毫秒数组。采集器接受 1–16 帧，网页计划最多选 12 帧。省略时采集首屏和操作后的画面。 |
| `signal` | 可传 AbortSignal。停止时关闭本次浏览器并向上层传递取消原因。 |

时间从检测到首个可用画面开始。动作的 `atMs` 和截图时间均在 0–30000 ms 内。相同时刻先结束上个动作，再截图，再开始下个动作。拖动中途可采样。Cocos 页面会先等待初始化消息并留出手势绑定时间。普通页面根据实际渲染像素检查画面是否仍为单色。

返回 `width`、`height`、`frames`、`actions`、`events`、`pointerType` 和 `warnings`。每个帧包含计划时间 `atMs`、实际开始截图的时间 `actualAtMs`、PNG Buffer `bytes` 和单色提示 `uniform`。清单模式额外返回 `artifact.filename` 与 `artifact.sha256`。时间按真实浏览器时钟记录，截图慢于计划 150 ms 以上时会提示。

## 输入、证据与限制

1. 普通页面和同时监听鼠标及触摸的游戏使用浏览器鼠标输入。检测到仅包含触摸事件名的脚本时改用 Chromium 原生单点触摸输入。代码混淆、动态事件名和运行时解压可能影响判断。手势可否触发目标需要结合画面核对。
2. `captureHost` 记录页面收到的可信指针事件、打开链接和下载请求等。宿主消息使用本次随机标识过滤。`trackingEvent` 和 `playcraft*` 由页面自身上报，记录仅能说明本地收到消息。页面可以自行发送 SDK 消息，真实渠道入库情况未知。
3. 画面完全空白或持续单色会报错。所有帧相同、部分帧单色、脚本异常、资源缺失和没有按下事件都会给出提示。彩色加载页、广告和错误页也可能产生非单色截图，仍需依靠操作后的画面或事件判断能否游玩。
4. 每次使用新的无头 Chromium 进程与离线上下文。保留 Chromium 沙盒，使用仅有 `allow-scripts` 的 iframe 和响应头 CSP，关闭声音、下载、弹窗、持久授权与 Service Worker。网络请求仅由 Playwright 在内存中应答，阻止外部请求、本机服务请求、磁盘 URL、WebSocket 和跳转。页面无 Node 调用接口，浏览器不复用用户配置。没有可用浏览器或无法启用沙盒时返回 503。
5. 单个 HTML 或资源上限 32 MiB，静态文件合计上限 96 MiB、12 层。资源包最多含 512 个文件，包含一个 HTML 入口。构建目录最多 4096 个目录项，拒绝硬链接、符号链接和特殊文件。每次最多 80 MiB PNG、256 条事件，同时最多两个浏览器。总超时为计划时长加 26 秒，另有加载与单帧超时。V8 堆和请求量有限制，操作系统未对整个进程树设置独立内存硬配额。

## 复测

在项目根目录运行。完整测试要用能启动 Chromium 沙盒和创建本机测试硬链接的终端。构建副本路径按本机现有的 MoonHarbor 测试目录替换。

```powershell
node --test test/reference-capture.test.cjs
node scripts/test-reference-capture.cjs --packages --build-dir .local/moon-delivery/run-8wZ5jr/builds/415f1b8030c9 --cocos-root .local/moon-delivery/run-8wZ5jr/.cache/engine-UslZRF/build/web-mobile --edge-cases
```

没有 Cocos 缓存时，省略 `--build-dir` 与 `--cocos-root` 仍可复测自写 HTML 和 `release/MoonHarbor-14-channels.zip` 中的 AppLovin 单 HTML。`--packages` 另测带外置资源的自写包、缺错文件、Adikteev 和 Google ZIP。每次新建 `.local/p0capture/run-*` 保存证据。测试只读发布包和指定测试副本，工作台及正式用户工程不参与测试。

## 本机记录

2026-12-24 在 Windows、Chrome 159.0.8154.59 和 Node 24.20.0 下复测。计划包含 10 组单元测试、13 组本机验收和 2 组截图配对检查。当前 25/25 通过，部分通过、失败、阻塞和未测均为 0。此统计仅限本模块用例。界面还原度不适用，原站后端替代覆盖率未知。

| 组别 | 核对内容 | 结果与证据 |
| --- | --- | --- |
| 单元测试 10 组 | 字节与副本、尺寸与时间、坐标与取消、静态文件范围、浏览器不可用、清单与篡改、非法目录、包内资源副本、包路径与类型、文件数及大小上限 | `test/reference-capture.test.cjs` 通过 10 组。浏览器不可用使用受控替身模拟。 |
| 自写鼠标 HTML | 点击改变背景，拖动中途和结束颜色不同，下载与弹窗受阻，页面无法读取父窗口存储 | `fixture.json` 和 5 帧 PNG |
| 自写触摸 HTML | 只有可信原生触摸事件能改变颜色 | `touch.json` 和 3 帧 PNG |
| 正常、异常资源包各 1 组 | 自写 ZIP 含中文入口和空格路径，CSS、JS、模块相对导入和根路径 JSON 生效，点击后背景色从 `#3762ae` 变为 `#40a759`。缺失脚本、语法错误有警告，读取宿主页、外部 URL、磁盘 URL 三次请求均被拒绝 | `package-relative.json`、`package-broken.json` 和 3 帧 PNG |
| Adikteev、Google 渠道 ZIP 各 1 组 | Adikteev 正常加载包内 `creative.js` 和空的 `style.css`，Google 的外链 `exitapi.js` 被拦截。两包各完成 12 次点击，验证失败、重试、点亮 6 盏灯、胜利及两次下载请求受阻 | `adikteev.json`、`google.json` 和 24 帧 PNG |
| 发布包、清单、web-mobile 各 1 组 | 375 × 667 先点错灯塔失败，再重试并依次点亮 6 盏灯通关，核对每次进度、两次点击下载、两次重试和 12 次指针抬起 | `release.json`、`manifest.json`、`web-mobile.json` 和 36 帧 PNG |
| 异常与边界 4 组 | 静态页面不操作、显示报错且过滤冒充的指针消息，拒读硬链接，中途取消，空白页失败 | `edges.json` 记录取消请求在测试启动后 1200 ms 发出，1366 ms 时采集已退出 |
| 同时间截图配对 2 组 | 发布包分别与清单成品、Cocos 目录进行截图配对，两组各有 12/12 对可用 | `comparison.json`、`comparison-manifest.png` 和 `comparison-web-mobile.png` |

证据目录为 `.local/p0capture/run-SumqQU/`，71 张截图的 SHA-256 与记录一致。AppLovin 单 HTML 与清单成品都收到失败、25%／50%／75% 进度和通关事件。每份成品的两局共观察到 4 次 `playcraftFinish`、2 次 `CTA_CLICKED`，以及各 1 次 `ENDCARD_SHOWN`、`CHALLENGE_RETRY`。核对 `@playcraft/adsdk` 1.0.31 的 `dist/index.js`，SDK 对结束和重试使用单次监听，对下载使用常规监听。原始 web-mobile 只观察到游戏消息和开窗请求，该副本缺少 `assets/logo.webp`，界面和重试仍可操作。测试拦截了外部跳转，未向任何渠道提交数据。

同一个作品在清单成品和 Cocos 目录的本次采样分分别为 98.07、98.15。对比模块提示局部差异。人工核对 6360 ms 的 `release-8.png` 与 `manifest-8.png`，以及 5560 ms 的 `release-7.png` 与 `web-mobile-7.png`，对应帧的进度和目标灯塔一致，小船和水面动画位置略有变化。这两组分数只反映本次采样画面的接近程度。

另在同目录 `ipc.json` 保存了解析进程传输核对记录。对 Google 和 Adikteev ZIP 分别调用 `reference-parser.cjs` 的 `parse(bytes, name, undefined, true)`，将返回的 `bundle` 提交给采集器的内存加载函数，检查入口 HTML、文件名和各资源字节。两份数据都与直接调用 `unpackPackage` 的结果相符。
