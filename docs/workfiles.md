# 工程文件、版本控制与模型补丁

本记录只判断工程管理的本机行为。交互层由 `portal/editor.js` 和 `portal/editor/` 承担。原站静态脚本能说明调用顺序、入参和部分状态，不能证明云端使用了哪种数据库、签名策略或 Git 服务。以下代码均为本地实现，未连接原站的工作区和远端仓库。

## 证据与统计口径

原站证据目录为用户提供的旧资料 `work`。用 UTF-8 文本读取原文件，偏移为 JavaScript 或 .NET 字符串偏移，可结合给出的关键词定位。

- **A** 见 `webjs/6bb96947e00539f2.js`，偏移约 21062 的 `files`、`searchFiles` 和 22385 的 `file`、`gitFile`、`gitStatus`、`gitDiff`、`gitGraph`。本表只计这七类读取。
- **B** 见 `webjs/99116627f5deab2c.js`，偏移约 651151、1441369 的版本冲突与文件保存，899218 的二进制写入，1317020、1320245 的目录操作，1323674 的 Git 图，1324780、1326565、1330399、1335585 的暂存、提交和同步，621636、1647315 的保存工作区。
- **C** 见 `web-operations.json` 和 `webjs/873ed46f8496399d.js` 约 590698。仅纳入文件写入 2 类、目录 3 类、Git 7 类、工作区保存 1 类、检查点 2 类，合计 15 类。这些是指令名，不是服务端源码。
- **F1–F8** 指 `test/workfiles.test.cjs` 的八组测试，依次覆盖文本与搜索、上传下载、移动与回收、检查点、恢复异常、路径、源码清单、真实 HTTP。
- **G1–G5** 指 `test/workfiles-git.test.cjs` 的五组测试，依次覆盖 Git 缺失、日常操作、三方冲突、删除冲突与快进、仓库隔离。
- **S1–S5** 指 `test/workfiles-sync.test.cjs` 的五组测试，依次覆盖独立裸仓推送和获取、分叉后人工合并、版本复核和操作锁、无法应用的链接、可移植历史包。测试只使用临时离线仓库。
- **B1–B5** 指 `test/workfiles-bundle.test.cjs` 的五组测试，依次覆盖分支选择、格式和容量、历史模板核验、确认过期及失败回滚、HTTP 导入后重启核对。历史恢复是本机新增能力，不额外增加原站操作数。
- **M1–M3** 指 `test/workfiles-agent.test.cjs` 的三组交叉测试，依次覆盖 Jelly 连续补丁与恢复、输入与版本约束、写入中断和并发内容保护。

关键验收项是同名文件不被静默覆盖、指定范围可恢复、变更与预览摘要一致、合并冲突可人工处理、工程间隔离和服务重启动作可复现。每组以全部断言成功为通过，远程服务不计入本机断言。

| 指标 | 分母与结果 | 置信度及边界 |
| --- | --- | --- |
| 界面还原度 | 未在此后端模块抽取像素或控件样本，未知 | 由编辑器单独报告浏览器证据 |
| 本机功能实测通过率 | 16 组基础测试、5 组同步测试与 5 组恢复测试，26/26 通过，部分通过 0，失败 0，阻塞 0，未测 0 | 本地文件、HTTP、Git、补丁落盘结果可信度高。默认 Windows 受限沙盒不能执行本机 Git 传输，单独获准后的实测见下文 |
| 后端可见行为替代覆盖率 | 7 类读取加 15 类操作，共 22 类。20 类完成对应的本机行为，20/22 约 90.9%，2 类部分替代。历史包下载不额外计入原站分母 | 中等。当前计入独立仓库之间真实推送和拉取。若要求同步到原平台，仍有这两项未接入，按该口径为 18/22 约 81.8%。云端私有实现覆盖率未知 |

## 逐项对照

“完成”使用本机可验证的能力数作分母。原站的远端行为到位程度另见每行缺口。

