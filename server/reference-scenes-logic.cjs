'use strict';
const {safe, id, list, ignore, clip} = require('./reference-scenes-util.cjs');

const configuration = /(?:grid|map|board|row|col|cell|level|duration|delay|timer|time|rate|icon|mode|threshold|score|hp|health|bonus|life|lives|seed|size|speed|gravity|stage|target|scale|merge|limit|count|distance|gap|radius|weight|type_|gravity)/i;
const table = /(?:table|grid|map|data|board|layout|config|levels?|stage|tiles?|items?|pattern|matrix|spawn|wave)/i;
const action = /(?:touch|tap|pointer|mouse|click|drag|swipe|input|merge|colli|hitTest|contact|match|trigger|select|moveEnd|attack|damage|score|hp|win|lose|fail|death|finish|endGame|gameOver|gameStart|retry|reset|nextLevel|nextStage|check|complete|collapse|fall|drop|guide|spotlight|runOut|gridTo|toGrid|gridOrigin|tutorial|hint|teach|(?:init|load)(?:Items?|Grid|Level|Map|Board|Scene)|update(?:Time|Health|\w*tilt)|setData|getData|spawn|reward|step|removeItem|valid)/i;
const lifecycle = /^(?:onLoad|start|init|update|lateUpdate|gameStart|startGame)$/i;
const engine = /(?:^|\/)(?:cocos-js|internal|system\.bundle|polyfills?|chunks\/bundle|engine|physics|spine(?:\.asm)?|platform|_virtual_cc|vendor|node_modules|[a-z]*sdk)\b/i;
const invalid = /(?:\b(?:XMLHttpRequest|WebSocket|navigator|fetch|document|Worker|eval|localStorage|require|importScripts|process|window|globalThis|WebAssembly)\b|[a-z]:[\\/]|(?:https?|wss?):|\/\/(?:[^ \n]{1,48}\.)[a-z]+\b|(?:sdk|mraid|super_html|authorization|password|secret|credential|api[-_]?key|session[-_]?id|token|cookie|telemetry|analytics))/i;

