# MergeGrid 棋盘组件

服务器把 `inspectMerge(sections)` 的结果传给 `kit(meta)`。只有 `meta.supported === true` 时才提供组件，其余情况返回 `null`。组件源码固定来自 `templates/helpers/MergeGrid.ts`，目标路径为 `assets/scripts/game/MergeGrid.ts`。关卡数值和方向顺序由调用方从独立的场景数据中传入。

## 接入

以下示例假设场景已提供 `level`、`maxLevels`、`rule`，并实现了创建节点和播放单步动画的函数。每次收到玩家的有效输入才开始处理，动画完成后再推进下一步。

```ts
import { MergeGrid } from './MergeGrid';
import type { MergePoint, MergeStep } from './MergeGrid';

const grid = new MergeGrid(level.table, maxLevels, rule);
for (const tile of grid.snapshot().tiles) createNode(tile);

let busy = false;
async function input(from: MergePoint, to: MergePoint | null) {
  if (busy) return;
  let step: MergeStep | null = to ? grid.drag(from, to) : grid.tap(from);
  if (!step) return;
  busy = true;
  try {
    while (step) {
      await animate(step);
      step = grid.next();
    }
  } finally {
    busy = false;
  }
}
```

- `table[y][x]` 是 `[kind, rank]`。行从下向上，列从左向右，左下角为 `[0, 0]`。构造函数按完整矩形填充棋盘，用 `maxLevels[kind]` 判断满级。
- `grid.at(x, y)` 返回 `{id, kind, rank, full, x, y}`，空格或越界返回 `null`。同一棋盘内可用 `id` 关联渲染节点，下落和升级都保留接收方 ID。
- `grid.matches(from, to)` 检查两颗不同棋子是否同类同级且未满级。手动拖动可跨格。满级棋子只接受点击移除。
- `grid.recommend()` 按列从左至右、列内从下至上返回第一个合法的 `{from, to}`。其中 `to: null` 代表点击。连锁待处理或无合法操作时返回 `null`。它只查询当前局面。

## 单步动画

`drag`、`tap`、`next` 每次成功时恰好移除一颗棋子，返回的 `MergeStep` 已包含这次下落。操作无效时返回 `null`，棋盘保持不变。

| 字段 | 用法 |
| --- | --- |
| `from`、`to` | 操作前的坐标。拖动时先把来源棋子移向原接收格，点击时 `to` 为 `null`。 |
| `removed`、`upgraded` | 通过 `removed.id` 移除节点。合成时按 `upgraded.id` 更新接收方等级，其坐标是下落后的最终位置。点击时 `upgraded` 为 `null`。 |
| `falls` | 每项为 `{id, from, to}`。同列从低处拖到高处时，接收方也会下落。 |
| `before`、`after` | 两份独立快照，包含棋子列表 `tiles`、从左至右的列高 `heights` 和总数 `remaining`。 |
| `automatic` | 仅 `next()` 产生的连锁步骤为 `true`。 |

初始棋盘不会自行连锁。每步下落后先按 `rule.preferred` 检查升级棋子的四邻，再逐列按 `rule.scan` 指定的右、上方向顺序检查相邻对。点击移除后直接逐列检查。查到匹配时 `grid.pending` 为 `true`，调用方需在动画完成时调用 `next()`，此时新的手动输入会被拒绝。动画时长、场景坐标和游戏进度均由调用方管理。

运行 `node --test test/replica-board-kit.test.cjs` 可在无引擎环境下检查类型和单步逻辑，并在自建矩阵上逐步对照 `solveMerge`。
