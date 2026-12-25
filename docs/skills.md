# 技能与工具

## 从聊天开始

首次进入项目，可以在空会话点击 **Skills 技能**，也可以在输入框输入 `/`。点击聊天输入框的「添加上下文」，再从「查看已选上下文 → Skills 技能 → 管理项目技能」打开作品区的标签页。直接访问当前工程的 `/agent?workspace=<工程 ID>&view=skills` 也会打开同一面板。点击技能名可以阅读本机正文、检查工程、下载报告或将版本固定到待发送的消息。选择技能和引用附件都不会自动发消息。

**项目设置 → 工具配置 → 管理技能** 会关闭设置，打开独立的技能管理弹窗。两处共享项目启停状态。弹窗的首屏卡片参照原站可见文字，悬停说明及详情页标出了本机范围。列表中的 `.agents/skills/` 对应本机 `skills/`，真实读取以项目版本锁为准。选入对话或打开编辑器会收起弹窗。按 Esc 先关闭最上层的详情，切换项目则关闭旧项目的全部技能窗口。

建议第一次打开「多语言适配」，点击工程检查。对照检查报告，打开语言表 `src/theme/i18n.runtime.json5`。如需由模型核对，在只读模式里加入该技能并发送下面这句。

> 请依次调用 read_skill 和 inspect_skill，id 均为 playable-multi-language。列出技能版本、德语有译文的键数、总键数和一个缺失键。只读，不改文件。

在未改动的果冻示例里，实测结果是本机技能 `1.0.0`，德语覆盖 2/6，缺失键之一是 `loading_title`。这三个值来自当次工程，只读前后源码摘要相同。[真实 CLI 核对记录](evidence/skills/codex-check.json) 包含工具顺序、工具回执、前后摘要和一次实际回答。该次白名单只留 `read_skill` 和 `inspect_skill`，临时工程与用户项目隔离。

[桌面列表](evidence/skills/portal-skills.png) · [技能详情](evidence/skills/portal-detail.png) · [窄屏选择](evidence/skills/portal-mobile.png) · [工具配置](evidence/skills/portal-tools.png) · [语言检查](evidence/skills/skills-i18n.png) · [逐帧比对](evidence/skills/skills-compare.png)

## 来源与边界

原始参考目录为用户提供的旧资料 `https-playcraft-aix-intlgame-com-agent`。A 至 F 使用旧文件的相对路径。偏移按 JavaScript 的 UTF-16 代码单元计，方便在只有一行的压缩包中定位。旧资料只用于读取和对照。

|代号|原始依据|可以确认的内容|
|---|---|---|
|A|`work/web-skills.cjs`，SHA-256 前缀 `e658fa8a1f89`，第 3–18 行|旧版分析脚本整理的 16 个标识、来源、版本标签、摘要与短指纹。可用于功能清单。此处没有服务端代码或原始技能正文。|
|B|`work/webjs/99116627f5deab2c.js`，约 1036200–1045100、1560215、1597056|启用数、检索、同步、导入、开关、锁复制、选择时的 entryKey 和 lockHash。|
|C|`work/webjs/94e6537855ebbcf9.js`，约 23882–25624、33380–35615|列表风格及阅读器。`portal/skills/ui.js` 沿用识别文件头与 name、description 的纯前端规则。|
|D|`work/webjs/873ed46f8496399d.js`，约 446000–450000，`work/web-operations.json` 的 skills.update|版本声明、锁摘要、更新操作的项目影响。内部存储协议与服务端执行逻辑未知。|
|E|`work/agent-zh.html`，约 55300–57000、413160、414535、426900–428200、402930–404200|对话附加上限、设置、工具配置、锁定技能、发布等文案。|
|F|`outputs/PlayCraft-evidence.json` 的 W3/W4|已有会话曾读取制作流程、渲染密度、保护模板和试玩录像相关技能。没有所有工具调用的完整定义。|
|G|[实测原站技能弹窗](evidence/skills/skills-panel.jpg)，以及 B 中约 1423151 的弹窗结构|最外层的高度上限为视口的 85%。可核对 514 × 1079 截图中的中文标题、导入按钮、技能列表和开关。|

前 7 项来自工程技能摘要。随后 9 项带 `remix/<id>@版本` 的历史标签。另列 4 项可选扩展，仅按已见名称设计本机工作流，版本 `1.0.0` 为本机标记。表中所有正文都由本项目独立编写，详细的触发条件、输入、顺序、异常与输出要求见 `skills/<id>/SKILL.md`。历史 12 位摘要仅供比对，实际锁定和校验使用本机内容生成的完整 SHA-256。公共 UI 采用原有已知的结构、文案及阅读规则。原站管理弹窗的首屏可以核对，滚动后全部文案、私有编排、实机质量和云服务成功率仍未知。