function sourceName(s) {
  if (typeof s !== 'string' || s.length > 400 || /^(?:(?!chunks:)[a-z]+:|[\\/])|\\|(?:^|\/)\.\.\//i.test(s)) return '';
  const n = s.slice(s.lastIndexOf('/') + 1).replace(/\.[cm]?[jt]sx?$/i, '');
  return engine.test(n) ? '' : safe(n);
}

// No transpiling, evaluation, importing, or resolution. Only AST nodes for
// literal values are eligible. Never evaluate JS to obtain a computed layout.
function literal(ts, node, guard, depth = 0) {
  if (!node || depth > 6 || --guard.left < 0) return;
  if (ts.isNumericLiteral(node)) {
    const n = Number(node.text);
    return Number.isFinite(n) && Math.abs(n) <= 1e9 ? n : undefined;
  }
  if (ts.isPrefixUnaryExpression(node)) {
    const v = literal(ts, node.operand, guard, depth + 1);
    if (node.operator === ts.SyntaxKind.MinusToken && typeof v === 'number') return -v;
    if (node.operator === ts.SyntaxKind.ExclamationToken && (v === 0 || v === 1)) return !v;
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isStringLiteral(node)) return safe(node.text) || undefined;
  if (ts.isArrayLiteralExpression(node) && node.elements.length <= 512) {
    const result = [];
    for (const item of node.elements) {
      const value = literal(ts, item, guard, depth + 1);
      if (value === undefined) return;
      result.push(value);
    }
    return result;
  }
  if (ts.isObjectLiteralExpression(node) && node.properties.length <= 32) {
    const obj = Object.create(null);
    for (const p of node.properties) {
      if (!ts.isPropertyAssignment(p) || !id(p.name?.text) || !safe(p.name.text)) return;
      const v = literal(ts, p.initializer, guard, depth + 1);
      if (v === undefined) return;
      obj[p.name.text] = v;
    }
    return obj;
  }
}

// Re-tokenize selected methods so no comments, attached code, very long
// strings, encoded URLs or credentials leak through a sliced method boundary.
function excerpt(ts, text) {
  if (!text || text.length > 12000 || invalid.test(text) || /\bFunction\s*\(/.test(text)) return '';
  const sc = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, text);
  const t = ts.SyntaxKind;
  let out = '', end = 0;
  for (let i = 0; i < 1600; i++) {
    const kind = sc.scan();
    if (kind === t.EndOfFileToken) return out.trim();
    let word = sc.getTokenText();
    if (kind === t.StringLiteral || kind === t.NoSubstitutionTemplateLiteral) {
      word = JSON.stringify(safe(sc.getTokenValue()) || '…');
    } else if (kind === t.Identifier) {
      if (ignore.test(sc.getTokenValue()) || word.length > 96 || word.includes('\\')) word = '_';
    } else if (kind === t.TemplateHead || kind === t.RegularExpressionLiteral || word.length > 128) return '';
    if (sc.getTokenPos() > end && out && !out.endsWith('\n')) out += ' ';
    out += word;
    if (word === ';') out += '\n';
    if (out.length > 2400) return out.trim() + '…';
    end = sc.getTextPos();
  }
  return out.trim() + '…';
}

function scanScripts(input, warnings) {
  const modules = [], ids = new Map(), guard = {left: 40000};
  const note = () => warnings.add('脚本索引已达预算，只收录可静态读取的部分。');
  let bytes = 4 * 1024 * 1024, steps = 350000, extractions = 0, tokenBudget = 180000, methodChars = 900000;
  const make = (name, fileIndex) => ({name, fileIndex, methods:[], deps:new Set(), values:new Set(), tables:new Map()});
  for (const [fileIndex,item] of list(input?.scripts).slice(0, 96).entries()) {
    if (!item || typeof item.text !== 'string' || !item.text || typeof item.path !== 'string') continue;
    const key = item.path, base = sourceName(key), source = item.text;
    if (!base || ignore.test(key) || engine.test(key)) continue;
    if (modules.length >= 220 || steps < 1 || bytes < 1) { note(); break; }
    if (source.length > 2000000 || (bytes -= Buffer.byteLength(source)) < 0) { note(); continue; }
    const ts = require('typescript');
    try {
      // Bound the cost before asking TypeScript to allocate an AST. A small
      // byte limit alone does not bound the number of tokens in minified JS.
      const sc = ts.createScanner(ts.ScriptTarget.Latest,true,ts.LanguageVariant.Standard,source);
      while (sc.scan() !== ts.SyntaxKind.EndOfFileToken && --tokenBudget > 0) {}
      if (tokenBudget <= 0) { note(); break; }
      const file = ts.createSourceFile('input.js', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
      if (file.parseDiagnostics?.length) warnings.add('脚本语法不完整，方法与配置仅为可读取片段。');
      const main = make(base,fileIndex), stack = [[file, main]];
      const local = [main];
      while (stack.length && --steps > 0) {
        let [node, module] = stack.pop();
        if (ts.isCallExpression(node)) {
          const obj = node.expression, args = node.arguments;
          const name = obj.name?.text;
          if (name === 'register' && obj.expression?.text === 'System' && ts.isStringLiteral(args[0] || file)) {
            const name = sourceName(args[0].text);
            if (!name) continue;
            if (modules.length + local.length >= 220) { note(); break; }
            module = make(name,fileIndex);
            local.push(module);
            if (ts.isArrayLiteralExpression(args[1] || file)) for (const dep of args[1].elements.slice(0, 64)) {
              const label = sourceName(dep.text);
              if (label && label !== 'cc') module.deps.add(label);
            }
          } else if (name === 'push' && obj.expression?.name?.text === '_RF') {
            const key = id(args[1]?.text), label = safe(args[2]?.text);
            if (key && label && ids.size < 500) ids.set(key, label);
            if (label && module === main && main.name === base) main.name = label;
          }
        }
        let prop, rhs;
        if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
          prop = node.left.name?.text || node.left.argumentExpression?.text || node.left.text;
          rhs = node.right;
        } else if (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node)) {
          prop = node.name?.text; rhs = node;
        } else if (ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) {
          prop = node.name?.text; rhs = node.initializer;
        }
        if (rhs && prop && safe(prop) && id(prop)) {
          if (ts.isFunctionExpression(rhs) || ts.isArrowFunction(rhs) || ts.isMethodDeclaration(rhs) || ts.isFunctionDeclaration(rhs)) {
            if (module.methods.length < 80 && extractions < 900 && rhs.body &&
                (action.test(prop) || lifecycle.test(prop))) {
              const start = rhs.getStart(file), length = rhs.end - start;
              if (length > 10 && length <= 12000 && (methodChars -= length) >= 0) {
                extractions++;
                const body = excerpt(ts, source.slice(start, rhs.end));
                if (body.length > 10) module.methods.push({name: prop, start, body, main: action.test(prop)});
              }
            }
          } else if (guard.left > 0 && rhs.end - rhs.pos <= 32768) {
            if (ts.isArrayLiteralExpression(rhs) && rhs.elements.length > 1 &&
                table.test(prop) && module.tables.size < 16) {
              const value = literal(ts, rhs, guard);
              if (value) module.tables.set(prop, value);
            } else if (configuration.test(prop) && module.values.size < 64 && rhs.end - rhs.pos < 96) {
              const value = literal(ts, rhs, guard);
              if (typeof value === 'number' || typeof value === 'boolean') module.values.add(prop + '=' + value);
            }
          }
        }
        const children = [];
        ts.forEachChild(node, n => { if (children.length < 16000) children.push(n); });
        for (let i = children.length - 1; i >= 0; i--) stack.push([children[i], module]);
      }
      for (const m of local) if (m !== main || m.methods.length || m.tables.size || m.values.size) modules.push(m);
    } catch {
      warnings.add('有脚本无法静态拆分，未执行或动态还原该脚本。');
    }
  }
  if (steps <= 0 || guard.left <= 0 || extractions >= 900 || methodChars <= 0) note();
  return {modules, ids};
}

