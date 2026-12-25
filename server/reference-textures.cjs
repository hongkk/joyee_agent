'use strict';
// A reference contributes raster bytes only. No filename, URL, code or .meta in
// it is a destination. The planner builds paths under a caller-selected folder.
const { crc32, inflateSync } = require('node:zlib');
const { pngSize, jpegSize, webpSize } = require('./reference-html-assets.cjs');

const MiB = 1024 ** 2;
const limits = Object.freeze({
  images: 1024, frames: 4096, files: 1024, fileBytes: 8 * MiB, bytes: 96 * MiB,
  pixels: 80 * MiB, framePixels: 36 * MiB, decodePixels: 4096 ** 2, inputBytes: 128 * MiB,
  pngInflated: 256 * MiB, warnings: 48,
});
function check(condition, message = '纹理文件损坏或格式不受支持') {
  if (!condition) throw new Error(message);
}

// Legacy Cocos PNGs can have a tiny zTXt tag added by the artist's exporter.
// Validate its CRC, text layout and decompression size separately. Omit it
// *only* from the buffer sent to the existing strict PNG validator. Imported
// bytes, hashes and atlas pixels still come from the original file.
function validateMetadata(bytes, budget) {
  const parts = [];
  let last = 0, remaining = 128 * 1024, count = 0, idat = false, compressedComments = 0;
  for (let i = 8; i + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(i);
    const end = i + 8 + length;
    check(end + 4 <= bytes.length && ++count <= 4096);
    const type = bytes.toString('latin1', i + 4, i + 8);
    if (type === 'IDAT') idat = true;
    if (type === 'zTXt') {
      check(i > 8 && !idat && ++compressedComments <= 32 && length <= 32 * 1024 &&
        crc32(bytes.subarray(i + 4, end)) === bytes.readUInt32BE(end));
      const chunk = bytes.subarray(i + 8, end), zero = chunk.indexOf(0);
      check(zero >= 1 && zero <= 79 && chunk[zero + 1] === 0 && zero + 2 < length);
      const stream = chunk.subarray(zero + 2);
      const limit = Math.min(remaining, budget.comments, 64 * 1024);
      check(limit > 0);
      budget.comments -= limit;
      const { buffer, engine } = inflateSync(stream, { maxOutputLength: limit, info: true });
      check(engine.bytesWritten === stream.length);
      budget.comments += limit - buffer.length;
      remaining -= buffer.length;
      parts.push(bytes.subarray(last, i));
      last = end + 4;
    } else if (type === 'IEND') {
      check(end + 4 === bytes.length);
      break;
    }
    i = end + 4;
  }
  if (!last) return bytes;
  parts.push(bytes.subarray(last));
  return Buffer.concat(parts);
}

function inspectTexture(bytes, mime, budget = {}) {
  budget.png ??= 64 * MiB + 8192;
  budget.comments ??= 2 * MiB;
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= limits.fileBytes, '纹理须为不超过 8 MiB 的非空图片');
  const actual = bytes[0] === 137 ? 'image/png' : bytes[0] === 255 ? 'image/jpeg' :
    bytes.toString('latin1', 0, 4) === 'RIFF' ? 'image/webp' : null;
  const expected = typeof mime === 'string' ? mime.toLowerCase().replace(/^image\/jpg$/, 'image/jpeg') : mime;
  check(actual && (expected == null || expected === actual), '纹理类型与文件内容不匹配');
  let size;
  try {
    size = actual === 'image/png' ? pngSize(validateMetadata(bytes, budget), budget) :
      actual === 'image/jpeg' ? jpegSize(bytes) : webpSize(bytes);
  } catch { /* Rejected below without leaking the content or low-level errors. */ }
  check(size, '纹理损坏、动画格式或尺寸超限');
  return { width: size[0], height: size[1], mime: actual };
}

function planTextures(input, options = {}) {
  return require('./reference-textures-plan.cjs').plan(input, options, { inspectTexture, limits });
}

module.exports = { inspectTexture, planTextures, limits };