## 运行约定

- `skills/catalog.json` 记录本机展示、关键词和动作。`server/skills.cjs` 负责 `buildContext(project, skillIds, prompt)`、推荐、工具白名单和请求入口。`server/skills-store.cjs` 负责锁、上下文修订与回滚。`server/skills-inspect.cjs` 根据项目允许读取的文件、当前构建、实测记录和媒体任务进行检查。`server/skills-measure.cjs` 调用相同版本的 Cocos 预览与无头浏览器。`portal/skills.js`、`portal/skills.css` 和 `portal/skills/` 提供选择、管理、报告、工具设置与视频处理页面。
- 用户显式选择的技能优先，消息最多 8 个。没有选择时，开启自动推荐的项目可按标识、标题和关键词匹配最多 2 个已启用的本机内置技能。新导入的自定义文字不会被自动匹配。先解析依赖，再去重加载，合计不超过 16 项、30000 字符。不存在、停用、循环或修订过期均拒绝。启用状态无权改变当前回合的操作权限。
- 用户在技能详情点击「添加到对话」后，草稿携带技能标识和修订。服务端生成的 `prepared` 日志只表示准备了上下文。`read`、`inspect`、`measure` 分别记录实际读取、检查与测量。最近 200 条事件存放在 `PLAYCRAFT_HOME/skills/<项目 ID>/events.json`。检查结果分为完成、待核验、阻塞，下载的报告含源码摘要。没有构建、过期构建、空任务记录都会单独提示。
- 配置与锁快照位于 `PLAYCRAFT_HOME/skills/<项目 ID>/state.json`。声明版本 1，本机锁格式 4。登记自定义技能后，正文位于项目的 `SKILL/skills/<id>/SKILL.md`。外部编辑后须显式同步，旧修订不会自动变化。页面上可以查看和恢复历史版本。保留最近 64 个不同的自定义修订，写回时验证文件摘要，遇到磁盘变化时要求重读。删除登记保留源文件，恢复缺失正文只允许在文件确实缺失时执行。备份或迁移时保留项目与同标识的配置目录，也可以在详情下载 ZIP 再逐项目导入。
- 自定义技能支持 Markdown、ZIP 和 TGZ。可以只写正文，或使用 `---` 包围的单行字段头，支持 `name`、`title`、`description`、`keywords`、`dependencies`，列表以逗号分隔。一个项目最多 128 个技能。`server/skills-package.cjs` 限制压缩包为 1 MiB，正文和参考文本合计 32 KiB，参考文本位于 `references/`、`docs/` 或 `examples/`。导入前检查文件类型、路径、重复条目和可选清单摘要，脚本不会执行。
- 管理面板里的工具配置支持图形开关和 JSON 两种方式。可启停项来自 `server/agent-tools.cjs` 实际注册的本机工具。JSON 仅接受 `tools` 和 `autoRecommend`，不接收网页自定义地址、启动命令、凭据或环境变量。工具停用后再读会重新核对权限，在执行任务期间禁止改配置。未开放任意 HTTP 或 stdio MCP 服务。
- `GET /api/projects/<id>/skills/` 下提供 `list`、`tools`、`detail`、`source`、`history`、`versions`、`verify`、`lock`、`download`、`bundle`。同一前缀的 POST 包括 `recommend`、`inspect`、`package`、`validate`、`update`、`measure`。更新须带页面上次读到的声明与锁摘要，配置变更还需设置摘要。旧写入、任务冲突和过期修订会被拒绝，重新载入后再操作。

当前工具清单以网页实时读取为准。验收时有 11 个读取或检查工具 `get_project`、`list_files`、`read_file`、`search_files`、`build_log`、`read_preview`、`list_versions`、`get_tracking`、`read_skill`、`inspect_skill`、`list_skills`。另有 2 个仅在可写回合提供的候选生成工具 `prepare_image`、`prepare_audio`。生成候选时未写工程。候选随补丁提交后再核对文件大小、SHA-256 和素材收据。真实登录的只读验收单独限为两项技能工具。

## 实测清单与计算方法

先按本模块的独立范围列出分母。原站 41 个操作、16 项默认技能和 14 个渠道各自有不同的统计范围。这里的附加技能、浏览器测试与同名工具不会增加默认技能的数量。

