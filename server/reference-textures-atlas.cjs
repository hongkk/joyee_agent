'use strict';
// Cocos rect uses the unrotated dimensions. The packed top-left coordinate is
// in atlas pixels while offset is measured up from the original sprite centre.
const { PNG, jpegjs } = require('playwright-core/lib/utilsBundle');

function check(ok) {
  if (!ok) throw new Error('图集帧坐标、尺寸或锚点不合法');
}

function point(value, x, y) {
  if (value == null) return { x, y };
  check([value.x, value.y].every(n => Number.isFinite(n) && Math.abs(n) <= 8192));
  return { x: value.x, y: value.y };
}

function geometry(frame, image) {
  const { x, y, width, height } = frame.rect || {};
  check([x, y, width, height].every(Number.isSafeInteger) && x >= 0 && y >= 0 && width > 0 && height > 0);
  check(frame.rotated == null || [false, true, 0, 1].includes(frame.rotated));
  const rotated = !!frame.rotated;
  check(x + (rotated ? height : width) <= image.width && y + (rotated ? width : height) <= image.height);
  const { width: w, height: h } = frame.originalSize ?? { width, height };
  check(Number.isSafeInteger(w) && Number.isSafeInteger(h) && w >= width && h >= height &&
    w <= 8192 && h <= 8192 && w * h <= 4096 ** 2);
  const offset = point(frame.offset, 0, 0), pivot = point(frame.pivot ?? frame.anchor, 0.5, 0.5);
  const left = Math.round((w - width) / 2 + offset.x), top = Math.round((h - height) / 2 - offset.y);
  check(left >= 0 && top >= 0 && left + width <= w && top + height <= h);
  const capInsets = frame.capInsets;
  check(capInsets == null || (Array.isArray(capInsets) && capInsets.length === 4 &&
    capInsets.every(n => Number.isFinite(n) && n >= 0 && n <= 8192)));
  return {
    rect: { x, y, width, height }, rotated, originalSize: { width: w, height: h }, offset, pivot,
    padding: { left, top }, ...(capInsets && { capInsets: capInsets.slice() }),
  };
}

function isOriginal(g, image) {
  return !g.rotated && g.originalSize.width === image.width && g.originalSize.height === image.height &&
    g.rect.x === g.padding.left && g.rect.y === g.padding.top;
}

// Caller already checked file structure, compressed size, dimensions, total
// pixels and PNG inflation bounds. A single atlas is decoded at a time.
function decode(image) {
  let raster;
  if (image.mime === 'image/png') {
    // 16-bit input would be rounded to 8 bits by the output codec.
    if (image.bytes[24] > 8) throw new Error('保留 16 位原图，不降色切片');
    raster = PNG.sync.read(image.bytes, { checkCRC: true });
  } else if (image.mime === 'image/jpeg') {
    raster = jpegjs.decode(image.bytes, {
      useTArray: true, formatAsRGBA: true, maxResolutionInMP: 17, maxMemoryUsageInMB: 160,
    });
  } else throw new Error('WebP 图集只保留原图');
  check(raster.width === image.width && raster.height === image.height &&
    raster.data.length === 4 * image.width * image.height);
  return Buffer.isBuffer(raster.data) ? raster.data :
    Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength);
}

function unpack(g, image, pixels) {
  const { width, height } = g.originalSize, { left, top } = g.padding;
  const r = g.rect;
  const data = Buffer.alloc(width * height * 4);
  for (let row = 0; row < r.height; row++) {
    const dst = ((top + row) * width + left) * 4;
    if (!g.rotated) {
      const src = ((r.y + row) * image.width + r.x) * 4;
      pixels.copy(data, dst, src, src + r.width * 4);
    } else {
      // Clockwise-packed atlas, inverse mapping from the upright result.
      let src = (r.y * image.width + r.x + r.height - 1 - row) * 4;
      for (let col = 0; col < r.width; col++, src += image.width * 4) {
        data.writeUInt32LE(pixels.readUInt32LE(src), dst + col * 4);
      }
    }
  }
  return PNG.sync.write({ data, width, height }, { deflateLevel: 6, deflateStrategy: 0, filterType: 0 });
}

module.exports = { geometry, isOriginal, decode, unpack };
