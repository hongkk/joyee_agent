# 作品、试玩、埋点与构建记录

## 证据与交互清单

对照使用用户提供的只读材料。资源来源核对见旧目录 `outputs/PlayCraft-file-origins.md`。下表文件位置均指 `work/webjs/` 下原始浏览器包名和 UTF-16 字符偏移。两份 HTML 与脚本采集时间不同，中文文案优先核对 `work/agent-zh.html` 中的 `cloudWorkspace.live` 和 `remix.mainTabs`。这些浏览器包依赖 Turbopack、React 和线上运行时，未在本机工作台加载或执行整包。

| 编号 | 页面、控件与触发动作 | 证据 | 前端状态 | 后端依赖、成功及失败表现 |
| --- | --- | --- | --- | --- |
| W01 | 作品空状态，生成预览 | 7d8d00236c1c32e7 207000–219900，6bb96947e00539f2 36500 | 加载、生成中、待试玩、暂不可用 | 原站 preview.publish 提交会话、轮询元数据、申请预览资源。本地提交构建，成功显示可玩文件，失败提供日志与重试 |
| W02 | 更新预览，保留旧试玩，历史版本与查看最新 | 7d8d00236c1c32e7 211800、222602，99116627f5deab2c 1019757 | 分开记录项目当前版本和正在查看版本，区分旧版及最新源码是否已生效 | 同一项目多会话共享预览。通过任务编号、项目编号与源码摘要识别版本。失败时显示上一次结果及失败原因 |
| W03 | 手机、平板、桌面、自定义、旋转 | 76f1e006548bd11f 57100–68340，5588b84d839160b4 36800 | 默认手机，七档参考尺寸和自定义 100–4096，横竖切换交换宽高，按可用空间等比缩放 | 不需后台。保留分辨率选择和方向。输入无效时标出字段并拒绝应用 |
| W04 | 刷新、放大、新标签、复制、切换预览语言 | 6bb96947e00539f2 38140，76f1e006548bd11f 62500，7d8d00236c1c32e7 198500 | 独立切换当前预览状态 | 线上有发布链接。本地链接仅当前机器可用。语言通过 SDK 的 lng 参数切换，工程中写死的文字不会自动翻译 |
| W05 | 诊断，复制、下载、清空 | 7d8d00236c1c32e7 198900、219950，6bb96947e00539f2 39500 | iframe 来信限定当前窗口、隔离域、类型和序号。同页保留 100 条，显示最近 20 条 | 预览环境注入运行时诊断及存储桥。诊断不写入渠道包。第一方浏览器存储不可用时保留当前页内存 |
| W06 | 埋点，扫描、选择宿主、试玩、检查事件和下载 | 现有 web/studio.js 329–450、scripts/check-events.cjs。原站同名页面待核，作为本地扩展 | 按构建和宿主分开记录，只接受 iframe 发出的 SDK 事件 | 源码扫描、产物 SDK 校验、本地实时事件、真实渠道入库分别列示。本地宿主会拦截安装及外部跳转，无法确认真实入库 |
| W07 | 构建记录，刷新、日志、取消、下载、重试 | 7d8d00236c1c32e7 216665，现有 web/studio.js 566–630 | 读取服务端实际任务状态，展开日志与详情 | 工程内过滤，单项产物下载校验摘要。构建取消、失败和日志不可用明确提示 |

原站 Agent 预览明确启用了 `enableAspectRatioPicker`。同包内另一个分支包含折叠屏、设备名和原版外壳选项，用于另一种预览模式。Agent 场景按其实际调用分支处理。SDK 参数依据现有本地 `@playcraft/adsdk/dist/index.js` 中的 `detectCandidates`。

## 功能对照和证据索引

下表将一次完整操作归为一行。预计完成度按行内已验证的本机目标估计，每行可引用多个相同的浏览器场景，不能把这些估计相加作为测试分母。代码路径中 `P/` 指 `portal/works/`，`S/` 指 `server/`。前端入口为 `portal/works.js`，根面板、对话及任务轮询由 `portal/panels.js` 和 `portal/main.js` 管理。

