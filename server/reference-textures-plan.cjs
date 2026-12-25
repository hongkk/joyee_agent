'use strict';
const { createHash } = require('node:crypto');
const { safeLabel } = require('./reference-html-assets.cjs');
const atlas = require('./reference-textures-atlas.cjs');

const digest = b => createHash('sha256').update(b).digest('hex');
const extensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
// Avoid Windows device names, excluded project directories and names reserved
// for credentials in the agent's file viewer, even on case-insensitive disks.
const reserved = /^(?:(?:aux|con|prn|nul|com\d|lpt\d|node_modules|private|credentials?|secrets?|(?:access|auth|refresh)[_-]?tokens?)$|id_(?:rsa|dsa|ecdsa|ed25519)\b)/i;
const imageSuffix = /\.(?:png|jpe?g|webp)$/i;
const label = value => typeof value === 'string' && value.length <= 1024 ?
  safeLabel(value).replace(/\\/g, '/').replace(/^(?:[a-z]:\/|\/|.*:\/\/).*\/([^/]*)$/i, '$1')
    .replace(/(?:^|\/)\.\.?(?=\/|$)/g, '').replace(/^\/+/, '').trim().slice(0, 180) : '';
const sourceKey = value => typeof value === 'string' && value.length <= 1024 ?
  value.replace(/\\/g, '/').replace(/^\.\//, '') : '';
const stemOf = value => label(value).split('/').pop().replace(imageSuffix, '');
function uniqueStem(name, sha256, used, isFrame) {
  const tidy = stemOf(name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^[^a-zA-Z0-9]+|[-_]+$/g, '');
  const token = tidy && !reserved.test(tidy) ? tidy : 'sprite-' + sha256.slice(0, 10);
  const base = ((isFrame ? 'frame-' : '') + token).slice(0, 64);
  let stem = base;
  for (let n = 0; reserved.test(stem) || used.has(stem.toLowerCase()); n++) {
    const suffix = '-' + sha256.slice(0, 10) + (n ? '-' + n : '');
    stem = base.slice(0, 64 - suffix.length) + suffix;
  }
  used.add(stem.toLowerCase());
  return stem;
}

function alias(target, ...values) {
  for (const value of values) {
    if (target.aliases.length >= 32) break;
    const s = label(value);
    if (s && s !== target.name && !target.aliases.includes(s)) target.aliases.push(s);
  }
}

const aliases = values => Array.isArray(values) ? values.slice(0, 32) : [];
function describeFrame(frame, geometry) {
  const result = { name: label(frame.name), ...geometry };
  for (const field of ['uuid', 'textureUuid', 'sourcePath']) {
    const s = label(frame[field]);
    if (s) result[field] = s;
  }
  return result;
}
function attachFrame(texture, meta, frame) {
  if (!texture.frame) {
    texture.frame = meta;
    texture.originalSize = meta.originalSize;
    texture.offset = meta.offset;
    texture.pivot = meta.pivot;
  }
  alias(texture, meta.name, ...aliases(frame.aliases));
}

function plan(input, { folder = 'reference' }, { inspectTexture, limits }) {
  if (typeof folder !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/.test(folder) || reserved.test(folder))
    throw new Error('无效的参考贴图目录');
  const images = Array.isArray(input) ? input : input?.images ?? input?.assets ?? [];
  const frames = input?.frames ?? [];
  if (!Array.isArray(images) || !Array.isArray(frames)) throw new Error('需要原图和图集帧清单');
  const stats = {
    images: images.length, frames: frames.length, sources: 0, duplicates: 0, rejected: 0,
    directFrames: 0, atlases: 0, slices: 0, rejectedFrames: 0, files: 0, bytes: 0, pixels: 0,
  };
  const textures = [], warnings = [], byHash = new Map(), byPath = new Map(), names = new Set();
  const budget = { png: limits.pngInflated };
  let inputSize = 0, framePixels = 0;
  function warn(line) {
    if (warnings.length < limits.warnings && !warnings.includes(line)) warnings.push(line);
  }
  function index(key, texture) {
    if (key) byPath.set(key, byPath.has(key) && byPath.get(key) !== texture ? null : texture);
  }
  function retain(bytes, sha256, dimensions, name, source, sourceKind, labels, uuid) {
    const dupe = byHash.get(sha256);
    if (dupe) {
      stats.duplicates++;
      alias(dupe, name, source, ...labels);
      return dupe;
    }
    const { width, height, mime } = dimensions;
    if (textures.length >= limits.files || bytes.length > limits.fileBytes ||
        stats.bytes + bytes.length > limits.bytes || stats.pixels + width * height > limits.pixels)
      return null;
    const stem = uniqueStem(name, sha256, names, sourceKind === 'frame');
    const base = 'textures/' + folder + '/' + stem;
    const texture = {
      path: 'assets/resources/' + base + '.' + extensions[mime],
      key: base + '/spriteFrame', name: name || stem, stem, source, sourceKind,
      kind: sourceKind, mime, width, height, sha256, bytes, aliases: [],
      originalSize: { width, height }, offset: { x: 0, y: 0 }, pivot: { x: 0.5, y: 0.5 },
    };
    if (uuid) texture.uuid = uuid;
    alias(texture, ...labels);
    byHash.set(sha256, texture);
    textures.push(texture);
    stats.files++;
    stats.bytes += bytes.length;
    stats.pixels += width * height;
    if (sourceKind === 'frame') stats.slices++;
    else stats.sources++;
    return texture;
  }

  // Keep every valid source before allocating anything to derived sprites.
  for (let i = 0; i < Math.min(limits.images, images.length); i++) {
    const image = images[i], raw = image?.bytes;
    if (!(raw instanceof Uint8Array) || !raw.byteLength || raw.byteLength > limits.fileBytes) {
      stats.rejected++;
      warn('图片 ' + (i + 1) + ' 缺少字节或超过 8 MiB。');
      continue;
    }
    inputSize += raw.byteLength;
    if (inputSize > limits.inputBytes) {
      stats.rejected += Math.min(limits.images, images.length) - i;
      warn('图片累计超过读取上限，已停止导入剩余原图。');
      break;
    }
    const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    const sha256 = digest(bytes);
    const rawPath = sourceKey(image.path || image.source || image.name);
    const source = label(rawPath) || 'image-' + (i + 1);
    const name = stemOf(image.name) || stemOf(source);
    const sourceKind = image.sourceKind === 'spine' ? 'spine' : 'image';
    try {
      const cached = byHash.get(sha256);
      const mime = typeof image.mime === 'string' ? image.mime.toLowerCase().replace(/^image\/jpg$/, 'image/jpeg') : image.mime;
      const dimensions = cached && (mime == null || mime === cached.mime) ?
        cached : inspectTexture(bytes, image.mime, budget);
      if ((image.width != null && image.width !== dimensions.width) ||
          (image.height != null && image.height !== dimensions.height)) throw new Error();
      const texture = retain(bytes, sha256, dimensions, name, source, sourceKind, aliases(image.aliases), label(image.uuid));
      if (!texture) {
        stats.rejected++;
        warn('贴图数量、尺寸或总量超过预算，部分原图未导入。');
      } else {
        if (['splash', 'spine', 'atlas', 'texture'].includes(image.role)) texture.role ??= image.role;
        if (image.logicalPath) texture.logicalPath ??= label(image.logicalPath);
        index(rawPath, texture);
      }
    } catch {
      stats.rejected++;
      warn('图片 ' + (i + 1) + ' 内容与类型、尺寸不符或超过解码预算，已跳过。');
    }
  }
  if (images.length > limits.images) {
    stats.rejected += images.length - limits.images;
    warn('超过原图数量上限，后续图片已忽略。');
  }

  const sheets = new Map();
  for (let i = 0; i < Math.min(limits.frames, frames.length); i++) {
    const frame = frames[i], image = byPath.get(sourceKey(frame?.path));
    if (!image) {
      stats.rejectedFrames++;
      warn('有图集帧未匹配到唯一的本地原图，已跳过。');
      continue;
    }
    try {
      const g = atlas.geometry(frame, image);
      const meta = describeFrame(frame, g);
      if (atlas.isOriginal(g, image)) {
        attachFrame(image, meta, frame);
        stats.directFrames++;
        continue;
      }
      if (!sheets.has(image)) sheets.set(image, []);
      sheets.get(image).push({ frame, meta });
    } catch {
      stats.rejectedFrames++;
      warn('图集帧 ' + (i + 1) + ' 的裁切参数无效，已跳过。');
    }
  }
  if (frames.length > limits.frames) {
    stats.rejectedFrames += frames.length - limits.frames;
    warn('图集帧数量超过上限，后续帧已忽略。');
  }

  stats.atlases = sheets.size;
  for (const [image, children] of sheets) {
    let pixels;
    for (let i = 0; i < children.length; i++) {
      const { frame, meta } = children[i], { width, height } = meta.originalSize;
      const cost = width * height;
      if (textures.length >= limits.files || framePixels + cost > limits.framePixels ||
          stats.pixels + cost > limits.pixels || image.width * image.height > limits.decodePixels) {
        stats.rejectedFrames++;
        warn('图集切片超过数量或像素预算，部分帧仅保留原图。');
        continue;
      }
      if (!pixels) {
        try { pixels = atlas.decode(image); } catch {
          stats.rejectedFrames += children.length - i;
          warn('一张图集无法无损解码为 8 位像素，已保留原图。');
          break;
        }
      }
      framePixels += cost;
      try {
        const bytes = atlas.unpack(meta, image, pixels);
        const texture = retain(bytes, digest(bytes), { width, height, mime: 'image/png' },
          meta.name || image.name, label(frame.path), 'frame', aliases(frame.aliases), meta.uuid);
        if (!texture) {
          stats.rejectedFrames++;
          warn('部分图集帧达到文件上限，已保留原图。');
          continue;
        }
        texture.sourceSha256 ??= image.sha256;
        attachFrame(texture, meta, frame);
      } catch {
        stats.rejectedFrames++;
        warn('部分图集帧无法还原，已保留原图。');
      }
    }
  }
  return { textures, warnings, stats };
}

module.exports = { plan };
