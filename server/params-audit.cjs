'use strict';
// Read the same saved inputs as the editors. Never accept a draft, a source
// directory, model-supplied diagnostics or an earlier turn's claimed result.
const ts = require('typescript');
const {assert, dirOf, snapshot} = require('./project.cjs');
const theme = require('./params-theme.cjs');
const levels = require('./params-levels.cjs');
const jelly = require('./params-jelly.cjs');
const ref = require('./params-reference.cjs');
const {record} = require('./params-storage.cjs');
const {discover} = require('./params-candidates.cjs');

const schemaFile = 'src/theme/theme.schema.json5';
const fieldName = key => /^[\p{L}\d_.-]{1,60}$/u.test(key) ? key : '未命名字段';
const numbers = game => '目标 ' + game.goal + ' 颗，步数上限 ' + game.turns + ' 步';

// The editor's Jelly parser identifies the declarations. Also look for uses
// inside the component, excluding comments, strings and declaration names.
// This is a syntactic check only. It cannot establish runtime reachability.
function jellyUses(source, keys) {
  const tree = ts.createSourceFile(jelly.gameFile, source.read(jelly.gameFile), ts.ScriptTarget.Latest, true);
  const board = tree.statements.find(s => ts.isClassDeclaration(s) && s.name?.text === 'JellyBoard');
  const missing = new Set(keys);
  function visit(node) {
    if (ts.isIdentifier(node) && node.parent.name !== node) missing.delete(node.text);
    if (missing.size) ts.forEachChild(node, visit);
  }
  if (board) visit(board);
  return !missing.size;
}

function candidates(source, check) {
  const scan = discover(source);
  check('脚本候选', true, '扫描 ' + scan.files + ' 个脚本，发现 ' + scan.candidates.length +
    ' 个候选。' + (scan.truncated ? '扫描已达上限。' : '') + '同文件引用不能证明游戏已读取参数。');
}

// A broken override can be hidden in the panel as a non-editable/empty value.
// Check the raw tree as well as the editor's normal validation of effective values.
function parameterProblems(c, verified) {
  const issues = new Map();
  const issue = (key, reason) => issues.set(fieldName(key || '主题'), reason);
  function visit(spec, data, key) {
    if (!record(spec)) return issue(key, '字段定义无效');
    if (spec.type !== 'object' && !Object.hasOwn(spec, 'properties')) {
      if (!spec.type) issue(key, '缺少字段类型');
      return data !== undefined || Object.hasOwn(spec, 'default');
    }
    if (!record(spec.properties)) return issue(key, '缺少字段定义');
    if (data !== undefined && !record(data)) return issue(key, '应为对象');
    if (spec.additionalProperties === false && data && Object.keys(data).some(k => !Object.hasOwn(spec.properties,k))) {
      issue(key, '含未声明的字段');
    }
    const available = new Set();
    for (const [name, child] of Object.entries(spec.properties)) {
      const value = data && Object.hasOwn(data, name) ? data[name] : undefined;
      if (visit(child, value, key ? key + '.' + name : name)) available.add(name);
    }
    // An absent optional object has no required children until a value or
    // default materializes it. A required object may itself come from defaults.
    const present = data !== undefined || available.size > 0;
    if (Array.isArray(spec.required)) {
      for (const name of spec.required) {
        if (typeof name !== 'string' || !Object.hasOwn(spec.properties, name)) issue(key, '必填项未声明');
        else if (present && !available.has(name)) issue(name, '缺少必填值');
      }
    }
    return present;
  }
  visit(c.schema, c.data, '');
  for (const field of ref.parameterCatalog(c.schema, c.data)) {
    if (['parameter_schema_invalid','parameter_path_invalid','parameter_parent_invalid'].includes(field.reason)) {
      issue(field.key, '字段或上级定义无效');
    }
  }
  const seen = new Set();
  for (const f of verified.fields) {
    if (seen.has(f.key)) issue(f.key, '字段重复');
    seen.add(f.key);
    if (f.kind === 'primitive') {
      if (f.hasOverride && f.value === undefined) issue(f.key, '值类型不匹配');
      if (f.value !== undefined && !f.editable && ref.validatePrimitive(f.schema, f.value)) issue(f.key, '值不符合约束');
      if (Object.hasOwn(f.schema, 'default') && ref.validatePrimitive(f.schema, f.schema.default)) issue(f.key, '默认值不符合约束');
    } else if (f.kind === 'asset') {
      if (!f.asset || f.hasOverride && f.value === undefined) issue(f.key, '资源声明或值类型无效');
      if (f.asset && Object.hasOwn(f.schema,'default') && ref.parameterAssetValueError(f.asset, f.schema.default)) issue(f.key, '默认资源路径或格式无效');
      if (f.asset && f.value !== undefined && ref.parameterAssetValueError(f.asset, f.value)) issue(f.key, '资源路径或格式无效');
      if (f.hasOverride && f.missing) issue(f.key, '指定的素材不存在');
    } else if (f.kind === 'i18n') {
      if (f.group !== 'jellyText') {
        if (!f.runtimeI18nKey || (!f.editable && !f.schema.readOnly)) issue(f.key, '文案引用或翻译表无效');
        continue;
      }
      const row = c.overrides[f.runtimeI18nKey];
      if (row === undefined) continue;
      const token = {jelly_moves:'{moves}', jelly_score:'{score}'}[f.runtimeI18nKey];
      if (!record(row) || Object.values(row).some(text => typeof text !== 'string' ||
        !text.trim() || [...text].length > 120 || token && !text.includes(token))) {
        issue(f.key, '果冻文案长度、类型或数字占位符无效');
      }
    }
  }
  // Context parse errors are handled before this call. With an empty change set
  // these messages are local rule descriptions, never parser text or file paths.
  for (const error of verified.errors) issue(error.path, error.message);
  return issues;
}

