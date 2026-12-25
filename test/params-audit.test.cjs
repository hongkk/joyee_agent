'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const temp = fs.realpathSync(os.tmpdir());
const home = fs.mkdtempSync(path.join(temp, 'playcraft-params-audit-'));
process.env.PLAYCRAFT_HOME = home;
const p = require('../server/project.cjs');
assert.equal(p.home, home, '参数校验测试需要独立的 Node 测试进程');
const {audit} = require('../server/params-audit.cjs');
const jelly = require('../server/params-jelly.cjs');
const theme = require('../server/params-theme.cjs');
p.initialize();

test.after(() => {
  assert.equal(path.dirname(fs.realpathSync(home)), temp);
  assert.match(path.basename(home), /^playcraft-params-audit-[\w-]{6}$/);
  assert.equal(fs.lstatSync(home).isSymbolicLink(), false);
  fs.rmSync(home, {recursive:true, maxRetries:3});
});

const schema = 'src/theme/theme.schema.json5';
const data = 'src/theme/default/theme.data.json5';
const text = 'src/theme/default/theme.i18n.runtime.json5';
const stage = 'src/theme/default/levels/stage.json';
const game = jelly.gameFile;
function fixture(type) {
  const project = type ? p.makeProject('独立本机校验', type) : {id:p.shortId()};
  const dir = p.dirOf(project.id);
  if (!type) fs.mkdirSync(dir);
  const put = (name, value) => {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), {recursive:true});
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  };
  function run(kind, status, level) {
    const result = audit(project, kind, {level});
    assert.equal(result.status, status, JSON.stringify(result));
    assert.equal(result.kind, kind);
    assert.ok(result.summary.length > 0 && result.summary.length <= 80);
    assert.ok(result.checks.length > 0 && result.checks.length <= 8);
    assert.ok(result.checks.every(row => !!row.name && typeof row.ok === 'boolean' && !!row.detail));
    assert.equal(result.checks.every(row => row.ok), status === 'passed');
    assert.ok(Buffer.byteLength(JSON.stringify(result)) < 4096);
    assert.equal(JSON.stringify(result).includes(home), false);
    assert.equal(result.sourceHash, p.snapshot(dir));
    return result;
  }
  return {project, dir, put, read:file => fs.readFileSync(path.join(dir,file),'utf8'),
    params: status => run('parameters', status), level:(status, key) => run('level', status, key)};
}
const notes = result => result.checks.map(c => c.detail).join(' ');
function inventory() {
  return fs.readdirSync(home, {recursive:true}).sort().map(name => {
    const file = path.join(home, name), stat = fs.lstatSync(file);
    return [name, stat.mtimeMs, stat.isFile() && p.sha(fs.readFileSync(file))];
  });
}

// Recover the original fixture solely from the shipped template. Check both
// the recorded old digest and the real migration round trip before using it.
function legacy(source) {
  return source.replace(/\/\/ PlayCraft Jelly bindings v1[\s\S]*?\/\/ End PlayCraft Jelly bindings\r?\n/, '')
    .replace(/jellyColor\('[\w]+', 0x[\da-f]+, ('#[\da-f]+')\)/g, '$1')
    .replace(/private readonly goal = jellyTrialNumber[\s\S]*?private guide = jellyGuide\(this\.opening, SIDE\);/, 'private pieces = level.slice();')
    .replaceAll('this.goal', 'GOAL').replaceAll('this.turns', 'TURNS').replaceAll('this.opening', 'level')
    .replace('jellyHints() && this.guide.includes(i)', '[20, 21, 26, 27].includes(i)')
    .replace('if (this.nudge && jellyHints())', 'if (this.nudge)')
    .replace('!this.started && jellyHints() && this.guide.length', '!this.started')
    .replace('x + (this.guide[0] % SIDE + 1.09) * d, y + (Math.floor(this.guide[0] / SIDE) + 0.95) * d', 'x + 3.09 * d, y + 3.95 * d')
    .replace("jellyText('moves', this.moves)", "'剩余 ' + this.moves + ' 步'")
    .replace("jellyText('nudge')", "'试试相邻的同色果冻'")
    .replace("jellyText('prompt')", "'点击相连的同色果冻'").replace('41, jellyInk()', "41, '#fff'")
    .replace("jellyText(win ? 'success' : 'failure')", "win ? '挑战成功！' : '再试一次'")
    .replace("jellyText('score', this.score)", "'已消除 ' + this.score + ' 颗果冻'")
    .replace("jellyText('download')", "'立即下载'").replace('48, jellyInk()', "48, 'white'")
    .replace("jellyText('retry')", "'再玩一次'")
    .replaceAll('y + 1, 485);', 'y + 1);');
}