| 编号 | 原站页面与操作 | 证据来源 | 前端复用或重写 | 后端原有行为 | 本地实现与代码路径 | 测试步骤 | 预期结果 | 实际结果 | 证据 | 预计完成度 | 剩余缺口 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| W01 | Agent → 产物 → 生成可玩预览 | 交互清单 W01，`dist-panel.jpg` | 复用产物 CSS，重写状态处理 | 提交预览构建，发布资源 | `P/collection.js`、`P/preview.js`、`S/pack.cjs` | 在实际 `/agent` 页面点击生成，等待任务结束并刷新 | 显示对应构建，可点击游戏 | 点击前识别到目标 28，点击后剩余 11 步 | [真实入口](evidence/works/studio-report.json)、[点击后](evidence/works/studio-detail.png) | 本机 2/2，高 | 云端发布服务见 B11 |
| W02 | 更新、保留旧预览、查看历史 | 交互清单 W02 | 重写版本选择和异步切换 | 工程与会话关联版本 | `P/player.js`、`P/collection.js`、`S/works.cjs` | 临时工程去掉必需方法，失败后修复，改为 35 和 15，再故意损坏新产物 | 旧画面、下载和版本编号始终一致，修复后再切换 | 失败保留 4/28 与剩余 11 步，修复加载后 4/35 与剩余 14 步 | [版本报告](evidence/works/versions-report.json)、[失败](evidence/works/failed-retained.png)、[损坏](evidence/works/damaged-upgrade.png)、[修复](evidence/works/new-step.png) | 本机 7/7，高 | 前端与构建测试直接改隔离副本，未在此项测模型问答 |
| W03 | 手机、平板、桌面、自定义、旋转、放大 | 交互清单 W03 | 按原尺寸规则重写，机身由 CSS 描绘 | 前端布局 | `P/viewport.js`、`portal/works.css` | 连续切换七档、横竖屏、无效尺寸和 340 像素窄栏 | 设备等比缩放，无效值提示 | 通过七档与四种面板宽度检查，放大或还原保留 iframe | [规则](evidence/works/rules.json)、[浏览器](evidence/works/browser-report.json) | 功能高，机身视觉未知 | 缺原版机身图、已加载状态同尺寸原站截图 |
| W04 | 刷新、复制链接、新标签、语言 | 交互清单 W04 | 按 SDK 语言参数重写 | 原站提供预览地址 | `P/preview.js`、`S/works.cjs` | 复制后新标签打开，调整参数切换英语，回到产物 | 保留工程偏好，显示同一版 | 链接只访问本机，参数与预览语言联动通过 | [浏览器](evidence/works/browser-report.json)、[真实入口](evidence/works/studio-report.json) | 本机高，分享部分 | 外部设备无法用回环地址，语言仅影响工程支持的文案 |
| W05 | 诊断、复制、下载、清空 | 交互清单 W05，`params.jpg` | 按原事件字段和数量限制重写 | 预览插入诊断桥 | `P/frame.js`、`P/events.js`、`S/works.cjs` | 查看帧率与首屏，下载 JSON，再下载原件 | 运行时记录有效，交付包不含诊断 | 已采集加载、绘制和帧率，原件摘要匹配 | [诊断样本](evidence/works/diagnostics.json)、[规则](evidence/works/rules.json) | 本机高 | 未取得原站私有诊断后端 |
| W06 | 本地扩展「埋点检查」 | 交互清单 W06 | 沿用旧工作台事件模型，重写界面 | 原站真实入库接口未知 | `P/tracking.js`、`S/preview.cjs`、`S/engine.cjs` | 切换宿主，点击果冻，完成关卡，点下载和重试 | 分开显示源码、注入、本地消息和入库状态 | AppLovin 与 Mintegral 验到结算，InMobi 验到第一次交互，入库未测 | [运行时报告](evidence/works/events.json)、[三渠道](evidence/works/delivery-report.json) | 四层中三层本机可测，高 | 无渠道后台回执，其他渠道不伪造事件 |
| W07 | 构建记录、日志、取消、下载 | 交互清单 W07 | 复用现有任务 API，重写 UI | 任务阶段与日志 | `P/history.js`、`P/common.js`、`S/index.cjs` | 搜索、打开日志、取消运行中任务、下载后验摘要 | 取消不替换成功版，可定位单项 | 正常和失败路径通过，历史渠道可直接定位 | [版本报告](evidence/works/versions-report.json)、[完整入口](evidence/works/studio-report.json) | 主流程高 | 单项故障注入验证了失败渠道重试参数，未人为制造真实 Devkit 崩溃 |
| W08 | 产物搜索、目录、排序、类型 | `99116627f5deab2c` 偏移 1014189–1026604，`6bb96947e00539f2` 模块 371943 | 复用原样式并重写组合筛选 | 按工作区拉取产物集合 | `P/artifacts.css`、`P/catalog.js`、`P/collection.js`、`S/works.cjs` | 写入隔离 `dist/`，按目录、类型、多词筛选及六种排序 | 只显示符合条件的当前版本 | 真实图片、数字顺序、缓存去重及空状态几何通过 | [产物清单](evidence/works/artifacts-report.json)、[组合规则](evidence/works/rules.json) | 筛选高，跨用户未知 | 本机索引不与云端同步 |
| W09 | 版本、文件详情、来源、下载 | `99116627f5deab2c` 偏移 1019757 与 1390190–1395800，`873ed46f8496399d` 中 `WORKSPACE_PLAYABLE_OUTPUT_PATH` | 复用原样式，重写媒体预览与来源 | 版本元数据和下载地址 | `P/collection.js`、`S/works.cjs`、`portal/params.js` | 预览图片、文本、HTML、WAV、WebM、OBJ，覆盖文本后回看旧版，破坏副本并重试下载 | 隔离播放、旧版可读，错误不另存为成品 | 原始字节、播放器解码、模型画布、范围请求及错误提示通过 | [产物清单](evidence/works/artifacts-report.json)、[旧文件](evidence/works/historical-file.png) | 已测格式高 | HTML 需自包含，外部模型贴图受限。缺少会话编号时不显示来源跳转 |
| W10 | 渠道产物与录屏定位 | `99116627f5deab2c` 产物集合及本机扩展 | 新增渠道目录、版本卡片和录屏路由 | 读取版本、媒体和来源 | `P/catalog.js`、`P/preview.js`、`S/pack.cjs`、`S/playtest.cjs` | 用三渠道生成六包，试玩 1CLICK，下载 ZIP；录制并打开 MP4 | 包和录像均能按编号定位，摘要相同 | 六包和检查报告完整，录像回放及封面可用 | [交叉测试](evidence/works/delivery-report.json)、[渠道卡片](evidence/works/channels.png)、[录像卡片](evidence/works/recording-card.png) | 6/6 交叉用例，高 | 14 渠道全量交付见交付模块，不能用此处三个渠道外推 |