function collectLogic(modules, attached, stats) {
  const direct = modules.filter(m => attached.has(m.name)), dependencies = new Set(direct.flatMap(m => [...m.deps]));
  const type = m => attached.has(m.name) ? 0 : dependencies.has(m.name) ? 1 : 2;
  const ordered = [...modules].sort((a, b) => type(a) - type(b) || b.tables.size - a.tables.size ||
    b.methods.length - a.methods.length);
  const values = [], tables = [], methods = [];
  for (const m of ordered) {
    const title = ['场景绑定','绑定模块的依赖','仅静态存在'][type(m)] + ' ' + m.name;
    if (m.values.size) values.push(title + '  ' + [...m.values].join('  '));
    for (const [key, rows] of m.tables) {
      const width = list(rows[0]).length, matrix = width && rows.every(row => list(row).length === width);
      tables.push(title + '.' + key + '  ' + (matrix ? rows.length + ' 行 × ' + width + ' 列' : '长度 ' + rows.length) +
        '\n' + clip(JSON.stringify(rows), 12000));
    }
    for (const method of m.methods) methods.push({
      rank: 2 * type(m) + (method.main ? 0 : 1),
      text: title + '.' + method.name + '  scripts[' + m.fileIndex + ']@' + method.start + '\n' + method.body,
    });
  }
  methods.sort((a,b) => a.rank - b.rank);
  stats.moduleCount = modules.length;
  stats.attachedModuleCount = direct.length;
  stats.methodCount = methods.length;
  stats.tableCount = tables.length;
  return {values, tables, methods:methods.map(m => m.text), attached:ordered.filter(m=>type(m)===0).map(m=>m.name)};
}

module.exports = {scanScripts, collectLogic};
