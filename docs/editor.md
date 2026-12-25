# 资产、代码、版本和已有工程导入

## 在网页上使用

在 Agent 右侧点「+」添加「资产」或「版本」。在「资产」搜索 `GameRoot.ts`，点铅笔后可以修改。Ctrl+S 或 ⌘S 写入当前项目。选中一段已保存的代码再点「添加选区到聊天」，聊天草稿会带上文件和起止行。编辑文件本身不会发送消息或自动编译。

文件列表支持左右键展开和返回、F2 重命名、Delete 移入回收站。拖动分隔线可调整宽度，也可以选中分隔线后用方向键、Shift + 方向键、Home、End，双击恢复 260 像素。文件上的右键菜单可以下载、移动、加入聊天。删除目录需再次输入目录名。恢复入口在列表的「更多操作 → 回收站」。

「多选 → 批量处理」可以混选图片和音频。处理成功后先检查预览，再确认保存目录和同名处理方式。「处理历史」显示写入工程的结果，选中「当前文件」可按已验证的原始素材路径或输出路径回看批处理记录。普通本机文件上传仅记录来源文件名。尚未保存的生成结果在「AIGC 任务」查看。「Agent 素材任务」有检查、优化和改编三个可编辑预设，只加入草稿。

本机 Git 可用时，工作台会自动为新工程建立独立版本库，启动时也会检查已有工程。若创建时缺少 Git，安装后重启工作台。仍显示「初始化版本库」时，可手动建立初始提交。

AI 回合有文件改动时，工作台会尝试把本轮净修改保存为一次提交。点击消息下方的提交编号，可以查看差异、关联构建和对应对话。已有手改或暂存内容与 AI 改动冲突时，消息会提示原因。请到「版本」核对工作区和暂存区。手动提交时，存在暂存文件就只提交暂存内容，否则提交全部更改。按 Ctrl+Enter 或 ⌘Enter 提交。

在「版本 → 最近提交」选择历史版本。「回滚并构建」会先比较当前提交和目标提交，确认后恢复文件，保留原提交历史，更新可用预览。也可以点「仅还原文件」将旧版本写成未暂存的更改，再自行提交和构建。两种操作都需要先处理已有修改。详见[对话、版本和构建](git-ui.md)。

面板顶部的拉取、推送同步项目内的本地备份。检查点可独立于 Git 使用，支持比较两份历史、恢复当前工程的选中文件或完整工程。通过检查点面板恢复后需要重新生成预览。

「新项目 → 已有代码仓库」支持复制本机工作区项目，或从「资产 → 下载当前目录」得到的可信源码 ZIP 创建新项目。导入后检查游戏逻辑与素材，再自行选择更新预览的时机。

### 同步与备份

点「版本」当前分支右侧的 ↑↓，或选「分支名 → 同步与备份」。数字表示当前分支相对项目内本地备份的领先与落后数。弹窗里单独显示独立裸仓库的状态。两份备份分开维护，均在本机，未配置网络仓库。

1. 初次在[同步面板](evidence/editor/git-sync-initial.png)点击「创建独立裸仓库」，复核工程和分支后创建。此时仓库为空。提交工程改动，再单独[复核推送](evidence/editor/git-sync-review.png)，检查[当前分支和备份提交](evidence/editor/git-sync-ready.png)。
2. 仓库有更新时点击「获取」，然后核对[当前、独立仓库和已获取的提交](evidence/editor/git-sync-fetched.png)，点[查看差异](evidence/editor/git-sync-diff.png)。获取只更新跟踪记录。只有当前分支可以快进且工作区干净时，才可确认拉取。拉取前自动保存检查点。
3. [两边分叉](evidence/editor/git-sync-diverged.png)时，点「保留为分支」创建 `incoming/<提交前 12 位>`，再选「打开分支菜单」手动合并。若复核期间工程、分支或提交发生变化，当前操作会被拒绝。刷新仓库状态、核对后再确认。所有操作也支持[窄屏](evidence/editor/git-sync-narrow.png)。
4. 要把仓库带到其他电脑，选「分支名 → 导出 .bundle」，或在同步面板导出。文件最大 128 MiB，含 HEAD 和所有本机分支的提交历史，可能含已删除的文件。未提交的修改、检查点和聊天记录不在其中。导出不要求创建独立裸仓库。两种本机备份都随本机存储保留，需异地保存时可自行保管导出的文件。

