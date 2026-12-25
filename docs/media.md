# 素材库、AIGC 与本机生成工具

## 在网页中使用

1. 在左栏点 **素材库**。小文件可直接拖入，包含图集、字体或模型配套文件时请用 **上传目录**。队列可预览、编辑标签和分类，选择重复文件的处理方式。点 **本机推荐标签** 时浏览器按名称、文件格式、尺寸、图片配色或音视频时长补全标签，已有标签会保留，不把内容传给外部服务。目录上传保留相对路径及同内容副本。Cocos 的 `.meta` 文件请与对应的资源一同放在文件夹中上传，并用 **整组导入** 写入 `assets` 下的目录。单独上传元数据、缺少原文件、单份元数据超过 2 MB、UUID 被其他路径占用或元数据格式不受支持时会提示错误。
2. 选择一项或多项后可下载、移动、处理、删除或导入工程。目录下方的 **整组导入** 会包含子目录和当前筛选隐藏的成员。默认导入目录为 `assets/resources/playcraft`。同名同内容时复用文件，内容冲突时另存。整组导入保留文件名并为冲突目录编号，便于继续使用图集 JSON 中的相对引用。
3. 选 **添加到上下文** 时先复制到当前工程，再加入聊天草稿。请确认工程、权限和消息后发送。单纯导入图片不会自动修改游戏代码。可请 Agent 使用该工程路径替换图标、播放音效并编译，也可从资产编辑器明确选择单个同扩展名文件进行替换。导入和替换前保留工程检查点，处理历史记录实际写入。
4. 点 **AI 生图** 或 **AI 音频生成** 进入工作室。生图示例用“绿色游戏按钮‘再来一局’”，音效示例用“清脆金币拾取”。默认本机程序绘制、波形合成和程序音乐，无需配置。更换图案、颜色、尺寸、波形、时长等参数可对比结果。浏览器本机生成只支持列出的图案与声音类别，不支持任意场景的写实生图、语音合成或原站私有模型。
5. 从图片工作室切换到 **AI 精灵图** 可分析固定网格、透明连通域或九宫格，调整框和导出图集、切片及 JSON。音频工作室提供音效板、均衡和多轨混音。其余工具包括程序化 GLB、帧动画和 WebM 视频。浏览器需支持相应编解码器。
6. 在 Agent 作品区域点加号，打开 **AIGC**。按图片、音频、三维模型、精灵图、帧动画、视频查找任务，可预览、下载、带参数重开工作室或导入工程。右侧文件夹设置影响该面板后续确认导入的位置。默认根目录为 `assets/resources`，工具按类型放入 `aigc/images` 等子目录。工程文件视图按实际文件列举，含手工制作的资源。Agent 生成路径由后端限制在固定子目录。
7. **团队** 表示同一台电脑同一工作台数据目录下的工程共享。没有连接 PlayCraft 线上团队、平台通用资产或账号配额。共享素材可在其他本机工程里看到，浏览器工作室生成的元数据含提示词和参数。请勿把私密描述放入共享素材。Agent 生成记录中的提示词仅按工程查询。
8. 在图片、音频、精灵图或帧动画的生成结果下点 **保存素材包**。新建 `.aiimage` 或 `.aiaudio` 目录，可同时下载包含该目录的 ZIP。包内不包含原提示词和输入图。重新选择目录，点 **预览素材包**，可播放或逐帧检查动画。确认后点 **整组导入**。**整组添加到上下文** 会先列出文件和需要引用的入口，确认后复制全部内容，仅把主文件、清单和坐标文件加入草稿。其他设备可先解压后用 **上传目录** 读入，保留目录名和所有子目录。

## Codex 设计图片与音频

在图片或音频工作室右上角点 **Codex 设计**，填写描述、名称和尺寸或时长。图片可试“画一个原创夜航帆船图标，青蓝色船身，暖黄灯笼和月亮，外圈透明”。声音可试“做四秒轻快拨弦旋律，用铃声回应，最后回到主音”。本机默认工具仍可直接离线使用。