### 原站证据边界

- 原站产物基础样式取自已授权参考 `35fbf8a4069a7a06.css` 的 `workspace-artifacts` 片段。修改了作用域、主题变量和选择器名称，并在 `portal/works.css` 补充本机响应式适配。其余交互在本机用原生模块重写。
- 诊断与宿主的显示方式参考现有工作台，原站没有可确认的同名独立「埋点检查」与「构建记录」本机工具页。二者的界面还原度标为未知。
- 同一次新建预览使用真实编译任务。用户留在产物页时，只有新预览收到 `playcraftInit` 才会替换旧 iframe、版本选择和下载来源。普通单文件 HTML 没有 SDK，按沙箱内加载完成事件切换。用户主动重载页面会重新启动游戏，进度持久化取决于作品是否使用存储接口。

## 分母、实测和限制

### 界面还原

有原站同尺寸截图的目标状态共两项。按原始像素并排比较两项，覆盖 2/2。这只能衡量两张截图，完整作品界面的还原度仍未知。颜色误差用每像素 RGB 三通道差值绝对值的均值，取值范围 0–255。阈值比例统计均值超过 20 的像素，占整个对照区域的比例。背景面积较大，因此同时记录了控件和文案局部的误差。

| 状态 | 尺寸 | 全图平均误差 | 超过 20 的像素 | 关键区域平均误差 | 证据 |
| --- | --- | --- | --- | --- | --- |
| 产物空面板 | 960 × 1202 | 1.237 | 0.665% | 筛选控件 2.491，提示区 5.306 | [原站与本机](evidence/works/compare-empty.png) |
| 参数中的空预览 | 630 × 1202 | 1.813 | 1.235% | 提示区 4.886，诊断栏 5.891 | [原站与本机](evidence/works/compare-empty-preview.png) |