### 从 .bundle 恢复为新项目

1. 在「版本」选择「分支名 → 导入 .bundle」，也可从「同步与备份」进入。若本机 Git 可用且当前工程尚未初始化，版本页会直接显示「导入 .bundle」。小屏可从对话上方「+ → 版本」打开。
2. 在[导入窗口](evidence/editor/git-import-empty.png)选择文件或拖入本机导出的可信备份。工作台在本机检查完整历史，显示文件名、大小、SHA-256、分支数和提交数。文件名仅供参考，识别文件内容可通过摘要与自己的备份记录比对。
3. 在[分支选择](evidence/editor/git-import-choice.png)中选定要打开的分支，核对提交编号和最新说明，输入新的项目名称。若多个分支指向同一个 HEAD，默认优先选 main，仍可手动切换。检查结果 10 分钟内有效。支持[窄屏操作](evidence/editor/git-import-narrow.png)。
4. 点「查看并确认」。在[复核页](evidence/editor/git-import-confirm.png)选择「恢复并打开」才会创建新项目。恢复结束会打开新项目的版本页。展开「最近提交 → Git 历史图」可检查[全部分支与提交](evidence/editor/git-import-opened.png)。原工程的未提交修改和版本记录继续保留。

恢复会生成新的工作台项目编号和独立目录，保留所选提交的文件、原 `package.json` 名称与 UUID、全部本机分支和提交编号。项目类型为外部导入，渠道设置使用本机默认值。恢复不沿用原聊天、检查点、本地备份引用和未提交的改动。检查与恢复过程不运行包内脚本、钩子或构建。后续若手动编译，游戏脚本会参与构建，请先核对来源和内容。

仅支持工作台导出的完整 Git bundle v2。单个包最多 128 MiB、64 个分支、1024 次提交，解压后历史对象总量最多 256 MiB。每份提交树最多 4096 个文件、128 MiB，单文件最多 16 MiB，脚本与配置文本最多 2 MiB。所有提交都要与本机模板兼容。旧提交中修改过受保护的构建文件、平台脚本或钩子，即使最近一次已改回，也可能导致整包拒绝。仅需迁移游戏内容时，可用前述源码 ZIP 导入。

另外，在安装 Git 的环境中也能离线克隆到新的空目录。把示例中的 `playcraft-backup.bundle` 换成实际的下载文件名。第一条保留所有分支，第二条列出分支和提交，第三条检出默认分支。

```powershell
git clone --bare -- .\playcraft-backup.bundle .\Recovered.git
git --git-dir=.\Recovered.git show-ref --heads
git clone -- .\Recovered.git .\Recovered
```

## 复用依据

依据代码及截图，不推断原站私有服务端实现。偏移为旧资料 `work` 下文件按 JavaScript 字符串索引读取的位置。打包脚本中的框架、会话、遥测与网络依赖未载入本机页面。

| 代号 | 可复查位置和用途 |
| --- | --- |
| V | 原站 `files.jpg`、`git.jpg`，及 `56d1cf93c31bb028.css` 中的 `workspace-files` 和 `workspace-asset-browser` 规则。`portal/editor/reference.css` 保留对应声明，改为本地选择器和主题变量。 |
| F | `webjs/99116627f5deab2c.js` 的 563461–589970 附近，`f7`、`ge`、`gt`、`gr`、`gg`、`gx`，涵盖路径、类型、排序、文件树、视图和分隔线。`agent-zh.html` 465080、492403 附近是文件浏览器与目录文案。 |
| C | 同一脚本 546572–552112 附近的 `fE`、`fR`、`f$`、`fA`、`fB` 和 1442150 附近的保存快捷键。`42da1470a894ceb4.js` 13600、28510 附近是语言映射、ignore 与 GLSL 高亮、编辑器行为。 |
| A | `99116627f5deab2c.js` 1088150–1094800 的 `kn`、`ks`、`ko`、`kl`、`kd` 负责依赖和材质，1123070–1130450 的 `kN`、`kC`、`kE`、`kT`、`kz`、`kD`、`kO` 定义批处理默认值、转换与调度。1140952 和 1148546 附近分别为素材历史和任务。`agent-zh.html` 483253、484101、486131、487258、489582 附近是对应中文文案。 |
| G | `99116627f5deab2c.js` 的 645169 附近为 `xF` 差异视图，1322500 起的 `IE` 获取状态、图、提交与还原。`agent-zh.html` 444446 附近为版本文案。 |
| P | `agent-zh.html` 422020 附近的「已有代码仓库」和原站新项目入口。兼容性检查与还原范围来自本机 `templates/cocos` 和源码下载格式，未取得原站仓库服务源码。 |