1. 选择 **同意本次联网并使用账号额度**，再点 **提交给 Codex**。改变描述、规格或名称会清除勾选。由本机已登录的 Codex 调用联网文字模型，输入包含绘制规则、描述和输出规格。这条工作室路径不附带工程文件、参考图、音轨或素材名称。请勿在描述内放入私密内容。Agent 聊天使用自身的上下文和授权流程。
2. 运行中可关闭弹窗，重新打开会恢复最近状态。点 **停止设计** 终止进行中的请求。服务重启后不自动重发请求。中断不能保证退回已使用的账号额度。
3. 图片可以查看图层数量、色板和透明背景。音频可以查看音高、时间和音色并试听。预览按本机记录核对 MIME、文件长度、SHA-256 和实际解码尺寸或时长。检查通过后 **采用到工程和素材库** 才会可用。也可 **导出设计稿** 或 **放弃草稿**。待采用时会在本机保留设计记录，工程与素材库尚未写入。
4. 采用会先建检查点，再保存到 `assets/resources/aigc/images` 或 `assets/resources/aigc/audio`。在 **AIGC → 详情** 中可从本项目的生成记录重新导出已归档的设计，**复用参数** 会要求重新确认联网。导出 JSON 只含图层或音符和输出规格。任务记录与其他本机媒体任务共用最近 400 项的保留窗口，重要设计请及时导出。已有的图片和声音文件不因历史条目过期而删除。

设计稿的用途是可验证的数值编排。图形经程序绘制，声音经波形合成。没有调用专用在线图片或音频模型，不能保证写实场景、自然语言朗读、采样乐器或原站私有模型的效果。仅面向原创图案和乐曲。

### 真实账号结果与离线重绘

在[整站 Codex 设计验收](evidence/design/checks.json)中，测试按页面确认步骤使用本机登录账号完成图片和音频两项任务。另用 `node scripts/test-media-replay.cjs` 在全新隔离工程中读取导出 JSON，以固定占位描述重新渲染，未加载原会话、历史记录或原工程。仅在最后比较时读取原始成品。两个文件[逐字节一致](evidence/media/replay-report.json)，工程摘要未变。相同数值稿在本机当前渲染器下可以重绘，不保证重新提交相同自然语言后模型仍会给出相同设计。

| 实际结果 | 可复查设计 | 渲染结果 |
| --- | --- | --- |
| [原创灯塔图标](evidence/design/lighthouse-65272fa1c4.png) | [35 层图形](evidence/design/image.design.json) | 512×512，55,773 字节 |
| [灯塔主题音效](evidence/design/beacon-669330a420.wav) | [31 个音符](evidence/design/audio.design.json) | 4 秒，双声道 PCM，705,644 字节 |

## 原站证据和取舍

按项目文档读取用户提供的 `https-playcraft-aix-intlgame-com-agent` 旧资料，保留原件。下表下标为 Node 读取 UTF-8 文本后的字符索引，可直接用关键词搜索。打包脚本依赖原站框架、会话和服务，本地仅复用可核对的中文文案、分类及操作规则，重写控制器、图形和存储实现。未执行旧站脚本。

| 代号 | 只读材料 | 可复核内容 |
| --- | --- | --- |
| R1 | `work/agent-zh.html` 去除引号前的转义反斜线 | `assetLibraryHint` 51615，`assetLibrary` 51661，`audioStudio` 64339，`imageStudio` 202361。用于中文标签、空态和控件规则 |
| R2 | `work/webjs/7c94e98d104d116c.js`，`work/webjs/d54de273c6be8d19.js` | 前者 `/asset-library` 32597。后者 `assetLibraryApi` 24931，`/asset-library` 25710，列表、目录、标签、空间占用、上传、去重与 `analyze-upload-tags` 接口 |
| R3 | `work/webjs/d54de273c6be8d19.js` | `generateImage` 29534、`generateSfx` 29976、`generateBgm` 30080、`trimAudio` 30320、`saveSoundboard` 30552、`convertToSpectral` 31566、`analyzeNinePatch` 32167、`decomposeImageLayers` 32282、`analyzeSpriteSheet` 32539 |
| R4 | `work/webjs/99116627f5deab2c.js`，`work/webjs/873ed46f8496399d.js` | 前者 `AssetLibraryPickerFrame` 489414、`asset.bundle.save` 870656、`asset.library.import` 895506。后者 `animationQualityReportSchema` 495186、`asset.library.import` 590788、`asset.bundle.save` 590811 |
| R5 | `.local/reference/library-full.jpg`、`library-image.jpg`、`library-audio.jpg`、`aigc.jpg` | 主工作台协作提供的页面参考，归档只保留必要区域，略去原登录账号和上传者。左图为原站，右图为本机独立数据 |
| R6 | 本机 `server/engine.cjs`、`server/project.cjs`、`server/workfiles-*.cjs` 及果冻模板 | Cocos 加载、资源目录、安全写入和历史接口。本机编译结果独立验证 |
| R7 | `work/webjs/7d8d00236c1c32e7.js`、`99116627f5deab2c.js`、`873ed46f8496399d.js` | 前者 115036 和 115266 的音频、图片、图集和帧目录预览约定。第二份 680808–682680 的 `manifest.json`、`generation.outputFile` 和 MIME 校验。第三份 494530–497760 的帧报告字段、尺寸、循环类型与文件摘要规则 |