| 编号 | 原站页面与操作 | 证据来源 | 前端复用或重写 | 后端原有行为 | 本地实现与代码路径 | 测试步骤 | 预期结果 | 实际结果 | 证据 | 预计完成度 | 剩余缺口 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WF01 | 工程文件树、搜索 | A | 重写 `files.js`、`tree.js` | 列表和带 limit、cursor 的搜索 | `server/workfiles-io.cjs` 的 scan 与 `workfiles-routes.cjs` 的 search | 新建多级目录，搜索中文、大小写、同一行重复项，取下一页 | 文件树稳定，行列与下一页正确 | 通过 | F1、F7、F8 | 2/2，高 | 原站排序、分词和分页游标的内部表示未知 |
| WF02 | 打开工程文件 | A | 重写 `preview.js` | 按工作区和路径取文件 | `workfiles-io.cjs` 的 readProjectFile | 打开文本、图片或音频，修改路径和请求范围 | 返回内容、ETag 或二进制预览信息，保持工程隔离 | 通过 | F1、F2、F6、F8 | 1/1，高 | 文本超过 2 MiB 时仅给出元数据及下载 |
| WF03 | `file.write` | B、C | 重写 `preview.js`、`merge.js` | 提交路径、文本、expectedRevision，冲突后人工处理 | `workfiles-routes.cjs` 的 save、`workfiles-io.cjs` 的 atomicWrite | 同版本两次写、忙碌时写、恢复旧快照 | 后写冲突被阻止，前次内容保留 | 通过 | F1、F4、M2 | 1/1，高 | 无云端协同光标和远程锁 |
| WF04 | `file.binary.write` | B、C | 重写 `imports.js`、`archive.js` | 内容、哈希，可带 source/processing | `workfiles-routes.cjs` 的 decoded、save、bytesResponse | 载入二进制，下载整份与分片，尝试无效 Base64 与超限内容 | 原始字节一致，错误被拒绝 | 上传、下载及大小限制通过 | F2、F8 | 部分，中 | 此接口只接收处理后的字节，原站源素材处理流水线与云端归档未确认 |
| WF05 | `directory.create`、`directory.rename`、`directory.delete` | B、C | 重写 `files.js` | 创建、按版本改名和删除目录 | `workfiles-routes.cjs` 的 createDirectory、move、trash、recover | 移动资源与其 .meta，恢复含空目录的文件夹，制造同名冲突 | 元数据同步，恢复不覆盖同名文件 | 通过 | F1、F3、F5 | 3/3，高 | 删除改为本机可恢复回收站，无云端共享 |
| WF06 | Git 状态、历史文件、差异与图 | A、B | 重写编辑器版本面板 | 工作区状态、按 ref 读文件、diff、按父提交展示历史 | `server/git-local.cjs` 的 state、historicalFile、delta、log | 读取暂存与历史版本、分支图、二进制和三方冲突 | 提交 SHA、父节点、状态及差异对应真实 Git | 通过 | G2、G3、G4 | 4/4，高 | 只列入本机版本库，未取原站历史 |
| WF07 | `git.stage`、`git.unstage`、`git.discard` | B、C | 重写版本面板 | 对选定 paths 操作 | `git-local.cjs` 的 mutate 与 `git-local-repo.cjs` 的 reconcile | 暂存、再改文件、取消暂存、放弃跟踪与未跟踪内容、撤回放弃 | 遵循索引边界，放弃前有自动检查点 | 通过 | G2 | 3/3，高 | 以文件选择为单位 |
| WF08 | `git.commit` | B、C | 重写版本面板 | 有暂存时只提交暂存，否则提交所有改动 | `git-local.cjs` 的 commit 路径 | 同时制造暂存与未暂存内容，随后测试无暂存提交 | 第一轮仅暂存版本入库，下一轮包含其余改动 | 通过 | G2 | 1/1，高 | 本地 author 固定为 PlayCraft，没有远端身份签名 |
| WF09 | `git.merge.abort` | B、C | 重写合并面板 | 中止进行中的冲突合并 | `git-local.cjs` 中 abort、resolve 与 merge | 两分支同时改脚本和图片，分别中止、重做并选边 | 可还原合并前版本，二进制及删除冲突可解决 | 通过 | G3、G4 | 1/1，高 | 切换和合并前要求工作区干净 |
| WF10 | `git.push`、`git.pull` | B、C | 保留默认本地备份，`portal/editor/git-sync.js` 补充同步预览与确认 | 与上游同步并报告 ahead/behind | `server/git-local-sync.cjs`、`git-local-repo.cjs` 在单工程镜像和独立裸仓间执行 push、fetch 与快进 | 首次推送，产生独立提交并拉取，复核中编辑，分叉后手动合并，导出历史 | 防止过期覆盖，获取不改工程，快进前保留检查点，历史包可恢复 | 全部本机流程通过 | G2、G4、S1–S5、[浏览器 Y01–Y10](evidence/editor/sync-results.json) | 2/2 本机，中 | 未接原平台 Git、网络仓库和账号权限。工作台两仓仍在同一磁盘 |
| WF11 | `workspace.save` | B、C | 由工作台触发本机保存 | 保存工作区后刷新状态，云端细节未知 | `workfiles-routes.cjs` 的 save 分支写命名快照 | 传入工程摘要、改内容后重试旧摘要、重启服务 | 可持久化，旧版本会报冲突 | 通过本地保存、重启与恢复 | F8 | 部分，中 | 未同步 PlayCraft 云工作区和账号 |
| WF12 | `checkpoint.create`、`checkpoint.restore` | C | 重写 `history.js` | 创建和恢复版本，私有存储方式未知 | `server/workfiles-history.cjs` 的 capture、restore、applySelection | 创建、比较、选文件恢复、撤销恢复、检测损坏 | 全量恢复后源码摘要相同，部分恢复保留无关文件 | 通过 | F4、F5、F8、M1、M3 | 2/2，中 | 文件级检查点不改 Git 索引、对话线程和已有编译产物 |
| WF13 | 本机新增「导入 .bundle」 | 本机备份格式与回归记录 | `portal/editor/git-bundle.js` 新建 | 未发现原站同名本地导入接口 | `server/importer.cjs` 接收文件和创建工程，`git-local-bundle.cjs`、`git-local-pack.cjs` 审核和恢复分支历史 | 上传本机备份，选分支、取消、确认，重启切分支，再试受保护模板 | 只创建新工程，恢复准确提交，保留原工程，拒绝不完整历史 | 通过 | [B1–B5](evidence/workfiles/bundle.tap) | 本机 5/5，高 | 只支持符合当前模板和容量限制的完整 v2 包 |