## 验收口径

- 界面以 12 种状态为观察清单。资产加载、版本无改动有同状态原图，共 2/12 可并排核验。文件树、代码编辑、并发合并、媒体预览、素材批次、处理历史、版本差异、分支冲突、提交图、检查点共 10 种已有本机画面，待原站同状态视觉核验。已对照的两种状态各有细节差异，整体像素还原度未知。
- 功能以 100 项本机用例和 4 项外部依赖为分母。规则 R01–R12，文件 F01–F16，故障及媒体 I01–I13，批处理及导入 Q01–Q08，Git G01–G15，独立仓库及备份 Y01–Y10，网页恢复 Z01–Z10，真实主界面 S01–S07，项目接口 P01–P08，导入后实机试玩 B01。关键项为保存与冲突、工程隔离、合并提交、检查点恢复、离线与网页备份恢复、隔离导入、手动构建与实际点击。
- 本机通过 100/100。含 X01–X04 外部依赖为 100/104，约 96.2%。部分通过 0，失败 0，阻塞 4，未测 0。该比例只描述列明的用例，包含本机新增的同步与备份功能。真实系统剪贴板授权、所有编解码器的兼容性和陌生游戏脚本的行为均不在该数字内。
- 后端按下表 E01–E16 的 16 个可观察服务目标计数。E01–E12 已在本机提供并实测，12/16 即 75%。E13、E14 有本机替代但缺少远端，两项部分完成。E15、E16 两项外部服务尚未接入。只在浏览器运行的编解码和编辑规则不另计后端能力。更细粒度的接口与存储行为见 [文件及 Git 后端说明](workfiles.md)。
- 证据索引包含 [全量用例及状态](evidence/editor/summary.json)、[单元与接口](evidence/editor/unit-results.json)、[文件](evidence/editor/files-results.json)、[联调](evidence/editor/integration-results.json)、[批处理及导入](evidence/editor/batch-results.json)、[版本](evidence/editor/git-results.json)、[同步与备份](evidence/editor/sync-results.json)、[离线恢复记录](evidence/editor/git-bundle-proof.json)、[网页恢复](evidence/editor/bundle-results.json)、[网页恢复数据核对](evidence/editor/git-bundle-web-proof.json)、[真实主壳](evidence/editor/shell-results.json)、[导入试玩](evidence/editor/import-preview.json)。分组按操作目标估计，置信度来自源码定位和实测结果，不等同于原站后端代码覆盖率。

## 原站功能与本地实现对照

下列前端相对路径均以 `portal/editor/` 为根。文件接口以 `/api/projects/{id}/workfiles/` 为前缀。服务端由 `server/workfiles-routes.cjs`、`workfiles-io.cjs`、`workfiles-history.cjs`、`git-local.cjs` 等提供。编辑器入口为 `portal/editor.js`，主界面向其传递当前项目和页面类型。