原站前端可见接口只能说明调用意图。原站的队列、推理模型、图集私有格式、费用、审核和授权策略均未知。`.aiimage.zip` 是本机图片及 JSON 的可解压包，未验证与原站的专有导入器兼容。

## 实现和替代范围

- `portal/media.js` 提供 `mount`、`pickAssets`、`openStudio`、`contributeAssets`。选择器包含取源文件、复制引用、导入及替换四种操作。`portal/media/ui.js` 处理预览、确认、项目路径和聊天草稿。`portal/media/upload.js` 处理队列和重试。`portal/media/inspect.js` 进行本机标签建议，不提供主体视觉识别。`server/media-meta.cjs` 检查 Cocos 资源及配套元数据的文件关联和 UUID。
- `server/media.cjs` 提供 `/api/projects/{工程编号}/media/` 下的列表、文件、下载、工程导入和替换。`server/media-store.cjs` 将目录索引、按内容存储的文件和暂存分块分别放入工作台数据根目录下的 `media/library.json`、`media/objects`、`media/staging`。相同内容只占一份文件空间。索引使用单个服务进程同步更新。请勿让两个服务写同一数据目录。
- 单文件库上传上限 200 MB，网页按 2 MB 分块，超过 32 MB 时交给后端校验重复。工程导入单文件最多 16 MB，批量导入、贡献或 ZIP 每次至多 500 项、128 MB。项目文件受工程读写器限制。删除库条目需确认，不影响已复制的工程文件。删除前可先下载 ZIP 备份，工程检查点不包含共享库。
- `server/media-local.cjs` 的 `prepareLocalMedia(projectId,spec)` 只在内存生成本机 PNG 或 WAV 并核对目标。调用者拿到 `path`、`resource`、`hash` 后可在获批的补丁中引用，调用 `commit()` 才写入工程、共享库、任务与处理历史。目标变化时停止，重复提交同一计划只写一次。Agent 所在回合负责创建代码与资源组合的恢复检查点。
- Agent 离线预设图像范围为 16–1024 像素，支持金币、星星、宝石、爱心、按钮、方砖和山景。预设音频为 22.05 kHz 单声道 16 位 WAV，支持金币、点击、跳跃、碰撞、胜利、失败、滑动、激光和程序音乐。代码使用 `resources.load(resource, ImageAsset, callback)` 或 `resources.load(resource, AudioClip, callback)`，无需文件扩展名。在已测模板中也可使用图片路径加 `/texture` 或 `/spriteFrame`。
- `server/media-local.cjs` 导出的 `designSchema(kind)` 与 `designInstructions(kind)` 提供受限的数值协议。`prepareLocalMedia(id,{...spec,design})` 会覆盖预设选择，用独立数据绘制。非枚举的 `preview()` 只返回副本。`server/media-score.cjs` 严格限制字段、颜色、顶点和音符，不读取模型提供的脚本、SVG、URL、文件路径或自定义函数。超出图形复杂度或音符总时值预算时拒绝渲染。`server/media-design.cjs` 单独管理用户确认、模型会话、取消、恢复和采用状态，`portal/media/design.js` 展示结果。`media/design?id=` 仅返回当前工程已归档任务的数值设计。
- `server/media-illustration.cjs` 将 1–96 个图层依次叠加，绘制 16–1024 像素 RGBA PNG。每轴坐标为 0–1000，允许越界至 −500 和 1500。椭圆、圆角矩形、多边形、闭合平滑曲线、折线及开放曲线支持纵向渐变、圆头描边、透明度与边缘抗锯齿。自由路径最多 48 个锚点。
- `server/media-instruments.cjs` 将 1–160 个音符渲染成 0.08–16 秒、44.1 kHz 双声道 16 位 PCM WAV。起止时间按总长度千分位编排，支持同时发声、MIDI 音高、滑音、声像、力度、回声以及 12 种合成音色。包括振荡器、拨弦、铃声、铺底和打击乐，音符总时长最多 224 秒。
- 工程文件、素材库索引或处理记录提交失败时，系统复核文件身份、时间、长度和摘要，只移除本次新建且未变化的目标。已复用文件、后续编辑版本和配套文件保留。回退前会确认库索引没有其他写入，无法安全回退时提示核对。内容寻址缓存和空父目录可能保留。检查点仅覆盖工程，不含共享素材库。
- `server/media-generate.cjs` 保留最近 400 条任务及运行中任务，按工程查询并报告中断、失败或取消。浏览器直接处理期间，结果留在当前页面，关闭或刷新会失去未保存结果。选择自动保存后才会创建本机任务记录。
- `portal/media/bundle.js`、`server/media-bundle.cjs` 实现 R7 可见的目录与主文件规则。`manifest.json` 保存 `schemaVersion`、`bundleType`、生成类型、入口路径、每项文件长度和 SHA-256。图像使用 `image.*`，声音使用 `audio.*`，图集使用 `sprite.png`、`layout.json` 和 `frames/frame_001.png` 等。帧动画推荐 6、8、12 或 16 帧，单边 128、256 或 512。按原站可见字段保存 `bundle`，不符合尺寸约束时另存本机的 `localAnimation` 扩展。预览时只在当前目录内寻找文件，检测清单摘要变化。整组保存单文件至多 16 MB，合计至多 34 MB。
- 帧动画报告计算实际帧数量、尺寸一致性、坐标覆盖、透明像素比例、质心抖动和首尾差异。质心抖动是连续三帧按不透明度加权的重心位置二阶差分长度的平均值，受动作自身加速度影响。首尾差异采用 RGBA 通道归一化平均绝对差。透明空帧给出警告。这些本机计算方法不代表原站的私有评分算法。
- 接口返回文件时限定媒体类型、内容处置方式和浏览器沙箱。大文件按请求范围流式读取，核对首次访问及变化后的摘要。项目复制和覆盖由 `workfiles-io`、`workfiles-history` 校验路径、版本和检查点。素材库中的代码只能预览或下载。用户导入的模型及私有格式仍需自行确认与目标引擎兼容。

