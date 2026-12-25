# Cocos 交付与批量导出

本版在 Windows 本机打包，沿用已安装的 Cocos CLI、随工程固定版本的 PlayCraft Devkit 1.0.36、Ads SDK 1.0.31 和 Ads Tracking 1.2.2。原站服务端源码、广告渠道账号和投放回执均未取得。下表的规则来自用户提供的网页历史副本，不能代替渠道当前审核要求。

## 用户入口

1. 工程的作品区打开「批量导出」。默认 14 个渠道和 8 个版本，合计 112 件。只需完整版时，点「跳转条件」下方的「清空」，再点一次 `redirect` 取消勾选，保留锁定的 `full`。
2. 按需切换渠道，点「开始导出」。可修改名称、版本、商店链接、图片质量、WebP 转换和代码压缩。未配置商店时允许用示例链接做本机试玩，校验报告会提示风险。取消「记住这些商店链接」后，本次构建仍使用填写的链接，工程默认地址保持原样。
3. 在「交付」按渠道筛选，展开批次，切换渠道和条件版本，查看进度、日志、校验、试玩与埋点。单件直接下载，批量按版本分目录下载。失败项可重新导出，修复按钮只把说明填入对话框，仍需自己发送。
4. 「我的 Playables」的新建导出可直接打开普通构建弹窗，默认沿用工程配置。新工程普通导出和经典版仍预选原六个渠道。

## 证据和交互对照

原始资料位于用户提供的旧站目录 `work`。仅提取前端静态数据、中文版文案与可验证的状态规则，没有运行带线上鉴权、遥测或发布逻辑的完整脚本。

|编号|原站页面与操作|证据来源|前端复用或重写|原服务端可观察行为|本地实现与代码路径|测试步骤|预期结果|实际结果|证据|预计完成度与置信度|剩余缺口|
|---|---|---|---|---|---|---|---|---|---|---|---|
|D01|批量导出，增删条件、选择渠道|`76f1e006548bd11f.js` 的 197881、`c68e76f45019cbdd.js` 的 15258|沿用默认值、整数范围、去重排序、锁定 full、独立展开和原文案，改写 DOM|团队返回批量权限和默认条件|`portal/delivery/form.js`、`server/delivery-channels.cjs`|打开后清空再全选，添加重复和越界值|8×14，重复忽略，空渠道不能提交|符合，默认生成 112 件|[原图](evidence/delivery/batch-reference.jpg) · [本地](evidence/delivery/batch.png) · [窄屏](evidence/delivery/batch-mobile.png)|本地规则完整，高|本地始终可用，不模拟远端团队授权|
|D02|构建弹窗、平台规格、格式自动选择|`76f1e006548bd11f.js` 的 332647、880694、389715，`873ed46f8496399d.js` 的 channelDeliveryFormat|直接复用 14 组静态规格、标签、Cocos 格式和特殊限制，DOM 重写|引擎识别、规格与商店参数|`server/delivery-specs.cjs`、`server/project.cjs`、`portal/delivery/zh.js`|依次对照 Devkit 的渠道计划，选 Adikteev|4 HTML、10 ZIP、正确入口|14/14 一致|[规格](evidence/delivery/spec-adikteev.png) · [弹窗](evidence/delivery/confirm.png)|渠道映射完整，高。弹窗布局中等|没有同状态的原站确认弹窗图。仅实现本项目的 Cocos 分支|
|D03|商店参数、图片与代码优化|`c68e76f45019cbdd.js` 的 CreateBuildDialog|复用 40–95、默认 75 和优化选项，增加本地示例链接开关|提交优化参数及构建请求|`server/delivery-optimize.cjs`、`server/pack.cjs`|输入非法链接，调整质量，测试 PNG、WebP，检查源文件哈希|拒绝错误参数，仅替换可减小体积的文件|PNG 转换和尺寸断言通过，14 个优化包可操作|[测试](../test/delivery.test.cjs) · [汇总](evidence/delivery/results.json)|本地实现较完整，中|与云端算法、默认压缩器二进制一致性未知|
|D04|包体检查、素材盘点|同上，builds.sizeEstimate|重写历史参考和源媒体大小表|原页提交估算并能阻止超限构建|`server/delivery.cjs` 的 plan 和 sourceSizes|开启检查，切换渠道，查看同源标记|显示历史包体和素材，缺失值不冒充估算|符合，导出后按实测大小校验|[确认页](evidence/delivery/confirm.png)|部分替代，中|无原站估算模型。首次导出缺少历史时显示待导出，未实现云端预阻断|
|D05|构建任务、进度、日志、取消与重试|`99116627f5deab2c.js` 的 g3、g9、xp|沿用状态名称、筛选与重试语义|队列、服务端构建、日志、结果与错误|`server/jobs.cjs`、`server/engine.cjs`、`server/pack.cjs`|提交、验证源码快照、取消，模拟部分渠道失败|保留已成功的产物，失败清单可重试|真实提交、读取、取消、配置恢复通过。部分失败用受控异常单测|[交付](evidence/delivery/records.png)|本地队列高，原站调度未知|批次共享一个串行任务。失败重试按渠道重新生成。没有团队并发配额或远程 Git 推送|
|D06|交付空态、记录、日志、校验与 Agent 修复|`99116627f5deab2c.js` 的 runtime-delivery、`work/agent-zh.html`|直接复用中文标签，按原站已绑定项目结构重写，批次内用选择器切版本|读取交付详情、日志、复检和修复草稿|`portal/delivery.js`、`server/delivery-checks.cjs`|筛选历史，复检，查看日志，发送修复草稿事件|显示失败、警告、手工、外部审核分类|通过，草稿事件包含规则代码|[原图](evidence/delivery/delivery-reference.jpg) · [本地](evidence/delivery/delivery.png) · [浅色](evidence/delivery/records-light.png)|空态高，非空记录中|原站完整校验器和有数据时截图未取得。没有实际投放结论|
|D07|单件和批次下载|`99116627f5deab2c.js` 的 hierarchicalBatchDownload|复用按版本分组与下载语义|远端存储、层级归档|`server/delivery.cjs` 的 downloadBatch、`server/pack.cjs` 的 getFile|浏览器点击下载存档、单个 ZIP 和校验报告|归档含每件原文件和 checks.json，摘要一致|112 件原批次和 6 件网页新批次均逐件验证|[浏览器验收](../scripts/verify-delivery-ui.cjs)|本机下载完整，高|不发布公网链接，流式 ZIP32 单下载上限小于 4 GiB|
|D08|试玩、条件跳转与埋点|`agent-zh.html` 的 conditionHints，`outputs/PlayCraft-Devkit/channel-matrix.txt`，本机 SDK|复用条件语义，重写本地 SDK 事件接入和计数|原站运行验收与渠道后端未取得|`server/delivery-variants.cjs`、`server/preview.cjs`|运行原始字节、点击并读画面像素，隔离预览中验证点击、松开、结算与 30 秒条件|真实引擎响应，预览商店动作被本机捕获|详细见下|[游戏](evidence/delivery/jelly-raw.png) · [逐件](evidence/delivery/results.json)|本机行为高，平台未知|渠道外部入库未测，不能据此判定可投放|