test('新版果冻读取实际值和源码摘要，成功、失败都不修改任何文件或创建检查点', () => {
  const f = fixture('jelly'), original = f.read(game), before = inventory();
  const previous = f.params('passed');
  assert.match(notes(previous), /目标 28 颗，步数上限 12 步/);
  assert.match(notes(previous), /新版果冻绑定/);
  assert.match(notes(previous), /未接入/);
  assert.match(notes(previous), /默认素材引用缺失/);
  assert.match(notes(f.level('passed')), /6×6.*相邻同色/);
  assert.deepEqual(inventory(), before);
  f.put(game, original.replace('GOAL = 28', 'GOAL = 35').replace('TURNS = 12', 'TURNS = 15'));
  const updated = f.params('passed');
  assert.notEqual(updated.sourceHash, previous.sourceHash);
  assert.match(updated.summary, /目标 35 颗，步数上限 15 步/);
  assert.match(notes(updated), /目标 35 颗，步数上限 15 步/);
  assert.match(notes(f.level('passed','jelly')), /目标 35 颗，步数上限 15 步/);
  f.put(game, original.replace('GOAL = 28','GOAL = 0'));
  const invalid = inventory();
  assert.match(f.params('failed').summary, /jelly.goal.*范围/);
  assert.match(notes(f.level('failed')), /范围|约束/);
  assert.deepEqual(inventory(), invalid);
});

test('旧版果冻保留目标、步数和棋盘检查，不将旧脚本报告为已接入主题', () => {
  const f = fixture('jelly'), current = f.read(game), old = legacy(current);
  assert.equal(p.sha(old.replaceAll('\r\n','\n')).slice(0,12), '1c515f5dde95');
  assert.equal(jelly.upgrade(old), current);
  f.put(game, old.replace('GOAL = 28', 'GOAL = 42').replace('TURNS = 12', 'TURNS = 18'));
  assert.match(notes(f.params('passed')), /目标 42 颗，步数上限 18 步.*旧版果冻未接入/);
  assert.match(notes(f.level('passed')), /42 颗.*18 步/);
  assert.equal(jelly.parse(f.read(game)).bound, false);
});

test('错误的果冻常量、失去引用的棋盘或注释中的假引用不会由其他主题字段掩盖', () => {
  const f = fixture('jelly'), original = f.read(game);
  for (const value of ['1000', '"12"', 'readTurns()', '-2']) {
    f.put(game, original.replace('TURNS = 12', 'TURNS = ' + value));
    f.params('failed');
    f.level('failed');
  }
  f.put(game, original.replace("'goal', GOAL", "'goal', /* GOAL */ 999"));
  assert.match(notes(f.params('failed')), /未找到完整/);
  f.put(game, original.replace('jellyTrialBoard(level)', 'jellyTrialBoard([])'));
  assert.match(notes(f.level('failed')), /未引用初始棋盘/);
});

test('主题的对象、数值、颜色、资源、占位符和语言覆盖必须通过本机约束', () => {
  const f = fixture('jelly'), original = f.read(data);
  for (const invalid of [
    {gameplay:{difficulty:11}}, {gameplay:{enableHints:'false'}}, {gameplay:[]},
    {visual:{primaryColor:{}}}, {visual:{textColor:'blue'}}, {assets:{buttonImage:'./assets/absent.png'}},
    {assets:{buttonImage:{}}}, {assets:{buttonImage:'./assets/image.jpg'}},
  ]) {
    f.put(data, invalid);
    f.params('failed');
  }
  f.put(data, original);
  f.put(text, {jelly_moves:{zh:'剩余步数'}});
  assert.match(notes(f.params('failed')), /占位符/);
  f.put(text, {jelly_moves:{en:123}});
  f.params('failed');
  f.put(text, {jelly_moves:{zh:'还有 {moves} 步'}});
  f.params('passed');
});