## 可选生成服务

默认关闭。工作台聊天继续使用本机 Codex CLI，下面仅适用于另行接入的图像、音频等媒体生成器。不要把 CLI 登录信息交给该接口。只有服务部署者能设置进程环境变量 `PLAYCRAFT_MEDIA_ENDPOINT` 和可选的 `PLAYCRAFT_MEDIA_TOKEN`。网页不能输入 URL 或密钥。端点支持 HTTPS，或回环主机的 HTTP，禁止带用户信息、查询或片段，不跟随重定向。

1. 设置兼容服务并重启工作台。选生成方式中的对应来源，核对发送的描述、参数、参考图及费用提示，再明确确认。本地图片处理、音频编辑及视频抽帧不调用外部服务。未确认时零请求。
2. 服务收到 POST JSON `{kind,prompt,settings,reference?}`。`kind` 取 `image`、`audio`、`model`、`sprite`、`animation` 或 `video`。`settings` 仅传受限的字符串、布尔或数值。参考图使用 `{mime,data}`，仅支持经确认的素材库 PNG、JPEG、WebP，至多 8 MB。配置令牌时由本机服务设置 Bearer 请求头。
3. 服务需返回 JSON `{ext,data}`，后缀小写且不带点，数据为纯 Base64。图片支持 PNG、JPEG、WebP、GIF，音频支持 WAV、MP3、OGG、FLAC，三维模型支持 GLB，视频支持 WebM 或 MP4。细分类型见 `server/media-generate.cjs` 的 `supported`。响应上限 23 MB，解码单文件上限 16 MB，超时 150 秒。停止等待不能保证远端退款。
4. 本次只用回环测试服务验证参数、同意、拒绝和格式。没有发起真实付费请求，生产服务的质量、费用、可用性与实际兼容性尚未验证。

## 功能对照

以下 17 行各代表一组原站可见行为或本机替代路径。标为“完整”只表示这一行列出的本机闭环全部跑通。标为“部分”表示已取得实际输出，但仍有原站语义、模型或兼容性缺口。缺少原站输出基准时，不给模型效果编造百分比。置信度以回归结果及原站可见证据为准。

证据编号按各报告内数组顺序从 1 开始。[A 接口](evidence/media/api-report.json) 对应 `cases`，[B 浏览器](evidence/media/browser-report.json) 对应 `cases`，[S 整站](evidence/media/shell-report.json) 对应 `groups`，[C 引擎](evidence/media/cocos-report.json) 对应 `checks`。X 为下节单列的外部服务检查。前端子文件名以 `portal/media/` 为根，后端子文件名以 `server/` 为根。