[完整视觉数据](evidence/works/visual-report.json)含裁剪坐标。差异主要来自下拉控件、字体字形、参考图的 JPEG 压缩和原站截图中悬停的标签提示。原站未取得同状态参考的页面仅提供本机证据，包括 [340 像素窄栏](evidence/works/width-340.png)、[录制面板](evidence/works/studio-recording.png)、[构建记录](evidence/works/history.png)。设备菜单里的数值是预览参考尺寸，预览区域按可用空间缩放，不能作为原生设备分辨率或 WebView 行为的证明。

为便于后续回归，本机脚本设定了宽松的警戒线。全图平均误差达到 5、超过 20 的像素达到 4%，或任一局部平均误差达到 15 都会使测试失败。这些是项目回归阈值，不能作为原站验收标准。

### 功能实测

计划覆盖 45 个用例组，含本机五组脚本的 42 项、外部服务三项。计数按每份报告的 `checks` 数组逐项统计，多条断言共用一个预期结果时只算一项。三项外部依赖即下表 B11、B12、B13 的跨机访问、跨用户同步和渠道后台回执。局部布局对照独立统计，不重复计入功能分母。

| 本机脚本 | 计划 | 通过 | 关键场景 |
| --- | ---: | ---: | --- |
| [test-works.cjs](../scripts/test-works.cjs) | 11 | 11 | 新工程、Cocos、设备、分享、语言、诊断、双宿主结算、历史和窄屏 |
| [test-works-versions.cjs](../scripts/test-works-versions.cjs) | 7 | 7 | 真实构建失败、旧进度、摘要不符、修复后读屏、历史、取消和工程隔离 |
| [test-works-artifacts.cjs](../scripts/test-works-artifacts.cjs) | 11 | 11 | 空面板、索引与覆盖、图片和多媒体、模型、HTML 存档、分段读取与拒绝异常下载 |
| [test-works-delivery.cjs](../scripts/test-works-delivery.cjs) | 7 | 7 | 六个包、InMobi 点击、ZIP、实际 MP4、封面和单项失败后的重试定位 |
| [test-works-studio.cjs](../scripts/test-works-studio.cjs) | 6 | 6 | 整个 `/agent`，从首屏开始操作、读屏、录制面板、菜单、日志和跨标签语言 |

**实测通过率 42/45，约 93.3%。** 另有部分通过 0 项、失败 0 项、阻塞 3 项、未测 0 项。仅对本表定义的测试项负责。浏览器的单项故障测试会在读取真实导出包时临时破坏一份隔离副本，通过 `collectOutputs` 生成部分失败结果，恢复原字节后把结果交给历史组件，验证筛选和重试参数。这项覆盖组件边界，没有模拟 Devkit 自身崩溃。其他用例均通过本机服务读取真实任务数据。模型连续修改、恢复检查点、参数校验和 14 渠道完整发布各由其他模块独立验收。

### 后端替代

按用户可观察的后端职责分 13 项。原站私有接口和内部调用数量未知，本表不据此推算架构相同程度。

