# 参数、关卡与 3D 模型

## 在网页上使用

在 Agent 右侧作品区域点加号，打开 **调整参数** 或 **关卡 / 场景**。模型可以从 **资产** 的文件预览或 **模型预览** 打开。果冻示例的目标、步数和初始棋盘会写回 `assets/scripts/game/JellyBoard.ts` 中原有的数字，保留脚本中的注释、玩法、埋点和其他修改。

1. 在调整参数里将通关目标设为 35，步数上限设为 15，开场引导改为“点击连接的果冻”，点校验。
2. 点击保存图标只写回源码。点击“保存并试玩”还会提交预览构建，构建失败时请查看构建记录，上一版画面可能仍可打开。
3. 关卡面板支持选择画笔、拖动涂色、撤销与重做。没有至少一组相邻同色果冻的棋盘会被拒绝。新建关卡会另存到当前主题的 `levels/`，点击“设为试玩关卡”才会将适用的棋盘、目标和步数设为果冻示例当前值。
4. 保存前自动建立检查点。发现外部修改时拒绝覆盖，先核对更新。没有保存的参数、关卡编辑保留在当前浏览器页面内存中，切换工作标签可恢复，完整刷新前请保存或导出。
5. 参数旁的断开图标表示该字段不被果冻游戏读取。下载和重试等果冻文案见“果冻文案”。通用模板的加载页和结算页配置是否生效由游戏脚本决定。新模板在没有显式语言时保留中文，指定 `?lng=en` 等语言时使用对应覆盖，未翻译的果冻文案回退到中文或英文。调整语言不会调用翻译服务。
6. 旧版果冻工程可点击“接入参数”。只替换已知代码片段并保留自定义通关目标等数值。如果绘制代码已修改、找不到原语句或脚本存在语法错误，将中止接入，请通过 Agent 合并。未选择接入时不会迁移已有工程。
7. 在参数、关卡空态点初始化，会将含目标和约束的需求填入当前 Agent 输入框。请在对话里确认权限并发送。已保存的数据会在回合结束后由[本机校验器](params-audit.md)复核。实际运行效果仍需在预览中确认。静态分析候选仅表示找到了常量及其同文件引用。
8. 模型预览中可调整视角、旋转、材质颜色、缩放、光照曝光、线框、动画和单个节点的旋转。预览参数按工程、模型路径、打包摘要保存在本地，源文件变化后不沿用旧参数。保存到工程会新建 GLB 资源，重新打开该模型可查看原始打包结果。导出 OBJ、FBX 时使用 Three.js 的 GLTFExporter，本地 GLB 和合并后的 GLTF 下载原始 GLB。截图可保留当前画面。预览版本不会自动改变生产模型。
9. 果冻模板已有对应源码的最新成功构建时，点草稿试玩可以查看未保存的目标、剩余步数、颜色、文案或关卡。在隔离试玩画面中修改的值不会取代已保存的作品。源码更改后先重新构建，工程不同或版本过时时草稿会被拒绝。
10. 点击模型页上方的“生成模型”或“从素材库选择模型”。在本机工作室生成并返回后可以直接预览，点“保存到工程”再写入资源目录。也可拖放本地 GLB、内嵌资源的 GLTF、OBJ 或 FBX，后两者会转为 GLB。预览上限 64 MiB，直接导入工程的单文件上限 16 MiB。可在面板用原始文件下载更大的已合包模型。
11. 在关卡页点“导入关卡 JSON、JSON5 或 YAML”，选择一个带棋盘或标量字段的对象，输入新的关卡标识。导入会另存为 Devkit 能识别的主题 JSON，原文件保持原样。需要直接修改原文件时，在工程内编写关卡声明，展开“数据文件”可查看实际数据、规则和绑定位置。
12. 选中路径起点，再选终点并点“连接”。可以从列表选择连线或单击画布上的边，再点“断开”。删除节点是否连带删除边由声明约束，未保存时可撤销。三维视图可选中物体，拖动轴移动、旋转或缩放，也可用下方数值精确修改。编辑角度按度处理。看不到工程模型时会标明用方块替代的数量。
13. 带动画的模型会显示进度条。拖到目标百分比会暂停，调高播放速度继续。带骨骼的模型可切换“显示骨骼”。进度、姿势、骨骼显示随本机预览版本保存。
14. 模型载入时可点“取消预览”，焦点在面板内时也可以按 Esc。切换模型、切换作品标签或关闭标签会结束上一项预览。取消后可点“重新预览”。如果文件、解码器或 WebGL 加载失败，先查看错误原因，再点“重试”。

