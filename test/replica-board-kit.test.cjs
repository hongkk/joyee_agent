'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { kit } = require('../server/replica-board-kit.cjs');
const { inspectMerge, solveMerge } = require('../server/replica-merge-solver.cjs');

const file = path.resolve(__dirname, '../templates/helpers/MergeGrid.ts');
const rule = { preferred: [[-1, 0], [0, -1], [1, 0], [0, 1]], scan: [[1, 0], [0, 1]] };
let MergeGrid;

// Compile only the trusted helper in memory. No engine, project or attachment is loaded.
test.before(async () => {
  const program = ts.createProgram([file], {
    strict: true, target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.ESNext,
    lib: ['lib.es2017.d.ts'], types: [], noEmitOnError: true
  });
  let code;
  const result = program.emit(undefined, (_, text) => { code = text; });
  assert.deepEqual(result.diagnostics.map(d => d.messageText), []);
  ({ MergeGrid } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64')));
});

test('only a supported inspection selects the same static helper for any input', () => {
  for (const input of [undefined, {}, { supported: 'true' }, inspectMerge([])]) assert.equal(kit(input), null);
  const item = kit({ supported: true });
  assert.deepEqual(kit({ supported: true, levels: [{ table: 'untrusted' }] }), item);
  assert.equal(item.file, 'MergeGrid');
  assert.equal(item.module, './MergeGrid');
  assert.equal(item.path, 'assets/scripts/game/MergeGrid.ts');
  assert.equal(item.source, fs.readFileSync(file, 'utf8'));
  assert.match(item.description, /grid\.next\(\)/);
});

test('manual moves accept nonadjacent pairs, reject invalid drops and preserve old snapshots', () => {
  const table = [[[0, 1], [1, 1], [0, 2], [0, 1]]], limits = [2, 2];
  const grid = new MergeGrid(table, limits, rule);
  const before = grid.snapshot();
  table[0][0][1] = 2;
  limits[0] = 3;
  assert.equal(grid.at(-1, 0), null);
  assert.equal(grid.at(0.5, 0), null);
  assert.equal(grid.matches([0, 0], [3, 0]), true);
  assert.deepEqual(grid.recommend(), { from: [0, 0], to: [3, 0] });
  for (const dest of [[0, 0], [1, 0], [2, 0], [4, 0], [0, -1]]) {
    assert.equal(grid.matches([0, 0], dest), false);
    assert.equal(grid.drag([0, 0], dest), null);
  }
  assert.equal(grid.tap([0, 0]), null);
  assert.equal(grid.next(), null);
  assert.deepEqual(grid.snapshot(), before);
  const step = grid.drag([0, 0], [3, 0]);
  assert.equal(step.upgraded.full, true);
  assert.equal(step.upgraded.id, before.tiles[3].id);
  assert.equal(step.before.tiles[3].rank, 1);
  assert.equal(grid.matches([2, 0], [3, 0]), false);
  assert.deepEqual(grid.recommend(), { from: [2, 0], to: null });
  const tap = grid.tap([2, 0]);
  assert.equal(tap.upgraded, null);
  assert.deepEqual(tap.before, step.after);
  assert.deepEqual(tap.after.heights, [0, 1, 0, 1]);
});

test('a falling receiver keeps its ID and takes priority over an earlier scan match', () => {
  const grid = new MergeGrid([
    [[0, 1], [1, 1], [1, 1]],
    [[1, 1], [0, 2], [2, 2]],
    [[0, 1], [2, 1], [2, 2]]
  ], [3, 2, 2], rule);
  assert.equal(grid.next(), null);
  const target = grid.at(0, 2), middle = grid.at(0, 1);
  const move = grid.drag([0, 0], [0, 2]);
  assert.equal(move.automatic, false);
  assert.deepEqual(move.to, [0, 2]);
  assert.deepEqual(move.upgraded, { ...target, y: 1, rank: 2 });
  assert.deepEqual(move.falls, [
    { id: middle.id, from: [0, 1], to: [0, 0] },
    { id: target.id, from: [0, 2], to: [0, 1] }
  ]);
  assert.equal(grid.pending, true);
  assert.equal(grid.recommend(), null);
  assert.equal(grid.drag([0, 0], [1, 0]), null);
  assert.equal(grid.tap([2, 1]), null);
  const first = grid.next();
  assert.equal(first.automatic, true);
  assert.deepEqual(first.before, move.after);
  assert.deepEqual(first.removed, move.upgraded);
  assert.deepEqual(first.to, [1, 1]);
  assert.equal(first.upgraded.rank, 3);
  assert.equal(first.upgraded.full, true);
  const second = grid.next();
  assert.deepEqual(second.from, [0, 0]);
  assert.deepEqual(second.to, [1, 0]);
  assert.equal(grid.pending, false);
  assert.equal(grid.next(), null);
  assert.deepEqual(grid.snapshot().heights, [0, 3, 3]);
  assert.deepEqual(move.after.heights, [2, 3, 3]);
  assert.equal(move.after.remaining, 8);
});

test('a tap triggers gravity and the configured scan order, with no automatic taps', () => {
  for (const scan of [rule.scan, rule.scan.slice().reverse()]) {
    const grid = new MergeGrid([
      [[1, 1], [1, 1], [0, 2]],
      [[1, 1], [0, 1], [1, 2]]
    ], [2, 2], { ...rule, scan });
    const step = grid.tap([2, 0]);
    assert.equal(step.falls.length, 1);
    assert.deepEqual(grid.next().to, scan[0]);
    assert.equal(grid.pending, false);
    assert.equal(grid.snapshot().remaining, 4);
  }
});

test('invalid matrices, missing limits and ambiguous direction orders fail early', () => {
  for (const table of [[], [[]], [[[0, 1]], []], [[[0]]], [[[0, 0]]], [[[0, 1.2]]], [[[0, 3]]], [[[1, 1]]]]) {
    assert.throws(() => new MergeGrid(table, [2], rule), RangeError);
  }
  for (const scan of [[], [[1, 0], [1, 0]], [[-1, 0], [0, 1]], [[1, 1], [0, 1]]]) {
    assert.throws(() => new MergeGrid([[[0, 1]]], [2], { ...rule, scan }), RangeError);
  }
});

// Minimal synthetic input for the public inspector. The module text is only scanned.
function sections(table, maxLevels, dirs) {
  const rows = table.length, cols = table[0].length;
  const values = JSON.stringify(table), limits = JSON.stringify(maxLevels);
  const offsets = [...dirs.preferred, ...dirs.scan].map(([x, y]) => '{dx:' + x + ',dy:' + y + '}');
  return [
    { name: '[S] 关卡表与初始化数组', text: [
      '场景绑定 Sample.cells ' + rows + ' 行 × ' + cols + ' 列', values,
      '场景绑定 Sample.maxLevels 长度 ' + maxLevels.length, limits
    ].join('\n') },
    { name: '[S] 节点绑定和脚本配置', text: '#2 Grid  Sample(gridBg=#2)' },
    { name: '[S] 场景坐标与精灵', text: '#1 Canvas 原点 wh=600,600\n#2 Grid 父#1 xy=0,0 wh=' + cols * 30 + ',' + rows * 30 },
    { name: '[S] 脚本参数与赋值', text: '场景绑定 Sample  CELL_SIZE=30' },
    { name: '[模块] Sample', text: [
      'g.GRID_WIDTH=' + cols + ';g.GRID_HEIGHT=' + rows + ';g.CELL_SIZE=30;',
      'g.cells=' + values + ';g.maxLevels=' + limits + ';',
      'g.init=function(){this.setData(this.cells[row][col],this.gridToLocal(col,row))};',
      'g.setData=function(){return this.maxLevels[this.type]};',
      'g.canMergeWith=function(p){return this.type===p.type&&this.level===p.level&&!this.isMaxLevel};',
      'g.getMergedData=function(){return {type:this.type,level:this.level+1}};',
      'g.onTouchStart=function(p){p.isMaxLevel?(this.removeItem(p),this.tryAutoMergeAdjacent()):this.pick(p)};',
      'g.onTouchMove=function(){this.move()};g.onTouchEnd=function(a,b){if(a.canMergeWith(b))this.mergeItems(a,b)};',
      'g.mergeItems=function(a,b){b.setData(a.getMergedData());this.removeItem(a);this.tryAutoMergeAdjacent(b)};',
      'g.removeItem=function(){this.collapseAllColumns()};g.collapseAllColumns=function(){this.collapseColumn()};',
      'g.collapseColumn=function(x){const col=[];for(let i=0;i<this.GRID_HEIGHT;i++){const p=this.at(x,i);if(p)col.push(p)}col.forEach((p,y)=>this.setItemAtGrid(x,y,p))};',
      'g.tryAutoMergeAdjacent=function(p){const pair=this.findAnyAdjacentMergePair(p);if(pair)this.mergeItems(pair.a,pair.b,pair.b.gridX,pair.b.gridY)};',
      'g.findAnyAdjacentMergePair=function(){this.canMergeWith(this.GRID_WIDTH*this.GRID_HEIGHT,[' + offsets + '])};',
      'g.getGridOriginLocal=function(){const p=this.gridBg.worldPosition,w=this.GRID_WIDTH*this.CELL_SIZE/2,h=this.GRID_HEIGHT*this.CELL_SIZE/2;return [p.x-w+this.CELL_SIZE/2,p.y-h+this.CELL_SIZE/2]};',
      'g.gridToLocal=function(x,y){return [p.x+x*this.CELL_SIZE,p.y+y*this.CELL_SIZE]};'
    ].join('\n') }
  ];
}

test('manual inputs from solveMerge agree on tile, cascade count, column heights and remaining', () => {
  const tables = [
    [[[0, 1], [0, 1]], [[0, 1], [0, 1]]],
    [[[1, 2], [0, 1], [1, 1]], [[0, 2], [0, 1], [0, 2]]],
    [[[0, 1], [1, 1], [1, 1]], [[1, 1], [0, 2], [1, 2]], [[0, 1], [1, 1], [1, 2]]]
  ];
  let automatic = 0, taps = 0;
  for (const table of tables) for (const reverse of [false, true]) {
    const directions = reverse ? { preferred: rule.preferred.slice().reverse(), scan: rule.scan.slice().reverse() } : rule;
    const plan = solveMerge(sections(table, [3, 2], directions));
    assert.equal(plan.supported, true, plan.reason);
    assert.ok(plan.steps.length);
    const grid = new MergeGrid(plan.levels[0].table, plan.maxLevels, plan.rule);
    for (const step of plan.steps) {
      const move = step.to ? grid.drag(step.from, step.to) : grid.tap(step.from);
      if (!step.to) taps++;
      assert.ok(move);
      assert.deepEqual([move.removed.kind, move.removed.rank], step.tile);
      for (let i = 0; i < step.automatic; i++) {
        assert.ok(grid.next()?.automatic);
        automatic++;
      }
      assert.equal(grid.pending, false);
      const after = grid.snapshot();
      assert.deepEqual(after.heights, step.heights);
      assert.equal(after.remaining, step.remaining);
      assert.equal(move.before.remaining - after.remaining, step.removed);
    }
  }
  assert.ok(automatic > 0 && taps > 0);
});