## 数据、接口和恢复

所有路径相对于 `/api/projects/<id>/workfiles/`。查询参数中的工程文件名要做 URL 编码。写请求只接受 JSON，工程被构建或模型占用时返回 409。源码下载由 `/api/projects/<id>/source.zip` 提供。

| 接口 | 输入与返回 |
| --- | --- |
| `GET tree`、`GET file?path=...` | 树含文件及目录的 path、name、type、size、mtime、mime、binary、etag，另有 sourceHash。文件多返回 content、tooLarge、revision，二进制和超限文本的 content 为 null |
| `GET raw`、`GET download` | path 指定相对位置，支持 ETag、If-None-Match 和单段 Range。下载名使用 UTF-8，页面和脚本按文本隔离显示 |
| `GET search` | q 为字面量，case=1 区分大小写，mode=path 搜索路径，limit、cursor 分页。返回从 1 起算的行、列，摘录，truncated 和 nextCursor |
| `POST write`、`POST upload` | path、etag 和 content 或 base64。创建传 etag=null，更新用读到的 SHA-256。文本上限 2 MiB，上传原始数据上限 16 MiB。缺少版本返回 428，过期版本返回 409，超出上限返回 413 |
| `POST mkdir`、`POST move`、`POST delete` | 创建传 path。移动传 path、to、etag。回收传 path、etag。移动和回收 assets 下的文件或目录时自动带上同名 .meta |
| `GET trash`、`POST recover` | 列出回收记录，按 id 放回原位置。原位置被占用时保留两边内容，返回 409 |
| `GET asset-history` | 素材写入后按批次保存处理时间、相对路径、内容摘要、来源、处理工具与可选的素材和任务编号。图片和音频批处理验证工程内来源文件与类型后保留相对路径，可按原始文件查询。其他上传和素材库导入只保存来源文件名。失败批次不会产生成功结果 |
| `POST save`、`POST checkpoint`、`GET checkpoints` | 保存工作区可带 expectedHash、label，返回 status=saved、id、sourceHash、created、savedAt。手工检查点可带 label，列表含模型回合与来源 |
| `GET diff`、`POST restore` | 传 fromId 和可选 toId，省略后者则对比当前源码。恢复传 id、当前 expectedHash、可选 paths。响应给出 undoId、restored、sourceHash |
| `GET git/status`、`GET git/log`、`GET git/graph` | 返回当前分支、变更、冲突、本地备份状态。历史支持 branch、limit、offset 或 all=1，提交包含完整 SHA 和 parents |
| `GET git/file`、`GET git/diff` | file 传 path 和 ref。ref 可用 head、index、base、ours、theirs 或完整提交 SHA。diff 可传 path、staged=1 或 commit。指定 path 和 contents=1 时同时返回原文和修改后内容。base=HEAD 或 base=分支名时比较工作区全部变更，包含未跟踪文件 |
| `POST git/init`、`git/stage`、`git/unstage`、`git/discard`、`git/commit` | 初始化以现有可跟踪内容建立基线。新建 Remix 在分支名有效时切换到自己的 remix 分支。文件操作传 paths，提交传 message 和可选 stagedOnly |
| `POST git/branch`、`git/switch`、`git/merge`、`git/merge-abort`、`git/resolve` | 创建并切换、切换和合并传 name。中止无参数。手动解决传 path、side，后者为 ours 或 theirs |
| `POST git/restore`、`git/push`、`git/pull` | 历史还原传 commit 和可选 paths，写为未暂存改动。推、拉只作用于隔离仓库的本地备份引用 |
| `GET git/bare` | 查询独立仓库、当前分支、两端提交、已获取提交、源码摘要、领先落后数与各操作可用性。只读取状态，不创建裸仓，不触发推送和获取 |
| `POST git/bare/init`、`git/bare/push`、`git/bare/fetch`、`git/bare/pull`、`git/bare/branch` | 严格提交复核时看到的 branch、head、remoteHead、trackingHead、sourceHash 五项，空提交值保留 null。额外参数返回 400，缺项 428，状态变化 409 |
| `GET git/bare/diff` | 传 head 和 trackingHead，显示当前提交到已获取提交的补丁，最多显示 850000 个字符，含 binary 和 truncated 标记 |
| `GET git/bundle` | 导出含 HEAD 和所有本机分支的 Git v2 历史包。实际下载为附件，最大 128 MiB。未提交更改、单独的跟踪引用、检查点和会话不在包中 |