| 编号 | 原站页面与操作 | 证据来源 | 前端复用或重写 | 后端原有行为 | 本地实现与代码路径 | 测试步骤 | 预期结果 | 实际结果 | 证据 | 预计完成度 | 剩余缺口 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M01 | 素材库检索、筛选、排序、卡片和分页 | R1、R2、R5 | 沿用标签、分类和分页规则，重写页面 | 请求列表、目录和分类统计 | `portal/media.js`、`media-store.cjs` | 上传 23 项，展开、折叠目录，翻页后检索、切列表 | 父子目录各计 23 项，首页 20 项，下页 3 项，关键词命中 | 目录计数、筛选及窄屏滚动均通过 | A1、A4、B3、S2、[对照](evidence/media/comparison-library.png) | 完整，高 | 真实团队规模的压力测试未知 |
| M02 | 拖放、上传目录、查重和整理 | R1、R2 | 沿用上传队列文案，重写浏览器读取 | 上传、去重、移动及删除 | `upload.js`、`inspect.js`、`media-store.cjs` | 上传重复文件与目录，生成标签并确认删除 | 复用或保存副本，拒绝过期和非法输入 | 摘要一致，拒绝错误分片，副本可打开，图片建议包含实际尺寸 | A1–4、A8、B1–3、B5、[上传](evidence/media/upload.png) | 完整，高 | 浏览器文件夹接口因平台而异 |
| M03 | 资产导入、替换与撤销 | R4、R6 | 重写确认和错误交互 | 指定工作区写入目标 | `ui.js`、`media.cjs`、`workfiles-history.cjs` | 导入两次，改变目标后尝试覆盖，再恢复检查点 | 同内容复用，过期覆盖受阻，原文件恢复 | 跨工程隔离、版本冲突和恢复检查通过 | A6–8、B3、B4 | 完整，高 | 工程单文件限制 16 MB |
| M04 | 整组保留相对路径、保存回素材库和 ZIP 导出 | R2、R4 | 重写组操作和目录选择 | 成组持久化与导入 | `portal/media.js`、`media.cjs`、`media-bundle.cjs`、`media-meta.cjs` | 导入含清单的目录，改写一图后重导，解压复查 | 旧文件保留，清单可找到新图 | 目录编号另存，JSON 相对路径和 ZIP 内容通过。受控模拟第二个文件写入失败，第一项已自动回滚。缺失配套文件或 UUID 冲突时拒绝导入 | A7、A13、A14、B5、B6、[整组导入](evidence/media/folder-import.png) | 完整，高 | 目录入口以非空文件为主，工程不建空目录 |
| M05 | 从素材库添加聊天上下文 | R1、R4 | 沿用选择模式，重写草稿交接 | 复制到当前工程再引用 | `portal/media.js`、`ui.js`、`media.cjs` | 选中、取消，再从完整工作台确认添加 | 取消无返回，确认后路径真实存在、草稿出现附件 | 图片在工程和真实输入框中同时存在。切换项目后的旧选择器不会发出导入请求 | B4、S4、[选择器](evidence/media/picker.png)、[草稿](evidence/media/shell-compose.png) | 完整，高 | 每次至多 24 个工程引用。这里不发送模型请求 |
| M06 | 预览、缩放、单项下载及视频范围读取 | R1、R2 | 重写媒体控件，GLB 复用模型面板 | 读取文件内容或下载 | `ui.js`、`media.cjs`、`media-store.cjs` | 打开图片、音视频，读取跨分块区域和末尾 | 预览可读，下载字节一致 | 3 MB 多块文件偏移、尾部和全量哈希通过 | A5、B2、B11、B17、S6、[预览](evidence/media/preview.png) | 完整，高 | 浏览器不支持的编码需下载查看 |
| M07 | AIGC 标签、搜索、任务详情、失败、复用参数和取消 | R1、R3、R5 | 沿用六标签，重写状态展示 | 查询进度、任务结果和停止 | `tasks.js`、`media-generate.cjs` | 切媒体、搜索 BGM、复用、设置目录、取消回环请求 | 按工程隔离，旧运行态标记中断 | 六标签、重开和真实导入通过。新模块实例识别中断 | A9、A15、B19、B20、S1、S5、[历史](evidence/media/aigc.png)、[工程文件](evidence/media/aigc-project.png) | 完整，高 | 页面关闭前未保存的浏览器作业不能续跑 |
| M08 | 图片工作室生图、宽高比、改色、提示词 | R1、R3、R5 | 沿用选项，增加本机方式 | 提交图片生成任务 | `art.js`、`studio.js`、`media-illustration.cjs` | 分别输入蓝色水晶和红色爱心，选 16 比 9，另验多层图形 | 描述改变输出，可预览透明图层 | 导入 PNG 真实尺寸 768×432，独立测试稿 36 层 | B7、S3、D4–5、[成图](evidence/media/image.png) | 部分，中 | X2。离线预设有限，参考图仅提供配色，Codex 路径采用矢量图形 |
| M09 | 抠图、透明通道、差异、分层及批处理 | R1、R3 | 重写像素运算和草图板 | 调用图像处理与分层接口 | `image.js`、`tools.js`、`art.js` | 比较两图，透明图分屏后重组，分别用边缘和色键移除背景 | 通道还原，封闭色块与边缘连通区区分 | 透明度摘要相同，分层可见像素合计一致，测试色块分别保留 720 和 704 个像素 | B8–10、[分层](evidence/media/layers.png) | 部分，中 | X3。按亮度分层，未接语义分割与对象补全 |
| M10 | 音效、BGM、裁剪、混音、音效板和频谱 | R1、R3、R5 | 沿用文案，重写 Web Audio 和 WAV 编码 | 生成音乐与音效、剪辑及保存配置 | `sound.js`、`core.mjs`、`tools.js`、`media-instruments.cjs` | 生成、剪到一秒，组合音轨，存取八键音效板，试听双声道设计 | 时长、采样和音效板配置可验证 | 单声道 16 位 44.1 kHz 一秒 WAV 为 88244 字节，8 位批处理及 43 音符双声道设计通过 | B11–13、D6、[音效](evidence/media/audio.png)、[频谱](evidence/media/spectrum.png)、[音效板](evidence/media/soundboard.png) | 部分，中 | X2。离线剪辑为单声道，无人声或原站神经音频模型 |
| M11 | 三维模型制作与预览 | R1、R5 | 重写几何生成，复用参数模块预览 | 三维任务及结果文件 | `model.js`、`viewer.js`、`portal/params.js` | 输入红色火箭，预览并读取 GLB | 文件头与长度正确 | GLB 标识、总长度及预览页面通过 | B16、[模型](evidence/media/model.png) | 部分，中 | X4。预设几何，无任意图像重建三维或骨骼绑定 |
| M12 | 精灵图分析、手调切片、九宫格、拼图和导出 | R1、R3、R4 | 沿用模式，重写四邻域分析与坐标编辑 | 返回图集范围与切图 | `image.js`、`viewer.js` | 网格切图，删除一框重切，指定九宫格边距，再拼两图 | 坐标和切片能从 ZIP 恢复 | 读取 JSON、PNG，九宫格中心为 734×382，两图合并为 128×64 | A14、B14、B15、[图集](evidence/media/sprite.png) | 部分，中 | X5。未验证原站私有包导入，连通域不识别重叠角色 |
| M13 | 帧动画、逐帧与质量报告 | R1、R4、R5、R7 | 沿用帧字段与循环方式，重写生成和报告 | 帧任务与动画质量信息 | `motion.js`、`viewer.js`、`media-bundle.cjs` | 生成动画、步进、存包、下载解压并回读 | 图集、各帧与清单摘要一致 | 12 帧动画包内 14 项长度和 SHA-256 全部相符。暂停、步进及导入通过 | B16、[帧动画](evidence/media/animation.png)、[回读](evidence/media/bundle.png)、[样例包](evidence/media/animation.aiimage.zip) | 部分，中 | X4、X5。质量指标使用本机公式，原站评分方式未知 |
| M14 | 视频生成、播放和抽帧 | R1、R5 | 重写浏览器编码和抽帧 | 提交视频任务，获取视频或帧文件 | `motion.js`、`studio.js` | 编码一秒视频，读取宽度，再抽三帧 | 可播放，返回三图及一个 JSON | WebM 宽度 240，四个输出，抽帧不会触发已选的外部生成器 | B17、B18、[视频](evidence/media/video.png) | 部分，中 | X4。编码结果无音轨，需要 MediaRecorder |
| M15 | Agent 生成游戏资源并在试玩显示、播放 | R4、R6 | 复用工程任务面板和提交机制 | 生成文件、关联工程、交由引擎使用 | `media-local.cjs`、`scripts/test-media-cocos.cjs` | 预审、提交、接入独立果冻工程、编译和点击两种试玩 | 预审无写入，图片显示且声音实际播放后结束 | 两个试玩均解码 256×256 PNG 与 0.750023 秒 WAV，导入副本 UUID 一致，构建前后游戏源码摘要一致 | A11、A12、C1–6、[AppLovin](evidence/media/cocos-applovin.png)、[Mintegral](evidence/media/cocos-mintegral.png) | 完整，高 | 该脚本直接调用本机生成器，在临时副本插入测试代码。自然语言回合由整站用例单独验证 |
| M16 | 平台通用资产、多成员权限和云端配额 | R1、R2 | 保留团队页并明确本机范围 | 云端目录、权限、额度及共享 | `media-store.cjs` 仅作本机共享 | 跨本机工程检查可见性并核对字节 | 本机共享有效，云端需独立授权 | 本机跨项目通过，线上未知 | A2、X1 | 线上未接入，高 | 无企业服务授权或可调用协议，不展示虚拟配额 |
| M17 | 生成服务调用和任务结果回写 | R3、R5 | 保留生成类型，增加明确确认 | 请求原站私有模型服务 | `studio.js`、`media-generate.cjs` | 取消、再次确认发送，测试参考图、拒绝重定向及停止等待 | 取消不发送，确认后仅一次，异常有记录 | 回环服务实测通过，未调用付费端点 | A10、A15、B18 | 部分，中 | X2、X4。生产端点和原站模型均未验证 |