test('无定义、空定义、缺少主题、必填项、默认值和只读字段分别检查', () => {
  const f = fixture();
  const base = {type:'object',required:['hp'],properties:{
    hp:{type:'integer',minimum:1,maximum:9}, lives:{type:'integer',default:2,readOnly:true},
    mode:{type:'string',enum:['easy','hard'],default:'easy'},
  }};
  f.params('unavailable');
  f.level('unavailable');
  f.put(schema, base);
  f.params('failed');
  f.put(data, {});
  f.params('failed');
  f.put(data, {hp:5, lives:'4'});
  f.params('failed');
  f.put(data, {hp:5});
  assert.match(notes(f.params('passed')), /仅核对主题配置/);
  f.put(schema, {type:'object',properties:{}});
  f.params('failed');
  f.put(schema, '{broken');
  f.params('failed');
});

test('嵌套必填项按实际对象和默认值计算，错误声明和额外属性不得被有效字段掩盖', () => {
  const f = fixture();
  const hp = {type:'integer', minimum:1};
  const spec = {type:'object', additionalProperties:false, properties:{
    speed:{type:'integer',default:3},
    optional:{type:'object', required:['hp'], properties:{hp}},
  }};
  f.put(schema, spec);
  f.put(data, {});
  f.params('passed');
  f.put(data, {optional:{}});
  f.params('failed');
  f.put(data, {});
  spec.required = ['optional'];
  f.put(schema, spec);
  f.params('failed');
  hp.default = 5;
  f.put(schema, spec);
  f.params('passed');
  f.put(data, {other:1});
  f.params('failed');
  f.put(data, {});
  spec.properties.photo = {type:'string',xplatform:{value_type:'path',mime_type:'image/png'},default:'/absolute/photo.png'};
  f.put(schema, spec);
  assert.match(notes(f.params('failed')), /默认资源路径/);
  delete spec.properties.photo;
  spec.properties.bad = {type:'number',minimum:'oops'};
  f.put(schema, spec);
  f.params('failed');
});

test('只有常量候选时不判为通过，不运行脚本，也不回传候选值、绝对路径或解析器原文', () => {
  const f = fixture();
  f.put('src/game.ts', 'globalThis.__pcAuditExecuted = true;\nconst title = "never-return-this";\nshow(title);');
  const result = f.params('unavailable');
  assert.equal(globalThis.__pcAuditExecuted, undefined);
  assert.match(notes(result), /1 个候选.*不能证明/);
  assert.doesNotMatch(JSON.stringify(result), /never-return-this/);
  const privateKey = 'C:\\private\\my-folder';
  f.put(schema, {type:'object',properties:{[privateKey]:{type:'integer',minimum:1},speed:{type:'integer'}}});
  f.put(data, {[privateKey]:0, speed:4});
  assert.doesNotMatch(JSON.stringify(f.params('failed')), /private|my-folder/);
  f.put(data, '{bad: "/home/private/my-folder" ???');
  assert.doesNotMatch(JSON.stringify(f.params('failed')), /private|my-folder/);
});

test('果冻开局必须有可消除组合，未激活的主题关卡单独选择且不会覆盖当前棋盘', () => {
  const f = fixture('jelly'), original = f.read(game);
  const cells = Array.from({length:6}, (_,i) => Array.from({length:6}, (_,j) => (i + j) % 2));
  f.put(game, original.replace(/const level = \[[\s\S]*?\];/, 'const level = [' + cells.flat().join(',') + '];'));
  assert.match(notes(f.level('failed')), /开局需有相邻/);
  f.put(game, original);
  f.put(stage, {cells, goal:37, turns:17});
  f.level('failed','theme:stage');
  f.level('passed','jelly');
  cells[0][0] = 1;
  f.put(stage, {cells, goal:37, turns:17});
  assert.match(notes(f.level('passed','theme:stage')), /37 颗.*17 步/);
  assert.match(notes(f.level('passed')), /28 颗.*12 步/);
  assert.equal(f.read(game), original);
});