`PLAYCRAFT_HOME` 缺省由工作台决定。工程源码位于其下的 `projects/<id>/`。历史数据放在 `workfiles/<id>/`，其中 `objects` 按 SHA-256 去重，`checkpoints` 保存清单，`trash` 存回收条目，`git` 存 Git 数据，`git-tree` 是临时工作副本。备份整个工作台时应先停止服务，保留源码、这些目录和工作台状态文件。只导出源码 ZIP 不会带出历史记录。

Git 从 PATH 或显式 `PLAYCRAFT_GIT_BIN` 找到本机可执行程序，要求 Git 2.28 或更新版本。它使用独立镜像，不会在原工程目录运行，不读取原工程的 .git，不接通网络。禁用交互凭据、外部协议、钩子、外部差异驱动和用户 Git 配置。缺少 Git 时其他文件功能仍可使用。已保存的本机备份引用适合恢复工作流程，不能防止硬盘故障。

### 独立仓库和历史包

1. 在「版本」初始化 Git。在「同步与备份」中选择创建独立裸仓库，复核项目和分支，另行确认首次推送。默认的「推送」「拉取」仍指原来的本地备份。两套记录互不覆盖。
2. 新仓库固定为 `PLAYCRAFT_HOME/workfiles/<id>/git-bare`，无工作树。只有两条固定命令被允许使用本机文件传输。目标始终是镜像旁的 `../git-bare`，服务不接受网页提供地址、路径、Git 命令或凭据。不允许删除分支或强制推送。
3. 独立仓库出现新提交时，先点「获取」并查看差异。获取只更新本机对象及跟踪记录。工作区干净且可快进时才允许拉取，操作前自动创建检查点。若两端同时前进，可将已获取提交保留为 `incoming/<提交前十二位>`，从分支菜单手动合并并解决冲突，再复核推送。拉取后需重新生成预览。
4. 进程间使用 `workfiles/<id>/git-operation.lock` 排他锁。正常退出操作即时释放。意外断电后若提示 Git 操作锁，请先停止工作台，确认所有访问该工作台的 Git 进程都已退出，备份数据目录后只将对应工程残留的该锁文件另存移开。不要移除 Git 自身的索引或引用锁。
5. 「下载历史备份」可将已提交的多分支历史保存到其他磁盘。日常恢复直接使用下方网页入口。如需使用标准 Git 独立检验这份本机备份，可将命令中的示例路径替换为下载文件。`git clone` 目标应为空目录。若需要会话、未提交内容和本机检查点，请保留整套工作台数据。

