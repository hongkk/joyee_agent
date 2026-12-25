'use strict';
// Only handle inline, static raster files. Keep external URLs as labels.
const { createHash } = require('node:crypto');
const { crc32, inflateSync } = require('node:zlib');

const MiB = 1024 * 1024;
const maxFile = 8 * MiB;
const maxTotal = 32 * MiB;
const maxPixels = 4096 * 4096;
const maxItems = 256;
const imageTypes = new Map([
  ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/jpg', 'jpg'], ['image/webp', 'webp'],
]);
const acceptableSize = (w, h) => w > 0 && h > 0 && w <= 8192 && h <= 8192 && w * h <= maxPixels;

function pngSize(b, budget) {
  if (b.length < 57 || b.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
      b.readUInt32BE(8) !== 13 || b.toString('latin1', 12, 16) !== 'IHDR') return;
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20), depth = b[24], color = b[25];
  const channels = [1, 0, 3, 1, 2, 0, 4][color];
  if (!acceptableSize(w, h) || !channels || ![1, 2, 4, 8, 16].includes(depth) ||
      (color === 3 ? depth > 8 : color !== 0 && depth < 8) ||
      b[26] || b[27] || b[28] > 1) return;
  const parts = [];
  let palette = false, end = false, idatClosed = false;
  for (let i = 8, n = 0; i + 12 <= b.length && ++n <= 4096;) {
    const len = b.readUInt32BE(i), next = i + 12 + len, tag = b.toString('latin1', i + 4, i + 8);
    if (next > b.length || crc32(b.subarray(i + 4, next - 4)) !== b.readUInt32BE(next - 4)) return;
    if (tag === 'IDAT') {
      if (idatClosed) return;
      parts.push(b.subarray(i + 8, next - 4));
    } else {
      if (parts.length) idatClosed = true;
      if (tag === 'IEND') {
        end = !len && next === b.length;
        break;
      }
      if (tag === 'PLTE') {
        if (palette || !len || len % 3 || len > 768 || parts.length) return;
        palette = true;
      } else if (i !== 8 && (!/^[a-z][a-zA-Z]{3}$/.test(tag) ||
          /^(?:acTL|fcTL|fdAT|zTXt|iCCP)$/.test(tag))) return;
      if (tag === 'iTXt') {
        const zero = b.subarray(i + 8, next - 4).indexOf(0);
        if (zero < 1 || zero + 2 >= len || b[i + 9 + zero]) return;
      }
    }
    i = next;
  }
  if (!end || !parts.length || (color === 3 && !palette)) return;
  // Validate scanline lengths (including the seven interlaced passes) without
  // allocating pixels. Both the per-file and cumulative inflate budget apply.
  const passes = b[28] ? [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]] : [[0,0,1,1]];
  let size = 0;
  const rows = [];
  for (const [x, y, dx, dy] of passes) {
    if (w <= x || h <= y) continue;
    const stride = 1 + Math.ceil(Math.ceil((w - x) / dx) * channels * depth / 8);
    size += stride * Math.ceil((h - y) / dy);
    rows.push({ stride, end: size });
  }
  if (size > 64 * MiB + 8192 || size > budget.png) return;
  budget.png -= size;
  try {
    const stream = Buffer.concat(parts);
    const { buffer, engine } = inflateSync(stream, { maxOutputLength: size, info: true });
    if (buffer.length !== size || engine.bytesWritten !== stream.length) return;
    let offset = 0;
    for (const row of rows) for (; offset < row.end; offset += row.stride) if (buffer[offset] > 4) return;
    return [w, h];
  } catch { return; }
}