function parameters(id, check) {
  const c = theme.context(id);
  const {source, game} = c;
  if (source.errors.length) {
    check('参数文件', false, '主题定义、数据或语言表有 ' + source.errors.length + ' 处读取错误，请在参数面板查看。');
    return {status:'failed'};
  }
  if (source.files.has(jelly.gameFile) && !game) {
    check('果冻脚本', false, '无法从 JellyBoard.ts 读取有效的目标、步数和棋盘。');
    return {status:'failed'};
  }
  if (!source.files.has(schemaFile)) {
    check('参数定义', false, '缺少 theme.schema.json5，无法核对主题字段。');
    candidates(source, check);
    return {status:'unavailable'};
  }
  if (!source.files.has(c.dataPath)) {
    check('参数文件', false, '找到定义，但当前主题缺少 theme.data.json5。');
    return {status:'failed'};
  }
  const verified = theme.verify(c, [], 'zh');
  const fields = verified.fields;
  const declared = fields.filter(f => !f.key.startsWith('jelly.') || !game);
  const editable = fields.filter(f => f.editable && f.value !== undefined);
  check('参数定义', declared.length > 0 && editable.length > 0,
    '主题声明 ' + declared.length + ' 项，面板有 ' + editable.length + ' 个可编辑值（含默认值）。');
  const issues = parameterProblems(c, verified);
  const missing = fields.filter(f => f.kind === 'asset' && f.missing && !f.hasOverride).length;
  check('类型与约束', !issues.size, issues.size ?
    [issues.size + ' 项异常', ...[...issues].slice(0, 2).map(([key, reason]) => key + ' ' + reason)].join('，') + '。' :
    '可读取的参数值符合面板规则。' + (missing ? missing + ' 个默认素材引用缺失，可能使用回退值。' : ''));
  if (game) {
    const uses = jellyUses(source, ['GOAL', 'TURNS']);
    check('果冻参数', uses, numbers(game) + '。' + (uses ? '类内找到目标和步数引用。' : '类内未找到完整的目标和步数引用。'));
    check('模板标记', true, (game.bound ? '检测到新版果冻绑定标记。' : '旧版果冻未接入主题颜色和文案。') +
      '面板标记 ' + fields.filter(f => f.connected).length + ' 项已接入，' +
      fields.filter(f => f.connected === false).length + ' 项未接入。实际效果需试玩。');
  } else {
    check('校验范围', true, '本次仅核对主题配置，游戏是否读取这些字段需在构建后试玩确认。');
  }
  candidates(source, check);
  return {summary:'读取到 ' + editable.length + ' 个可编辑值。' + (game ? numbers(game) + '。' : '实际效果需试玩确认。')};
}

const levelReasons = {
  level_editor_grid_dimensions:'棋盘行列与格子数据不符',
  level_editor_grid_value:'格子值不在画笔允许范围内',
  level_editor_data_type:'数据类型不匹配',
  level_editor_data_range:'数值超出关卡约束',
  level_editor_data_required:'缺少必填字段',
  level_editor_data_enum:'选项超出允许范围',
  level_editor_path_cycle:'连线形成闭环',
  level_editor_path_dangling_edge:'连线指向不存在的节点',
  level_editor_duplicate_item_identity:'存在重复对象标识',
};