```powershell
git bundle list-heads ".\download.bundle"
git clone ".\download.bundle" ".\restored"
git -C ".\restored" bundle verify "..\download.bundle"
git -C ".\restored" branch --all
```

### 在网页中恢复为新工程

打开「版本」中的「导入 .bundle」，或在「同步与备份」面板选择同名操作。使用可信的本机备份，核对文件大小、摘要、分支、提交编号与新工程名称，确认后再创建。工作台保留所有已提交的本机分支和原始提交 ID，选定分支作为新工程当前分支。若多个分支指向 HEAD 对应的同一提交，优先预选 main，也可手动切换。

新工程使用新的工作台编号、默认渠道配置和独立版本目录。为保持原始 Git 提交与文件字节一致，工程内 Cocos 包的名称及 UUID 保留。当前项目及其未提交编辑不会改变。恢复不会安装依赖、执行包内脚本、拉取外部资源、自动编译或创建新的上游备份。查看源码后可在网页中生成预览。

服务只接受 `POST /api/projects/<id>/importer/bundle/` 下的三项操作。

| 操作 | 限制及结果 |
| --- | --- |
| `inspect` | 以 `application/octet-stream` 上传文件字节。返回仅限当前工程使用的 10 分钟临时凭据、SHA-256、大小、分支头、提交数和默认分支。只在内存保留待复核的原始字节，全服务最多保留 12 份、合计 256 MiB |
| `discard` | JSON 中传 token。关闭或取消时释放当前记录，进程退出后也会失效 |
| `restore` | 仅接受 token、branch、head、name、confirmed。明确传 true 并复核提交。成功后令牌失效。项目同名或版本不符返回 409，过期、重复使用或跨工程返回 410 |

当前只接受带 HEAD 和本机分支的完整 Git v2 包，上传最大 128 MiB。上限为 64 个分支、1024 个提交、32768 个对象、历史对象总量 256 MiB。每个版本最多 4096 个文件、合计 128 MiB，单个文件上限 16 MiB。过深目录和展开过多的目录项会被拒绝。普通增量包、含外部引用、标签、子模块、链接或缺失对象的包不能直接导入。

服务先在独立临时对象库校验整个包，包括未选中的分支及历史版本。构建模板、工具、平台代码和主题实现须与本机匹配。项目配置只接受当前模板产生的参数。游戏脚本、资源、元数据、主题数据和部分普通说明文件按源码范围校验。检查失败时保留原工程。写入新目录后逐文件核对内容，恢复分支引用和索引，确认版本库没有未提交改动。最终保存失败时撤销本次产生的目录和项目记录。

文件修改只覆盖模板源码范围，由 `server/project.cjs` 的 sourceRootAllowed、excludedSourceName 和 validSourceName 统一约束，逐层拒绝链接和保留名称。模型写入进一步限制在游戏脚本、主题、允许的文本资源。`server/agent-actions.cjs` 以源码摘要、原文唯一匹配和文件摘要三次检查写入条件。保存现有文件、移动、回收、还原和 Git 大范围写回前会建检查点。恢复遇到损坏的对象即停止。恢复后需重新构建，再根据最新 sourceHash 检查预览是否对应当前源码。

## 实测与复查

在工程根目录执行以下命令即可复测。每个测试进程先将 `PLAYCRAFT_HOME` 设为 `.local/workfiles/` 下独立的 test 或 sync 临时目录，监听地址只使用回环地址随机端口。测试结束只清理本次创建的临时目录。

```powershell
node --test --test-concurrency=2 test/workfiles-agent.test.cjs test/workfiles-git.test.cjs test/workfiles.test.cjs
node --test test/workfiles-sync.test.cjs
node --test test/workfiles-bundle.test.cjs
```