| 编号 | 原站页面与操作 | 证据来源 | 前端复用或重写 | 后端原有行为 | 本地实现与代码路径 | 测试步骤 | 预期结果 | 实际结果 | 证据 | 预计完成度 | 剩余缺口 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| E01 | 资产列表、搜索、分栏 | V、F | 移植排序和宽度规则，重写 DOM | 列项目目录及搜索内容 | `tree.js`、`rules.js`、`ui.js`，`tree`、`search` | 展开、横向调整、过滤、搜索 260 行，切换大小写 | 分页可继续且点中正确行 | 首批 250 项，加载到第 260 行，区分大小写后 259 项 | R01–02、F01–03、I01、I10、[搜索图](evidence/editor/assets-search.png) | 本机主流程完成，高 | 原站分词实现未知 |
| E02 | 打开文件、图片、音频、视频和模型 | F、A | 复用类型和依赖规则，重写预览 | 返回文本、媒体内容及版本 | `preview.js`、`inspector.js`、`asset-rules.js`，`file`、`raw` | 快速切换，播放 WAV、WebM，打开 OBJ，检查 glTF 和关联贴图 | 忽略迟到响应，区分已有、缺失、内嵌和外部依赖 | 正确定位，媒体可播放，外部引用未发起请求 | R03、R08–10、I02、I04–06、I12、[模型依赖](evidence/editor/assets-inspector.png) | 样本完成，高 | glTF / GLB 检查上限 64 MiB、1000 项。其他编码依赖浏览器 |
| E03 | 改代码、加选区、保存与冲突合并 | C | Monaco、语言映射和三方合并规则，独立回退 | 按版本写文本，冲突后重新读 | `code.js`、`merge-rules.js`、`merge.js`，`write` | 修改后切项目、刷新、模拟另一个客户端写入、按 Ctrl+S | 保留草稿，冲突不能静默覆盖 | 独立编辑自动合并，相邻及冲突编辑可选边或手工处理，纯文本回退可保存 | R05–06、F03–07、F15、I03、I08–09、S02、[冲突图](evidence/editor/edit-conflict.png) | 本机主流程完成，高 | 2 MiB 文本上限。草稿仅当前浏览器会话。未复刻多人协作 |
| E04 | 新建、移动、重命名、删除与恢复 | F | 复用词条，重写状态流 | 变更工程内文件和目录 | `files.js`，`mkdir`、`move`、`delete`、`trash`、`recover` | 拖动文件至目录，删除后恢复，取消删目录 | 检查版本并移动关联元数据 | 内容无损，同名 .meta 随行，恢复可用 | F04、F08–09、I07 | 本机主流程完成，高 | 不自动改写游戏脚本里的路径引用 |
| E05 | 本机、目录、粘贴、ZIP 导入 | A、F | 复用目标规划，重写解包与冲突处理 | 按版本写入文件 | `imports.js`、`archive.js`，`upload`、`mkdir` | 上传重复文件、ZIP、目录，派发浏览器粘贴事件，核对字节 | 可跳过、保留两者、版本替换，保留层级 | 同名和目录组重命名、拖入、剪贴板事件通过 | R04、R07、F10–12、Q06–07 | 列明流程完成，高 | 512 项、单文件 16 MiB、总计 128 MiB。未请求真实系统剪贴板权限 |
| E06 | 多选、批处理、任务草稿、处理历史 | A | 移植队列和 WAV 转换规则，重写弹窗 | 持久化写入回执并可回看 | `batch*.js`、`asset-history.js`，`upload`、`asset-history` | 混选透明 PNG、音频与损坏文件，保存两项，修改和删除输出 | 成败独立，保留原件，历史只显示已保存结果 | PNG 为 256 × 128，WAV 为 16 kHz 双声道 8 位。批次及缺失提示可见 | R11–12、Q01–05、I11、[队列图](evidence/editor/assets-batch.png)、[处理记录](evidence/editor/assets-history.png) | 本机写入和历史完成，高 | 原站写入回执归档到云端，本机历史仅当前项目。单个输出降为 16 MiB |
| E07 | 下载文件、目录、多选及工程 | F | 复用界面层次，重写下载 | 原始字节与工程归档 | `files.js`、`imports.js`，`download`、`source.zip` | 下载并解包对照内容，将工程包导回 | 包含已保存未提交修改 | 原始字节和文件列表符合预期，源码可重建 | F12–13、S03、S06、B01 | 本机主流程完成，高 | 工程 ZIP 只含受管文件，不含依赖和 Git 历史 |
| E08 | 版本状态、提交图和差异 | G、V | 重写 Git 状态、图和 Monaco 对比 | 按分支/提交读变更 | `git.js`、`graph.js`、`code.js`，`git/status`、`git/graph`、`git/diff` | 左右和统一视图互换、窄屏、历史分支筛选 | 差异与文件一致，二进制提示清楚 | 真实分支图和历史提交可展开 | G01–02、G05、G13–14、[图](evidence/editor/git-graph.png) | 本机主流程完成，高 | 当前工程独立历史，不含原站远程仓库记录 |
| E09 | 暂存、撤销暂存、放弃更改 | G | 重写逐项/全部操作 | 更新暂存区和工作区 | `git.js`，`git/stage`、`git/unstage`、`git/discard` | 逐项、全部暂存与撤销，确认放弃 | 仅影响指定文件，放弃前有检查点 | 暂存区和磁盘状态均正确 | G03、G06、[对比图](evidence/editor/git-split.png) | 列明操作完成，高 | 按文件操作 |
| E10 | 输入提交说明并提交 | G | 复用有无暂存时的分支逻辑 | 创建提交 | `git.js`，`git/commit`、`git/log` | 有暂存时按 Ctrl+Enter，再提交全部 | 提交边界符合暂存状态 | 两次提交分别包含指定内容 | G04–05 | 本机主流程完成，高 | 本机作者身份与云账号无关 |
| E11 | 创建、切换、合并分支和冲突处理 | G、C | 复用三方合并，重写交互 | 分支、合并、中止及冲突文件 | `git.js`、`merge.js`，`git/branch`、`switch`、`merge`、`resolve` | 两支改同一行，先中止再合并 | 冲突可中止和重新解决 | 采用传入后产生双父提交 | G08–10、[合并图](evidence/editor/git-conflict.png) | 本机主流程完成，高 | 切换和合并要求干净工作区 |
| E12 | 检查点、历史比较和还原 | G、任务要求 | 本机新增恢复入口 | 还原已有内容，内部存储未知 | `history.js`，`checkpoints`、`diff`、`restore` | 两检查点比较、部分和全量恢复、确认前改工程 | 过期操作被拒，恢复动作也可撤销 | 并发保护、部分和完整恢复通过 | G11–12、[检查点图](evidence/editor/git-checkpoint.png) | 本机主流程完成，高 | 恢复后需重新编译 |
| E13 | 推送和拉取 | G | 保留顶部按钮，新增同步与备份弹窗 | 同步远程版本库 | `git.js`、`git-sync.js`、`server/git-local.cjs`、`server/git-local-sync.cjs` | 本地引用推拉，裸仓获取后对比、快进或手动合并，导出再离线克隆 | 每次独立操作先复核，拒绝过期快照，保留原有备份 | 本机通过，4 条分支离线恢复，无外部请求 | G07、Y01–Y10、X01 | 部分完成，高 | 外部 Git 传输与鉴权未接入 |
| E14 | 使用已有代码仓库创建新项目 | P | 主壳提供本机复制及 ZIP 入口，版本页新增 Git 备份导入 | 远程复用工程，具体实现未知 | `git-bundle.js`、`server/importer.cjs`、`server/git-local-bundle.cjs`、`server/git-local-pack.cjs` | 已有项目复制，ZIP 新建并手动试玩，完整备份选择分支后新建 | 工程隔离，符合模板，导入不编译 | 三种来源均通过。备份保留全部分支与提交 | P01–08、S05–06、B01、Z01–10、X02 | 部分完成，高 | 仅可信兼容模板，远程仓库未接入 |
| E15 | 链接导入 | A | 保留入口和本地替代提示 | 按用户操作读取单个公网 HTTPS 文件 | `imports.js` 使用已下载文件 | 检查可用受控下载代理 | 受限下载、取消和预览 | 阻塞，未向公网发请求 | X03 | 外部服务未接入，高 | 没有受控 HTTPS 下载代理 |
| E16 | 从云盘导入 | A | 保留无供应商状态和文件选择 | 服务商授权选择并复制资产 | `imports.js` 读取用户选择的本地同步目录 | 核对是否已配置服务商 | 授权后预览再导入 | 阻塞，未接入云盘 | X04 | 外部服务未接入，高 | 缺少供应商适配器和授权 |