function level(id, wanted, check) {
  if (wanted !== undefined && (typeof wanted !== 'string' || !wanted.trim() || wanted.length > 2056)) {
    check('关卡选择', false, '请使用关卡编辑器返回的关卡编号。');
    return {status:'failed'};
  }
  const state = levels.openLevel(id, wanted);
  const view = levels.snapshot(state);
  const {item, source, game} = state;
  if (view.status === 'absent') {
    if (source.files.has(jelly.gameFile) && !game) {
      check('果冻脚本', false, '无法读取果冻棋盘、目标或步数，请检查常量与脚本语法。');
      return {status:'failed'};
    }
    check('关卡定义', false, '当前工程没有可加载的关卡或编辑声明。');
    return {status:'unavailable'};
  }
  if (view.status !== 'ready') {
    const reason = levelReasons[view.diagnostics[0]?.code] || '请检查关卡声明、数据、索引和校验规则';
    check('关卡加载', false, view.diagnostics.length + ' 处异常。' + reason + '。');
    return {status:'failed'};
  }
  const {documents, definition, bindings, selection} = view;
  const count = Object.keys(documents).length;
  const type = {jelly:'果冻当前关卡', theme:'主题关卡 ' + item.name, editor:'工程原生编辑声明'}[item.mode];
  check('关卡加载', count > 0, type + '，已加载 ' + count + ' 份数据。' +
    (item.included === false ? '当前关卡未列入主题索引。' : ''));
  const expected = Object.entries(definition.bindings);
  const broken = expected.some(([key, binding]) =>
    binding.segments.every(segment => !segment.item || Object.hasOwn(selection, segment.item.selection)) &&
    !Object.hasOwn(bindings, key));
  const linked = expected.length + Object.keys(definition.collections).length > 0 && !broken;
  check('声明与数据', linked, linked ? '编辑声明与文档通过规则校验，当前解析出 ' +
    Object.keys(bindings).length + ' 个字段绑定。' : '缺少数据绑定，或当前绑定无法读取。');

  const doc = documents.level;
  if (item.mode === 'theme') {
    const grid = ['cells', 'grid', 'tiles', 'board'].find(key => Array.isArray(doc[key]) ||
      key === 'cells' && Object.hasOwn(doc, key) && ('rows' in doc || 'columns' in doc));
    if (grid && definition.commands.paint?.target !== grid) {
      check('棋盘结构', false, '无法读取完整的矩形棋盘，请核对行列和格子类型。');
    }
  }
  const jellyBoard = item.mode === 'jelly' || item.mode === 'theme' && game &&
    doc.rows === game.side && doc.columns === game.side && doc.cells && 'goal' in doc && 'turns' in doc;
  if (jellyBoard) {
    // This adapter returns a TypeScript string only. Reuse the editor's bounds
    // and adjacency checks without a transaction, checkpoint or filesystem write.
    try {
      game.write(doc);
      check('果冻棋盘', true, '6×6 棋盘至少有一组相邻同色果冻，' + numbers(doc) + '。');
    } catch {
      check('果冻棋盘', false, '请核对 6×6 棋盘、果冻类型、目标和步数，开局需有相邻同色果冻。');
    }
  }
  if (item.mode === 'jelly') {
    const uses = jellyUses(source, ['level']);
    check('棋盘引用', uses, uses ? '果冻类引用了初始棋盘，实际玩法需试玩确认。' : '果冻类未引用初始棋盘。');
  } else {
    check('校验范围', true, '本次只加载编辑器数据，游戏是否读取所选关卡需试玩确认。');
  }
  const values = jellyBoard ? numbers(doc) : [['goal','目标'],['turns','步数上限']]
    .filter(([name]) => Number.isFinite(bindings[name]?.value))
    .map(([name,label]) => label + ' ' + bindings[name].value).join('，');
  return {summary:'已加载 ' + count + ' 份关卡数据。' + (values ? values + '。' : '实际玩法需试玩确认。')};
}

function audit(project, kind, options = {}) {
  assert(kind === 'parameters' || kind === 'level', '请选择参数或关卡校验。');
  const checks = [];
  function check(name, ok, detail) { checks.push({name, ok:!!ok, detail}); }
  let sourceHash = '', status, summary;
  const title = kind === 'parameters' ? '参数' : '关卡';
  try {
    const id = project.id, dir = dirOf(id);
    sourceHash = snapshot(dir);
    try {
      const result = kind === 'parameters' ? parameters(id, check) : level(id, options.level, check);
      ({status, summary} = result);
    } catch (error) {
      // Do not echo project content, user inputs, absolute paths or I/O messages.
      check(title + '读取', false, kind === 'level' && error.status === 409 ?
        '指定关卡不存在或已变更，请重新选择。' : '无法读取或解析' + title + '，请在编辑面板核对文件格式和大小。');
    }
    if (snapshot(dir) !== sourceHash) {
      sourceHash = '';
      checks.length = 0;
      check('工程版本', false, '校验期间源码发生变化，请重新校验。');
      status = 'unavailable';
    }
  } catch {
    sourceHash = '';
    checks.length = 0;
    check(title + '读取', false, '当前工程不可用，请核对工程和文件状态。');
    status = 'unavailable';
  }
  const problem = checks.find(c => !c.ok);
  status ??= problem ? 'failed' : 'passed';
  if (problem) summary = problem.detail.length <= 80 ? problem.detail : problem.name + '未通过，请展开查看。';
  return {kind, status, summary, checks, sourceHash};
}

module.exports = {audit};