|组别|计划数|关键检查|运行方式|证据|
|---|---:|---|---|---|
|U|21|项目隔离、依赖传递、历史锁、包校验、所有默认技能在真实工程的检查、只读禁写与候选提交、包体限制与过期标记|`node --test --test-isolation=none test/skills.test.cjs`|[逐项结果](evidence/skills/unit-tests.txt)|
|B1|15|真实 HTTP 与 ES 模块下的管理、导入、回滚、窄屏、抽帧、偏移与异常用例，使用独立页面挂载点|`node skills/verify-ui.cjs`|[步骤与错误](evidence/skills/browser-results.json)|
|B2|5|弹窗尺寸、启停与标签页同步、子窗口选择、窄屏和项目切换时的清理|`node skills/verify-ui.cjs --manager`|[步骤与位置](evidence/skills/skills-manager.json) · [窄屏](evidence/skills/skills-manager-mobile.png)|
|P|9|完整网页中的聊天、项目设置调出技能管理、工具权限、推荐、素材工作室、真实编辑器、桌面与 390 像素宽移动端|`node skills/verify-portal.cjs`|[完整页面步骤](evidence/skills/portal-results.json) · [完整网页](evidence/skills/portal-manager-full.png)|
|W|20|从 16 个默认技能与 4 个选装技能逐一进入主动作。断言覆盖面见下表，部分只验证传参及目的视图|`node skills/verify-workflows.cjs`|[动作与真实结果](evidence/skills/workflows.json) · [引用附件](evidence/skills/skills-reference.png)|
|M|8|独立真实编译，4 组 DPR 预置及 4 组屏幕预置，读取实际画布与内框尺寸|`node skills/verify-playtest.cjs`|[8 份测量摘要](evidence/skills/measurements.json)|
|C1|1|隔离项目的单次真实本机登录 CLI 问答，先读技能再执行检查，回查源码摘要|`node skills/verify-codex.cjs` 会向模型发起一次新请求并消耗账号用量，常规测试不执行|[工具调用和回答](evidence/skills/codex-check.json)|

- **功能实测通过率**。共计划 79 项，其中 U 21/21、B1 15/15、B2 5/5、P 9/9、W 20/20、M 8/8、C1 1/1。总计通过 79/79，部分通过 0、失败 0、阻塞 0、未测 0。以上是本地已定义断言的通过率，不推算原站的未公开行为。W 中预览和实际录像都有文件证据，渠道正式交付、广告数据入库和完整通关要单独验收。
- **界面还原度**。对照 B、C、E、G 的 10 组可辨操作，分别为状态计数、搜索、导入、开关、详情阅读、版本复制、同步、聊天选取、发布与更新、工具配置。前 8 组有对应本机操作，后 2 组保留入口，本机版仅有个人版本和受信工具设置。操作层面完整 8/10，部分 2/10，置信度中。
- **弹窗视觉核对**。取 [原站 JPG](evidence/skills/skills-panel.jpg) 与 [本机 PNG](evidence/skills/portal-manager.png) 的首屏，同为 514 × 1079 像素，均悬停在刷新按钮。对整个弹窗的 554606 个像素逐点计算 RGB 三通道平均绝对差，全图均值为 4.32/255。按单像素平均差不超过 20 计，538061/554606 个像素符合，约 97.02%。[对照数据与文件指纹](evidence/skills/manager-comparison.json) 由 `skills/manager-check.cjs` 生成，无缩放、遮罩或平移。压缩噪声、个别文字、基线与滚动条仍有差异。该结果仅适用于此图，无法外推到详情和其他页面。
- **后端替代覆盖率**。将约定拆为 10 组，分别为本机技能声明与版本锁、读正文、依赖校验、上下文选择、项目级启停、工程读取与检查、推荐、本地版本分发、工具注册与配置、云端审核与发布。前 6 组均有正反用例。推荐缺远程语义排序，分发限本机文件，工具限已登记清单。最后一组未接入。按完整替代计算为 6/10，部分 3/10、未接入 1/10，置信度中。所有默认技能均有独立正文、真实检查器和主动作连接，完整私有规则覆盖率未知。
- **逐项预计完成度**。下表每项用四个可区分的里程碑估计。第一项要求锁定正文能用于模型请求，第二项要求在现有 Cocos 工程中产出结构化检查或阻塞说明，第三项要求按表中具体任务取得真实输出，第四项要求能用原站同条件样例独立验证结果等价。各占四分之一。仅打开目标页面的动作不计第三项。第四项因缺少原站同条件私有样例未计。置信度列中的“中”表示本机证据可核，外部等价性未知。“低”表示只有可选名称依据。管理操作另按两项能力估计，分别为本机正反流程与原站后端等价核验。

