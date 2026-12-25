'use strict';
// Inspect a single offline playable in memory. No ZIP paths are joined to
// filesystem paths. Never use the ZIP contents as code or as Node imports.
const { isUtf8 } = require('node:buffer');
const { createHash } = require('node:crypto');
const { crc32, inflateRawSync } = require('node:zlib');
const { Parser } = require('htmlparser2');
const { decodeHTMLAttribute } = require('entities');
const {parseHtml} = require('./reference-html.cjs');
const {inventory, safeLabel} = require('./reference-html-assets.cjs');

const MiB = 1024 * 1024;
const maximumInput = 100_000_000, maximumFile = 32 * MiB, maximumTotal = 96 * MiB;
const malformed = 'ZIP 目录、文件头或内容不一致，请重新打包。';
const sizeLimit = '可玩包最多 512 个文件，单文件最多 32 MiB，展开合计最多 96 MiB。';
const unsupported = '只支持单层、未加密、非分卷的普通 Store 或 Deflate ZIP。';
const audio = /\.(?:mp3|wav|ogg|m4a|aac|opus|flac|midi?)$/i;
const allowed = /\.(?:html?|m?js|css|json|wasm|bin|png|jpe?g|gif|webp|avif|svg|ico|ttf|otf|woff2?|mp4|webm|atlas|txt|xml|plist|ktx2?|cconb|fnt)$/i;
const textFile = /\.(?:html?|m?js|css|json|svg|atlas|txt|xml|plist|fnt)$/i;
const special = /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;
const privateName = /^(?:__proto__|prototype|constructor|node_modules|__MACOSX|credentials?|auth|(?:access[-_]?|refresh[-_]?|auth[-_]?)?tokens?|secrets?|private[-_]key|service[-_]account|google-services|client[-_]secret|id_(?:rsa|ed25519)|package(?:-lock)?|(?:ts|js)config|(?:vite|webpack|rollup|babel|playcraft|build)\.config)(?:[._-].*)?$/i;
const fold = name => name.normalize('NFC').toUpperCase();
function check(ok, message = malformed, status = 415) {
  if (!ok) throw Object.assign(new Error(message), {status});
}
function pathParts(name, directory) {
  const parts = name.split('/');
  check(name.length <= 1024 && parts.length <= (directory ? 12 : 13), '可玩包路径过长或目录超过 12 层。', 413);
  for (const part of parts) {
    check(part && part.length <= 255 && part === part.trim() && !part.startsWith('.') && !part.endsWith('.') &&
      !/[\\:#%?*|"<>\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(part) &&
      !special.test(part) && !privateName.test(part), '可玩包含不安全的路径、隐藏文件、保留名称或私有配置。');
  }
  return parts;
}

function verifyNames(items) {
  // Apply Windows/Unicode alias checks to implicit directories as well.
  const seen = new Map(), prefixes = new Map();
  for (const item of items) {
    const parts = pathParts(item.name, item.directory), id = fold(item.name);
    check(!seen.has(id), '可玩包存在重名、大小写或 Unicode 冲突。', 409);
    seen.set(id, item);
    for (let n = 1; n < parts.length; n++) {
      const prefix = parts.slice(0, n).join('/'), key = fold(prefix);
      check(!prefixes.has(key) || prefixes.get(key) === prefix, '可玩包目录大小写或 Unicode 拼写不一致。', 409);
      prefixes.set(key, prefix);
    }
    if (!item.directory) check(allowed.test(item.name) || audio.test(item.name), '包内仅允许单个可玩页面及静态网页资料。');
  }
  for (const [key, prefix] of prefixes) {
    const existing = seen.get(key);
    check(!existing || existing.directory && existing.name === prefix, '可玩包中文件与目录路径冲突。', 409);
  }
  const files = items.filter(item => !item.directory);
  const choices = files.filter(item => /\.html?$/i.test(item.name));
  check(choices.length === 1, '请选择只含一份入口 HTML 的目录或可玩 ZIP。', choices.length ? 409 : 415);
  const entry = choices[0].name;
  const root = entry.slice(0, entry.lastIndexOf('/') + 1);
  check(files.every(item => item.name.startsWith(root)), '入口 HTML 必须位于所有资源的共同根目录。', 409);
  return {entry:entry.slice(root.length), root};
}

// Optional ZIP metadata is never used to select a path or a file type.
// Reject fields that can assert a second path, a link or a ZIP64 size.
function checkExtra(b, position, end, name) {
  while (position < end) {
    check(position + 4 <= end);
    const tag = b.readUInt16LE(position), length = b.readUInt16LE(position + 2);
    position += 4;
    check(position + length <= end);
    if (tag === 0x7075) {
      check(length === 5 + name.length && b[position] === 1 &&
        b.readUInt32LE(position + 1) === crc32(name) && b.subarray(position + 5, position + length).equals(name),
        'ZIP 存在不一致的 Unicode 替代路径。');
    } else check([0, 0x000a, 0x5455, 0x5855, 0x7855, 0x7875].includes(tag), unsupported);
    position += length;
  }
}

function directoryOf(b) {
  const u16 = i => b.readUInt16LE(i), u32 = i => b.readUInt32LE(i);
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (u32(i) === 0x06054b50 && i + 22 + u16(i + 20) === b.length) { end = i; break; }
  }
  check(end >= 0);
  const count = u16(end + 10), central = u32(end + 16);
  check(!u16(end + 4) && !u16(end + 6) && u16(end + 8) === count && count !== 65535 &&
    central + u32(end + 12) === end, unsupported);
  check(count <= 4096, '可玩包内的目录项过多。', 413);
  const items = [];
  let pos = central, total = 0, files = 0;
  for (let n = 0; n < count; n++) {
    check(pos + 46 <= end && u32(pos) === 0x02014b50);
    const flags = u16(pos + 8), method = u16(pos + 10), checksum = u32(pos + 16);
    const packed = u32(pos + 20), size = u32(pos + 24), attrs = u32(pos + 38), loc = u32(pos + 42);
    const length = u16(pos + 28), nameEnd = pos + 46 + length, extraEnd = nameEnd + u16(pos + 30);
    const next = extraEnd + u16(pos + 32);
    check(next <= end && !u16(pos + 34) && length && length <= 4096);
    check((method === 0 || method === 8) && !(flags & ~0x80e) && (method !== 0 || packed === size), unsupported);
    const raw = b.subarray(pos + 46, nameEnd);
    check(isUtf8(raw), '请使用 UTF-8 文件名重新打包。');
    const full = raw.toString('utf8'), directory = full.endsWith('/'), name = directory ? full.slice(0, -1) : full;
    const mode = (attrs >>> 16) & 0xf000;
    check((!mode || mode === (directory ? 0x4000 : 0x8000)) && !(attrs & 0x448) && (directory || !(attrs & 16)),
      '可玩包不允许链接、设备或特殊文件。');
    check(!directory || !size);
    if (!directory) files++;
    total += size;
    check(files <= 512 && size <= maximumFile && total <= maximumTotal, sizeLimit, 413);
    check(method !== 8 || size <= Math.max(4 * MiB, packed * 256), 'ZIP 展开比例过高。', 413);
    checkExtra(b, nameEnd, extraEnd, raw);

    check(loc + 30 <= central && u32(loc) === 0x04034b50 && u16(loc + 6) === flags &&
      u16(loc + 8) === method && u16(loc + 26) === length);
    const localNameEnd = loc + 30 + length, start = localNameEnd + u16(loc + 28);
    let stop = start + packed;
    check(stop <= central && b.subarray(loc + 30, localNameEnd).equals(raw));
    checkExtra(b, localNameEnd, start, raw);
    const values = [checksum, packed, size];
    for (let i = 0; i < 3; i++) {
      const local = u32(loc + 14 + i * 4);
      check(local === values[i] || (flags & 8) && local === 0);
    }
    if (flags & 8) {
      const matches = p => p + 12 <= central && values.every((v,i) => u32(p + 4 * i) === v);
      if (stop + 16 <= central && u32(stop) === 0x08074b50 && matches(stop + 4)) stop += 16;
      else { check(matches(stop)); stop += 12; }
    }
    items.push({name, directory, method, start, packed, size, checksum, loc, stop});
    pos = next;
  }
  check(pos === end);
  // Require all local data ranges to be disjoint and fully accounted for.
  let cursor = 0;
  for (const item of [...items].sort((a,b) => a.loc - b.loc)) {
    check(item.loc === cursor);
    cursor = item.stop;
  }
  check(cursor === central);
  return items;
}

