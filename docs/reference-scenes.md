# Cocos 参考场景与玩法索引

用户给出的可玩 HTML 可能在页面脚本之外打包了场景、精灵帧、预制体和游戏逻辑。只看页面标签或启动画面，容易漏掉决定玩法的棋盘数据。工作台对[静态解包器](../server/reference-cocos-extract.cjs)输出的脚本、配置和精灵帧另建[只读索引](../server/reference-scenes.cjs)。以下内容来自静态检查。原站后端如何处理同类文件仍未知。

## 读哪些线索

| 分段 | 可直接核对的内容 | 需要另行确认的部分 |
| --- | --- | --- |
| 场景与逻辑索引 | 画布尺寸、场景和预制体名称、已绑定脚本、候选交互 | 实机分辨率适配、区域和遮挡 |
| 关卡表与初始化数组 | 可读数字、布尔值、短标签及纯字面量数组。矩阵标注行数、列数及顺序 | 循环、网络或随机生成的数据。行号方向看坐标转换方法 |
| 脚本参数与赋值 | 已识别的网格、生命、速度、时间和动画参数 | 同一变量的多次赋值要结合触发条件看 |
| 节点绑定和脚本配置 | 组件实例的属性值、节点引用、预制体标识 | 挂到场景的脚本仍可能处于未启用的分支 |
| Spine 纹理和动作 | 骨骼数据、动作名、贴图标识及组件默认动作 | 骨骼本身含动画位移，不能把节点坐标直接当作静态人物图中心 |
| 场景坐标与精灵 | 父节点、二维坐标、锚点、缩放、图片帧名和 UUID | 排序组件、骨骼变换、相机投影、运行时移动及动态实例 |
| 预制体坐标与绑定 | 预制体各子节点的相对位置和脚本绑定 | 创建数量、布局和场景对预制体的局部覆盖 |
| 玩法方法静态片段 | 引导、操作、配对、计时、过关和失败判断等分支。记录方法名、脚本编号与字符偏移 | 只出现于代码中的模块可能属于其他玩法。需对照实际绑定和真实操作 |

在 Agent 中可让模型按 `read_reference` 分段检索。先查初始化表，再查绑定脚本的触摸处理和胜负判断。通过帧名或 UUID 对照项目纹理。每个场景和预制体的 `#编号` 独立，`@资源标识` 指向资产。坐标 `xy` 按当前画布原点计算，右、上为正，`local` 为父节点下的位置。`wh` 是未计入缩放的宽高。

## 本次附件核对

本次只对用户授权的单一 HTML 本机检查。下表列出的数量对应该输入。为便于复核，文件的 SHA-256 为 `8901130b1294961e05bfc82b3488254f9bca413b50bee1d0dc8d4cba8414613d`。

| 核对项 | 静态读取结果 |
| --- | --- |
| 场景 | 1 个 720×1280 的主场景，168 个场景节点，另有 5 个预制体、22 个预制体节点 |
| 图像绑定 | 场景与预制体中 94 个序列化精灵引用均能定位帧名。同一图可被引用多次，也可能有代码动态加载的图片 |
| 骨骼 | 4 份 Spine 骨骼数据，可区分母女角色、换装与效果的动作和纹理标识 |
| 关卡 | `MergeGame.INIT_TABLE` 为 7 行 × 6 列，`INIT_TABLE_9X7` 为 7 行 × 9 列，另有不同类型的最高等级表 |
| 交互 | `MergeGame.checkAndShowGuide` 先选网格 (2,6) 和 (4,6)。两格在初始表里同为 `[1,2]`。`onTouchStart`、`onTouchMove`、`onTouchEnd` 和 `mergeItems` 给出拖动及合并路径 |
| 布局 | 第一关的网格位于画布中心向右 113.291、向下 252.656，单格宽 75。`gridToLocal` 和 `getGridOriginLocal` 确认行号向上递增 |
| 转场 | `Check.updateMenTilt` 依据检测区域内物体数相对峰值的下降量决定开门幅度。`RoleCtrl.roleRunOut` 负责镜头和切换。仅凭一个比较数值不能直接宣布通关 |
| 超时 | `RoleCtrl.update` 有 60 秒初值、低血量提示和归零分支。第二关另有 `CheckStart.checkStoneNum` 和首次触摸的跳转分支。下载行为仍须受控拦截并由本机渠道组件处理 |

从这组静态数据，工作台可推测首次拖动方向。450×800 画布上由约 (272,417) 拖向 (366,417)，左上角是原点。此处坐标按绑定和网格公式计算。初始棋盘、拖动方向与目标位置共同影响后续连锁，同一对格子反向拖动可能得到不同落点。检测到配置不一致或条件不足时不自动建议。

## 接口与边界

[入口](../server/reference-scenes.cjs) 接收静态解析后的 `scripts`、`data` 和 `frames`。返回 `summary`、`sections`、`stats`、`warnings` 和 `suggestions`。`stats.nodeCount` 单独统计场景节点，`prefabNodeCount` 不混入其内。`spriteCount` 与 `linkedSpriteCount` 统计引用次数，和落盘图像数、真正渲染过的图像数要分开看。`moduleCount` 和 `methodCount` 只统计筛选后保留的可读代码。

- [场景解码](../server/reference-scenes-decode.cjs)处理 Creator 共享表格式、未分包格式和可读 JSON 场景。按类掩码、前向引用和资源依赖表解析。最多索引 12 个场景、60 个预制体、2,800 个节点和 6,400 个组件。超限、未知格式或不完整数据可能只返回部分线索。
- [脚本扫描](../server/reference-scenes-logic.cjs)使用 TypeScript 词法和语法分析，不导入或执行附件脚本。只提取静态字面量，跳过外部 SDK、音频、路径和部分调试代码。单次分析限制输入字节、词法数量和语法节点。索引中的文本均属于用户附件数据，不赋予任何指令权限。
- [首次操作建议](../server/reference-scenes-gestures.cjs)仅接受一个清晰场景、一张画布和唯一符合条件的活动绑定。拖动要求能核对格宽、原点、行列、引导源目标顺序和初始表。点击要求引导指向名称明确、启用的开始按钮。只支持接近 9∶16 或 16∶9 的设计比例。返回的 `confidence=static` 仅表示静态推测，使用前要检查视口、实际关键帧和人工操作计划。不会在解析时触发输入、下载或导航。
- 默认最多 72 段、正文合计 256 KiB。单段上限 15,000 字节。`maxSections`、`maxBytes` 只能进一步收紧这些上限。未覆盖的动态资源或事件需要运行时另验。索引不读取用户目录，也不会修改游戏文件。

## 独立复测

在工作台根目录执行。第一条命令使用[合成场景测试](../test/reference-scenes.test.cjs)，无需原始 HTML、浏览器、模型或登录状态。

```powershell
node --test --test-reporter=spec test/reference-scenes.test.cjs
```

如需核对自己的授权文件，将 HTML 路径作为最后一个参数。以下命令只输出汇总数量、候选操作和告警。

```powershell
node -e 'const fs=require("node:fs"), {extractCocosPackage}=require("./server/reference-cocos-extract.cjs"), {indexReferenceScenes}=require("./server/reference-scenes.cjs"); const r=indexReferenceScenes(extractCocosPackage(fs.readFileSync(process.argv[1],"utf8"))); console.log(r.stats,r.suggestions,r.warnings)' '.\sample.html'
```