### 单项执行记录

表中 `<id>` 对应本项目的 `skills/<id>/SKILL.md`，路径列省略公共连接层 `portal/skills/report.js`、`server/skills.cjs` 和 `server/skills-inspect.cjs`。表中界面路径从 `portal/` 起算。原后端行为一列记录来自摘要或界面线索的目标，不能独立确认服务端采用了何种算法。所有默认项的前端主动作都在本地重新衔接。

|编号|原站页面与操作|证据来源|前端复用或重写|后端原有行为|本地实现与代码路径|测试步骤|预期结果|实际结果|证据|预计完成度|剩余缺口|
|---|---|---|---|---|---|---|---|---|---|---|---|
|SK-01|音频设计与生成 `playcraft-audio-generation`|A · `1169bf3b496c`|重写主动作|音效与音乐设计、候选与绑定|`media/studio.js`、`media/sound.js`|输入“清脆的金币音效”，选择本机生成|保存非空 WAV|音频.wav，70604 字节|U、W|3/4 · 中|未复用私有音频模型，自动绑定和原站质量基准未知|
|SK-02|构建与包体优化 `playcraft-build-optimizer`|A · `341d8a468b2f`|重写主动作|资源负载分析、优化并复测包体|`skills/report.js`、`delivery.js`|在成功预览后核对渠道文件与交付记录|按大小排序，分开预览与交付，提示历史包或缺失|AppLovin 2378558 字节、Mintegral 666847 字节，交付记录为零|U、W|3/4 · 中|未自动重压引用中的全部资源或承诺达到任意渠道限制|
|SK-03|图像生成与替换 `playcraft-image-generation`|A · `43909900a06d`|重写主动作|生成候选并替换图片|`media/studio.js`、`media/image.js`|输入“蓝色水晶”并生成图片|保存可读取的 PNG|图片.png，97318 字节|U、W|3/4 · 中|本机绘图无私有生成模型，外部提供方需独立配置|
|SK-04|图像处理与拆分 `playcraft-image-processing`|A · `188c1b03fc71`|重写主动作|抠图、拆分、处理素材|`media/image.js`|生成 3×3 图集并勾选保存切片|保存图集与切片|生成 11 个文件，首份精灵图 110182 字节|U、W|3/4 · 中|未证明复杂背景的自动拆分与原站相同|
|SK-05|Remix 工程参考 `playcraft-remix-references`|A · `b4ac6775049f`|重写主动作|引用工程以获取结构、脚本或素材|`pages/remix-actions.js`|勾选另一个果冻项目的 GameRoot.ts|仅将选定的文件、摘要与技能带回草稿|草稿内有技能、参考项目和 GameRoot.ts|U、W、P|3/4 · 中|无远端 Remix 目录或依赖解析服务|
|SK-06|技能与 Atom 推荐 `playcraft-skill-recommender`|A · `6d7738e1da11`|重写主动作|检索技能与可复用 Atom|`skills/report.js`|输入“为试玩广告加入背景音乐”|建议音频技能，点选后进入对话|匹配 playcraft-audio-generation，未自动发送|U、W、P|3/4 · 中|当前用目录关键词匹配，未接入远端 Atom 检索或语义排序|
|SK-07|团队工作区素材 `playcraft-workspace-assets`|A · `ec5c3dce1fa4`|重写主动作|从工作区发现和复用资产|`media.js`、`media/ui.js`|勾选刚生成的图片并确认导入|复制到当前工程，返回实际路径|导入 assets/resources/playcraft/图片.png，后续编译成功|U、W|3/4 · 中|本机共享素材库，没有远端团队同步与权限服务|
|SK-08|可玩广告制作流程 `playable-ad-pipeline`|A、F · v2.0.0 · `0f8558dd2a92`|重写主动作|新建、构建、预览与交付流程|`main.js`、`works/preview.js`|对已导入图片的果冻工程点击编译预览|等待新构建返回可预览产物|构建成功并取得预览文件|U、W|3/4 · 中|流程仍需要人为选择目标渠道，未复用远端流水线|
|SK-09|小游戏转可玩广告 `playable-mini-game-conversion`|A · v1.0.1 · `01f512b5cbe4`|重写主动作|提取已授权小游戏玩法并接入广告模板|`pages/remix-actions.js`|选入果冻参考工程的 GameRoot.ts|目标模板检查与来源分开，附加参考源码|实际文件与目标技能在草稿中，尚未让模型重写|U、W|2/4 · 中|未验证任意小游戏自动转换、功能取舍或商业 SDK 兼容性|
|SK-10|多语言适配 `playable-multi-language`|A · v1.0.0 · `e4c0881b81ac`|重写主动作|运行时语言表与多语言验收|`skills/report.js`、`editor.js`|检查果冻工程，要求 Codex 调用两项工具|按当前文件给出 17 种语言的缺口，打开源表|德语 2/6，缺 loading_title，工具结果与工程一致|U、W、B1、C1|3/4 · 中|未自动写翻译，未全语言跑真机截图验收|
|SK-11|高像素密度验证 `playable-render-density`|A、F · v1.0.0 · `39efc3c397fc`|重写主动作|高密度屏幕下测量像素与清晰度|`skills/report.js`、`playtest.js`|在成功构建上执行 4 个密度预置|报告 CSS、DPR 与画布差异|3 倍 DPR 时实际画布 780×1688，识别密度上限|U、W、M|3/4 · 中|浏览器模拟，细线和纹理清晰度仍需视觉确认|
|SK-12|模板修改边界 `playable-template-guard`|A、F · v1.0.0 · `5eefa067a5a6`|重写主动作|保护模板接口与 SDK 生命周期|`skills/report.js`、`delivery.js`|构造错误版本、注释掉 SDK 调用，打开埋点|识别版本差异，注释不算有效调用|语法树检测通过，已打开埋点视图|U、W|3/4 · 中|静态分析无法证明动态调用时序与真实渠道语义一致|
|SK-13|屏幕与操作适配 `playable-ui-adaptation`|A · v1.0.0 · `91b18c53c1db`|重写主动作|横竖屏、安全区域、点击适配|`skills/report.js`、`playtest.js`|运行四个视口并读取画布矩形与触摸绑定|支持窄屏、手机横竖屏和平板|320×568、390×844、844×390、768×1024 全部返回实测矩形|U、W、M|3/4 · 中|未验证各真机刘海屏、系统字体或人工指尖体验|
|SK-14|试玩与录屏 `playcraft-playtest-recording`|A、F · v1.4.0 · `c47d0ed3efdf`|重写主动作|按步骤试玩、录像、核对结算与事件|`playtest.js`、`skills/report.js`|编译后打开计划，载入果冻示例并录制|试跑后实际录制，由技能读回报告并校验 MP4 摘要|6/6 步成功，触发 CHALLENGE_STARTED，文件 96348 字节，390 × 844，59 帧|U、W、[MP4](evidence/skills/playtest.mp4)|3/4 · 中|该短计划只验证启动和首次点击，未到结算|
|SK-15|复刻对比与验收 `playcraft-replica-validation`|A · v1.0.1 · `bf12ee847f13`|重写主动作|按相同时间轴比对参考和回放|`skills/video.js`|比较同一 VP9 视频再偏移起点|同源同步帧误差为零，偏移后产生差异|8 个样本，同源结果为零，偏移后变化，越界被拒|U、W、B1|3/4 · 中|像素差异不能独立判断玩法、镜头或主观相似度|
|SK-16|视频理解 `playcraft-video-understanding`|A · v1.0.1 · `59623a549fe1`|重写主动作|视频抽帧、观察与推断|`skills/video.js`|选择本地 VP9 视频并提取时间线|8 帧、单帧与对话附件可读|实际解码并加入关键帧草稿|U、W、B1|3/4 · 中|没有原站云视频理解，自动语义需另发多模态请求|
|SK-17|参考工程制作规划 `game-replica-orchestration`|B · 选装|重写主动作|仅观测到可选名称|`pages/remix-actions.js`|选入已授权工程的主脚本|形成参考规划草稿|已附加实际工程文件|U、W|2/4 · 低|自订工作流，未知原站编排细节|
|SK-18|三维模型适配 `playcraft-model-adaptation`|B · 选装|重写主动作|仅观测到可选名称|`media/model.js`|设置缩放为 0.5 并生成金币|生成可读取的 GLB|3D 模型.glb，79960 字节|U、W|2/4 · 低|仅验证参数化模型，未验收外部骨骼、材质重定向|
|SK-19|程序化三维建模 `playcraft-procedural-3d`|B · 选装|重写主动作|仅观测到可选名称|`media/model.js`|选择本机程序化建模生成金币|可再次生成独立 GLB|第二个模型，79912 字节|U、W|3/4 · 低|有限几何预设，未验证私有三维生成服务|
|SK-20|本机运行环境检查 `playcraft-sandbox`|B · 选装|重写主动作|仅观测到可选名称|`runtime.js`|检查本地 CLI 与依赖，打开运行与资源|报告本机引擎可用性|已打开本机环境视图|U、W|2/4 · 低|没有接管云沙箱、云文件或租期管理|
|SK-21|Skills 管理列表与阅读器|B、C、E、G|复用显示规则，重写列表、设置弹窗和阅读页面|读取项目声明、启用状态与版本锁|`skills.js`、`skills/ui.js`|从项目设置打开弹窗，搜索、核对锁、启停，添加到对话|状态持久化，正文与锁对应，保留原标签页|16 项初始启用，正文与 SHA-256 一致，原设置收起、弹窗返回聊天成功|U、B1、B2、P|1/2 · 中|原站私有正文和详情页像素级外观未知|
|SK-22|聊天选择与引用技能|B、E、F|重写草稿交接|按选择读取指定版本|`skills/ui.js`、`../server/skills.cjs`|多语言技能进入只读会话并查真实工程|两次工具按序完成，源码摘要不变|模型读取正文和报告，返回缺失项|U、P、C1|1/2 · 中|上游完整上下文与系统提示未知|
|SK-23|导入、登记、同步、停用和移除|B、D|重写导入表单和同步操作|校验依赖、写入项目声明与锁|`skills/management.js`、`../server/skills-store.cjs`|导入选装和自定义内容，改动依赖与磁盘文件|拒绝失效版本并保留旧锁|循环、停用冲突、旧修订和并发冲突均被拒绝|U、B1|1/2 · 中|本机锁格式与原站 v4 的双向互操作未验证|
|SK-24|发布与更新、版本历史|B、D、E|重写为本地版本与文件交换|原站有发布入口，服务端审核细节未知|`skills/management.js`、`../server/skills-package.cjs`|导入 ZIP 与 TGZ、恢复旧版本、下载至另一项目|校验附带文件并保留原文|ZIP 复用、TGZ 读取、历史恢复和异常保护通过|U、B1|1/2 · 中|不支持团队审核、远端发布和同步|
|SK-25|工具配置与 JSON 编辑|E|重写为本机工具开关|原站有 MCP 管理文案和服务设置|`skills/tools.js`、`../server/agent-tools.cjs`|改开关、刷新、禁用后调用、只读下申请创建|禁用或不允许的工具拒绝执行|权限拒绝，真实 CLI 只获得选定两项|U、P、C1|1/2 · 中|未接入任意命令和外部地址|
|SK-26|图像或声音生成后的确认|A，候选协议为本机补充|用现有对话审批界面|原站工具与供应商协议未知|`../server/agent-tools.cjs`、`../server/media-local.cjs`|直接创建两项暂存候选，比较提交前后工程和字节|未提交无落盘，提交后可验证 PNG 与 WAV|核对实际字节头、大小与 SHA-256 通过|U|1/2 · 中|此项工具级检查未让模型执行修改，未测试远端计费供应商|