## 验收数字和缺口

- **界面还原度**。先按 R5 选定 28 个可直接定位的控件矩形，素材库 10 项、图片工作室 7 项、音频工作室 5 项、AIGC 6 项。逐项测量左、上、宽、高，四值都在 4 个 CSS 像素以内才计通过。[测量明细](evidence/media/shell-report.json) 中 26/28 通过，约 92.9%，位置单独计 28/28，最大偏差 3 像素。两处宽度偏差为团队数量胶囊少 5 像素、生图标题区域少 10 像素。该比例只描述已测几何位置，整体视觉百分比未知，手工取参考坐标的置信度为中。
- **功能实测通过率**。计划 52 组，包含 A 接口 15、B 浏览器 20、S 整站 6、C 引擎 6、X 外部验证 5。关键组为 A6、A7、A11–14、B4、B6、B7、B11、B18、S4、C3–5。通过 47/52，约 90.4%，部分通过 0，失败 0，阻塞 5，未测 0。这里按明确的操作与输出计数，如 B16 只验本机模型、播放及文件，不把原站模型质量算入通过。重复跑同一脚本只计一次。详见[证据清单](evidence/media/summary.json)。
- **后端替代覆盖率**。以上 M01–M17 按可见行为分为 17 组。关键项为 M03、M04、M05、M07、M15、M17。本机全程通过 8 项，即 M01–M07 及 M15，严格覆盖 8/17，约 47.1%。M08–M14 及 M17 为部分替代 8 项，M16 线上服务未接入 1 项。按可见行为归类，置信度为中。此数值不能反推原站后端源码或隐藏能力的覆盖率。