## 对照与实现

来源限定为用户提供的网页脚本、正常界面截图、已安装 Devkit 与本机模板。未使用线上登录脚本或原站私有服务。原站文件名均相对于参考目录的 `work/webjs/`。行列按未格式化 UTF-16 文本定位。

| 编号 | 原站页面与操作 | 证据来源 | 前端复用或重写 | 后端原有行为 | 本地实现与代码路径 | 测试步骤 | 预期结果 | 实际结果 | 证据 | 预计完成度 | 剩余缺口 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P01 | 调整参数、按名称搜索、默认值回退 | 99116627f5deab2c.js 33 行 326837 列，56d1cf93c31bb028.css | 参照原 CSS 的 330 px 面板和 759 px 断点，重写控件 | 加载版本化字段目录、应用变更和检查 | portal/params/theme.js、server/params-theme.cjs | 搜索目标，输入 35，校验、保存 | 精确修改常量 | 通过 | [正式网页](evidence/params/params-ready.png) | 4/4 项可观察流程，高 | 非空原站图待核验 |
| P02 | 参数规则、资产与语言 | 873ed46f8496399d.js 5 行 27975、31822 列，13 行 121523、123342 列，95e1dab471d50815.js 1 行 42965 列 | 裁剪并复用目录、路径、显隐、语言解析与值校验 | 主题增量写入、持久化和素材选择 | server/params-reference.cjs、params-storage.cjs、params-theme.cjs | 复制主题，修改中英文，上传与清空 PNG | 保留其他语言，正确绑定文件 | 通过 | [浏览器记录](evidence/params/shell.json)、[单元记录](evidence/params/domain.txt) | 4/5 项已验证，中 | 远程生产服务和完整运行时热更新未核验 |
| P03 | 参数发现、补齐、新增与任务状态 | 99116627f5deab2c.js 33 行 74151、75738 列 | 保留入口、在当前会话预填需求，列出真实相关回合 | 原站登记任务、调用 Agent、单独核验 | server/params-candidates.cjs、portal/params/theme.js | 新建无参数工程，点击初始化，扫描脚本 | 预填聊天并定位候选源码 | 已从发现进入真实只读对话，列表保留回执 | [空态](evidence/params/params-comparison.png) · [实测](evidence/agent-audit/result.json) | 3/4 项实测，中 | 本机做静态核验，无原站专用质量回执 |
| P04 | 棋盘绘制、操作历史、创建和设为当前 | 873ed46f8496399d.js 5 行 44231、44353 列，13 行 72363 列，35fbf8a4069a7a06.css | 沿用事务引擎，重写网格交互 | 读取关卡契约、按版本提交 | server/params-levels.cjs、params-jelly.cjs、portal/params/levels.js | 拖动、撤销、复制、设为当前 | 预览和实际文件同步 | 通过 | [网格](evidence/params/levels-ready.png)、[空态](evidence/params/levels-comparison.png) | 4/4 个样例流程，高 | 自定义游戏仍需显式消费关卡文件 |
| P05 | 工程原生编辑声明、集合、连线、变换 | 873ed46f8496399d.js 13 行 40420、42667、43218、72363 列 | 复用声明、校验与命令批处理，重写二维和三维视图 | 按绑定读取数据、校验规则与选中项，支持扩展 | server/params-levels.cjs、portal/params/levels.js、portal/params/level-scene.js | 修改字段、增删排序、变换对象、连接与断开、资源校验、数据文件读写、三维轴拖动 | 按命令应用改动并拒绝成环 | 本机七组通过 | [单元记录](evidence/params/domain.txt)、[关卡网页](evidence/params/levels.json) | 7/8 组验证，中 | 未运行工程提供的扩展视图或校验脚本 |
| P06 | 模型准备、合包、预览、保存版本 | 873ed46f8496399d.js 13 行 176855 列，原站中文包 modelPreview | 原样保留 GLB 纯函数规则，Three.js 本机渲染 | 模型来源散列、准备、预览取消与质量回执 | server/params-models.cjs、portal/params/model.js | GLTF+BIN 合包、OBJ 转 GLB、FBX 读取、检查版本隔离和压缩网格 | 文件可加载和下载，依赖变更使旧版本失效 | 本机流程通过 | [OBJ](evidence/params/model-obj.png)、[FBX](evidence/params/model-fbx.png)、[压缩网格](evidence/params/models.json) | 5/6 组验证，中 | 缺少原站权威质量回执，ETC1S 已完成不透明单层样本验证 |
| P07 | 参数与关卡临时试玩 | 本地 Cocos 模板、原站 runtimeParameters 与 levelEditorBridge 前端调用 | 使用相同构建中的独立试玩画面 | 原站按可执行版本传递临时状态 | server/params-trial.cjs、portal/params/ui.js、templates/jelly/JellyBoard.ts | 在目标 35 的版本临时填 41，另改首格 | 画面变化，正式工程和最近成品不变 | 已通过果冻示例 | [参数](evidence/params/trial-params.png)、[关卡](evidence/params/trial-level.png) | 2/3 类验证，中 | 其他游戏需要自有运行时接入 |
| P08 | 关卡数据格式和提供器 | 873ed46f8496399d.js 5 行 40360 列和 13 行 46449 列 | 保留原声明结构，新增数据文件入口 | 服务端解析文档并按提供器处理 | server/params-documents.cjs、server/params-levels.cjs | 修改 YAML、CSV 和 TS，预校验、单次保存、刷新和制造冲突 | 不执行脚本，三份数据可同时写入，外部更新不覆盖 | 用原生 YAML 和本机静态声明通过 | [来源](evidence/params/sources.png)、[冲突](evidence/params/conflict.png) | 原生格式实测通过，外部提供器兼容度未知，中 | 提供器模块私有执行接口未知，本地采用固定声明 |
| P09 | 三维场景和二维连线 | 873ed46f8496399d.js 13 行 42667、43218 列 | 复用坐标绑定和命令规则，重写 Three.js 视图与连线按钮 | 校验变换和节点引用，按文档写入 | portal/params/level-scene.js、portal/params/levels.js、server/params-levels.cjs | 拖动模型、撤销重做、再编辑另一个对象，连接并尝试成环 | X 坐标从 5 变为 7，第二个对象保持独立，成环被拒绝 | 通过 | [拖动后](evidence/params/moved.png)、[路径](evidence/params/routes.png) | 本机交互两组均验证，原站视觉未知，中 | 三维单位和角度需要工程声明匹配 |
| P10 | 模型材质与动画 | 原站模型合包逻辑与本机 Three.js | 本机扩展压缩纹理转码、骨架和动画定位 | 本机按摘要保存预览状态 | server/params-basis.cjs、server/params-models.cjs、portal/params/model.js | 检查 UASTC 像素和双骨骼动画局部形变，恢复版本 | 已绑定区域变形，固定区域不变 | 通过 | [转码](evidence/params/uastc.png)、[骨骼](evidence/params/rig.png) | 两组本机扩展已核实，高 | 未知原站是否提供相同的进度定位 |

