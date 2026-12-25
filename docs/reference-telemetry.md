# 参考画面的场景观测

在隔离试玩中，按原有截图时间读取公开的 Cocos 场景。可以用它核对开局和操作后的直接子节点数量、界面切换、位置变化及几何范围。过关、失败和重试仍要用真实输入、事件和画面验证。单凭节点增减无法判定关卡结果。

## 在采集器中使用

对已有的 `captureHtml`、`captureBundle` 或 `captureBuild` 选项设置 `observeScene: true`，从返回值的 `telemetry` 读取报告。整局路线的 `captureJourney` 随原有快照采样。每次采集单独创建观测器。截图与场景读取并行发起，可能相差一个渲染帧。

~~~js
const { captureHtml } = require('./server/reference-capture.cjs');
const { telemetry } = await captureHtml(bytes, {
  width: 360, height: 640, readyMs: 3000,
  actions: [], times: [0, 800], observeScene: true,
});
console.log(telemetry.reason, telemetry.summary);
if (telemetry.observed) {
  console.table(telemetry.samples[0].groups);
  console.table(telemetry.transitions[0]?.changes || []);
}
~~~

上例在异步函数中运行，`bytes` 由调用方提供。底层 [观测器](../server/replica-telemetry.cjs) 的 `createTelemetry()` 提供两个方法。采集器在每个截图时间调用 `await sample(child, atMs, actualAtMs)`，最后调用 `result()`。仅传入现有隔离采集器的子框架。

## 怎样读报告

| 字段 | 含义 |
| --- | --- |
| `observed`、`reason`、`partial` | 是否至少读到一次场景、固定说明、有无漏采或明细截断 |
| `summary` | `frames` 为采样数，`observedFrames` 为有效采样数，`peakNodes`、`peakActive`、`peakVisible` 为各自峰值 |
| `samples[]` | `atMs` 是计划毫秒数，`actualAtMs` 是实际发起毫秒数。以采集器的启动等待结束为零点 |
| `samples[].status` | 只有 `scene` 可用于场景计数。其余状态包括 `no-scene`、`no-canvas`、`hidden`、`unknown` 和 `timeout`。这些时刻的空表和零计数均表示无观测 |
| `total`、`active`、`visible`、`unknown` | 本帧已读取的子节点数、层级激活数、投影与视口相交数、无法判定几何可见性的数量。场景根不计入总数 |
| `groups[]` | 每行按父路径统计直接子节点，和本帧使用同一组计数。优先列根与子节点较多的组 |
| `nodes[]` | 局部位置 `x/y/z`、角度 `angle`（度）、未缩放的 `width/height`、局部缩放 `scaleX/scaleY`。无法读到的数值为 `null` |
| `nodes[].screen` | 可见时给出投影的外接矩形 `[左, 上, 宽, 高]`，坐标以子框架左上为原点，单位为 CSS 像素。矩形保留超出视口的部分 |
| `cameras[]` | 启用状态、投影宽高、归一化视口 `[左, 下, 宽, 高]`。模式 `camera` 代表渲染相机，`2d` 表示使用公开的二维可见区域 |
| `omittedGroups`、`omittedNodes`、`omittedChanges` | 受报告篇幅限制而省略的明细数。计算帧间变化用的是截短明细前的记录 |

路径 `0` 指场景根。之后每一段是从零开始的子节点序号。例如 `0.2.1` 表示根的第三个孩子下的第二个孩子。核对静态布局时，从 `roots[2]` 开始，再查该节点的 `children[1]`。这些序号与静态文件中的对象编号含义不同。运行时插入、删除、重排和对象池复用会改变对应关系，需结合父组数量和位置核对。

## 差异与证据边界

`transitions[]` 只比较相邻且都可读取的两帧。`fromMs/toMs` 和 `fromActualMs/toActualMs` 分别给出计划与实际采样时间。

- `added/removed` 统计出现或消失的路径。`activated/deactivated`、`shown/hidden`、`moved/rotated/resized` 统计同一路径的变化次数。未知与已知之间的变化不计入显示或隐藏。
- `groups` 中各列为后帧减前帧的差值。`changes` 中只列有变化的字段。位置、尺寸与缩放给出增量，角度取 −180° 至 180° 之间的最短有符号差。激活及可见性给出新值。路径增减见 `state`。
- 遍历中断或结构不完整时，`added/removed` 为 `null`，省略分组增减，仍能比较两帧都读到的路径。节点的 `visible: null` 代表几何依据不足，例如无可用相机或无尺寸的容器。
- 几何检测考虑祖先激活状态、零缩放、透明度为零、相机遮罩、视口和矩形四角投影。多个相机取首个相交结果。遮挡、蒙版、透明纹理、绘制顺序及实际着色仍须看截图。上层移动可能改变子节点的屏幕矩形，同时保留其局部坐标。

## 资源和隔离边界

观测函数只在现有隔离子框架中读取公开的 Cocos API 和画布几何信息。遇到不可用的运行时会报告未知。它不查节点名、UUID、脚本变量、链接、网络记录或登录信息，也不改场景、触发动作或向页面提供宿主能力。宿主仅接收限定格式的状态和数值表，重新校验字段并构建路径。附件可以伪造自身场景信息，报告只作辅助观察。

每次最多 16 帧，每帧最多 8 台相机、24 层、2,048 个节点。遍历每 16 个节点检查一次 12 毫秒预算。单次子框架请求超过 220 毫秒时，宿主停止等待并跳过后续观测。该等待上限无法中断页面内已执行的脚本，浏览器由原采集器负责关闭。单帧响应最多接收 384 Ki 个字符，报告按紧凑 JSON 控制在 256 KiB 内。

用 `node --test test/replica-telemetry.test.cjs` 运行[模拟测试](../test/replica-telemetry.test.cjs)。测试只包含手工构造的通用场景，无需网络、浏览器、账号或参考文件。