2026-12-23 UTC 在 Windows、Node 24.20 和 Git 2.55 上执行。[基础文件与 Git 测试](evidence/workfiles/workfiles.tap) 耗时约 43.9 秒，16 项成功。[独立仓库与导出](evidence/workfiles/sync.tap) 耗时约 50.4 秒，5 项成功。[历史恢复](evidence/workfiles/bundle.tap) 耗时约 48.2 秒，5 项成功。三组最终结果均为 0 失败、0 跳过。另执行 `node --test test/agent-api.test.cjs`，8 项受控会话 API 测试通过，见[会话 API 原始结果](evidence/workfiles/agent-api.tap)。后者使用独立运行时替身，不纳入本模块 26 项统计或真实模型验收。

- F2 验证图片和音频处理记录的来源筛选，覆盖同工程文件、绝对路径、不存在的文件、普通上传与工具类型不匹配等情况。参见[编辑器浏览器验收 Q04](evidence/editor/batch-results.json)。
- F8 用真实 Jelly 模板测试 104 条文件和目录记录，上传 81920 字节，读取字节偏移 17 至 48，核对 ZIP 内文本与二进制，停止后用相同目录重新启动 HTTP 服务，确认处理历史、Git HEAD 与快照持续存在。末轮运行的初始摘要前缀为 `c9b084c3730e`，恢复后完全相同。新工程 UUID 会使其他运行生成不同摘要。
- M1 直接调用补丁执行器，目标与步数从 28、12 改为 35、15，续改为 35、18。分别恢复第二轮、第一轮前的源码并核对摘要。这组用例使用确定的补丁输入，真实模型、页面和游戏试玩由主流程另验。
- F6 首轮运行环境禁止创建实际硬链接和目录链接，测试自动使用 lstat 的链接属性分支。随后在独立临时目录用两个测试工程[重跑真实链接用例](evidence/workfiles/links.tap)，实际硬链接和目录联接的读写、遍历均被拒绝，外部工程文件保留，1/1 通过。这是 F6 的复测，不重复计入 16 组。M3 通过模拟文件占用稳定触发中断，并验证保留并发写入。
- G2 至 G5 使用真实 Git。G3、G4 模拟切分支、合并、快进时的文件占用，验证写回失败后原分支、索引和合并标记恢复。G4 用临时测试仓库预置一个更新的本地引用来验证快进。原站远端同步未接入。
- S1 至 S4 验证本地双仓。与 G4 的临时引用不同，独立仓库先产生本机对象库没有的新提交，再实际传输。S1 从 `0dbb40fed12f` 快进至 `28c32a0e32dc`。S2 人工合并有冲突的分叉后，两个仓库指向 `7b7acfcaefa4`。S3 和 S4 验证额外参数、过期复核、并行锁、配置修改、链接和未验证对象都会被阻止。
- S5 通过工作台 HTTP 服务下载 1017759 字节的 `.bundle`，新临时 Git 库校验并解包两个分支，草稿不在备份中。浏览器另一次[离线克隆验证](evidence/editor/git-bundle-proof.json) 恢复了 4 个分支。可查看[同步确认界面](evidence/editor/git-sync-review.png)、[已获取差异](evidence/editor/git-sync-diff.png)和[分叉处理](evidence/editor/git-sync-diverged.png)。
- Windows 受限沙盒首轮拦截 Git for Windows 的本机文件传输，返回 `NtCreateDirectoryObject` 和 `0xC0000022`。此环境下测试明确将依赖传输的 S1、S2、S4 列为跳过，服务返回 503。获准在正常用户权限下对临时仓库重测后上述 5 项全过，未读取用户凭据或访问外部仓库。
- B1 选择非 HEAD 的主分支，恢复 `ab91fe179e2b`，同时保留另一分支 `4aed2e5eb957`。B2 检查格式、损坏及超限。B3 将受保护的构建配置改动置于未选中分支的过去版本，再还原至正常，验证整体仍会拒绝。B4 检查取消、跨工程和超时，并模拟末次保存失败，确认撤销新项目及其 Git 数据。
- B5 通过工作台 HTTP 服务下载 1024831 字节的双分支包，恢复 `94e4cf2a84c8`，核对工程摘要 `507cff231962`、二进制文件和未提交草稿的隔离。停止并重启服务后，切回原主分支的摘要也完全一致，任务列表无自动编译。原始工程的草稿和提交保持不变。
- [编辑器浏览器验收 Z01–Z10](evidence/editor/bundle-results.json) 另测点击、拖入、检查、取消、复核与错误反馈。[两个分支、三次提交的恢复结果](evidence/editor/git-bundle-web-proof.json) 显示默认分支为 main，实际选择 version-two，恢复前后文件与所有提交 ID 一致，未调起编译任务。