### 可复查的代码来源

- `server/params-reference.cjs` 从用户提供的两份脚本按摘要和边界提取纯函数，将浏览器打包器引用换成本机 Zod 4。它保留原来的函数名缩写，公开调用入口在文件尾。重建与核对工具为 `scripts/test-params-reference.cjs`，默认只读比较，显式传 `--generate` 才会更新产物。前端整包、远程请求和登录流程均不加载。
- 参数语言协议本身严格要求每行恰有 18 种语言。模板有少量语言的稀疏表，另有 th 和 vi。兼容层为校验器构造完整的内存视图，保存时仅写真实的基线翻译与明确覆盖值。原本缺失的翻译不会被伪造为已翻译。
- `server/params-storage.cjs` 使用工程文件模块的路径验证、哈希与原子写入。保存前校验当前输入文档的指纹，多个文件发生写入错误时恢复已写文件。源文件复杂到无法安全匹配时报告错误。多文件回滚仅覆盖受控的写入异常，进程被强制终止时请用保存前检查点恢复。
- 原版果冻脚本 SHA-256 前 12 位为 `1c515f5dde95`。在独立旧版副本上实测 `upgrade` 的成功输出与新版模板逐字节相同。新版保留源码常量、原始中文和默认配色，新增可编辑文案、颜色、提示切换和按棋盘自动定位消除组合的手势。模板的 `gameplay.difficulty` 未绑定果冻游戏，不能通过它改变得分规则。