## 渠道与边界

|渠道|产物|SDK 网络与协议|核对项|
|---|---|---|---|
|AppLovin、Unity Ads、ironSource|HTML|同名网络，mraid|单文件，首击或自动跳转限制|
|Moloco|HTML|facebook，none|Devkit 使用 Facebook SDK 分支，需在 Moloco 容器单独验证|
|Google、Facebook、Mintegral|ZIP|同名网络，none|根目录 `index.html`，Google 检查 ad.size 或 ad.orientation 与文件数|
|TikTok、Snapchat、BIGO|ZIP|tiktok、snapchat、bigoads，none|根目录 `index.html` 及 `config.json`，检查各自方向参数|
|Liftoff、InMobi、Remerge|ZIP|同名网络，mraid|根目录 `index.html`，按规则核对文件和包体|
|Adikteev|ZIP|adikteev，mraid|核对 `index.html`、`creative.js`、`style.css`。未压缩时用本地适配在外置脚本中保留 Cocos DOM 和导入映射|

- 普通版和 FULL 均由本机 Devkit 生成。非 FULL 版本使用本地注入脚本，监听真实 SDK 生命周期与画布指针，不在构建机访问商店。30S 使用游戏可交互后的真实时钟，实际作品如何处理暂停时间仍需按项目确认。触摸手势、多指和特定广告容器需要额外真机测试。
- 采用 5 MiB 作为本地比较单位。Google、ironSource、InMobi 允许等于上限，Snapchat 按 ZIP 展开后计量。Snapchat、Liftoff、Remerge 的限制标为软限制或推测值。错误、建议、人工检查和外部审核分开列出。校验失败文件仍可供排查。
- 自动跳转遵守当前本机 SDK 保护。AppLovin、ironSource、Unity、Mintegral 与明示禁止自动跳转的 Adikteev，REDIRECT 保留手动 CTA。AppLovin 和 Unity 的 1CLICK 在首次按下时受保护，第二次点击才拦截到安装请求。不同渠道对非 CTA 点击的允许范围可能变化，条件版不能直接当成投放合规证明。
- 精简 JavaScript 只处理业务入口脚本，不改引擎和变量名。图片优化只在导出副本处理静态 PNG、JPEG、WebP，图片变大、动画、多页或不兼容时保留原件。本机使用 Cocos CLI 随附 Sharp 及 Devkit 依赖的 Terser、Clean CSS，未安装的可选能力不显示为可用。测试中的图片转换使用独立 80×80 PNG，演示棋盘本身没有可转换的外置图片。