test('指定关卡不得回退到默认项，拒绝畸形矩阵、维度冲突和空内容', () => {
  const f = fixture();
  f.put(stage, {rows:2,columns:2,cells:[[1,2],[1,2]]});
  f.level('passed');
  for (const selected of ['theme:missing', '', '../../other', 'C:\\another-project', 13]) {
    assert.doesNotMatch(JSON.stringify(f.level('failed',selected)), /another-project|\.\.\/other/);
  }
  for (const doc of [{}, {cells:[[1],[2,3]],goal:2}, {cells:[],goal:2}, {rows:2,cells:null}, {rows:4,columns:2,cells:[[1,2],[3,4]]}]) {
    f.put(stage, doc);
    f.level('failed');
  }
});

test('真实原生编辑声明加载 YAML，校验数据约束，拒绝失效字段与可执行提供器', () => {
  const f = fixture(), editor = 'src/level-editor.json', level = 'editor:' + editor;
  const world = {path:'src/data/world.yml',format:'yaml',schema:'src/data/world.schema.json'};
  const declaration = {
    protocolVersion:1, editorId:'chapter', dataContractVersion:1, documents:{world},
    collections:{}, selections:{}, bindings:{goal:{documentId:'world',segments:[{field:'goal'}]}},
    commands:{setGoal:{operation:'field.set',target:'goal'}},
    view:{id:'main',component:'inspector@1',props:{fields:[{binding:'goal',command:'setGoal'}]}},
  };
  f.put(editor, declaration);
  f.put(world.schema, {type:'object',properties:{goal:{type:'integer',minimum:1,maximum:100}}});
  f.put(world.path, 'goal: 8\n');
  const loaded = f.level('passed',level);
  assert.match(notes(loaded), /原生编辑声明.*1 份数据.*1 个字段绑定/);
  assert.match(loaded.summary, /目标 8/);
  f.put(world.path, 'goal: 101\n');
  assert.match(notes(f.level('failed',level)), /数值超出/);
  f.put(world.path, 'other: 8\n');
  f.level('failed',level);
  f.put(world.path, 'goal: 8\n');
  f.put('src/data/provider.js', 'globalThis.__pcAuditExecuted = true;');
  world.provider = {module:'src/data/provider.js'};
  f.put(editor, declaration);
  f.level('failed',level);
  assert.equal(globalThis.__pcAuditExecuted, undefined);
});

test('非法工程编号、工程外路径和链接不可读，报告中没有绝对路径', t => {
  const f = fixture(), other = fixture();
  other.put('src/other.json', {private:123});
  fs.mkdirSync(path.join(f.dir,'src'));
  const link = path.join(f.dir,'src/target.json');
  try {
    fs.linkSync(path.join(other.dir,'src/other.json'), link);
    assert.equal(fs.lstatSync(link).nlink, 2);
    t.diagnostic('使用两个独立临时工程间的真实硬链接');
  } catch (error) {
    if (!['EPERM','EACCES','ENOTSUP'].includes(error.code)) throw error;
    t.diagnostic('当前环境不允许创建硬链接，模拟目标文件的 nlink=2');
    f.put('src/target.json', {});
    const lstat = fs.lstatSync;
    t.mock.method(fs, 'lstatSync', (file, options) => {
      const stat = lstat(file, options);
      if (file === link && stat) stat.nlink = 2;
      return stat;
    });
  }
  for (const project of [{id:'../private'}, f.project, {id:p.shortId()}]) {
    const result = audit(project,'parameters');
    assert.equal(result.status, 'unavailable');
    assert.equal(result.sourceHash, '');
    assert.doesNotMatch(JSON.stringify(result), /private|target\.json|projects|[A-Za-z]:\\/);
  }
  assert.throws(() => audit(f.project,'unexpected'),p.AppError);
});

test('校验途中源码被外部修改时舍弃旧读数，不签发过期的成功结果', t => {
  const f = fixture();
  f.put(schema, {type:'object',properties:{speed:{type:'integer'}}});
  f.put(data, {speed:1});
  const verify = theme.verify;
  t.mock.method(theme, 'verify', (...args) => {
    const result = verify(...args);
    f.put(data, {speed:'changed'});
    return result;
  });
  const result = audit(f.project,'parameters');
  assert.equal(result.status, 'unavailable');
  assert.equal(result.sourceHash, '');
  assert.match(notes(result), /校验期间源码发生变化/);
});