## 接口、输入和输出

下列相对路径均接在 `/api/projects/:id/params/` 后。所有项目文件均须位于当前工作区的允许根目录下，写入前检查占用和版本。接口请求体统一采用 JSON，工程数据可按声明使用不同格式。配置和数据中的脚本不会执行。

| 方法和路径 | 使用方法 |
| --- | --- |
| GET list?locale=zh | 返回 status、theme、themes、fields、data、translations、locales、assets、sourceFingerprint。状态可能为 missing、invalid、schema_only、ready。没有实际消费的通用参数在果冻中标为 connected=false。 |
| GET candidates | 返回静态分析文件数、常量候选、文件、行号和同文件引用行。最多检查 120 份脚本、约 3 MB、80 项候选。 |
| POST verify 或 patch | 传入 sourceFingerprint、locale 和 changes。每项以 fieldPath 数组指定字段，赋值传 value，移除覆盖传 op=remove，本地化字段另传 locale。最多 256 项、64 KiB。verify 不写入，patch 返回 changed 和 checkpoint。 |
| POST theme 或 bind | theme 指定主题目录。复制时另传 copy=true、name。bind 显式升级旧果冻模板。均需 sourceFingerprint。 |
| POST upload、GET asset?path=... | 上传需 name、field、base64、sourceFingerprint。先导入主题目录，待参数保存后才会实际引用。只允许受支持图片与 MP4，校验文件头和扩展名，单文件上限为 16 MiB。 |
| GET levels?level=... | 返回关卡列表、编辑声明、文档、绑定、选中对象、组件状态、诊断、formats 与 sourceFingerprint。支持原生果冻、主题 JSON 或项目下的 level-editor.json / level-editor.json5 声明。 |
| POST levels/import | 传入 format 为 json、json5 或 yaml，以及字符串 content。解析并校验，仅返回 data，不写入工程。网页继续调用 levels/create 另存。 |
| POST levels/verify、levels/transaction | 传 level、sourceFingerprint、selection、commands。每条命令含 commandId、selection、input。前者验证并返回预览文档，后者正式保存。单次 64 条、256 KiB。 |
| POST levels/create、levels/activate | create 另传目录内唯一 name，可选 data 和 bridge。activate 把已验证的 6×6 主题棋盘、目标和步数写到果冻示例。 |
| POST draft、GET trial?draft=...&lng=... | 按 kind=params 或 levels 提交草稿及相应变更。只读当前工程、同源码摘要的最近成功构建。返回 15 分钟有效的内存编号，最多 32 份。返回 HTML 限于 sandbox iframe，禁止外部请求。不会把草稿保存到成品或工程。 |
| GET model、POST model/prepare | 枚举 GLB、GLTF、OBJ、FBX 文件。prepare 指定 path，返回来源、合包摘要、大小、几何信息与当前摘要对应版本。GLTF 外部依赖限同目录或下级目录中的缓冲区、图片，远程路径会被拒绝。 |
| POST model/cancel | `model/prepare` 的请求体和 `model/content` 的查询参数可携带同一个 `previewId`。取消时将该编号以 JSON 提交，响应含 `previewId` 和 `interrupted`。只有中止了本工程内仍在准备或读取的任务时才返回 true。编号为 8 到 80 个 ASCII 字母、数字、连字符或下划线。取消后短期内到达的相同预览请求返回 409。 |
| GET model/content、POST model/version 或 model/adopt | 均需 path 和 packedHash。version 传 appearance 保存预览选择。adopt 将 GLB 存入 assets/resources/models 并检查同名文件，重复采用同一内容不会覆盖已有文件。 |
| POST model/import | 传 name 与 base64，校验 GLB 2.0 文件头、声明长度、嵌入依赖和网格数据。只写资源目录，写前建检查点，重新加载后再次采用同一资源不会生成重复副本。 |
| GET model/transcoder | 只提供固定版本的本地 Basis 绑定代码文本。按 SHA-256 核对本地依赖，将动态生成 JavaScript 字符串的调用改为固定闭包，交给 Three.js 工作线程使用。请求不含项目源码。 |