function jpegSize(b) {
  if (b.length < 32 || b[0] !== 255 || b[1] !== 216) return;
  let w, h, scan = false, entropy = false, segments = 0;
  for (let i = 2; i < b.length;) {
    if (scan) {
      const marker = b.indexOf(255, i);
      if (marker < 0) return;
      if (marker > i) entropy = true;
      i = marker;
    }
    if (b[i] !== 255) return;
    while (b[i] === 255) i++;
    const code = b[i++];
    if (scan && (code === 0 || (code >= 208 && code <= 215))) continue;
    scan = false;
    if (code === 217) return entropy && w && i === b.length ? [w, h] : undefined;
    if (++segments > 4096 || i + 2 > b.length) return;
    const len = b.readUInt16BE(i);
    if (len < 2 || i + len > b.length) return;
    if (code >= 192 && code <= 194) {
      if (w || len < 11 || b[i+2] !== 8 || len !== 8 + 3 * b[i+7]) return;
      h = b.readUInt16BE(i + 3);
      w = b.readUInt16BE(i + 5);
      if (!acceptableSize(w, h)) return;
    } else if (code === 218) {
      if (!w || len < 8 || len !== 6 + 2 * b[i+2]) return;
      scan = true;
    } else if (code >= 224 && code <= 239) {
      if (code === 226 && b.toString('latin1', i + 2, i + 6) === 'MPF\0') return;
    } else if (![196, 219, 221, 254].includes(code)) return;
    i += len;
  }
}

function webpSize(b) {
  if (b.length < 26 || b.toString('latin1', 0, 4) !== 'RIFF' || b.readUInt32LE(4) !== b.length - 8 ||
      b.toString('latin1', 8, 12) !== 'WEBP') return;
  let w, h, canvas, i = 12;
  const chunks = new Set();
  while (i + 8 <= b.length) {
    const tag = b.toString('latin1', i, i + 4), len = b.readUInt32LE(i + 4), p = i + 8;
    if (chunks.has(tag) || p + len > b.length) return;
    chunks.add(tag);
    if (tag === 'VP8X') {
      if (i !== 12 || len !== 10 || b[p] & 2) return;
      canvas = [b.readUIntLE(p + 4, 3) + 1, b.readUIntLE(p + 7, 3) + 1];
    } else if (tag === 'VP8L') {
      if (w || len < 6 || b[p] !== 47 || b[p + 4] & 224) return;
      const bits = b.readUInt32LE(p + 1);
      w = (bits & 16383) + 1;
      h = ((bits >>> 14) & 16383) + 1;
    } else if (tag === 'VP8 ') {
      if (w || len < 11 || b[p] & 1 || b.toString('hex', p + 3, p + 6) !== '9d012a') return;
      w = b.readUInt16LE(p + 6) & 16383;
      h = b.readUInt16LE(p + 8) & 16383;
    } else if (!canvas || !['ALPH', 'EXIF', 'ICCP', 'XMP '].includes(tag)) return;
    i = p + len + (len % 2);
  }
  if (i === b.length && acceptableSize(w, h) && (!canvas || (canvas[0] === w && canvas[1] === h))) return [w, h];
}

function safeLabel(raw) {
  return raw.slice(0, 220).split(/[?#]/, 1)[0].replace(/\bdata:.*/i, '内嵌数据')
    .replace(/^(https?:\/\/|\/\/)[^/]*@/i, '$1')
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069<>]/g, '').trim();
}

