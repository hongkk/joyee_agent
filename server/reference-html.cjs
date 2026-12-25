'use strict';
// A static reader. No browser, document execution, network or file access.
const { isUtf8 } = require('node:buffer');
const { inflateSync } = require('node:zlib');
// Already locked via @playcraft/devkit -> cheerio. Use the event parser so
// a large file never creates a corresponding tree of DOM objects.
const { Parser } = require('htmlparser2');
const { decodeHTML, decodeHTMLAttribute } = require('entities');
const { inventory, safeLabel } = require('./reference-html-assets.cjs');
const { scriptReport } = require('./reference-html-script.cjs');

const MiB = 1024 * 1024;
const maxInput = 100_000_000;
const maxText = 2.5 * MiB;
const numbered = (letter, index) => letter + String(index).padStart(3, '0');
const spaces = value => value.replace(/\s+/g, ' ').trim();
const clean = value => value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '')
  .replace(/(https?:\/\/[^\s<>"'\x60?#]{1,500})[?#][^\s<>"'\x60)]+/gi, '$1')
  .replace(/(https?:\/\/)[^/\s@'"]{1,256}@/gi, '$1')
  .replace(/((?:access_token|accessToken|api[_-]?key|authorization|password|secret|token)["']?\s{0,10}[:=]\s{0,10}["']?)[^'"\s,;)}]{1,2048}/gi,
    '$1〔已省略〕').toWellFormed();
function check(value, message, status = 415) {
  if (!value) throw Object.assign(new Error(message), { status });
}
function validate(bytes) {
  check(bytes.length && !bytes.includes(0) && isUtf8(bytes), 'HTML 参考需要非空的 UTF-8 页面。');
}

// The Devkit loader used by the local exports has one literal, zlib-compressed
// HTML payload. Decode only that exact container and never recurse into it.
function pageBytes(bytes, stats, warn) {
  validate(bytes);
  const tag = bytes.indexOf('fflate.unzlibSync(');
  if (tag < 0 || !bytes.subarray(tag, tag + 512).includes('DOMParser')) return bytes;
  const prefix = 'Uint8Array.from(atob(';
  const start = bytes.lastIndexOf(prefix, tag);
  if (start < 0) return bytes;
  const quote = start + prefix.length;
  if (bytes[quote] !== 34 && bytes[quote] !== 39) return bytes;
  const end = bytes.indexOf(bytes[quote], quote + 1);
  if (end < 0 || end > tag || tag - end > 512) return bytes;
  check(end - quote - 1 <= 32 * MiB, 'HTML 封装中的压缩数据超过上限。', 413);
  const encoded = bytes.toString('latin1', quote + 1, end);
  check(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) && !(encoded.length % 4), 'HTML 封装数据无效。');
  const compressed = Buffer.from(encoded, 'base64');
  const limit = Math.min(64 * MiB, Math.max(4 * MiB, compressed.length * 128));
  let inner;
  try {
    const result = inflateSync(compressed, { maxOutputLength: limit, info: true });
    if (result.engine.bytesWritten === compressed.length) inner = result.buffer;
  } catch (error) {
    check(error.code !== 'ERR_BUFFER_TOO_LARGE', 'HTML 封装的展开体积或压缩比超过上限。', 413);
  }
  check(inner, 'HTML 封装损坏，无法静态读取内部页面。');
  validate(inner);
  stats.compressed = true;
  if (inner.includes('fflate.unzlibSync(')) warn('已解开一层 Devkit 封装，内层压缩内容未继续展开。');
  return inner;
}

// Devkit stores a flat string -> string map. Parse one JSON string literal
// at a time, rejecting expressions, nested structures and excessively large
// values. This avoids JSON.parse of a whole, possibly very deep resource map.
function readMap(text, pos, visit, warn) {
  function skip() { while (pos < text.length && /\s/.test(text[pos])) pos++; }
  function string(limit) {
    skip();
    const start = pos;
    if (text[pos++] !== '"') throw new Error();
    while (true) {
      pos = text.indexOf('"', pos);
      if (pos < 0) throw new Error();
      let i = pos;
      while (text[i - 1] === '\\') i--;
      if ((pos++ - i) % 2 === 0) break;
    }
    if (pos - start > limit) {
      warn('资源表中有名称或单项体积超限，已略过。');
      return null;
    }
    return JSON.parse(text.slice(start, pos));
  }
  for (let n = 0; n <= 4096; n++) {
    skip();
    if (text[pos] === '}') return pos + 1;
    if (n === 4096) { warn('单份资源表超过 4096 条，后续记录已省略。'); return text.length; }
    let key, value;
    try {
      if (n && text[pos++] !== ',') throw new Error();
      key = string(1024);
      skip();
      if (text[pos++] !== ':') throw new Error();
      value = string(16 * MiB);
    } catch {
      warn('内嵌资源表含非字符串或无效内容，已停止读取该表。');
      return text.length;
    }
    if (key && value !== null) visit(key, value);
  }
}

function readPage(html, stats, warn, refs) {
  const page = [], styles = [], labels = [], handlers = [], scripts = [], data = [];
  const counts = new Map(), ids = new Set(), palette = new Set();
  let current, title = '', depth = 0, attributes = 0, sourceRoom = 3 * MiB, configRoom = 192 * 1024;
  let styleRoom = 192 * 1024, pageRoom = 128 * 1024, textRoom = 48 * 1024, inlineRoom = 2 * MiB;
  function putPage(value) {
    if (pageRoom <= 0) { warn('元素较多，页面结构仅保留前段。'); return; }
    const line = '  '.repeat(Math.max(0, Math.min(10, depth - 1))) + value.slice(0, 750);
    pageRoom -= line.length + 1;
    page.push(line);
  }
  function css(name, body) {
    stats.styles++;
    const text = refs.scan(body, name, Math.max(0, styleRoom));
    if (!text) { if (body && styleRoom <= 0) warn('样式文本超过预算，已省略部分样式。'); return; }
    for (const [color] of text.matchAll(/#[a-f0-9]{3,8}\b|\b(?:rgb|hsl)a?\([^)]{1,70}\)/gi)) {
      if (palette.size >= 36) break;
      palette.add(color);
    }
    for (const [,url] of text.matchAll(/(?:url\(\s*|@import\s+)["']?([^"')\s]{1,512})/gi)) {
      if (!url.startsWith('〔')) refs.external('样式', url);
    }
    styleRoom -= text.length + name.length + 4;
    styles.push(name + '\n' + text);
  }
  function config(name, body) {
    const text = refs.scan(body, name, Math.max(0, Math.min(configRoom, 64 * 1024)));
    if (text) {
      configRoom -= name.length + text.length + 4;
      data.push({ id: numbered('D', data.length + 1), name, text });
    } else if (body) warn('配置文本超过预算，已省略部分配置。');
  }
  function js(name, body) {
    const room = scripts.length >= 256 ? 0 : Math.max(0, Math.min(sourceRoom, 768 * 1024));
    const code = refs.scan(body, name, room);
    if (!code) {
      if (body) warn('脚本数量或体积超过预算，已省略部分脚本。');
      return;
    }
    sourceRoom -= code.length;
    const id = numbered('J', scripts.length + 1);
    scripts.push({ id, name: safeLabel(name), code });
  }
  function modules(name, code) {
    const moduleStart = /System\.register\(\s*["']chunks:\/\/\/_virtual\/([^"'\s]{1,160})["']/g;
    let prior = 0, moduleName = name, count = 0;
    for (const match of code.matchAll(moduleStart)) {
      if (++count > 512) { warn('模块数量超过 512，后续模块合并展示。'); break; }
      if (match.index > prior) js(moduleName, code.slice(prior, match.index));
      moduleName = safeLabel(match[1]) + ' · ' + name;
      prior = match.index;
    }
    js(moduleName, code.slice(prior));
  }
  // Only explicit UTF-8 text data URLs on script/link or in a known map.
  // These feed the same bounded text readers. No imports or nested loaders.
  function inlineText(name, value) {
    const type = /^data:((?:application|text)\/(?:javascript|ecmascript|css|json))(?:;charset=utf-?8)?(;base64)?,/i.exec(value);
    if (!type) return;
    if (value.length > MiB || value.length > inlineRoom) {
      warn('内嵌的文本链接过大，已仅记录其类型。');
      return;
    }
    inlineRoom -= value.length;
    let text;
    try {
      const content = value.slice(type[0].length);
      if (type[2]) {
        const raw = content.replace(/\s/g, '');
        if (!/^[a-zA-Z0-9+/]+={0,2}$/.test(raw) || raw.length % 4 === 1) throw new Error();
        const bytes = Buffer.from(raw, 'base64');
        validate(bytes);
        text = bytes.toString('utf8');
      } else {
        text = decodeURIComponent(content);
        if (text.includes('\0')) throw new Error();
      }
    } catch {
      warn('内嵌的文本链接编码无效，已仅记录其类型。');
      return;
    }
    if (/css$/i.test(type[1])) css(name, text);
    else if (/json$/i.test(type[1])) config(name, text);
    else modules(name, text);
  }
  function resource(path, body) {
    stats.resources++;
    const key = safeLabel(path), runtime = /^(?:assets\/internal\/|cocos-js\/|src\/(?:polyfills|system|chunks)\/?[^/]*bundle\.)/i.test(key);
    refs.item(runtime ? '引擎或依赖' : '封装文件', key, body.length);
    if (/^data:/i.test(body) || runtime) {
      refs.scan(body, key, 0, !runtime);
      if (!runtime && /\.(?:m?js|css|json)$/i.test(key)) inlineText(key, body);
    }
    else if (/\.m?js$/i.test(key)) modules(key, body);
    else if (/\.css$/i.test(key)) css(key, body);
    else if (/\.(?:json|json5|scene|prefab|atlas|txt)$/i.test(key)) config(key, body);
  }
  function script(tag, body) {
    if (!body.trim()) return;
    const name = tag.id + (tag.label ? ' ' + tag.label : '') + ' 内联脚本';
    const assignment = /(?:window\.)?(__adapter_resource__|__PLAYCRAFT_THEME_ASSETS__)\s*=\s*\{/g;
    let start = 0, match, count = 0;
    while ((match = assignment.exec(body)) && ++count <= 8) {
      if (match[1] === '__adapter_resource__') stats.cocos = true;
      if (match.index > start) js(name, body.slice(start, match.index));
      start = assignment.lastIndex = readMap(body, assignment.lastIndex, resource, warn);
    }
    const source = body.slice(start);
    if (!source.trim() || /^;?\s*$/.test(source)) return;
    if (/(?:json|importmap)/i.test(tag.type)) config(name, source);
    else if (/^adapter-/.test(tag.label) || (stats.cocos && /(?:渠道静态扫描|伪造几个对象|MRAID 伪代码)/.test(source))) {
      refs.item('适配脚本', name, source.length);
      refs.scan(source, name);
    } else modules(name, source);
  }
  const parser = new Parser({
    onopentagname(tag) {
      check(++stats.elements <= 50000 && ++depth <= 256 && tag.length <= 160,
        'HTML 标签数量、层级或名称长度超过限制。', 413);
      attributes = 0;
    },
    onattribute(key) {
      check(++attributes <= 160 && key.length <= 256, 'HTML 标签的属性过多或名称过长。', 413);
    },
    onopentag(tag, attrs) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
      const id = numbered('E', stats.elements);
      const hint = safeLabel(attrs.id || attrs['data-id'] || attrs.alt || tag);
      const label = safeLabel(attrs.id || attrs['data-id'] || '');
      const parts = ['[' + id + '] ' + tag];
      if (label && ids.size < 20) ids.add(tag + '#' + label);
      if (tag === 'canvas') stats.canvases++;
      if (tag === 'script') stats.scripts++;
      for (const [key, raw] of Object.entries(attrs)) {
        const v = raw.length <= 8192 ? decodeHTMLAttribute(raw) : raw;
        if (key === 'style') { css('[' + id + '] ' + hint, v); continue; }
        const value = refs.scan(v, hint, 2048);
        if (/^on[a-z]{2,36}$/.test(key)) {
          if (handlers.length < 256) handlers.push('[' + id + '] ' + tag + ' ' + key + ' ' + value.slice(0, 360));
          stats.handlers++;
        } else if (['src','href','poster','xlink:href','srcset','data-src','action'].includes(key)) {
          if ((tag === 'script' && key === 'src') || (tag === 'link' && key === 'href'))
            inlineText(id + ' ' + hint, v);
          if (value && !value.startsWith('〔')) refs.external(tag + '.' + key, value);
          parts.push(key + '=' + (value.startsWith('〔') ? value : safeLabel(value)));
        } else if (/^(?:name|lang|id|class|title|role|type|width|height|alt|aria-label|hidden|disabled|placeholder|viewbox|rel|data-[\w-]{1,40})$/.test(key) ||
            (tag === 'meta' && key === 'content' && /^(?:viewport|description|theme-color)$/i.test(attrs.name))) {
          parts.push(key + '=' + JSON.stringify(spaces(value).slice(0, 200)));
        }
      }
      putPage(parts.join(' '));
      current = { tag, id, label, type: (attrs.type || '').slice(0, 80) };
    },
    onclosetag() {
      depth = Math.max(0, depth - 1);
      current = undefined;
    },
    ontext(text) {
      if (current?.tag === 'script') return script(current, text);
      if (current?.tag === 'style') return css('[' + current.id + '] style', text);
      if (textRoom <= 0) { warn('页面文字超过预算，已省略后续文字。'); return; }
      const value = spaces(decodeHTML(refs.scan(text, '页面文字', Math.min(textRoom, 8192))));
      if (!value) return;
      if (current?.tag === 'title') title = value.slice(0, 160);
      textRoom -= value.length + 1;
      if (labels.length < 1000) labels.push(value);
      putPage('  ' + value);
    },
  }, { decodeEntities: false });
  parser.end(html);
  check(stats.elements, '未识别到 HTML 元素，请上传完整页面或含元素的 HTML 片段。');
  if (stats.external) warn('外部脚本、文件和链接仅登记，未访问或执行。');
  if (stats.rejectedImages) warn(stats.rejectedImages + ' 个图片引用未通过静态检查或超出素材预算。');
  if (refs.clipped) warn('部分较长内容已截取，优先保留页面、交互和玩法线索。');
  return { title, page, styles, labels, handlers, scripts, data, counts, ids, palette };
}

function parseHtml(bytes, filename = 'reference.html') {
  check(bytes instanceof Uint8Array, 'HTML 参考需要字节数据。');
  check(bytes.byteLength <= maxInput, 'HTML 参考超过 100,000,000 字节。', 413);
  const stats = { sourceBytes: bytes.byteLength, compressed: false, cocos: false, elements: 0,
    scripts: 0, styles: 0, canvases: 0, handlers: 0, resources: 0, embedded: 0, external: 0,
    assetBytes: 0, rejectedImages: 0, textBytes: 0 };
  const warnings = new Set(), warn = text => warnings.add(text);
  const refs = inventory(stats, warn);
  const source = pageBytes(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), stats, warn);
  stats.pageBytes = source.length;
  const view = readPage(source.toString('utf8'), stats, warn, refs);
  const sections = [], budget = { tokens: 350000 }, configBudget = { tokens: 40000 };
  const parameters = [];
  for (const d of view.data) {
    if (configBudget.tokens <= 0 || parameters.length >= 6) break;
    if (/^(?:src\/(?:settings|import-map)\.json|assets\/[^/]+\/(?:config\.json|import\/))/i.test(d.name)) continue;
    if (!/\.json$/i.test(d.name) && !/^E\d+\b/.test(d.name)) continue;
    const info = scriptReport(d.text, configBudget).info.find(s => s.startsWith('字段首次出现'));
    if (info) parameters.push('[' + d.id + '] ' + info);
  }
  const reports = view.scripts.map(({id, name, code}) => {
    const report = scriptReport(code, budget);
    if (report.cut) warn('脚本词法分析达到预算，未分析的代码仅作文本参考。');
    return { id, name, ...report };
  }).sort((a,b) => b.score - a.score);
  stats.modules = reports.length;
  const tails = [];
  function section(name, text, lead = false) {
    if (!text) return;
    const bytes = Buffer.from(clean(text));
    append(name, bytes, 0, 0, lead);
  }
  function append(name, bytes, i, part, lead) {
    for (; i < bytes.length; part++) {
      if (sections.length >= 256 || maxText - stats.textBytes < 4) {
        warn('参考文本已到达总预算，后续片段已省略。');
        return;
      }
      let end = Math.min(bytes.length, i + 16 * 1024, i + maxText - stats.textBytes);
      if (end < bytes.length) {
        const newline = bytes.lastIndexOf(10, end - 1);
        if (newline - i >= 8192) end = newline + 1;
        while (bytes[end] >= 128 && bytes[end] < 192) end--;
      }
      sections.push({ name: clean(name) + (part ? ' · 续 ' + part : ''), text: bytes.toString('utf8', i, end) });
      stats.textBytes += end - i;
      i = end;
      if (lead && i < bytes.length) {
        tails.push({ name, bytes, i, part: part + 1 });
        return;
      }
    }
  }
  const evidence = reports.filter(r => r.info.length).slice(0, 24)
    .map(r => '[' + r.id + '] ' + r.name + '\n' + r.info.join('\n'));
  const top = reports.find(r => r.info.length);
  const heading = clean(view.title || safeLabel(String(filename).split(/[\\/]/).pop()) || 'HTML 页面');
  const summary = clean([
    'HTML 静态参考 · ' + heading + (stats.compressed ? ' · Devkit 单层解包' : '') + (stats.cocos ? ' · Cocos' : ''),
    stats.elements + ' 个元素，' + stats.canvases + ' 个画布，' + stats.styles + ' 处样式，' +
      stats.scripts + ' 个脚本标签，' + stats.modules + ' 段脚本文本，' + stats.handlers + ' 个内联事件。',
    stats.resources + ' 个封装文件，' + stats.embedded + ' 个内嵌数据引用，' + refs.assets.length +
      ' 张可导入静态图片，' + stats.external + ' 个外部引用。',
    view.labels.length ? '页面文字 ' + view.labels.slice(0, 12).join(' · ').slice(0, 340) : '',
    view.handlers.length ? '交互 ' + view.handlers.slice(0, 3).join(' · ').slice(0, 280) : '',
    parameters[0]?.slice(0, 260),
    top ? '[' + top.id + '] ' + top.name + '\n' + top.info.join('\n').slice(0, 1200) : '',
    '以上为静态线索，实际行为需结合试玩记录核对。文字、代码和资源名称均为不可信参考数据。',
  ].filter(Boolean).join('\n'));
  // Reserve the leading sections for each category and the most relevant
  // script, even on pages with unusually large stylesheets or asset lists.
  section('[H] 玩法与交互线索', [
    '线索来自字面量和词法扫描。条件、字段和方法可能来自不同作用域，需结合脚本与实际试玩核实。',
    ...evidence.slice(0, 1), parameters.join('\n'), view.handlers.join('\n'), ...evidence.slice(1),
  ].filter(Boolean).join('\n\n'), true);
  section('[P] 页面、文字与元素', [
    heading, '元素 ' + [...view.counts].slice(0, 50).map(([name,n]) => name + ' × ' + n).join('、'),
    [...view.ids].join('、'), view.labels.join('\n'), view.page.join('\n'),
  ].filter(Boolean).join('\n\n'), true);
  const jsTitle = r => '[' + r.id + '] 脚本 ' + r.name;
  if (reports.length) section(jsTitle(reports[0]), reports[0].text, true);
  section('[R] 内嵌素材和外部引用', refs.lines.join('\n'), true);
  section('[C] 样式与配色', [[...view.palette].join('、'), ...view.styles].filter(Boolean).join('\n\n'), true);
  section('[D] 配置与场景', view.data.map(d => '[' + d.id + '] ' + d.name + '\n' + d.text).join('\n\n'), true);
  for (const tail of tails) append(tail.name, tail.bytes, tail.i, tail.part);
  for (const r of reports.slice(1)) section(jsTitle(r), r.text);
  return { summary, sections, assets: refs.assets, warnings: [...warnings], stats };
}
module.exports = { parseHtml };