```json
{
  "sourceFingerprint": "使用最新 list 接口返回的值",
  "locale": "zh",
  "changes": [
    { "fieldPath": ["jelly", "goal"], "value": 35 },
    { "fieldPath": ["jelly", "turns"], "value": 15 },
    { "fieldPath": ["jelly", "prompt"], "locale": "zh", "value": "点击连接的果冻" }
  ]
}
```

## 关卡原生格式和本机数据声明

原站的关卡协议允许每个文档指定 `path`、`schema`，另选 `format` 或 `provider`。数据可以是原生 JSON、JSON5 或 YAML。校验规则仍使用 JSON 或 JSON5。编辑声明写在工程内的 `src/level-editor.json` 等文件，已有果冻工程可从关卡下拉框切换到该声明。

以下是 `documents` 下的三个条目。完整编辑声明还需要绑定、命令、视图和选中对象，参见 [真实测试工程的创建代码](../scripts/test-params-levels.cjs)。

```json
{
  "area": {
    "path": "src/data/route.yml",
    "schema": "src/data/area.schema.json",
    "format": "yaml"
  },
  "shop": {
    "path": "src/data/goods.csv",
    "schema": "src/data/shop.schema.json",
    "provider": { "module": "src/data/csv.provider.json" }
  },
  "rules": {
    "path": "assets/scripts/data/Balance.ts",
    "schema": "src/data/rules.schema.json",
    "provider": { "module": "src/data/typescript.provider.json" }
  }
}
```

原站资料仅给出提供器路径、超时和文档约束。下列 `level-data` 文件是本地定义的替代方式，格式与远程服务的兼容程度未知。提供器本身只读取工程中的 JSON 或 JSON5。直接指定可执行模块时会在面板中提示更换格式。源文件、提供器和规则都纳入版本校验。

`src/data/csv.provider.json` 将表格内容映射成一个名为 `goods` 的数组。首行列名需与声明对应，`string`、`boolean`、`number` 和 `integer` 有独立校验。布尔值使用小写 true 或 false，整数限安全整数。支持引号、双引号转义与多行单元格。分隔符可选逗号、分号或制表符，TSV 的默认分隔符为制表符。

```json
{
  "protocolVersion": 1,
  "kind": "level-data",
  "format": "csv",
  "rows": "goods",
  "columns": { "id": "string", "label": "string", "price": "integer" }
}
```

`src/data/typescript.provider.json` 读取 `export const BALANCE = { settings: { bonus: 2, enabled: true } } as const` 中的 settings 字段。只允许数据目录下唯一的顶层常量。解析器读取 TypeScript 语法树，要求目标数据是可按 JSON5 解析的字面量。函数调用、变量引用和计算表达式都不会执行。可用目录为 `src/data`、`src/levels`、`assets/scripts/data` 或 `src/theme/<主题>/levels`。相同的 `root` 数组也可用于 JSON、JSON5 或 YAML 静态声明。

```json
{
  "protocolVersion": 1,
  "kind": "level-data",
  "format": "typescript",
  "constant": "BALANCE",
  "root": ["settings"]
}
```