function readEntry(b, item) {
  const source = b.subarray(item.start, item.start + item.packed);
  let data;
  if (!item.method) data = Buffer.from(source);
  else {
    let out;
    try { out = inflateRawSync(source, {maxOutputLength: Math.max(1, item.size), info:true}); }
    catch (e) { check(false, malformed, e.code === 'ERR_BUFFER_TOO_LARGE' ? 413 : 415); }
    check(out.engine.bytesWritten === item.packed);
    data = out.buffer;
  }
  check(data.length === item.size && crc32(data) === item.checksum, 'ZIP 文件的长度或 CRC 校验未通过。');
  const pe = data.length >= 64 && data[0] === 77 && data[1] === 90 && data.readUInt32LE(60);
  check(!(pe && pe + 4 <= data.length && data.readUInt32LE(pe) === 0x4550) &&
    !/^(?:504b(?:0304|0506|0708)|377abcaf271c|526172211a07|1f8b08|fd377a585a00|7f454c46)/.test(data.toString('hex', 0, 6)),
    '不支持嵌套压缩包或可执行文件。');
  if (textFile.test(item.name)) check(!data.includes(0) && isUtf8(data), 'HTML 及配套脚本、样式和配置需要 UTF-8 文本。');
  return data;
}

function unpackPackage(bytes, nativeAudio) {
  check(bytes instanceof Uint8Array && bytes.length, '请选择非空的可玩 ZIP。');
  check(bytes.length <= maximumInput, '可玩包超过 100,000,000 字节。', 413);
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const items = directoryOf(b);
  const {entry, root} = verifyNames(items);
  const files = new Map(), warnings = [];
  let html, ignored = 0, audioBytes = 0;
  for (const item of items) {
    // Keep the preview data set silent. Only the static parser may request
    // bounded, local MP3 candidates for matching against Creator AudioClips.
    if (audio.test(item.name) && !item.directory) {
      if (nativeAudio instanceof Map && /\.mp3$/i.test(item.name) &&
          item.size <= 4*MiB && nativeAudio.size < 64 && audioBytes + item.size <= 16*MiB) {
        nativeAudio.set(item.name.slice(root.length),readEntry(b,item));
        audioBytes += item.size;
      } else ignored++;
      continue;
    }
    const data = readEntry(b, item);
    if (item.directory) continue;
    const rel = item.name.slice(root.length);
    if (rel === entry) html = data;
    else files.set(rel, data);
  }
  check(html?.length, '入口 HTML 为空。');
  if (ignored) warnings.push('已忽略 ' + ignored + ' 个独立音频文件，未解压或播放。');
  return {html, files, entry, warnings};
}