## 已有项目导入的信任边界

`POST /api/projects/{id}/importer/clone` 接受新工程名和本机已有工程编号 `fromProjectId`。`POST /api/projects/{id}/importer/zip` 接受工程名和 ZIP 数据 `base64`。响应为 `project`、`imported`、`skipped`。ZIP 来源标为 `external`，本机复制保留原类型，旧项目缺少类型时按 `internal`。保留原工程，始终使用新 ID、模板配置和空构建记录。

- 只接受可信来源。导入阶段不会安装依赖、执行脚本或排队编译。导入的游戏脚本在用户后续构建和试玩时会运行，格式校验不能证明脚本安全。
- 需要 Creator 3.8.x、`@playcraft/adsdk` 或 `@playcraft/devkit` 依赖标识，以及非空的 `assets/scripts/game/GameRoot.ts`。接受直接工程根或一层包装目录。受管游戏脚本目录为 `game`、`core`、`ui`、`data`。可带 `assets/resources` 常用资源、`src/theme` 数据和主题资源。主题入口只允许指向一个合法的配套主题目录，其加载代码由本机模板生成。
- 标准场景、平台桥接、关键元数据、构建脚本与包配置由本机模板提供。自定义场景、编辑器扩展、额外依赖、自写构建链和旧会话不会迁移。工程需要这些内容时应检查 `skipped` 列表。ZIP 包只恢复兼容的游戏层文件。
- 不接受 URL、任意路径、符号链接、特殊文件、冲突路径、危险安装钩子、可执行配置、分卷、加密或 ZIP64。文件名须为 UTF-8。ZIP ≤64 MiB，最多 4096 项，展开后 ≤128 MiB，单文件 ≤16 MiB，源码或受解析配置 ≤2 MiB。只解压需要读取的条目，并核对这些条目的长度和 CRC。写入失败只回滚本次分配的新工程。
- 实测取隔离果冻工程，将目标改为 35 颗、步数改为 15，下载再导入。13 项写入、63 项跳过，导入后排队任务为 0。手动生成本地试玩，Chrome 在 390 × 844 上点按一组果冻，进度从 0/35 变为 5/35，提示剩余 14 步。初始 15 步来自导入后的源码，首帧显示操作指引。[点击前](evidence/editor/import-before.png) · [点击后](evidence/editor/import-after.png) · [构建编号和棋盘记录](evidence/editor/import-preview.json)。该用例记录本机构建检查及 `studioHost.loaded`，实际广告平台入库未验证。