// A single pass over data URLs, with a hard bound on headers, count and
// retained characters. Never put byte strings (including audio) in reports.
function inventory(stats, warn) {
  const lines = [], assets = [], hashes = new Map(), budget = { png: 128 * MiB };
  let clipped = false;
  function record(line) {
    if (lines.length < 3000) lines.push(line);
    else warn('资源清单超过 3000 条，后续条目已省略。');
  }
  function item(type, name, size, detail = '') {
    record([type, safeLabel(name), size === undefined ? '' : size + ' 字符', detail].filter(Boolean).join(' · '));
  }
  function external(type, url) {
    if (!url || url[0] === '#' || /^data:/i.test(url)) return;
    stats.external++;
    const shown = /^(?:https?:\/\/|\/\/)/i.test(url) ? safeLabel(url) :
      /^[a-z][a-z\d+.-]*:/i.test(url.slice(0, 32)) ? '已省略特殊协议地址' : safeLabel(url);
    item(type + ' 引用', shown);
  }
  function image(encoded, ext, hint) {
    if (encoded.length > 14 * MiB) return;
    const data = encoded.replace(/\\\//g, '/').replace(/\s/g, '');
    if (!data || data.length > Math.ceil(maxFile / 3) * 4 || data.length % 4 === 1 ||
        !/^[a-zA-Z0-9+/]+={0,2}$/.test(data) || (data.includes('=') && data.length % 4)) return;
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length > maxFile) return;
    const hash = ext + ':' + createHash('sha256').update(bytes).digest('hex');
    if (hashes.has(hash)) return hashes.get(hash) + '（重复）';
    if (assets.length >= maxItems || bytes.length + stats.assetBytes > maxTotal) return;
    const size = ext === 'png' ? pngSize(bytes, budget) : ext === 'jpg' ? jpegSize(bytes) : webpSize(bytes);
    if (!size) return;
    const stem = safeLabel(hint).split(/[\\/]/).pop().replace(/\.[a-z0-9]{1,8}$/i, '')
      .replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
    const name = 'html-' + String(assets.length + 1).padStart(3, '0') + (stem ? '-' + stem : '') + '.' + ext;
    assets.push({ name, mime: 'image/' + (ext === 'jpg' ? 'jpeg' : ext), bytes });
    stats.assetBytes += bytes.length;
    const result = '素材索引 ' + (assets.length - 1) + ' · ' + name + ' · ' + size.join('×') + ' · ' + bytes.length + ' B';
    hashes.set(hash, result);
    return result;
  }
  function scan(text, hint, keep = 0, canImport = true) {
    const start = /\bdata:([\w.+-]{1,40}\\?\/[\w.+-]{1,70})?(;[^\s,'"\x60()<>{}]{1,140})?,/gi;
    const end = /['"\x60()<>{}\s]/g, baseEnd = /[^a-z0-9+\/=\\\r\n\t ]/gi;
    let from = 0, out = '', match;
    function put(s) { if (out.length < keep) out += s.slice(0, keep - out.length); }
    while ((match = start.exec(text))) {
      if (stats.embedded >= 4096) {
        warn('内嵌资源超过 4096 条，已停止提取后续资源。');
        clipped = true;
        put(text.slice(from, match.index));
        put('〔后续数据已省略〕');
        from = text.length;
        break;
      }
      const base64 = /;base64$/i.test(match[2]);
      const terminator = base64 ? baseEnd : end;
      terminator.lastIndex = start.lastIndex;
      const stop = terminator.exec(text)?.index ?? text.length;
      const type = match[1]?.toLowerCase().replace('\\/', '/') || 'text/plain';
      const ext = imageTypes.get(type), id = 'R' + String(++stats.embedded).padStart(3, '0');
      const size = stop - start.lastIndex;
      let info = '仅登记';
      if (ext && base64 && canImport) {
        info = image(text.slice(start.lastIndex, stop), ext, hint);
        if (!info) {
          stats.rejectedImages++;
          info = '未通过静态图片检查或超出预算';
        }
      } else if (ext && !canImport) info = '引擎或 SDK 内置图片，仅登记';
      item('[' + id + '] ' + type, hint, size, info);
      put(text.slice(from, match.index));
      put('〔' + id + ' ' + type + '〕');
      start.lastIndex = from = stop;
    }
    put(text.slice(from));
    if (!keep) return '';
    if (out.length === keep && keep < text.length) clipped = true;
    return out.replace(/[A-Za-z0-9_+/=-]{256,}/g, '〔长编码已省略〕');
  }
  return { lines, assets, external, item, scan, get clipped() { return clipped; } };
}

module.exports = { inventory, safeLabel, pngSize, jpegSize, webpSize };