- YAML 采用 1.2 核心类型，要求键为字符串，拒绝锚点、别名、显式标签、多文档及重复键。修改普通标量时按源文本区间替换。插入、删除和排序会重新输出结构，缩进或引号可能变化。集合按其标识字段保留已有条目上的注释。
- 一份编辑声明最多绑定 64 份数据，文档与规则解析后的 JSON 合计不超过 8 MiB，单个文本文件不超过 2 MiB。编码后会重新解析，并核对语义结果。提供器时间按本机解析和回写分阶段计量，超出预算拒绝应用，无法在同步解析过程中抢占执行。
- 三维场景同时展示至多 3 个，每个场景至多 300 个对象。模型加载上限为 12 个不同文件、32 MiB 和 100 万个合计显示顶点。超限或未绑定模型时退回方块，仍可查看位置和编辑数值。三维场景的资产按静态模型载入，骨骼和动画调试在独立模型预览中完成。
- `server/params-basis.cjs` 只接受 Three.js 0.174.0 包内固定 SHA-256 摘要的 Basis 适配代码。浏览器禁止动态执行 JavaScript 字符串，工作线程使用固定闭包调用 WebAssembly。更新 Three.js 后须重新核对绑定函数和压缩纹理测试。

## 验收与限制

### 覆盖统计口径

- 界面按 6 个状态列项。参数无定义和关卡无定义有可对照原图，已对照 2/6。参数编辑、棋盘编辑、模型预览、模型版本选择均已在本机操作，缺少同数据的原图，视觉还原度未知。两份原图的主体均为无工程内容的空态。
- 两张原图为 980×1274。对位时从 (8,12) 取 960×1243 作品面板，与 1920×1267 桌面下拖动分栏后的真实面板比较，不做缩放。参数和关卡面板平均逐通道绝对误差分别为 2.311 和 2.150，全部像素中任一通道绝对差值大于 20 的像素分别为 23,554 和 36,416，共计像素各 1,193,280。差异包括顶栏已有的标签、鼠标悬停提示、中文字体、换行、重新载入按钮，以及关卡新增的本机 JSON 快捷动作。空白背景占图像多数，该指标不能视作功能还原百分比。[原始统计](evidence/params/comparison.json)
- 后端替代按 10 组可观察工作流统计。已验证本机闭环的 8 组为参数发现与目录、字段校验与保存、主题语言与素材、棋盘编辑与写入、关卡声明及命令、模型来源检查与合包、模型版本保存与采用、[参数与关卡 Agent 请求的预填、执行及结果查看](params-audit.md)。部分支持的 1 组为运行时草稿预览。原站模型质量签收与云端验证 1 组依赖外部生产者。按严格闭环口径本地覆盖 8/10，不代表平台全功能。
- 本机测试按 25 个域测试、8 组正式网页操作、6 组原生关卡网页操作、7 组模型专项操作、8 组独立集成与 Cocos 测试计数。最后一组脚本复用了部分网页操作，分母代表测试用例数，不等于独立功能数。实际项目薄弱点另列，未用菜单存在证明通过。

### 关键证据与重测

