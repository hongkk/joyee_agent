'use strict';
// Scan lexical tokens, never load/evaluate a script or resolve an import.
// Keeping just the last few tokens bounds memory even on minified bundles.
const fields = /(?:^|_)(?:phase|state|mode|status|level|stage|moves?|steps?|turns?|clicks?|taps?|shots?|lives|life|hp|health|remaining|time|elapsed|limit|duration|difficulty|target|goal|score|progress|points?|count|coins?|speed|gravity|rows?|cols?|columns?|boardSize|gridSize|tileSize|timer|seconds?|combo|started|ended|won|lost|win|lose|fail|round|wave|distance|seed)(?:[A-Z_]\w*)?$/i;
const stateKey = /^(?:_?(?:phase|state|status|mode|screen))$/i;
const events = /^(?:on)?(?:pointer(?:down|up|move|cancel|over)|mouse(?:down|up|move|enter|leave)|touch(?:start|end|move|cancel)|key(?:down|up|press)|click|dblclick|tap|swipe|drag(?:start|end)?|drop|wheel|resize|orientationchange|gamepadconnected)$/i;
const sdk = /^playcraft(?:Init|Start|Interactive|ChallengeStart|RecordSuccess|RecordFailed|ChallengeSuccess|ChallengeFailed|Finish|Retry|Install)$/i;
const actions = /^(?:on|handle)?(?:play|start|begin|startGame|launch|drag|move|tap|pick|choose|shoot|jump|checkWin|checkEnd|checkLose|match|merge|group|near|update|tick|draw|refresh|end|stop|reset|retry|restart|win|lose|fail|won|lost|finish|install|download|gameOver|victory|defeat|collision)$/i;
const compare = new Set(['>=', '<=', '===', '==', '<', '>', '!==', '!=']);
const inverse = { '>=': '<=', '<=': '>=', '>': '<', '<': '>' };
const compareWords = { '>=':'至少为', '<=':'至多为', '>':'大于', '<':'小于', '===':'等于', '==':'等于' };
const statWords = new Map([
  ['score','得分'], ['moves','步数'], ['steps','步数'], ['lives','生命数'], ['health','生命值'],
  ['count','计数'], ['remaining','剩余量'], ['time','时间'], ['coins','金币数'], ['points','积分'],
  ['goal','目标'], ['target','目标'], ['round','回合数'], ['level','关卡'], ['hp','生命值'],
]);
const visible = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]|^(?:start|play|win|lose|fail|retry|try again|game over|restart|tap|click|swipe|drag|jump|level|time|score|install|download|you win|you lost|victory|defeat)\b/i;
const literal = t => t && ['number','string','bool'].includes(t.type);
const compact = value => value.replace(/\s+/g, ' ').trim().slice(0, 100).toWellFormed();
function add(set, value, max = 20) { if (value && set.size < max) set.add(value); }
function label(t) { return t.type === 'string' ? JSON.stringify(t.value) : t.value; }
function join(name, set) { return set.size ? name + ' ' + [...set].join('、') : ''; }

