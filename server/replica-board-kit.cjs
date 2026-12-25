'use strict';
const fs = require('node:fs');
const path = require('node:path');

// The inspector decides eligibility. Never interpolate attachment data into code.
function kit(meta) {
  if (meta?.supported !== true) return null;
  return {
    file: 'MergeGrid',
    module: './MergeGrid',
    path: 'assets/scripts/game/MergeGrid.ts',
    source: fs.readFileSync(path.join(__dirname, '../templates/helpers/MergeGrid.ts'), 'utf8'),
    description: [
      "import { MergeGrid } from './MergeGrid'; const grid = new MergeGrid(level.table, maxLevels, rule);",
      'table[行][列]=[kind,rank]，左下为原点。rule 含 preferred、scan 两组方向。坐标用 [x,y]。',
      'grid.at(x,y) 返回 {id,kind,rank,x,y,full} 或 null。grid.snapshot() 返回 {tiles,heights,remaining}。',
      'grid.matches(from,to) 判断匹配。grid.recommend() 返回可行的 {from,to} 或 null，to 为 null 表示满级点击。',
      '真实输入调用 grid.drag(from,to) 或 grid.tap(from)。非法返回 null。每步返回 {from,to,automatic,before,after,removed,upgraded,falls}。',
      'removed、upgraded 是棋子，点击时 upgraded 为 null。falls 为 {id,from,to} 数组。按 id 关联节点。',
      '每步动画结束后若 grid.pending 则调用 grid.next() 取下一步连锁，直至无待处理步骤再接收输入。'
    ].join('\n')
  };
}

module.exports = { kit };