## 如何复核

脚本均在项目根目录运行，使用 `.local/skills/` 下的新临时工作区，HTTP 端口由系统分配。浏览器脚本需要本机 Chromium 或 Edge 和项目的 Playwright 依赖，视频检查需要带 VP9 编码的 FFmpeg。实际编译依赖 Cocos 引擎缓存的写入权限。CLI 脚本仅在需要重新验证登录账户时单独运行。登录状态未知或网络失败不应写作已验证。每次完整浏览器验收的结果保留在 `.local/skills/`，本目录关联的证据为成功运行后的精选副本。

曾在独立测量中遇到高 DPR 设备只显示左上角的问题。修正浏览器设备缩放后，复测内框尺寸均与 CSS 视口匹配。在 390 × 844、DPR 3 的预置上，实际画布仍为 780 × 1688，等效 2 倍缩放。报告应保留该密度提示。此项通过证明能检测到偏差，游戏自身的最高画布密度仍由引擎控制。

后续对齐远程结果需要具备同版本的官方技能包、可访问的团队测试空间及获准的图像音频服务。取得后可按相同工程版本、提示词和设备预置对照技能选择、调用序列、输入文件、任务回执、版本变更和最终产物。读不到的平台状态始终保留未知标注，不从网页上的按钮名称推断服务端已经执行。
