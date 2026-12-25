'use strict';
// The sample is authored in TypeScript. Edit exactly the numeric tokens in
// its top-level declarations, never evaluate user scripts or replace all digits.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { root, assert } = require('./project.cjs');
const gameFile = 'assets/scripts/game/JellyBoard.ts';
const sourceTemplate = path.join(root, 'templates/jelly/JellyBoard.ts');
const marker = '// PlayCraft Jelly bindings v1';
const labels = {
  prompt: ['开场引导', '点击相连的同色果冻', 'Tap matching jellies'],
  nudge: ['错误提示', '试试相邻的同色果冻', 'Try adjacent matches'],
  moves: ['剩余步数', '剩余 {moves} 步', '{moves} moves'],
  success: ['胜利标题', '挑战成功！', 'You win!'],
  failure: ['失败标题', '再试一次', 'Try again'],
  score: ['结算统计', '已消除 {score} 颗果冻', 'Popped {score} jellies'],
  download: ['下载按钮', '立即下载', 'Download'],
  retry: ['重试按钮', '再玩一次', 'Play again'],
};
const jellyColors = ['草莓', '柠檬', '蓝莓', '青柠', '葡萄'];

function parse(source) {
  if (!source || !source.includes('JellyBoard')) return null;
  const tree = ts.createSourceFile(gameFile, source, ts.ScriptTarget.Latest, true);
  if (tree.parseDiagnostics.length) return null;
  const entries = new Map();
  for (const stmt of tree.statements) {
    if (!ts.isVariableStatement(stmt) || !(stmt.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
      const name = decl.name.text;
      if (entries.has(name)) return null;
      entries.set(name, decl.initializer);
    }
  }
  const numeric = node => node && ts.isNumericLiteral(node) ? Number(node.text) : NaN;
  const array = node => node && ts.isArrayLiteralExpression(node) ? [...node.elements] : [];
  const side = numeric(entries.get('SIDE')), goal = numeric(entries.get('GOAL')), turns = numeric(entries.get('TURNS'));
  const cells = array(entries.get('level')), values = cells.map(numeric);
  if (side !== 6 || !Number.isInteger(goal) || !Number.isInteger(turns) || cells.length !== side ** 2 ||
    values.some(v => !Number.isInteger(v) || v < 0 || v >= jellyColors.length)) return null;
  const palette = array(entries.get('colors')).map(a => array(a).map(n => ts.isStringLiteral(n) ? n.text : ''));
  const bound = source.includes(marker);
  return {
    bound, goal, turns, side, live:bound&&source.includes('__PLAYCRAFT_LOCAL_JELLY_DRAFT__'),
    colors: jellyColors.map((name,i)=>({ name, value:i, color:/^#[0-9a-f]{6}$/i.test(palette[i]?.[1]) ? palette[i][1] : '#64748b' })),
    rows: Array.from({length:side}, (_,i)=>values.slice(i*side,i*side+side)),
    write({goal:g = goal, turns:t = turns, cells:grid} = {}) {
      const edits = [];
      function update(node, value, max, label) {
        assert(Number.isSafeInteger(value) && value >= (max===4?0:1) && value <= max,
          label + '不在允许范围内');
        if (numeric(node) !== value) edits.push({start:node.getStart(tree), end:node.end, value:String(value)});
      }
      update(entries.get('GOAL'), g, 9999, '通关目标');
      update(entries.get('TURNS'), t, 999, '步数上限');
      if (grid) {
        assert(Array.isArray(grid) && grid.length===side && grid.every(r=> Array.isArray(r) && r.length===side),
          '棋盘需要 6 行 6 列');
        cells.forEach((node,i)=>update(node, grid[Math.floor(i/side)][i%side], 4, '果冻类型'));
        assert(grid.some((row,r)=>row.some((v,c)=>row[c+1]===v || grid[r+1]?.[c]===v)),
          '初始棋盘没有相邻的同色果冻，请至少保留一个可消除组合。');
      }
      let result = source;
      for (const edit of edits.sort((a,b)=>b.start-a.start)) {
        result = result.slice(0,edit.start) + edit.value + result.slice(edit.end);
      }
      return result;
    },
  };
}

function fields(game) {
  if (!game) return [];
  return [['goal','通关目标',game.goal,9999,'GOAL · 需要消除的果冻数量'],
    ['turns','步数上限',game.turns,999,'TURNS · 每次有效消除扣除一步']].map(([key,label,value,maximum,description])=>({
      key:'jelly.'+key, fieldPath:['jelly',key], label, description, value, kind:'primitive',
      group:'jelly', groupLabel:'果冻消除', visible:true, editable:true, schema:{type:'integer',minimum:1,maximum},
      canReset:false, source:gameFile, connected:true,
    }));
}

function localized(game,locale,theme) {
  if (!game?.bound) return [];
  return Object.entries(labels).map(([key,[label,zh,en]])=>{
    const runtimeI18nKey = 'jelly_'+key;
    const value = theme[runtimeI18nKey]?.[locale];
    const defaultValue = locale.startsWith('zh') ? zh : en;
    return {
      key:'jelly.'+key, fieldPath:['jelly',key], label, description:'游戏内文案 · '+locale,
      group:'jellyText', groupLabel:'果冻文案', kind:'i18n', visible:true, editable:true,
      runtimeI18nKey, defaultValue, value: value ?? defaultValue, hasOverride:value!==undefined,
      canReset:true, schema:{type:'string',maxLength:120}, connected:true,
    };
  });
}

// Opt-in migration for the earlier bundled sample. Only known statements are
// changed. A user-altered drawing or language block must be merged by the user.
function upgrade(source) {
  const game = parse(source);
  assert(game && !game.bound, '当前果冻脚本不需要自动接入，或已不是受支持的示例。');
  const template = fs.readFileSync(sourceTemplate,'utf8').replace(/\r\n/g,'\n');
  const from = template.indexOf(marker), to = template.indexOf('// End PlayCraft Jelly bindings');
  assert(from > 0 && to > from, '没有可用的果冻参数模板。');
  const bindings = template.slice(from,template.indexOf('\n',to));
  const replacements = [
    ["const { ccclass } = _decorator;", bindings+"\nconst { ccclass } = _decorator;"],
    ["'#558cff', '#49c8ff'", "jellyColor('backgroundColor', 0x1c1c1c, '#558cff'), '#49c8ff'"],
    ["'#6147c6', '#412281'", "jellyColor('primaryColor', 0x4a90e2, '#6147c6'), '#412281'"],
    ["d * 0.27, '#52328b'", "d * 0.27, jellyColor('secondaryColor', 0x3498db, '#52328b')"],
    ["private pieces = level.slice();", [
      "private readonly goal = jellyTrialNumber('goal', GOAL, 9999);",
      "private readonly turns = jellyTrialNumber('turns', TURNS, 999);",
      "private readonly opening = jellyTrialBoard(level);",
      "private pieces = this.opening.slice();",
      "private guide = jellyGuide(this.opening, SIDE);",
    ].join('\n  ')],
    ['private moves = TURNS;', 'private moves = this.turns;'],
    ['Math.min(GOAL, this.score', 'Math.min(this.goal, this.score'],
    ['(this.score / GOAL) * 100', '(this.score / this.goal) * 100'],
    ['this.score >= GOAL ||', 'this.score >= this.goal ||'],
    ['this.pieces = level.slice();', 'this.pieces = this.opening.slice();'],
    ['this.moves = TURNS;', 'this.moves = this.turns;'],
    ['this.score >= GOAL) sdk', 'this.score >= this.goal) sdk'],
    ['(491 * this.score) / GOAL', '(491 * this.score) / this.goal'],
    ["this.score + ' / ' + GOAL", "this.score + ' / ' + this.goal"],
    ['const win = this.score >= GOAL;', 'const win = this.score >= this.goal;'],
    ["!this.started && [20, 21, 26, 27].includes(i)", "!this.started && jellyHints() && this.guide.includes(i)"],
    ["if (this.nudge) word(c, '试试相邻的同色果冻'", "if (this.nudge && jellyHints()) word(c, jellyText('nudge')"],
    ["'剩余 ' + this.moves + ' 步'", "jellyText('moves', this.moves)"],
    ["'点击相连的同色果冻', 0, -5, 41, '#fff'", "jellyText('prompt'), 0, -5, 41, jellyInk()"],
    ["if (!this.started) {\n      const wave", "if (!this.started && jellyHints() && this.guide.length) {\n      const wave"],
    ["x + 3.09 * d, y + 3.95 * d + 8 * wave", "x + (this.guide[0] % SIDE + 1.09) * d, y + (Math.floor(this.guide[0] / SIDE) + 0.95) * d + 8 * wave"],
    ["win ? '挑战成功！' : '再试一次'", "jellyText(win ? 'success' : 'failure')"],
    ["'已消除 ' + this.score + ' 颗果冻'", "jellyText('score', this.score)"],
    ["'立即下载', 0, 105, 48, 'white'", "jellyText('download'), 0, 105, 48, jellyInk()"],
    ["'再玩一次', 0, 220", "jellyText('retry'), 0, 220"],
    ["c.strokeText(text, x, y + 1);", "c.strokeText(text, x, y + 1, 485);"],
    ["c.fillText(text, x, y + 1);", "c.fillText(text, x, y + 1, 485);"],
  ];
  let next = source.replace(/\r\n/g,'\n');
  for (const [oldText,newText] of replacements) {
    assert(next.split(oldText).length===2,'果冻绘制代码已被改动，请在 Agent 中手动合并主题和文案绑定。');
    next = next.replace(oldText,()=>newText);
  }
  assert(parse(next)?.bound,'参数接入校验未通过。');
  return source.includes('\r\n') ? next.replace(/\n/g,'\r\n') : next;
}
module.exports = {parse,upgrade,fields,localized,labels,gameFile};