## 视觉证据与差异

使用简体中文、深色、1 倍缩放。原站提供的是 980 × 1274 工具区局部图，按左 8、上 52 裁出 960 × 1203 的内容区域。本机 S01、S03 从实际 Agent 页面展开工具区，调整视口至同尺寸后截取 `#tool-content`。加载态通过延迟文件树请求保留，截取完成后放行真实请求。Git 空状态由隔离工程先初始化、提交基线和备份得到。

| 状态 | 对照 | 主要观察 | 仍可见的差异 |
| --- | --- | --- | --- |
| 资产加载 | [同尺寸并排](evidence/editor/compare-files.png) · [本机单图](evidence/editor/files-panel.png) | 左栏 260 px，搜索框、类型和排序、视图按钮、根目录与预览空态位置对应 | 原站留有标签页悬浮提示。本机有更多操作入口，使用转圈图标，字重、对齐和下拉框底色略有差异。 |
| 版本无改动 | [同尺寸并排](evidence/editor/compare-git.png) · [本机单图](evidence/editor/git-panel.png) | 左栏 256 px，分支与领先落后数、提交区、无改动提示和底部最近提交对应 | 本机增加检查点按钮，顶部悬浮提示状态、字体渲染和提交框边缘不同。 |

[像素测量](evidence/editor/visual.json) 为每个像素的红绿蓝通道绝对差再求平均，取值 0–255。两图整体分别为 1.486 和 1.435，左上 260 × 330 资产操作区为 3.491，顶部 960 × 194 版本操作区为 4.413。原图 JPEG 有压缩，背景占比大，图标、文字和交互应逐项核验，不能将均差折算成百分比。

其他本机样本包括 [实际目录](evidence/editor/files-loaded.png)、[代码](evidence/editor/files-code.png)、[浅色](evidence/editor/assets-light.png)、[图片](evidence/editor/assets-image.png)、[音频](evidence/editor/assets-audio.png)、[视频](evidence/editor/assets-video.png)、[模型](evidence/editor/assets-model.png)、[任务草稿](evidence/editor/assets-task.png)、[统一差异](evidence/editor/git-unified.png)、[窄屏列表](evidence/editor/assets-list-narrow.png)、[窄屏预览](evidence/editor/assets-narrow.png)、[窄屏二进制差异](evidence/editor/git-binary-narrow.png)。

## 测试和复核

本轮使用 Node 24.20、Chrome 159、Git、ffmpeg 和已安装的 Cocos 工具链。I/F/G/Q/Y 启动真实 HTTP 服务，隔离的薄页面只负责提供主界面上下文和本机静态依赖。I01 对第一次文件树请求返回 503，I02 故意推迟旧文件响应，F15 阻断 Monaco 资源以验证纯文本回退。Y09 模拟 413 和非本机目标，检查错误提示和拒绝访问。其他读写走服务端并核对文件。S 组直接打开真实 Agent 页面。测试使用临时工程、随机本机端口，不依赖用户工程和登录凭据。浏览器请求被限制到本轮测试服务，未向模型发送消息。