- `node --test test/params.test.cjs` 在独立子进程设置工作区，覆盖 25 个测试，25/25 通过。[单元记录](evidence/params/domain.txt)
- `node scripts/test-params-shell.cjs` 启动正式 Agent 网页、独立工程和随机端口，操作初始化、预填、搜索、候选、复制、图片绑定、拖动涂色、撤销、新建、模型导出与窄面板。8/8 组通过。[浏览器记录](evidence/params/shell.json)、[窄面板](evidence/params/params-narrow.png)
- `node scripts/test-params-compare.cjs shell-<刚才的独立测试目录后缀>` 读取 `.local/reference/params.jpg`、`.local/reference/levels.jpg` 和刚才的截图，输出双图对照与误差。没有原图时请跳过视觉核验。
- `node scripts/test-params-reference.cjs "<旧资料的 work/webjs 绝对路径>"` 核验裁剪后的纯函数来源与当前文件。原资料目录不随产品分发。已核对的产物为 80,257 字节，含注释和出处。
- `node scripts/test-params-browser.cjs --build` 独立工作区构建并运行果冻示例，8/8 组通过。[集成记录](evidence/params/integration.json)、[构建摘要](evidence/params/build-excerpt.txt)、[GLTF 合包预览](evidence/params/model.png)。首次在沙箱内遇到 Cocos CLI 的 `editor/library/.internal` 写入权限错误。获得本机编译权限后，最终模板在 59.8 秒完成构建，编号 `e2675c7f5b48`。初始状态目标 35 颗、15 步、首格青柠，点击后变成 4 / 35 颗、14 步。指定 `?lng=en` 显示英文引导。测试在未保存时预览 41 颗的新目标与临时引导，另在棋盘草稿将首格改为蓝莓，逐次核对工程摘要和正式构建编号未变。[开局](evidence/params/game-board.png)、[点击后](evidence/params/game-play.png)、[英语](evidence/params/game-en.png)、[参数试玩](evidence/params/trial-params.png)、[棋盘试玩](evidence/params/trial-level.png)。
- `node scripts/test-params-model.cjs` 在正式 Agent 网页的独立工程内验证本地解码器和素材库联动。7/7 组通过。原始三角形坐标使用两种压缩方式生成，另有含一张 1×1 KTX2 纹理和位移动画的模型。渲染后中心像素实测 RGBA (109, 208, 170, 255)，可播放、停止动画，调整节点角度，保存与恢复预览并下载 PNG。另在本机工作室生成火箭模型，返回模型面板后从素材库重选，验证检查点、GLB 文件头、工程内重新打开和重复保存。浏览器没有请求外部地址。使用本机 Three.js 包内置的 WebAssembly 解码文件，Draco 和 KTX2 各限制一个工作线程，页面继续禁止动态执行 JavaScript 字符串。[测试记录](evidence/params/models.json)、[Draco](evidence/params/draco.png)、[meshopt](evidence/params/meshopt.png)、[KTX2](evidence/params/motion.png)、[节点旋转后](evidence/params/pose.png)、[本机生成](evidence/params/generated.png)、[导入工程](evidence/params/adopted.png)。
- 模型专项中的两组新增检查使用本机合成数据。4×4 UASTC 压缩 KTX2 由工作线程中的 Basis 转码器解码，画面中心 RGBA 为 (233, 26, 43, 255)。另外一个双关节模型的上端两点绑定子骨骼，进度从 0% 移到 50% 后，468×398 画面上半区 10,308 个像素达到差异阈值，下半区为 0。只统计红色通道绝对差值不小于 65 的像素，排除中间 4% 的交界区域。关闭再应用预览版本后，进度仍为 50%，保留骨架显示。[UASTC 纹理](evidence/params/uastc.png)、[起始帧](evidence/params/straight.png)、[变形帧](evidence/params/bent.png)、[恢复版本](evidence/params/rig.png)。
- `node scripts/test-params-levels.cjs` 在独立工程运行 6 组正式网页交互，6/6 通过。三个文件通过一次检查点提交，保留注释、新行、表格引号和 TypeScript 的其他语句。另测本地导入、三维场景、二维路径和脚本拒绝。产生两次预期拒绝，回环连接返回 400，外部改动后的保存返回 409。未请求外部地址，未出现页面脚本异常。[测试记录](evidence/params/levels.json)、[未保存](evidence/params/pending.png)、[保存后](evidence/params/saved.png)、[导入棋盘](evidence/params/imported.png)、[原始三维场景](evidence/params/scene.png)、[拖动后](evidence/params/moved.png)、[拒绝脚本](evidence/params/unsupported.png)。
- 以上五个测试套件共 54 组，完整通过 54，部分通过 0，失败 0，阻塞 0，未测 0。通过率为 54/54。数字仅涵盖这些实际用例，测试外的项目见下表。接口校验与实际游戏截图单独留证，不能以参数保存成功推断所有主题已接入游戏。

### OP37 模型预览取消专项

用户提供的网页脚本 `99116627f5deab2c.js` 第 42 行第 102087 列可见 `model.preview.cancel` 向 `model-candidates/preview/cancel` 提交 `previewId`。`873ed46f8496399d.js` 第 9 行第 30802 列声明此操作不修改工作区，也不占执行槽。本机使用上表的工程接口，复用相同的预览编号约定。网页脚本未提供原站排队、取消或质量签收的后台实现。

`node scripts/test-params-cancel.cjs` 在临时工作区执行独立专项，**16/16 组通过**。其中服务端 2/2，浏览器 14/14。此专项单独计数，以上五套测试的 54 项保持不变。[完整记录](evidence/params/cancel.json)、[分段进度](evidence/params/cancel-progress.png)、[主动停止](evidence/params/cancel-stopped.png)、[恢复预览](evidence/params/cancel-recovered.png)。

