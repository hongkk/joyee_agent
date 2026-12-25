# Cocos Creator 网页资源静态读取

在参考区选择有权分析的单页 Super HTML，或提供[单入口目录和可玩 ZIP](reference-package.md)。后者应保留原有的 `src/settings.json` 和 `assets/<包名>/` 目录结构。普通页面继续使用[单页分析](reference-html.md)流程。

## 读取结果

`server/reference-cocos-extract.cjs` 导出同步函数。调用方传入 UTF-8 页面文本和可选的内存文件表，文件表使用 `unpackPackage` 返回的入口相对路径。

```js
const {extractCocosPackage} = require('./server/reference-cocos-extract.cjs');
const input = extractCocosPackage(htmlString, {files: bundle?.files});
```

识别依据为设置中的 `CocosEngine`、含 UUID 和路径等索引的资源配置，或资源包代码里的 `System.register` 虚拟模块。缺少这些标记时，`detected` 为 false，图片、脚本和数据集合为空。解析结果供本机隔离子进程继续索引场景、切图和整理可读代码。图片名称、脚本、纹理路径和场景文案都属于输入数据，不能直接作为目标文件名、可信操作说明或可执行代码。

| 字段 | 内容 |
| --- | --- |
| `images` | 每条含原始 Buffer、`path`、MIME、尺寸、SHA-256、UUID、名称、别名及来源。优先按包内逻辑路径命名，其次用单帧名称，再用文件名。同内容保留各自路径，以 `duplicateOf` 指向首张 |
| `frames` | Cocos SpriteFrame。用 `path` 匹配原图，`uuid` 和 `textureUuid` 匹配资源。保留原始 `rect`、`rotated`、`originalSize`、`offset`、`pivot`、`capInsets`。顺时针打包帧的实际占用宽高互换 |
| `spine` | 单列骨骼名、版本、动画名、骨骼与槽位数量、图集文本及 `regions`。Spine 的旋转与偏移约定独立于精灵帧。可用 `sourcePath` 和 `recordIndex` 回到场景文档 |
| `fonts` | 内嵌位图字体的字形、行高、偏移和字距。字形 `rect` 是裁切前的原始坐标，`textureRect` 是考虑裁切和旋转后的纹理坐标 |
| `scripts`、`data` | 每项保留 `path`、`text`、`origin` 和 `type`。主包优先。脚本另列 `modules`。编译后的脚本文本可能保留 TypeScript 模块名，不能据此推断已获得原始 TypeScript 源文件 |
| `bundles`、`engineVersion`、`launchScene`、`resolution`、`orientation` | 可用时提供包名、资源数、场景入口、引擎版本及设计分辨率和方向 |
| `stats`、`warnings` | 数量与字节统计、被略过的材料和超出预算的提示 |

## 支持范围和限制

- 仅读取明确提供的内存文件、`window.__res` 的 JSON 字符串表和第一份非空的 `window.__zip` Base64 标准 ZIP。配套文件优先，内嵌资源重名时保留首次出现的文件并提示。不会执行页面、展开动态表达式、访问链接或读取页面引用的磁盘文件。
- 支持 `assets/<包名>/config.json`、`index.js`、`import` 与 `native` 等目录和带版本号的文件名。按配置的 UUID、包内记录序号、纹理重定向及路径表关联资源。解析 Creator 编译的 JSON v1 记录和 CCON v1 头部声明的 JSON 文档。CCON 二进制尾部不进入文本结果。独立 `.fnt`、`.plist` 和 `.atlas` 以文本保存，外部 XML 实体不会展开。
- 独立音频按后缀在提取前跳过，脚本和数据里的常规音频数据链接会替换为省略标记。隔离试玩资源表使用 `.cconb` 的原始二进制和 `.fnt` 的 UTF-8 文本，MIME 分别为 `application/octet-stream` 和 `text/plain`。
- HTML 输入最多 100,000,000 字节。配套文件最多 512 份，单份内嵌 ZIP 最多 64 MiB，复用标准包的目录结构、压缩比例、展开长度和 CRC 检查。拒绝加密、特殊节点和嵌套压缩资源。单张表最多 4096 条，单项资源最多 32 MiB，计入的资源合计最多 96 MiB。严重超限抛出状态 413，调用方可保留页面初筛结果。
- 仅接收通过公共纹理校验的静态 PNG、JPEG、WebP。单图最多 8 MiB，合计 32 MiB，最多 512 条。PNG 扫描行展开预算为 128 MiB，压缩注释展开预算为 2 MiB。脚本与数据单项最多 8 MiB，总计 24 MiB。精灵帧和 Spine 区域各最多 4096 个，字形最多 2048 个。
- 被加密或运行时生成的资源、下载依赖、自定义序列化和无法确定纹理位置的记录可能缺失。静态索引不代表页面已完成试玩。原站私有后端实现未知。

## 回归证据

在项目根目录运行 `node --test test/reference-cocos-extract.test.cjs`。默认使用自制内存样例。将 `PLAYCRAFT_COCOS_HTML` 设置为本次授权样本的完整路径后，额外运行约定数字的样本核对。该文件不随测试发布。

2026-12-24 在本机验证了 12 项自制样例及 1 项授权 Super HTML 样本，13 项通过。覆盖普通页面、内嵌表和 ZIP、目录打包到隔离试玩资源表、带版本号的路径、CCON、旋转与字体坐标、音频排除、危险路径、坏 ZIP、展开上限、压缩 PNG 注释和异常 JSON。

授权样本为 Creator 3.8.3，设计尺寸 720 × 1280。静态读取获得 110 个图片路径、107 份不同内容、123 个精灵帧（10 个旋转帧）、5 张多帧纹理、4 组 Spine 的 519 个区域和 10 个数字字形。主脚本 170,449 字节，含 48 个模块。主要场景配置 2,785,187 字节，保留原文。另有 13 个独立音频条目被略过。结果只反映该样本的可读材料。