| 阻塞项 | 需要的条件 | 补测方式 |
| --- | --- | --- |
| X1 线上团队权限、授权及额度 | 合法的团队测试环境和授权接口 | 用不同权限测试成员核对可见性、配额、共享、撤回和越权失败提示 |
| X2 生产图片、音乐和音效生成器 | 兼容端点、可用测试额度和每次明确确认 | 同一提示分别生成图像、SFX、BGM，核对内容、时长、账单、取消、文件归属和失败恢复 |
| X3 语义抠图与主体分层 | 合法取得的语义提取能力及参考输出 | 用遮挡和非纯色背景样例对照透明边缘、遮挡补全及图层合成 |
| X4 图生模型、视频和帧动画的生成质量 | 可用的授权模型服务、参考输入和质量样例 | 同输入核对几何体、动作连续性、帧播放、视频编码与质量回执 |
| X5 原站私有图集互导 | 原站正式导出样本、导入规范或隔离测试导入器 | 双向导入对照图集坐标、透明边缘、命名和动画时序 |

## 可复查证据

**本机 Codex 设计扩展单独验收 18 组，全部通过。** 其中 [渲染器](evidence/media/renderer-report.json) 5 组，[故障回退](evidence/media/rollback-report.json) 6 组，[工作台流程 D1–D7](evidence/media/design-report.json) 7 组。保留既有 52 组原站对照分母，扩展结果单独列在 `summary.json` 的 `designExtension`。为避免自动消耗账号额度，该浏览器脚本仅在模型传输层注入 `scripts/test-media-fixture.cjs` 手工设计的 36 层帆船和 43 音符小曲。HTTP、预览、渲染、检查点、工程写入、任务和恢复均走实际工作台。这些样本用于验证渲染与交互，真实账号结果由整站验收单独记录。