function scriptReport(source, budget) {
  const ts = require('typescript');
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, source);
  const { SyntaxKind: kind } = ts;
  const input = new Set(), loop = new Set(), lifecycle = new Set(), labels = new Set(), methods = new Set();
  const states = new Set(), values = new Map(), constants = new Map(), rules = new Set(), conditions = [];
  const draw = new Set(), hints = new Set(), recent = [], plain = new Set();
  const minified = source.length > 500 && source.slice(0, 480).split('\n').length <= 2;
  const lines = [];
  let last = 0, depth = 0, total = 0, cut = false;
  function line(end) {
    if (end > last) {
      const slice = source.slice(last, end).trim();
      if (slice) lines.push('  '.repeat(Math.min(6, depth)) + slice);
      last = end;
    }
  }
  function assignment(key, value, simple) {
    if (simple && value.type === 'number' && constants.size < 512) {
      if (constants.has(key) && constants.get(key) !== value.value) constants.set(key, null);
      else constants.set(key, value.value);
    }
    if (stateKey.test(key) && value.type === 'string') add(states, key + '=' + value.value, 12);
    if ((stateKey.test(key) || fields.test(key) || /\w+(?:X|Y)$/.test(key) ||
        /(?:moves|score|goal|target|limit|count|duration|seconds|speed|lives|time)$/i.test(key))
        && !values.has(key) && values.size < 32) values.set(key, label(value));
  }
  function condition(key, op, value) {
    if (conditions.length < 50 && key && fields.test(key) && value && value.value &&
        (literal(value) || value.type === 'name')) conditions.push({ key, op, value });
  }
  while (true) {
    let type = scanner.scan();
    if (type === kind.GreaterThanToken) type = scanner.reScanGreaterToken();
    if (type === kind.EndOfFileToken) break;
    if (--budget.tokens < 0 || ++total > 120000) { cut = true; break; }
    const start = scanner.getTokenPos(), end = scanner.getTextPos();
    const raw = source.slice(start, Math.min(start + 128, end));
    const isText = type === kind.StringLiteral || type === kind.NoSubstitutionTemplateLiteral;
    const token = {
      value: isText ? compact(scanner.getTokenValue().slice(0, 160)) : raw,
      type: isText ? 'string' : type === kind.NumericLiteral ? 'number' : type === kind.Identifier ? 'name' :
        type === kind.TrueKeyword || type === kind.FalseKeyword ? 'bool' : 'other',
    };
    const v = token.value, [a,b,c,d,e,f] = recent;
    if (minified && lines.length < 18000) {
      if (raw === '}') { line(start); depth = Math.max(0, depth - 1); }
      if (raw === '{' || raw === ';' || (raw === ',' && end - last >= 130)) line(end);
      if (raw === '{') depth++;
    }
    if (isText && visible.test(v) && (/[^\x00-\x7f]/.test(v) ||
        (!(a?.value === ',' && c?.value === '(') && b?.value !== 'key'))) add(labels, v, 32);
    if (((isText && a?.value === '(') || (token.type === 'name' && (/^on/i.test(v) || b?.value === 'EventType'))) &&
        events.test(v.replaceAll('_', ''))) add(input, v);
    if (token.type === 'name' && sdk.test(v)) add(lifecycle, v);
    if (['requestAnimationFrame','setInterval','setTimeout','update','tick','schedule'].includes(v)) add(loop, v);
    if (['getContext', 'fillText', 'drawImage', 'fillRect', 'Graphics', 'Sprite', 'Label', 'WebGLRenderer', 'PIXI', 'Phaser'].includes(v)) add(draw, v);
    if (actions.test(v) && (b?.value === 'key' || a?.value === 'function' || a?.value === '.')) add(methods, v);
    // Do not mistake the leading literal of e.g. "moves = 10 + bonus" for
    // the actual number of moves. Only describe isolated values.
    const standalone = /^(?:[ \t]{0,32}(?:[,;})\]\r\n]|&&|\|\||\?|:)|$)/.test(source.slice(end, end + 40));
    if (literal(token) && standalone) {
      // Plain assignments, JSON fields and Babel helper(obj, "field", value).
      const prev = a?.value;
      if ((prev === '=' || prev === ':') && b && (b.type === 'name' || b.type === 'string')) {
        assignment(b.value, token, prev === '=' && c?.value !== '.');
      } else if (prev === ',' && b?.type === 'string' && c?.value === ',' &&
          (d?.value === 'this' || d?.type === 'name') && e?.value === '(') assignment(b.value, token);
      if (token.type === 'number' && (prev === '-' || (prev === '!' && /^[01]$/.test(v)))) {
        const signed = prev === '-' ? { type: 'number', value: '-' + v } : { type: 'bool', value: String(v === '0') };
        if ((b?.value === '=' || b?.value === ':') && c) assignment(c.value, signed);
        else if (b?.value === ',' && c?.type === 'string' && d?.value === ',' && f?.value === '(') assignment(c.value, signed);
      }
      if (token.type === 'number' && prev === '%' && fields.test(b?.value || '') && +v <= 256)
        add(hints, b.value + ' % ' + v + '（取余）', 5);
    }
    if (standalone && compare.has(a?.value) && b?.type === 'name') condition(b.value, a.value, token);
    if (token.type === 'name' && a?.value === '.' && compare.has(c?.value) && literal(d))
      condition(v, inverse[c.value] || c.value, d);
    if (standalone && token.type === 'name' && a?.value === '.' && compare.has(c?.value) && d?.type === 'name')
      condition(d.value, c.value, token);
    if (token.type === 'name' && compare.has(a?.value) && literal(b))
      condition(v, inverse[a.value] || a.value, b);
    recent.unshift(token);
    if (recent.length > 6) recent.pop();
  }
  for (const {key, op, value} of conditions) {
    const alias = value.type === 'name' && constants.get(value.value);
    if (value.type === 'name' && !alias && !fields.test(value.value)) continue;
    add(rules, key + ' ' + op + ' ' + label(value) + (alias ? '（同段 ' + value.value + '=' + alias + '）' : ''), 14);
    const title = statWords.get(key.toLowerCase()), n = alias || value.value;
    if (title && compareWords[op] && /^\d{1,8}$/.test(n)) add(plain, title + compareWords[op] + ' ' + n, 4);
  }
  const initial = [...values].map(([k,v]) => k + '=' + v);
  const info = [
    join('输入事件', input), join('脚本判定线索', plain),
    initial.length ? '字段首次出现的字面量 ' + initial.join('、') : '',
    join('条件', rules), join('运算', hints), join('状态赋值', states), join('界面文字', labels),
    join('方法', methods), join('刷新与计时', loop), join('渲染', draw), join('SDK 调用线索', lifecycle),
  ].filter(Boolean);
  const score = input.size * 4 + initial.length + rules.size * 4 + Math.min(12, labels.size) + methods.size + states.size;
  return {
    info, score, cut,
    // Indentation is an aid for reading only. Retain unscanned tail as text.
    text: lines.length ? lines.join('\n') + '\n' + source.slice(last) : source,
  };
}

module.exports = { scriptReport };