const raster = /\.(?:png|jpe?g|webp)$/i;
const companion = /\.(?:m?js|css|json)$/i;
const engine = /^(?:assets\/internal\/|cocos-js\/|src\/(?:chunks\/|(?:polyfills|system)\.bundle\.js))/i;
const parent = path => path.slice(0, path.lastIndexOf('/') + 1);

// Return a package key, never a filesystem path. URL references may use a
// parent segment only when it stays within their explicit package root.
function resolve(raw, base) {
  if (base === null || !raw || raw.length > 2048) return null;
  const url = raw.trim().split(/[?#]/, 1)[0];
  if (!url || /%(?:2f|5c)/i.test(url)) return null;
  let path;
  try { path = decodeURIComponent(url); } catch { return null; }
  if (/^\/\//.test(path) || /[\\:%?#\x00-\x1f\x7f]/.test(path)) return null;
  const parts = path.startsWith('/') || !base ? [] : base.slice(0, -1).split('/');
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/') + (/(?:\/|^)\.{0,2}$/.test(path) ? '/' : '');
}

function trace(bundle, warn) {
  const direct = [], inline = [], queue = [], seen = new Set(), files = bundle.files;
  let base = '', tag, gotBase = false, tags = 0, attrs = 0, depth = 0, candidates = 0;
  let scanned = 0, tokens = 0, missing = 0, outside = 0;
  function candidate() {
    if (++candidates <= 8192) return true;
    warn('包内引用过多，仅跟踪前 8192 条静态线索。');
    return false;
  }
  function add(value, from) {
    if (!value || /^data:|^#/i.test(value) || !candidate()) return;
    const name = resolve(value, from);
    if (!name) { outside++; return; }
    if (seen.has(name) || name === bundle.entry || audio.test(name)) return;
    if (!files.has(name)) { missing++; return; }
    seen.add(name);
    queue.push(name);
  }
  function css(source, from) {
    const path = /\/\*|\burl\(\s*(?:(["'])([^"'\r\n]{1,2048})\1|([^\s"'()]{1,2048}))\s*\)|@import\s+(["'])([^"'\r\n]{1,2048})\4/gi;
    let match;
    while (candidates < 8192 && (match = path.exec(source))) {
      if (match[0] === '/*') {
        const end = source.indexOf('*/', path.lastIndex);
        if (end < 0) break;
        path.lastIndex = end + 2;
      } else add((match[2] || match[3] || match[5]).trim(), from);
    }
  }
  function literals(source, from) {
    const ts = require('typescript'), kind = ts.SyntaxKind;
    const lexer = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, source);
    let prev = '', earlier = '';
    while (candidates < 8192) {
      const t = lexer.scan();
      if (t === kind.EndOfFileToken) break;
      if (++tokens > 240000) { warn('包内脚本的引用扫描已达到预算，动态依赖可能未列出。'); break; }
      if (t === kind.StringLiteral || t === kind.NoSubstitutionTemplateLiteral) {
        const v = lexer.getTokenValue();
        if (v && v.length <= 2048 && !/^data:/i.test(v) && allowed.test(v.split(/[?#]/,1)[0])) {
          const relativeToCode = /^(?:from|import)$/.test(prev) ||
            prev === '(' && /^(?:import|require|URL)$/.test(earlier);
          add(v, relativeToCode ? from : base);
        }
      }
      earlier = prev;
      prev = source.slice(lexer.getTokenPos(), Math.min(lexer.getTextPos(), lexer.getTokenPos() + 12));
    }
  }
  function scan(type, source, from) {
    const room = Math.max(0, 6 * MiB - scanned);
    if (source.length > room) warn('包内脚本和样式的引用扫描达到预算，部分依赖可能未列出。');
    if (!room) return;
    source = source.slice(0, room);
    scanned += source.length;
    if (type === 'style') css(source, from);
    else if (!source.includes('fflate.unzlibSync(') && !source.startsWith('window.__adapter_resource__=')) literals(source, from);
  }
  function point(value) {
    if (value && value.length <= 2048 && direct.length < 8192) direct.push(value);
  }
  function code(type, value) {
    if (value && inline.length < 2048) inline.push([type, value]);
  }
  // An external base changes the meaning of all subsequent relative links.
  // Collect first and resolve only after finding the document's actual base.
  const parser = new Parser({
    onopentagname(name) {
      check(++tags <= 50000 && ++depth <= 256 && name.length <= 160, '入口 HTML 元素过多或过深。', 413);
      attrs = 0;
    },
    onattribute(key) { check(++attrs <= 160 && key.length <= 256, '入口 HTML 属性过多或过长。', 413); },
    onopentag(name, a) {
      tag = name;
      const attr = key => a[key] && a[key].length <= 8192 ? decodeHTMLAttribute(a[key]) : '';
      if (name === 'base' && !gotBase && Object.hasOwn(a, 'href')) {
        gotBase = true;
        const ref = attr('href');
        const target = a.href ? resolve(ref, '') : '';
        base = target === null ? null : parent(target);
        if (base === '/') base = '';
      }
      if (['script','img','source','video','input','embed'].includes(name)) point(attr('src'));
      if (name === 'link' || name === 'image') point(attr('href') || attr('xlink:href'));
      if (name === 'video') point(attr('poster'));
      if (name === 'img' || name === 'source') {
        point(attr('data-src'));
        const srcset = attr('srcset');
        if (srcset && !/data:/i.test(srcset))
          for (const entry of srcset.split(',', 100)) point(entry.trim().split(/\s+/, 1)[0]);
      }
      code('style', attr('style'));
    },
    onclosetag() { depth = Math.max(0, depth - 1); tag = undefined; },
    ontext(text) {
      if (tag === 'style' || tag === 'script') code(tag, text);
    },
  }, {decodeEntities:false});
  parser.end(bundle.html.toString('utf8'));
  for (const value of direct) add(value, base);
  for (const [type, value] of inline) scan(type, value, base);
  for (const name of queue) {
    if (!companion.test(name) || engine.test(name)) continue;
    const body = files.get(name);
    if (body.length > 6 * MiB) warn('单份脚本和样式的引用扫描最多读取前 6 MiB。');
    scan(/\.css$/i.test(name) ? 'style' : 'script', body.subarray(0, 6 * MiB).toString('utf8'), parent(name));
  }
  if (missing) warn('有 ' + missing + ' 条本地引用未找到对应文件，请检查路径和大小写。');
  if (outside || base === null) warn('存在外部、越界或无效地址，未从包外读取任何内容。');
  return {queue, missing, outside};
}

// Assemble an analysis-only text stream for the existing static parser. This
// stream is neither persisted as a page nor sent to the capture process.
function pageForAnalysis(bundle, names, warn) {
  const parts = [bundle.html];
  let room = 12 * MiB;
  const links = names.filter(n => companion.test(n) && !engine.test(n));
  const rank = n => {
    if (/^creative\.js$/i.test(n)) return 0;
    if (/(?:^|\/)(?:game|play|main|board|scene|logic|level|rules|app|entry|index)(?:[._-].*)?\.m?js$/i.test(n)) return 1;
    return bundle.files.get(n).length < 768 * 1024 ? 2 : 3;
  };
  // Prioritize gameplay over large libraries in the reading budget. This
  // ordering never changes the original files or the browser's script order.
  for (const name of links.sort((a,b) => rank(a) - rank(b))) {
    const bytes = bundle.files.get(name);
    if (!bytes.length) continue;
    if (/^creative\.js$/i.test(name)) {
      // Keep recognized local loaders whole, even past the normal excerpt
      // limit. parseHtml applies its own one-level, bounded zlib validation.
      const at = bytes.indexOf('fflate.unzlibSync(');
      if (at >= 0 && bytes.subarray(at, at + 512).includes('DOMParser') &&
          bytes.lastIndexOf('Uint8Array.from(atob(', at) >= 0) return bytes;
      const open = 'document.open();document.write(', close = ');document.close();';
      if (bytes.subarray(0, open.length + 1).toString() === open + '"' &&
          bytes.subarray(-close.length - 1).toString() === '"' + close) {
        try {
          const page = JSON.parse(bytes.toString('utf8', open.length, bytes.length - close.length));
          if (typeof page === 'string' && !page.includes('\0')) {
            parts.push(Buffer.from('\n' + page));
            continue;
          }
        } catch { warn('creative.js 的内层 HTML 字符串无效，已只保留可读脚本。'); }
      }
    }
    const length = Math.min(bytes.length, room, 4 * MiB);
    if (length < bytes.length) warn('较长的配套脚本、样式或配置已截取。');
    if (!length) continue;
    room -= length;
    const text = bytes.subarray(0, length).toString('utf8');
    const label = safeLabel(name).slice(0, 120);
    if (/\.css$/i.test(name)) {
      parts.push(Buffer.from('\n<style data-id="' + label + '">/* ' + label + ' */\n' +
        text.replace(/<\/style/gi, '\\3C /style') + '</style>'));
    } else {
      const json = /\.json$/i.test(name);
      parts.push(Buffer.from('\n<script data-id="' + label + '"' + (json ? ' type="application/json"' : '') + '>' +
        text.replace(/<\/script/gi, '\\u003c/script') + '</script>'));
    }
  }
  return parts.length === 1 ? bundle.html : Buffer.concat(parts);
}

function imageIndex(analysis, warn) {
  const stats = {assetBytes:analysis.stats.assetBytes, embedded:0, rejectedImages:0};
  const checks = inventory(stats, warn), seen = new Map();
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  analysis.assets.forEach((a,i) => seen.set(a.mime + digest(a.bytes), i));
  return (name, bytes) => {
    const mime = /\.png$/i.test(name) ? 'image/png' : /\.webp$/i.test(name) ? 'image/webp' : 'image/jpeg';
    const key = mime + digest(bytes);
    if (seen.has(key)) return '素材索引 ' + seen.get(key) + '（重复）';
    const count = checks.assets.length;
    if (bytes.length && bytes.length <= 8 * MiB && analysis.assets.length < 256 &&
        stats.assetBytes + bytes.length <= 32 * MiB)
      checks.scan('data:' + mime + ';base64,' + bytes.toString('base64'), name);
    if (checks.assets.length === count) {
      analysis.stats.rejectedImages++;
      warn('有配套图片未通过静态检查或超出素材预算。');
      return '未导入';
    }
    const index = analysis.assets.length, asset = checks.assets.at(-1);
    asset.name = asset.name.replace(/^html-\d+/, 'package-' + String(index + 1).padStart(3, '0'));
    analysis.assets.push(asset);
    analysis.stats.assetBytes = stats.assetBytes;
    seen.set(key, index);
    return '素材索引 ' + index + ' · ' + asset.name;
  };
}

function addManifest(analysis, lines, warn) {
  const sections = [];
  let part = '', size = 0;
  function flush() {
    if (!size) return;
    sections.push({name:'[B] 包内静态引用' + (sections.length ? ' · 续 ' + sections.length : ''), text:part});
    size = 0;
    part = '';
  }
  for (const line of lines) {
    const bytes = Buffer.byteLength(line) + 1;
    if (size + bytes > 16384) flush();
    part += line + '\n';
    size += bytes;
  }
  flush();
  analysis.sections.splice(1, 0, sections[0]);
  analysis.sections.splice(Math.min(7, analysis.sections.length), 0, ...sections.slice(1));
  for (const s of sections) analysis.stats.textBytes += Buffer.byteLength(s.text);
  while (analysis.stats.textBytes > 2.5 * MiB || analysis.sections.length > 256) {
    analysis.stats.textBytes -= Buffer.byteLength(analysis.sections.pop().text);
    warn('参考文本已到达总预算，后续片段已省略。');
  }
}

function parsePackage(bytes, name = 'playable.zip', nativeAudio) {
  const bundle = unpackPackage(bytes, nativeAudio), warnings = new Set(bundle.warnings);
  const warn = text => warnings.add(text);
  const {queue, missing, outside} = trace(bundle, warn);
  const input = pageForAnalysis(bundle, queue, warn);
  const analysis = parseHtml(input, bundle.entry);
  const label = safeLabel(String(name).split(/[\\/]/).pop()).toWellFormed();
  const header = '可玩资源包 · ' + label + ' · 入口 ' + bundle.entry;
  const lines = [header, '以下仅列出从入口静态关联的包内文件。脚本中的路径字面量不保证已由网页实际加载。'];
  const addImage = imageIndex(analysis, warn);
  for (const [i, file] of queue.entries()) {
    const data = bundle.files.get(file);
    let note = '仅登记';
    if (engine.test(file)) note = '引擎或依赖，仅登记';
    else if (raster.test(file)) note = addImage(file, data);
    else if (companion.test(file)) note = data.length ? '配套文本' : '空文件';
    lines.push('[B' + String(i + 1).padStart(3, '0') + '] ' + safeLabel(file).toWellFormed() + ' · ' + data.length + ' B · ' + note);
  }
  addManifest(analysis, lines, warn);
  const total = bundle.files.size + 1;
  Object.assign(analysis.stats, { sourceBytes:bytes.byteLength, entryBytes:bundle.html.length,
    packageFiles:total, linkedFiles:queue.length, missingRefs:missing, outsideRefs:outside });
  analysis.summary = header + '\n共 ' + total + ' 个可用文件，从入口关联 ' + queue.length + ' 个包内文件。\n' +
    analysis.summary.replace(/\d+ 张可导入静态图片，(\d+) 个外部引用。/,
      analysis.assets.length + ' 张可导入静态图片，$1 个页面路径引用。');
  for (const text of analysis.warnings) {
    if (!text.startsWith('外部脚本、文件和链接仅登记')) warn(text);
    else if (!outside && !missing && analysis.stats.compressed) warn('封装页中的外部地址只作记录，未读取。');
  }
  analysis.warnings = [...warnings];
  return {analysis, bundle};
}

module.exports = { unpackPackage, parsePackage, directoryOf, readEntry, pathParts };