| 编号 | 职责 | 本机路径、验证和边界 | 覆盖 |
| --- | --- | --- | --- |
| B01 | 生成游戏预览 | `server/pack.cjs` 真实 Cocos 编译、合并、Devkit 输出 | 已测 |
| B02 | 构建进度、失败、取消、日志 | `server/index.cjs` 任务接口，实际取消且保留成功版本 | 已测 |
| B03 | 版本、来源和过期判断 | 项目与任务编号、源码摘要、构建时间，优先跟随最后成功版本 | 已测 |
| B04 | 原件下载和归属验证 | `server/works.cjs` 核验游戏、渠道、项目与 SHA-256，错误版本返回 404 或 409 | 已测 |
| B05 | 运行中作品 | `server/preview.cjs` 与 `server/works.cjs` 解析 HTML、ZIP，隔离 iframe 仅开放脚本 | 已测 |
| B06 | 预览诊断与存储 | `portal/works/frame.js` 只注入预览，记录导航、首屏、帧率和异常。浏览器存储按工程、版本和渠道隔离 | 已测 |
| B07 | 产物发现、历史和媒体读取 | `server/works.cjs` 只读扫描、版本去重归档，支持音视频字节范围 | 已测 |
| B08 | 埋点及宿主回调 | 当前源码检测、打包时检查、实际 SDK 消息和本地安装拦截分别保留 | 已测 |
| B09 | 读取导出渠道及批量包 | 三渠道、两个版本、六包逐一验哈希，附 `checks.json` | 已测 |
| B10 | 试玩录像和报告 | `server/playtest.cjs` 真浏览器执行计划，录制 MP4、生成封面并在产物中回放 | 已测 |
| B11 | 可从其他设备访问的发布地址 | 现有服务只绑定本机，复制链接供本机浏览器打开。需获准接入托管及访问控制后用第二设备复测 | 部分替代，跨机阻塞 |
| B12 | 云端文件版本与跨用户协作 | 本机保存独立版本，没有原站私有同步服务。接入已授权的存储与协作服务后，用两个账号验证版本和访问范围 | 跨用户阻塞 |
| B13 | 广告平台入库确认 | 本机宿主拦截外跳，没有渠道平台的事件入库回执。需测试广告位及受权报表，按渠道重放并逐事件对单 | 平台阻塞 |

**后端替代覆盖率 10/13，约 76.9%。** 仅将本机可独立提供且实测的职责计为完整，另有 1 项部分替代、2 项外部职责未覆盖。现有证据对本机行为的置信度高，对原站服务内部的还原程度未知。

## 本机复测

在工程根目录通过 Node.js 执行以下脚本。依赖按根目录安装说明准备，需本机 Cocos、可启动 Chromium 内核的浏览器和 FFmpeg。首次构建会写入 Cocos 自身的引擎缓存。产物测试还需要文件系统支持在同一工程创建硬链接样本。命令默认在 `.local/works/test-*` 建立独立工程、随机回环端口，手动改动或损坏文件仅限这些副本。

```powershell
node scripts/test-works.cjs
node scripts/test-works-versions.cjs
node scripts/test-works-artifacts.cjs
node scripts/test-works-delivery.cjs
node scripts/test-works-studio.cjs
node scripts/test-works-visual.cjs
```

- 前四套用例通过 `scripts/test-works-fixture.cjs` 提供面板容器和事件总线，沿用本机 `/agent` 响应的内容安全策略（CSP）。完整界面用例直接进入 `/agent`。页面状态由 Playwright 定位器或 Node 端轮询 `page.evaluate` 检查，无需启用 `unsafe-eval`。五套功能测试均禁用模型进程，避免发起模型调用或访问账号。真实游戏目标和剩余步数由 `scripts/qa-jelly.cjs` 根据画面识别，数据保存在对应报告的 `readings`。
- 脚本默认把最新的测试输出放在 `.local/works/`，脱敏副本见 [证据目录](evidence/works/)。需要保留多次结果时，在运行前执行 `$env:PLAYCRAFT_WORKS_RUN = 'check-01'`，本轮工程、截图和报告将写入 `.local/works/check-01/`。视觉脚本需在同一轮产物脚本运行后执行，并具备原始参考 `.local/reference/dist-panel.jpg`、`.local/reference/params.jpg`。缺少原图时会明确标记无法复测，已保存的并排图仍可直接复核。
- 真实工程的 `dist/` 仅作为发现来源，首次看到的新内容按摘要保存在 `PLAYCRAFT_HOME/.works/<项目编号>`。每次扫描上限为 4096 个文件和目录，单文件 100 MiB，总计 512 MiB。跳过隐藏、链接、受限和超大文件。该归档不会自动清理，备份和迁移时需连同工程与构建目录保存。界面中的 `dist/preview/`、`dist/delivery/` 和 `dist/recordings/` 是任务及录像的逻辑归类，实际文件来自已校验的构建与录像目录。