## 验收口径与结果

**界面还原度。** 计划对照四种状态，分别为批量配置、交付空态、确认弹窗和已有记录。已获同状态原图 2/4，另外两种保留本地截图并标为待视觉核验。对有原图的两个页面，取参考图 x=8、y=52 开始的 960×1202 内容区，与独立加载本地样式和组件的同尺寸中文截图按 RGB 三通道逐像素比较。以三通道平均差不超过 32 为单像素判据。

|页面|平均绝对差，0–255|判据内像素占比|主要差异|
|---|---:|---:|---|
|交付空态|1.655|99.389%|字形抗锯齿、下拉箭头、背景和原图 JPEG 压缩|
|批量导出|3.661|97.353%|本机按钮在可导出时可用，原图在未就绪状态禁用。提示语按本地快照时机改写，出杆提示选择 shot 后显示|

这些比例只描述这两个状态的像素差异。独立测试采用相同面板尺寸、模拟外层背景和真实组件样式，空白区域占比较高。完整交付流程的像素一致率未知。另有生产标签页切换和同页打开构建弹窗的交互检查。

**本地功能与外部验证。** 以下按每个批次中执行的浏览器用例、网页流程和单测计数。不同构建选项与批次可重复覆盖同一渠道及版本。仅按「渠道、跳转条件」去重后共 142 组。额外交叉检查和失败项复测不重复计入分母。

|计划项|计划|通过|部分|失败|阻塞|未测|
|---|---:|---:|---:|---:|---:|---:|
|交付模块单测，含版本、校验、局部失败和图片转换|9|9|0|0|0|0|
|四套输出各 14 件，直接加载每个 HTML 或 ZIP 的实际入口和资源|56|56|0|0|0|0|
|原站批量默认 14 渠道 × 8 版本，逐个真实操作及跳转条件验证|112|112|0|0|0|0|
|额外 14 渠道 × 6 版本，包含长按后松开、计时和 SDK 保护|84|84|0|0|0|0|
|网页选择并下载、解压、切换、重试入口、取消及恢复配置的端到端流程|1|1|0|0|0|0|
|从该网页新提交的 2 渠道 × 3 版本，隔离预览逐个操作|6|6|0|0|0|0|
|真实广告渠道入库及平台验收|14|0|0|0|14|0|
|合计|282|268|0|0|14|0|

本地计划 268/268 通过，包含 258 个产物运行用例、1 个网页流程和 9 个单测。计入 14 项实际广告渠道验证后共 282 项，已通过 268 项，占 95.0%。默认条件集中，14 个 FULL 版本以画面变化为通过判据，91 个条件版本触发安装拦截，另 2 个验证首击保护和后续点击，5 个验证禁用自动跳转。旧 Studio 11 项回归另外通过，不重复计数。

**先前问题与复测。** [首轮记录](evidence/delivery/previous-bridge.json)中，默认条件集通过 105/112。原有测试进程未加载新的 Snapchat 预览宿主回调，7 个条件版本未截获安装消息。修复后以相同字节复测 TikTok、BIGO、Snapchat 共 24/24。随后在[月港点灯原包验收](moon-delivery.md)发现模板的默认加载图片可能不存在。打包层仅对缺少素材的默认引用置空。本轮重建所有上述批次，额外条件组由 3 扩至 14 渠道，未再检测到缺失的默认图片请求。

**同批原件交叉检查。** 将同一批 112 件逐个按文件摘要配对，去掉预览桥，直接加载产物内的字节并点击，112/112 通过。100 件观察到棋盘变化，12 件观察到 SDK 接收安装请求。其中浏览器明确报告阻止 11 次弹窗。所有外部请求均被测试环境隔离，真实商店没有被打开。此项只验证首击，不重复计入上表，也不代表完整验证了原件中所有跳转时机。