Y 组使用临时目录中的固定 Git 裸仓库，通过本机文件传输让独立仓库先更新，检查浏览器获取和拉取的实际效果。确认时传递 `branch`、`head`、`remoteHead`、`trackingHead`、`sourceHash` 五项。复核期间修改文件后，旧操作返回 409，刷新后需再次确认。首次受限环境阻止 Git for Windows 启动本机传输子进程，随后在获准的隔离临时项目中完成 10 项。下载的文件经过 `git bundle verify`、分支枚举、离线裸克隆和工作目录检出，逐一比对 4 个分支的提交编号与恢复后的文件，确认没有混入未提交改动。S03 在真实主面板另行验证了未创建独立仓库时的直接导出。证据仅保留验收摘要和界面截图。

Z 组直接打开真实 Agent 页面，用含两个分支、三次提交的备份，分别恢复非默认分支和默认分支。逐项对比分支、提交编号和源文件摘要，验证原工程未提交改动仍在。Z05 和 Z08 覆盖 1504 → 390 → 1504 像素窗口切换及全程 390 像素恢复。修复了窗口缩小时工具区隐藏原生弹窗导致无法操作的问题。Z09 对最终保存模拟异常，确认两个新目录均回滚，并检查只在早期历史中存在的不兼容构建配置也会阻断导入。

导入 API 前缀为 `/api/projects/{id}/importer/bundle/`。`POST inspect` 只收 `application/octet-stream` 的文件原始内容，返回限时确认记录与分支摘要。`POST restore` 接收 `token`、`name`、`branch`、`head` 和 `confirmed: true`，核对后创建新项目并消费该记录。取消使用 `POST discard` 并传 `token`。所有接口均拒绝自定义地址和查询参数。

```powershell
node --test scripts/test-editor-rules.cjs test/importer.test.cjs
node scripts/test-editor.cjs
node scripts/test-editor-git.cjs
node scripts/test-editor-sync.cjs
node scripts/test-editor-bundle.cjs
node scripts/test-editor-integration.cjs
node scripts/test-editor-batch.cjs
node scripts/test-editor-shell.cjs
node scripts/test-editor-import.cjs
node scripts/test-editor-evidence.cjs
```

最后一条命令要求前面各组结果完整且都通过。它再次运行规则与项目导入测试，按明确的文件名单从 `.local/editor` 归档，默认从 `.local/reference` 读取原站 `files.jpg`、`git.jpg`。可通过 `PLAYCRAFT_EDITOR_REFERENCE` 指定存放这两张原始截图的目录。B01 是真实编译，需要 Cocos 引擎的本机缓存目录可写。首次受限进程无法写入缓存，随后用获准的本机 Cocos CLI 在隔离项目完成，耗时约 65 秒。

回归时发现并修复了 Monaco Worker 资源路径、空文件换行、切换项目后 JSON 自动联想回调仍访问旧文档、差异视图宽度塌陷等问题。JSON 保留手动补全，关闭输入触发的自动建议。若确认合并的瞬间文件再次被写入，保留用户刚确认的手工结果，重新比较并等待确认。后台 Chrome 的画布录制偶尔产生空测试片段，现用 ffmpeg 生成固定样本，仍由浏览器真实解码和播放。主壳新增分享样式期间曾出现 CSS 类型错误，样式文件就位后 S01–S07 全组复测通过。

可进一步复核的外部依赖如下。

| 编号 | 缺少条件 | 接通后的验证方法 |
| --- | --- | --- |
| X01 | 已授权的专用远端 Git 和同步适配器 | 以测试仓库验证两份工作区的推送、快进拉取、冲突、拒绝权限和离线恢复，核对双方提交 ID。 |
| X02 | 已授权的仓库读取服务、兼容工程格式 | 从只读测试仓库选择分支，记录源提交，核查按白名单恢复及原仓库无写入。 |
| X03 | 受控公网 HTTPS 下载服务 | 以单个公开测试文件验证大小、进度、取消和确认后写入。登录页与重定向应拒绝。 |
| X04 | 云盘服务商适配器和授权 | 用独立测试目录检查选择、取消、授权过期、同名冲突与保存后回执。 |