- 服务端直接调用处理器，在同一编号的两份工程预览并行时仅中止指定工程，复测重复取消、旧请求迟到、连接关闭、监听器清理和重新读取。取消编号保存最多两分钟，进程内上限 512 条。准备、计算摘要、读取依赖与交付结果之间会检查取消状态。单次同步读文件、计算摘要或编码仍需执行到下一检查点。
- 浏览器使用本机正式网页和测试脚本生成的模型。脚本延迟准备结果、列表、文件响应、解码器文件以及已转码的 Basis 工作线程消息，另模拟分段传输、超限响应和工作线程异常，并通过 WebGL 扩展主动丢失上下文。重选、关闭或切换标签后，旧数据、进度与错误都没有改写当前视图。本机文件选择器直接读取的文件可在浏览器里停止，无须向后端发取消请求。
- 本次记录有 7 次取消请求返回 HTTP 200，1 次真实文件请求被浏览器撤销，4 个迟到的响应体均已收到中止信号。页面记录了 26 次 WebGL 上下文创建与 26 次丢失、10 次工作线程创建与终止、22 次临时地址创建与撤销，结束时模型尺寸观察器为 0。画布关闭后绘制计数不再增加，工程快照不变。上述数字反映本次运行中可观察的资源生命周期，未测浏览器堆和显卡驱动的内存回收时间。

### 当前未覆盖的范围与本机替代

| 项目 | 本机行为和验证方法 | 尚须验证 |
| --- | --- | --- |
| 原站 Agent 任务执行、独立验证器及模型质量回执 | 预填本地对话，用户发送后由本机 Codex 执行，依据修改文件、测试和试玩结果验收。已用实际账号验证参数读取、关卡修改、核验及回退。 | 没有原站后台生产者和验收服务，无法签发或核对原始回执。 |
| 动态扩展和项目数据提供器 | 采用内置适配、JSON 或 JSON5 声明以及原生 YAML 数据。配有 `assets/scripts/data/levels.generated.ts` 的项目在编译临时副本同步主题关卡，需游戏自行消费关卡。 | 未执行项目提供的扩展脚本。具备正式插件接口说明及可复测资源后，可将所需能力映射到受控内置操作。 |
| 模型与资源渲染 | 已验证 GLTF 外部缓冲区和 GLB 合包、OBJ 导出、ASCII FBX 解码、Draco 和 meshopt 压缩网格、KTX2 原始像素、UASTC 和 ETC1S 压缩纹理、普通节点旋转、骨骼蒙皮、工作室生成与回填。 | 透明及多级 ETC1S 纹理仍需专门样本。外置 MTL 仍需先嵌入 GLB。 |
| 其他工程的文案与临时预览 | 检查字段绑定和脚本引用，改值后在正式构建中核对。 | 20 种语言对应存储选项，未核对每一种语言、字体、设备及渠道。通用工程不会自动获得果冻示例的运行时注入能力。 |

## 补测 ETC1S 纹理

[专项脚本](../scripts/test-params-etc1s.cjs)连续两轮复测，每轮 **3/3 通过**，部分、失败、阻塞及未测为 0，和原有 54 项分开统计。按 [Khronos KTX 2 规范](https://github.khronos.org/KTX-Specification/ktxspec.v2.html)附录 C、D 生成 349 字节、8×8 的不透明单层 ETC1S / BasisLZ 四色纹理。Basis 解码为 RGBA32 后，64 个像素均符合预期。

浏览器分别验证外置 KTX2 合包、下载 GLB 后重新打开、导入工程并重新载入。每轮在四个颜色区域各取 17×17 像素。三种状态的 3,468 个采样像素与独立 PNG 对照的最大通道差均为 0。嵌入的纹理字节不变。没有将画面背景或未抽样区域计入这一结论。[检查截图](evidence/params/etc1s-inspector.png) · [报告](evidence/params/etc1s.json) · [可导入的四色 GLB](evidence/params/etc1s.glb)。