**本地后端替代覆盖率。** 按十二类可观察职责等权划分。九类已有本地实现，分别为参数校验、源码快照和缓存、渠道打包、版本展开和条件注入、资源优化、静态校验和报告、任务日志和取消、内容预览、普通与批量下载。包体预估部分替代。团队鉴权与远端同步、平台正式审核和入库两类外部服务未接通。完整本地替代 9/12，即 75%，部分 1/12，外部阻塞 2/12。分母用于跟踪可见能力，不推断原服务端的内部实现比例。

|埋点层级|已核实结论|
|---|---|
|源码扫描|示例工程 12 个脚本，Devkit 要求的 6 个调用均找到，缺失调用会阻止编译|
|成品注入|112 件均检查真实文件摘要、SDK 和 Ads Tracking 模块、网络、协议及画布，未把压缩包装层的占位文本作为运行证据|
|本地运行时|首屏和首次有效操作时，AppLovin 收到 LOADING、LOADED、DISPLAYED、CHALLENGE_STARTED，InMobi 收到 Ad_Load_Start、Ad_Viewable、First_Engagement，Mintegral 收到 action1、action2。其他 11 个渠道在此步骤未观察到 trackingEvent|
|真实渠道入库|14 个渠道均未提交。需授权测试广告位、合法商店应用信息、目标 SDK 或验证工具、可查询事件回执的后台。接通后按产物摘要与测试时段核对初始化、开始、成功、结束、安装及去重|

## 复测

从项目根目录使用 PowerShell。脚本只在 `.local/delivery` 建立新的测试目录。以下构建脚本默认新建独立 Cocos 工程并完整编译一次。已有匹配缓存时可以把第一条构建命令换成 `node scripts/verify-delivery-build.cjs --cached=browser-XXXXXX`，其余参数使用命令输出中的真实目录名。缓存不匹配时停止测试，避免误触发多轮完整编译。

```powershell
node --test --test-isolation=none test/delivery.test.cjs test/studio.test.cjs
node scripts/verify-delivery-build.cjs
node scripts/verify-delivery-browser.cjs run-COMPRESSED
node scripts/verify-delivery-build.cjs --cached=delivery/run-COMPRESSED --plain
node scripts/verify-delivery-browser.cjs run-PLAIN
node scripts/verify-delivery-build.cjs --cached=delivery/run-COMPRESSED --obfuscate
node scripts/verify-delivery-browser.cjs run-OBFUSCATED
node scripts/verify-delivery-build.cjs --cached=delivery/run-COMPRESSED --optimize
node scripts/verify-delivery-browser.cjs run-OPTIMIZED
node scripts/verify-delivery-build.cjs --cached=delivery/run-COMPRESSED --variants
node scripts/verify-delivery-browser.cjs run-MIXED --preview --workers=2
node scripts/verify-delivery-build.cjs --cached=delivery/run-COMPRESSED --batch
node scripts/verify-delivery-browser.cjs run-BATCH --preview --workers=3
node scripts/verify-delivery-browser.cjs run-BATCH --raw-variants --workers=2
node scripts/verify-delivery-ui.cjs run-BATCH
node scripts/verify-delivery-browser.cjs ui-UI --preview --workers=2
node scripts/verify-delivery-evidence.cjs compressed=run-COMPRESSED plain=run-PLAIN obfuscated=run-OBFUSCATED optimized=run-OPTIMIZED mixed=run-MIXED batch=run-BATCH ui=ui-UI
```

脚本总览见 [构建](../scripts/verify-delivery-build.cjs)、[原件与隔离预览](../scripts/verify-delivery-browser.cjs)、[网页操作](../scripts/verify-delivery-ui.cjs)、[结果核对](../scripts/verify-delivery-evidence.cjs)。浏览器脚本需要本机 Chrome 或 Edge，外部请求均被拦截。原始字节通过内存路由逐文件交给浏览器，远端广告 SDK 入口仅返回空脚本。预览测试保留真实 Cocos 与 SDK，使用隔离 iframe 的本地宿主替代商店。每个 30S 用例等待真实 30 秒。最后一条命令会更新 `docs/evidence/delivery`，仅保留经过核对的结果、短摘要和固定测试界面，完整日志和测试工程保留在独立目录。

本轮复用既有示例缓存的隔离副本，构建前后验证源文件摘要和编译输出摘要。当前模块的回归未单独重复 Cocos CLI 首次完整编译。评级只覆盖已观察到的这些版本和环境。