### 恢复后的真实试玩

`node test/workfiles-bundle-preview.cjs` 只接受本轮自动新建的内置 Jelly 示例，不读取现有项目、外部脚本或备份。该补充验证独立于上面的 26 组接口和服务测试。脚本需要本机 Chrome 和可正常写编译缓存的 Cocos CLI。

[实际编译及操作记录](evidence/workfiles/bundle-preview.json) 显示，新工程恢复了全部 76 个文件，逐字节等于本次新建的内置示例，浏览器打开后仍有 0 个构建任务。测试在网页上另行点击「生成预览」，Cocos 冷编译用时 22.197 秒，构建编号 `d550d7c0ded9`。原工程、恢复工程和预览构建的源码摘要一致。点击相连果冻后得分从 0 增加到 4，剩余 11 步，收到本地 AppLovin 消息 `CHALLENGE_STARTED`。再次核对两套工程文件和提交，内容没有变化。此处未验证广告平台入库。

| 可试玩后的初始画面 | 点击后 |
| --- | --- |
| ![恢复的游戏初始为 0/28](evidence/workfiles/bundle-preview-before.png) | ![点击后为 4/28，剩余 11 步](evidence/workfiles/bundle-preview-after.png) |

## 外部服务复测条件

若将来获得正式的远端服务授权与接口契约，应在独立远端测试仓验证双向同步、分叉保护、身份审计与断网回退，在隔离云工作区验证保存后的跨设备恢复，并以有来源标记的素材确认处理参数和原始字节可追溯。当前本机功能无需这些服务。

## 完整工作台备份复查

需要连同暂存区、未提交文件和检查点一起保留时，使用工作台备份。`.bundle` 只保留已提交的分支历史。两种恢复方式分别验收。

[离线恢复记录](evidence/workfiles/recovery.json) 中 R01–R09 共 **9/9 通过**，耗时 29.892 秒，独立于前面的 26 组。用 `node scripts/test-workspace-backup.cjs` 可复测。脚本只在 `.local/recovery-*` 下创建临时应用与独立工作区，先设置 `PLAYCRAFT_HOME` 再加载模块。正常完成会清理本轮临时目录。需要本机 Git 能执行本地文件传输，全程无需网络、模型或已有用户工程。

| 复查项 | 实测结果 |
| --- | --- |
| R01–R03 备份和清单 | 内置 Jelly 示例有两个分支、两次提交、本机备份引用和独立裸仓。工作台备份共 387 个文件，6,730,405 字节，逐个核对大小和 SHA-256，命令行 `--check` 通过。 |
| R04 工作区迁移 | 暂时移走测试源目录后，用另一份应用加载恢复副本。提交保存 15 步，暂存版本 18 步，工作树草稿 19 步，中文未跟踪文件与 6 份检查点均保留。未检测到旧工作区绝对路径，未配置外部 Git 远端。 |
| R05–R06 恢复后继续开发 | 单独提交暂存版本，确认草稿不变，再提交草稿并切换两个分支。向副本的独立裸仓推送，模拟另一份提交后实际获取并快进到 `8d02c343f2ff`。 |
| R07–R08 还原和隔离 | 从两份指定检查点分别恢复至 15 步和 19 步，核对二进制样本、素材处理记录并取回已删除文件。原测试目录和备份保持逐字节一致。按同一备份编号再次恢复至不同新目录，两份恢复副本各自独立。 |
| R09 操作锁 | 持有真实 `git-operation.lock` 时，状态检查、内容清单、完整备份均拒绝继续，上一份已完成的备份仍可恢复。 |

本次仅复查同一台电脑中新目录接替旧目录的工程、文件及版本功能。测试工程没有构建和模型任务，未验证跨设备或云端恢复。