| 扩展验证 | 结果 |
| --- | --- |
| [提交前确认](evidence/media/design-consent.png) | 修改参数清除确认，停止任务、错误恢复及预览校验失败均不写工程 |
| [图片设计预览](evidence/media/design-image.png) | [隔离测试 PNG](evidence/media/design-fixture.png) 可解码，采用后与预览摘要一致 |
| [音符和试听](evidence/media/design-audio.png) | [隔离测试 WAV](evidence/media/design-fixture.wav) 双声道、四秒，浏览器播放进度前进，支持按范围读取 |
| [窄屏预览](evidence/media/design-narrow.png) | 390×844 视口检查按钮、内容宽度和声音采用 |
| [采用结果](evidence/media/design-saved.png) | 重复采用只保留一项，按工程隔离，旧任务重新导出设计，复用时重新授权 |

并排图片按原参考视口采集，使用中文、暗色、默认浏览器缩放。对比图对两侧等比例缩小展示，几何测量在原分辨率进行。素材库与 AIGC 原视口为 2552×1274，AIGC 参照为右侧 980 像素区域。两工作室为 2552×1227。独立浏览器还在 1380×840 和 390×760 验证操作及无横向溢出。素材库原团队数与本机 23 份测试文件不同，原站展开状态、菜单提示、背景纹理也有差异。图片和音频工作室明确标注离线方式，增加本机参数面板。未获得原图的编辑弹窗、音效板、模型页和移动布局均待视觉核验。

| 原站与本机并排 | 本机原尺寸或结果 |
| --- | --- |
| [素材库](evidence/media/comparison-library.png) | [桌面](evidence/media/shell-library.png)、[窄屏](evidence/media/shell-narrow.png)、[窄屏上传及本机标签](evidence/media/shell-narrow-upload.png) |
| [图片工作室](evidence/media/comparison-image.png) | [空状态](evidence/media/shell-image.png)、[生成并保存](evidence/media/shell-generated.png)、[窄屏输入](evidence/media/shell-narrow-image.png)、[窄屏结果](evidence/media/shell-narrow-result.png) |
| [音频工作室](evidence/media/comparison-audio.png) | [空状态](evidence/media/shell-audio.png)、[输出波形](evidence/media/audio.png)、[窄屏](evidence/media/shell-narrow-audio.png) |
| [AIGC](evidence/media/comparison-aigc.png) | [右侧工具区](evidence/media/shell-aigc-crop.png)、[工程文件检索](evidence/media/aigc-project.png) |

实际引擎测试使用 Node 24.20.0、Cocos CLI 0.2.0-beta.2、引擎 4.0.0-beta.2、模板 3.8.6 与 Devkit 1.0.36。首次尝试受 Cocos 全局素材缓存读写权限限制，允许正常写引擎缓存后重跑成功。真实预览任务 `39dd0afc9045` 及逐时刻记录见 [Cocos 报告](evidence/media/cocos-report.json)。[原始金币 PNG](evidence/media/cocos-image.png) 与 [原始音效 WAV](evidence/media/cocos-audio.wav) 也已保存。本轮将此前隔离构建实际产生的 [图片元数据](evidence/media/cocos-image.png.meta) 和 [声音元数据](evidence/media/cocos-audio.wav.meta) 与资源一起通过 HTTP 上传素材库，整组导入 `assets/resources/cocos-port`。两个渠道试玩的 `resources.getInfoWithPath` 返回 UUID 与两份元数据逐项一致。检查项目为图片纹理尺寸、音频时长、播放前进与自然结束、无未捕获脚本错误和源码摘要一致。没有验证用户扬声器输出或广告平台侧入库。

## 重跑

在项目根目录逐条运行。每个脚本都会创建独立的临时工作区，使用动态回环端口，生成本机测试数据并在 `.local/media` 中写入报告或截图。Cocos 测试依赖本机可用的引擎工具链及其缓存写入权限，避免与其他 Cocos 验收同时运行。整站脚本为隔离测试主动停用 Codex 进程，因此草稿截图可能出现 CLI 不可用提示，实际账号和模型连通性由整站验收另查。对比图需要 R5 的本机原始参考存在，缺少参考时仍可运行控件测量。证据归档脚本只在对应报告完整、并排图齐备后运行。

```powershell
node --test test/media.test.cjs test/media-design.test.cjs
node scripts/test-media-design.cjs
node scripts/test-media-replay.cjs
node scripts/test-media-browser.cjs
node scripts/test-media-shell.cjs
node scripts/test-media-cocos.cjs
node scripts/test-media-evidence.cjs
```

`test/media.test.cjs` 在独立 Node 进程执行 `scripts/test-media-api.cjs`。浏览器脚本使用简化的外层容器和真实 HTTP 工作区，整站脚本从 `/asset-library` 与 `/agent` 进入实际工作台。引擎脚本从果冻模板生成一次性副本，验收后清理该副本，保留报告和实际媒体样本。
