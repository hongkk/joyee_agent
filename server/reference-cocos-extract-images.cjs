'use strict';

const {createHash} = require('node:crypto');
const {inspectTexture} = require('./reference-textures.cjs');
const {decode} = require('./reference-cocos-extract-files.cjs');
const MiB = 1024 * 1024;

function imageCollector(result, warn) {
  const budget = {png:128 * MiB, comments:2 * MiB};
  const seen = new Map(), paths = new Set();
  return function add(path, raw, origin, role = 'texture') {
    const {stats, images} = result;
    if (images.length >= 512) { warn('图片超过 512 个路径，已略过超出部分。'); return; }
    if (paths.has(path)) { warn('检测到同名纹理，已保留首张图片。'); return; }
    let mime, bytes = raw;
    if (typeof raw === 'string' || raw.toString('latin1', 0, 5) === 'data:') {
      const text = typeof raw === 'string' ? raw : raw.toString('latin1');
      const header = /^data:(image\/(?:png|jpe?g|webp)|application\/octet-stream|false)(?:;charset=utf-?8)?;base64,/i.exec(text);
      if (!header) { warn('有纹理不是可识别的静态图片数据，已略过。'); return; }
      if (header[1].toLowerCase().startsWith('image/')) mime = header[1].toLowerCase().replace('image/jpg', 'image/jpeg');
      if (text.length <= 12 * MiB) bytes = decode(text.slice(header[0].length).replace(/\s/g, ''), 8 * MiB);
    }
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 8 * MiB ||
        stats.imageBytes + bytes.length > 32 * MiB) {
      warn('纹理编码无效或超过单张 8 MiB、合计 32 MiB 的限制，已略过。');
      return;
    }
    if (!mime) mime = /\.png$/i.test(path) ? 'image/png' : /\.webp$/i.test(path) ? 'image/webp' : 'image/jpeg';
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const key = mime + sha256;
    const same = seen.get(key);
    let size = same;
    try { size ||= inspectTexture(bytes, mime, budget); }
    catch { warn('有纹理未通过格式、尺寸、动画或压缩安全检查，已略过。'); return; }
    const item = {path, mime, bytes:same?.bytes || bytes, width:size.width, height:size.height,
      sha256, origin, role, name:path.split('/').pop().replace(/\.[^.]+$/, ''), aliases:[]};
    if (same) item.duplicateOf = same.path;
    else seen.set(key, item);
    paths.add(path);
    images.push(item);
    stats.imageBytes += bytes.length;
    stats.uniqueImages = seen.size;
    return item;
  };
}
module.exports = {imageCollector};
