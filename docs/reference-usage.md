# 运行中的 Cocos 纹理使用证据

导入、加载与实际挂在画面内的精灵上是不同的步骤。对比试玩只统计采样时刻能从 Cocos 场景图核实的候选纹理。纹理计数不能替代画面对照和交互验证。

## 调用与结果

```js
const { captureBuild } = require('./server/reference-capture.cjs');
const actual = await captureBuild(buildDir, {
  width: 360, height: 640, readyMs: 3200,
  times: [0, 500, 1200, 2100, 3500],
  actions: [{ type: 'drag', atMs: 720, durationMs: 310,
    x: 292 / 360, y: 333 / 640, toX: 217 / 360, toY: 333 / 640 }],
  observeTextures: textures.map(({ index, key, stem, path, sha256 }) =>
    ({ index, key, stem, path, sha256 })),
});
const { observed, indices, samples, reason } = actual.textureUsage;
```

只在 `captureBuild` 传入 `observeTextures` 时增加观察。清单最多 1024 条。序号沿用清单中的非负整数，未填写时使用从 0 开始的数组位置。索引不得重复。用像 `textures/ref-a/hero/spriteFrame` 这样的资源键，或 `assets/resources/textures/ref-a/hero.png` 这样的资源路径，可减少同名误判。只有图名时必须能唯一匹配。

| 字段 | 说明 |
| --- | --- |
| `observed` | 至少一个可见 SpriteFrame 唯一匹配到候选纹理时为真。为假时使用量未知，不能按 0 张或已通过处理。 |
| `indices` | 多次采样的去重并集，按序号升序。重复节点、重复时刻和内容摘要相同的别名均只计一次。 |
| `reason`、`partial` | 说明观察结论。受遍历上限、缺少变换数据或场景暂时不可读影响时标记部分证据。 |
| `samples` | 每项含计划时间 `atMs`、实际截图开始时间 `actualAtMs`、状态、纹理序号及观察到的 Sprite 数和匹配数。 |
| `samples[].evidence` | `bundle`、`url`、`name` 分别表示通过资源包路径、原始资源 URL、唯一图名匹配的 Sprite 实例数。同图多用的实例数可以超过独立纹理数。 |

## 观察与边界

- 在隔离 iframe 内运行固定的只读观察函数，和截图并行发起。浏览器仍启用沙盒、离线请求限制、弹窗与下载拦截。候选清单留在服务端。没有新增 Node 绑定，也不需要游戏上报或修改用户源码。
- 读取运行中的场景根节点，只访问活动层级。排除无效、禁用、零透明度、零缩放、零尺寸和填充比例为零的精灵。用锚点、世界变换及相机投影检查相机层、深度、视口与画布范围。旧版二维场景可使用可见矩形回退。
- 优先从 SpriteFrame 及其纹理的 UUID 查找资源包路径。遇到动态合图，沿当前帧保存的源纹理查找，避免把整张图集中的其他资源计入。路径不可用时才尝试 URL 和唯一图名。遇到同名歧义或明确的路径冲突时不作猜测。
- 单次读取最多访问 8192 个节点、16 台相机、1024 个不同的 SpriteFrame。返回统计结果和序号，忽略脚本自报的加载数、节点名、任意日志及异常正文。SHA-256 用于在已核验的候选清单内去重，运行时并未对 GPU 纹理重新计算文件摘要。
- 相机边界检查无法排除所有被遮挡的像素、透明图片内部留白、遮罩或着色器裁剪。截图和场景读取并非同一 GPU 帧的原子操作。动画、随机特效和调度延迟会使每轮并集有小幅差异。无法访问 Cocos 场景、仅使用其他渲染器或没有唯一命中时会返回未知。

## 等待与复测

`captureHtml`、`captureBundle` 和 `captureBuild` 都支持整数 `readyMs`，取值 0 到 10000。它是进入隔离页后的最少等待毫秒数，原有的初始化等待计入其中。默认值 0 保留原有启动和非空画面检查。原有总预算仍为 26 秒加回放时长，回放最多 30 秒，超时或取消仍会关闭浏览器。

```powershell
node --test test/reference-capture.test.cjs test/reference-usage.test.cjs
node test/reference-usage.test.cjs --browser
```

第一条复测 15 项单元用例。第二条额外执行 3 项真实浏览器用例，依赖本机 Chrome 或 Edge、已存在的隔离测试构建 `.local/rescue-assets/cc-dSoGka`、映射表 `.local/rescue-assets/plan/manifest.json` 和 `.local/rescue-game/latest.json` 指向的本机构建。脚本只读取这些样例，证据写入 `.local/p0compare/usage`。

| 场景 | 观察结果 |
| --- | --- |
| `8b986fb9184a` 纹理对照 | 构建的原验收记录显示 131 张资源已加载。0、750、1500 毫秒均只观察到 4 张，序号为 52、99、106、108，分别是门、糕点、背景、手势。见 `atlas.json`。 |
| `0c0ef7dfb08f` 救援关卡 | 拖动后观察到 `CHALLENGE_STARTED`。五个时刻各有 27、28、29、33、28 张独立纹理，去重后 44 张，含输入清单的 34 张和角色序列的 10 张。屏幕外的门与未启用的失败面板未计入。见 `rescue-0c0ef7dfb08f.json`。 |
| `6ede32205d12` 救援关卡复测 | 实际取样为 0、508、1207、2112、3516 毫秒。交互触发 `CHALLENGE_STARTED`，命中 34 张输入纹理和 7 张角色序列帧，合计 41 张。各帧全部通过资源包路径匹配。见 `rescue-6ede32205d12.json`。 |
| HTML 和资源包延迟变色 | 脚本在 370 毫秒后变色，设置 520 毫秒最少等待，两种入口首帧均取得变色后的画面。 |
