'use strict';
// Screenshots and extracted video/image frames arrive as 8-bit, non-interlaced
// PNGs. Bound the inflated scanlines before decoding anything from a frame.
const { crc32, inflate, deflate } = require('node:zlib');
const { promisify } = require('node:util');
const { setImmediate: yieldNow } = require('node:timers/promises');
const decompress = promisify(inflate), compress = promisify(deflate);
const signature = Buffer.from('89504e470d0a1a0a', 'hex');

function check(ok, detail = 'PNG 数据损坏') {
  if (!ok) throw new Error(detail);
}

function inspect(bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length >= 45 && bytes.subarray(0, 8).equals(signature), '需要 PNG 截图');
  check(bytes.length <= 16 * 1024 ** 2, '每张 PNG 限 16 MiB');
  check(bytes.readUInt32BE(8) === 13 && bytes.toString('latin1', 12, 16) === 'IHDR');
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  check(width >= 8 && height >= 8 && width <= 4096 && height <= 4096 && width * height <= 9e6 &&
    Math.max(width / height, height / width) <= 8, '截图尺寸超限或过小（每边 8 到 4096，最多 900 万像素，长短边比不超过 8）');
  const type = bytes[25], channels = [1, 0, 3, 1, 2, 0, 4][type];
  check(channels && bytes[24] === 8 && !bytes[26] && !bytes[27] && !bytes[28], '需要 8 位非交错 PNG 截图');
  return { width, height, type, channels };
}

function chunks(bytes, type) {
  let palette, alpha, count = 0, endOfData = false;
  const parts = [];
  for (let i = 8; i + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(i), name = bytes.toString('latin1', i + 4, i + 8);
    const end = i + 8 + length;
    check(++count <= 4096 && end + 4 <= bytes.length && crc32(bytes.subarray(i + 4, end)) === bytes.readUInt32BE(end));
    const data = bytes.subarray(i + 8, end);
    if (name === 'IHDR') check(i === 8);
    else if (name === 'PLTE') {
      check(!palette && !parts.length && length && length % 3 === 0 && length <= 768 && type !== 0 && type !== 4);
      palette = data;
    } else if (name === 'tRNS') {
      check(!alpha && !parts.length && ((type === 3 && palette && length <= palette.length / 3) ||
        (type === 0 && length === 2) || (type === 2 && length === 6)));
      alpha = data;
    } else if (name === 'IDAT') {
      check(!endOfData && (type !== 3 || palette));
      parts.push(data);
    } else if (name === 'IEND') {
      check(!length && parts.length && end + 4 === bytes.length);
      return { data: Buffer.concat(parts), palette, alpha };
    } else {
      check(/^[a-z][A-Za-z]{3}$/.test(name) && name !== 'acTL', '请先将动画或特殊 PNG 转为单帧截图');
      if (parts.length) endOfData = true;
    }
    i = end + 4;
  }
  throw new Error('PNG 缺少结束块');
}

function paeth(a, b, c) {
  const da = Math.abs(b - c), db = Math.abs(a - c), dc = Math.abs(a + b - 2 * c);
  return da <= db && da <= dc ? a : db <= dc ? b : c;
}

async function decode(bytes, signal) {
  const { width, height, type, channels } = inspect(bytes);
  const { data, palette, alpha } = chunks(bytes, type);
  const stride = 1 + width * channels, length = stride * height;
  const { buffer: raw, engine } = await decompress(data, { maxOutputLength: length, info: true });
  check(raw.length === length && engine.bytesWritten === data.length);
  const rgb = Buffer.alloc(width * height * 3);
  let target = 0;
  for (let y = 0; y < height; y++) {
    if (!(y % 64)) {
      if (y) await yieldNow();
      signal?.throwIfAborted();
    }
    const row = y * stride, filter = raw[row];
    check(filter <= 4);
    if (filter) for (let i = row + 1; i < row + stride; i++) {
      const left = i > row + channels ? raw[i - channels] : 0;
      const up = y ? raw[i - stride] : 0;
      const corner = y && i > row + channels ? raw[i - stride - channels] : 0;
      raw[i] += filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : paeth(left, up, corner);
    }
    for (let i = row + 1; i < row + stride; i += channels) {
      let r = raw[i], g = raw[i + 1], b = raw[i + 2], a = 255;
      if (type === 6) a = raw[i + 3];
      else if (type === 3) {
        const j = r * 3;
        check(j + 2 < palette.length);
        a = alpha?.[r] ?? 255;
        r = palette[j]; g = palette[j + 1]; b = palette[j + 2];
      } else if (type === 0 || type === 4) {
        if (type === 4) a = g;
        else if (alpha && r === alpha.readUInt16BE(0)) a = 0;
        g = b = r;
      } else if (alpha && r === alpha.readUInt16BE(0) && g === alpha.readUInt16BE(2) && b === alpha.readUInt16BE(4)) a = 0;
      // Composite on white so hidden RGB under a transparent pixel cannot
      // contribute either to image detail or to the difference measurement.
      rgb[target++] = 255 - Math.round((255 - r) * a / 255);
      rgb[target++] = 255 - Math.round((255 - g) * a / 255);
      rgb[target++] = 255 - Math.round((255 - b) * a / 255);
    }
  }
  return { width, height, rgb };
}

function chunk(name, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length);
  out.write(name, 4);
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
  return out;
}

async function encode({ width, height, rgb }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const stride = width * 3, rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) rgb.copy(rows, 1 + (stride + 1) * y, stride * y, stride * (y + 1));
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', await compress(rows, { level: 4 })),
    chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { inspect, decode, encode };
