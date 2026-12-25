'use strict';
// Region coordinates use Spine's convention. Keep them out of the Cocos
// SpriteFrame list, whose rotation and offset conventions are different.
const clean = x => typeof x === 'string' ? x.slice(0, 180)
  .replace(/[\x00-\x1f\x7f<>\u202a-\u202e\u2066-\u2069]/g, '').trim().toWellFormed() : '';
const bounded = value => Number.isFinite(value) && Math.abs(value) <= 16384;
function numbers(text, length) {
  if (!text || text.length > 80) return;
  const values = text.split(',').map(x => /^-?\d{1,6}$/.test(x.trim()) ? Number(x) : NaN);
  if (values.length === length && values.every(bounded)) return values;
}
function rebuildSpine(value, ref, images, validRect, warn, limit = 4096) {
  const [,name,atlasText,textureNames,info] = value;
  if (!limit || atlasText.length > 256 * 1024 || textureNames.length > 16) {
    warn('部分 Spine 图集超过区域或文本预算，已略过。');
    return;
  }
  const pages = textureNames.map(clean), regions = [];
  let current, image, missing = false;
  function commit() {
    const row = current;
    current = undefined;
    if (!row || !image) return;
    const bounds = numbers(row.bounds, 4);
    const xy = bounds?.slice(0, 2) || numbers(row.xy, 2);
    const size = bounds?.slice(2) || numbers(row.size, 2);
    const offsets = numbers(row.offsets, 4);
    const offset = offsets?.slice(0, 2) || numbers(row.offset, 2) || [0,0];
    const orig = offsets?.slice(2) || numbers(row.orig, 2) || size;
    if (!size || !xy || !row.name || !/^(?:true|false|0|90)$/.test(row.rotate || 'false')) {
      missing = true;
      return;
    }
    const rotated = row.rotate === 'true' || row.rotate === '90';
    const rect = {x:xy[0], y:xy[1], width:size[0], height:size[1]};
    if (!validRect(rect, image, rotated)) { missing = true; return; }
    regions.push({name:row.name, path:image.path, rect, rotated,
      originalSize:{width:orig[0],height:orig[1]}, offset:{x:offset[0], y:offset[1]},
      index:numbers(row.index, 1)?.[0] ?? -1});
    image.role = 'spine';
  }
  for (const raw of atlasText.split('\n', 32768)) {
    const line = raw.trim(), index = line.indexOf(':');
    if (index < 0) {
      commit();
      if (regions.length >= limit) { warn('Spine 图集的区域索引已达到上限。'); break; }
      if (!line) { image = undefined; continue; }
      if (!image) {
        const page = pages.indexOf(clean(line));
        if (page >= 0) image = images[page];
        if (!image) missing = true;
      } else current = {name:clean(line)};
    } else if (current) {
      const key = line.slice(0, index);
      if (/^(?:bounds|rotate|xy|size|orig|offsets?|index)$/.test(key))
        current[key] = line.slice(index + 1).trim();
    }
  }
  commit();
  if (missing) warn('部分 Spine 区域没有匹配的纹理、坐标或旋转信息，已略过。');
  if (!regions.length) return;
  const source = images.find(Boolean);
  return {...ref, name:clean(name), path:source.path, textureUuid:source.uuid, textureNames:pages,
    version:clean(info.skeleton.spine), animations:info.animations && typeof info.animations === 'object'
      ? Object.keys(info.animations).slice(0, 256).map(clean) : [],
    boneCount:Array.isArray(info.bones) ? info.bones.length : 0, slotCount:Array.isArray(info.slots) ? info.slots.length : 0,
    atlasText, regions};
}

function rebuildFont(value, ref, frame, limit = 2048) {
  const [,name,,font] = value, glyphs = [];
  if (!limit || !font.fontDefDictionary || typeof font.fontDefDictionary !== 'object') return;
  // BMFont coordinates are in the original, untrimmed sprite. Convert them
  // to atlas coordinates only after removing the trim and applying rotation.
  const left = (frame.originalSize.width - frame.rect.width) / 2 + frame.offset.x;
  const top = (frame.originalSize.height - frame.rect.height) / 2 - frame.offset.y;
  for (const key of Object.keys(font.fontDefDictionary).slice(0, limit)) {
    const codePoint = Number(key);
    if (!/^\d{1,7}$/.test(key) || codePoint > 0x10ffff || codePoint >= 0xd800 && codePoint <= 0xdfff) continue;
    const row = font.fontDefDictionary[key];
    if (!row?.rect) continue;
    const {x,y,width,height} = row.rect;
    if (![x,y,width,height,left,top].every(Number.isInteger) || x < 0 || y < 0 || width < 0 || height < 0 ||
        x + width > frame.originalSize.width || y + height > frame.originalSize.height) continue;
    const u = x - left, v = y - top;
    if (u < 0 || v < 0 || u + width > frame.rect.width || v + height > frame.rect.height) continue;
    const textureRect = frame.rotated ?
      {x:frame.rect.x + frame.rect.height - v - height,y:frame.rect.y + u,width:height,height:width} :
      {x:frame.rect.x + u, y:frame.rect.y + v, width,height};
    const {xOffset=0,yOffset=0,xAdvance=width} = row;
    if (![xOffset,yOffset,xAdvance].every(bounded)) continue;
    glyphs.push({codePoint, character:String.fromCodePoint(codePoint), rect:{x,y,width,height}, textureRect,
      xOffset,yOffset,xAdvance});
  }
  if (!glyphs.length) return;
  return {...ref, name:clean(name), path:frame.path, textureUuid:frame.textureUuid, frameUuid:frame.uuid, rotated:frame.rotated,
    fontSize:bounded(font.fontSize) ? font.fontSize : 0, commonHeight:bounded(font.commonHeight) ? font.commonHeight : 0, glyphs};
}
module.exports = {rebuildSpine, rebuildFont};
