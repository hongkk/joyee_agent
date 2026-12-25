'use strict';
// Read only Cocos asset paths in a literal Super HTML map, its ordinary ZIP
// and/or an already authorized in-memory package. No page code is executed.
const {isUtf8} = require('node:buffer');
const {directoryOf, readEntry, pathParts} = require('./reference-package.cjs');
const MiB = 1024 * 1024;
const audio = /\.(?:mp3|m4a|aac|wav|ogg|opus|mid|midi|flac|wma|aiff)$/i;
const image = /\.(?:png|jpe?g|webp)$/i;
const settings = /^src\/settings(?:\.[\w-]{1,40})?\.json$/i;
const config = /^assets\/[^/]+\/config(?:\.[\w-]{1,40})?\.json$/i;
const bundle = /^assets\/([^/]+)\/(.+)$/i;
const maxRecord = 32 * MiB;
const badTable = '内嵌资源表含动态表达式、无效字符串或不受支持的格式，已跳过该表。';
function safePath(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 1024 || !raw.isWellFormed()) return false;
  try { pathParts(raw, false); return true; }
  catch { return false; }
}
function kind(path) {
  if (settings.test(path)) return 'settings';
  if (/^(?:index|application)(?:\.[\w-]{1,40})?\.js$/i.test(path)) return 'boot';
  const matched = bundle.exec(path);
  if (!matched || /^internal$/i.test(matched[1])) return;
  if (config.test(path)) return 'config';
  if (/^(?:index(?:\.[\w-]{1,40})?|scripts\/.+)\.m?js$/i.test(matched[2])) return 'game';
  if (!/^(?:native|import|resources|textures|images)\//i.test(matched[2])) return;
  if (image.test(path)) return 'image';
  if (/\.(?:json|atlas|plist|fnt|cconb)$/i.test(path)) return 'data';
}
function check(ok, message, status = 415) {
  if (!ok) throw Object.assign(new Error(message), {status});
}
function decode(raw, max = maxRecord) {
  if (!raw || raw.length > Math.ceil(max/3) * 4 || raw.length % 4 === 1 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || raw.includes('=') && raw.length % 4) return;
  const bytes = Buffer.from(raw, 'base64');
  if (bytes.length <= max) return bytes;
}

// Strings only, including the escaped JSON in __res. Skip the literal value
// of any excluded path without decoding it, including standalone audio.
function stringEnd(raw, start) {
  const quote = raw[start];
  if (quote !== '"' && quote !== "'") return -1;
  let i = start + 1;
  while (i < raw.length) {
    i = raw.indexOf(quote, i);
    if (i < 0) return -1;
    let back = i;
    while (raw[back - 1] === '\\') back--;
    if ((i - back) % 2 === 0) return i + 1;
    i++;
  }
  return -1;
}
function table(raw, from) {
  let at = from;
  const rows = [];
  function skip() { while (at < raw.length && /\s/.test(raw[at])) at++; }
  while (true) {
    skip();
    if (raw[at] === '}') return {rows, end: at + 1};
    check(rows.length < 4096, 'Cocos 资源表超过 4096 项。', 413);
    if (rows.length) { check(raw[at++] === ',', badTable); skip(); }
    const end = stringEnd(raw, at);
    check(end > 0 && end - at < 4098 && raw[at] === '"', badTable);
    const key = JSON.parse(raw.slice(at, end));
    at = end;
    skip();
    check(raw[at++] === ':', badTable);
    skip();
    const start = at;
    at = stringEnd(raw, start);
    check(at > 0 && raw[start] === '"', badTable);
    rows.push({key, start, end:at});
  }
}
function unpack(html, files, warn, stats, mode) {
  const sounds = mode === 'sounds';
  const items = new Map(), used = new Map();
  let total = 0, visited = 0, declared = false;
  function put(key, length, get, origin) {
    check(++visited <= 8192, 'Cocos 资源条目过多。', 413);
    if (typeof key === 'string' && key.startsWith('./')) key = key.slice(2);
    if (!safePath(key)) { warn('已跳过不合法或越界的资源路径。'); return; }
    const clip = sounds && /^assets\/(?!internal\/)[^/]+\/native\/.+\.mp3$/i.test(key);
    if (audio.test(key) && !clip) { stats.ignoredAudio++; return; }
    const type = clip ? 'mp3' : kind(key);
    if (!type) return;
    if (sounds && !clip && type !== 'config' &&
      !(type === 'data' && /^assets\/[^/]+\/import\/.+\.json$/i.test(key))) return;
    const id = key.normalize('NFC').toUpperCase();
    if (used.has(id)) {
      if (sounds) {
        items.delete(used.get(id));
        warn('重复或大小写冲突的音频来源和配置已略过。');
      } else warn('检测到重名或大小写冲突的资源，仅保留首次出现的文件。');
      return;
    }
    if (length > maxRecord) { warn('超过 32 MiB 的单项资源已略过。'); return; }
    total += length;
    check(total <= 96 * MiB, 'Cocos 资源展开总量超过 96 MiB。', 413);
    used.set(id,key);
    items.set(key, {path:key, type, origin, size:length, get});
    if (type === 'config' || type === 'settings' || type === 'game') declared = true;
  }
  if (files instanceof Map) {
    check(files.size <= 512, '配套文件过多。', 413);
    for (const [path, bytes] of files) {
      if (!(bytes instanceof Uint8Array)) continue;
      put(path, bytes.byteLength, () => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), 'files');
    }
  }
  const matcher = /\bwindow\s*(?:\.\s*(__res|__zip)|\[\s*["'](__res|__zip)["']\s*\])\s*=\s*/g;
  let match, tables = 0, packed = 0;
  while ((match = matcher.exec(html))) {
    const start = matcher.lastIndex, name = match[1] || match[2];
    if (++tables > 8) { warn('Cocos 封装表数量异常，已停止查找后续资源。'); break; }
    if (name === '__res' && html[start] === '{') {
      let map;
      try { map = table(html, start + 1); }
      catch (e) { if (e.status === 413) throw e; warn(badTable); continue; }
      matcher.lastIndex = map.end;
      stats.tableEntries += map.rows.length;
      for (const row of map.rows) put(row.key, row.end - row.start - 2,
        () => JSON.parse(html.slice(row.start, row.end)), 'table');
    } else if (name === '__zip') {
      const end = stringEnd(html, start);
      if (end < 0) { warn('未识别静态 ZIP 字符串，已跳过。'); continue; }
      matcher.lastIndex = end;
      if (end - start === 2) continue;
      if (++packed > 1) { warn('只读取第一份非空的内嵌 ZIP。'); continue; }
      const source = html.slice(start + 1, end - 1);
      const z = decode(source.replace(/^data:application\/zip;base64,/i, ''), 64 * MiB);
      if (!z) { warn('内嵌 ZIP 并非受支持的 Base64 数据，或体积过大。'); continue; }
      let records;
      try { records = directoryOf(z); }
      catch (e) {
        if (e.status === 413) throw e;
        warn('内嵌 ZIP 无效、加密或使用了不支持的格式，已跳过。');
        continue;
      }
      stats.zipBytes = z.length;
      for (const item of records) {
        if (item.directory) continue;
        stats.zipEntries++;
        put(item.name, item.size, () => readEntry(z, item), 'zip');
      }
    }
  }
  return {items, declared};
}

function textOf(value) {
  if (typeof value === 'string') return value.includes('\0') ? null : value;
  if (!Buffer.isBuffer(value) || !isUtf8(value) || value.includes(0)) return null;
  return value.toString('utf8');
}
function cconJson(value) {
  let bytes = value;
  const asText = typeof value === 'string' || value.toString('latin1', 0, 5) === 'data:';
  if (asText) {
    const text = textOf(value), header = /^data:(?:false|application\/octet-stream);base64,/i.exec(text || '');
    if (!header) return;
    bytes = decode(text.slice(header[0].length), 8 * MiB);
  }
  if (!bytes || bytes.length < 16 || bytes.toString('latin1', 0, 4) !== 'CCON' ||
      bytes.readUInt32LE(4) !== 1 || bytes.readUInt32LE(8) !== bytes.length) return;
  const length = bytes.readUInt32LE(12);
  if (!length || length > 4 * MiB || length + 16 > bytes.length) return;
  const part = bytes.subarray(16, 16 + length);
  if (!isUtf8(part) || part.includes(0)) return;
  return part.toString('utf8');
}
function readable(item, raw) {
  let text = /\.cconb$/i.test(item.path) ? cconJson(raw) : textOf(raw);
  if (!text || /^data:audio\//i.test(text)) return;
  const typed = /^data:(?:text\/(?:javascript|plain)|application\/(?:javascript|json));base64,/i.exec(text);
  if (typed) text = textOf(decode(text.slice(typed[0].length), 8 * MiB));
  if (!text || /^data:/i.test(text)) return;
  // Keep scripts and scene documents as text, excluding inline audio data.
  return text.replace(/\bdata:audio\\?\/[\w.+-]{1,64}(?:;[\w.=+-]{1,64}){0,4},[^"'\x60<>)\s]*/gi, '[audio omitted]');
}
module.exports = { unpack, decode, readable, safePath };
