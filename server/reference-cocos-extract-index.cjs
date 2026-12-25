'use strict';
const {rebuildSpine, rebuildFont} = require('./reference-cocos-extract-spine.cjs');
const {safePath} = require('./reference-cocos-extract-files.cjs');
const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const basename = path => path.split('/').pop();
const stem = path => basename(path).replace(/\.[^.]+$/, '').replace(/^([a-f0-9-]{9,36}(?:@[\w-]+)?)\.[\w-]{4,40}$/i, '$1');
const bundleOf = path => path.split('/')[1];
const label = value => typeof value === 'string' ?
  value.slice(0, 180).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069<>]/g, '').trim().toWellFormed() : '';
function compact(value) {
  const full = label(value), [id, suffix] = full.split('@');
  const hex = id.replaceAll('-', '');
  if (!/^[a-f0-9]{32}$/i.test(hex)) return full;
  let result = hex.slice(0, 2).toLowerCase();
  for (let i = 2; i < hex.length; i += 3) {
    const n = parseInt(hex.slice(i, i + 3), 16);
    result += chars[n >> 6] + chars[n & 63];
  }
  return suffix ? result + '@' + suffix : result;
}
const texture = key => compact(key).split('@',1)[0];

// Parse only bounded, ordinary JSON. A small file can otherwise allocate
// millions of empty arrays or objects even though the input fits in memory.
function json(text, warn) {
  if (text.length > 8 * 1024 * 1024) { warn('部分大型 JSON 仅按文本提供。'); return; }
  let depth = 0, tokens = 0, quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted && ch === '\\') { i++; continue; }
    if (ch === '"') { quoted = !quoted; continue; }
    if (quoted) continue;
    if (ch === '[' || ch === '{') { depth++; tokens++; }
    if (ch === ']' || ch === '}') depth--;
    if (ch === ',' || ch === ':') tokens++;
    if (depth > 128 || tokens > 900000) { warn('部分配置结构过于复杂，仅按文本提供。'); return; }
  }
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { warn('部分配置无法解析为标准 JSON，仅保留静态文本。'); }
}
function validRect(r, source, rotated) {
  return [r?.x, r?.y, r?.width, r?.height].every(Number.isInteger) && r.x >= 0 && r.y >= 0 &&
    r.width > 0 && r.height > 0 && r.x + (rotated ? r.height : r.width) <= source.width &&
    r.y + (rotated ? r.width : r.height) <= source.height;
}
function pair(value, k1, k2, x, y) {
  return value && Number.isFinite(value[k1]) && Number.isFinite(value[k2]) &&
    Math.abs(value[k1]) <= 16384 && Math.abs(value[k2]) <= 16384 ?
    {[k1]:value[k1], [k2]:value[k2]} : {[k1]:x, [k2]:y};
}
function alias(set, name) {
  if (name && set.size < 128) set.add(name);
}
function indexCocos(out, warn) {
  const configs = new Map(), names = new Map(), grouped = new Map();
  const textures = new Map(), fallback = new Map(), frameById = new Map(), fontRows = [];
  const lookup = (bundle, id) => {
    const key = texture(id), full = bundle + ':' + key;
    return textures.has(full) ? textures.get(full) : fallback.get(key);
  };
  for (const im of out.images) {
    im.uuid = im.role === 'splash' ? '' : texture(stem(im.path));
    if (!im.uuid) continue;
    im.bundle = bundleOf(im.path);
    const full = im.bundle + ':' + im.uuid;
    if (textures.has(full)) warn('部分同组纹理标识不唯一，已略过有歧义的帧匹配。');
    textures.set(full, textures.has(full) ? null : im);
    fallback.set(im.uuid, fallback.has(im.uuid) ? null : im);
    grouped.set(im.path, []);
    names.set(im.path, new Set());
  }
  let configBudget = 4 * 1024 * 1024;
  for (const item of out.data) {
    if (item.type !== 'config') continue;
    if (item.text.length > configBudget) { warn('部分配置清单过大，仅保留静态文本。'); continue; }
    configBudget -= item.text.length;
    const cfg = json(item.text, warn);
    if (!Array.isArray(cfg?.uuids) || cfg.uuids.length > 50000) continue;
    const bundle = bundleOf(item.path);
    configs.set(bundle, cfg);
    const summary = {name:bundle, path:item.path, uuids:cfg.uuids.length, scenes:[]};
    if (cfg.scenes && typeof cfg.scenes === 'object')
      for (const key of Object.keys(cfg.scenes).slice(0, 40)) summary.scenes.push(label(key));
    out.bundles.push(summary);
    if (!cfg.paths || typeof cfg.paths !== 'object') continue;
    for (const [key, info] of Object.entries(cfg.paths).slice(0, 50000)) {
      if (!Array.isArray(info) || !/^\d{1,8}$/.test(key)) continue;
      const image = lookup(bundle, cfg.uuids[Number(key)]);
      if (!image) continue;
      const clean = label(info[0]).replace(/\/(?:texture|spriteFrame)$/i, '');
      if (!safePath(clean)) continue;
      alias(names.get(image.path), clean);
    }
  }
  const packedId = (cfg, file, i) => {
    const pack = cfg?.packs?.[file];
    if (!Array.isArray(pack)) return compact(file);
    return compact(typeof pack[i] === 'number' ? cfg.uuids[pack[i]] : pack[i]);
  };
  const links = new Map();
  const relevant = out.data.filter(item => /\/import\/.*\.json$/i.test(item.path));
  for (const item of relevant) {
    if (!item.text.includes('"cc.Texture2D"') || item.text.trimStart()[0] !== '{') continue;
    const raw = json(item.text, warn);
    if (raw?.type !== 'cc.Texture2D' || !Array.isArray(raw.data)) continue;
    const file = stem(item.path), bundle = bundleOf(item.path), cfg = configs.get(bundle);
    for (let i = 0; i < Math.min(raw.data.length, 10000); i++) {
      const id = packedId(cfg, file, i), refer = raw.data[i]?.[1]?.[0];
      if (typeof refer === 'string') links.set(bundle + ':' + id, refer);
    }
  }
  let missed = 0, regionBudget = 4096, glyphBudget = 2048;
  for (const item of relevant) {
    if (!/cc\.SpriteFrame|sp\.SkeletonData|fontDefDictionary|"(?:rotated|originalSize|atlasText)"/.test(item.text)) continue;
    const raw = json(item.text, warn);
    if (!Array.isArray(raw) || raw[0] !== 1 || raw.length < 6) continue;
    const file = stem(item.path), bundle = bundleOf(item.path), cfg = configs.get(bundle);
    const records = raw.length === 6 ? raw[5] : [raw.slice(5)];
    if (!Array.isArray(records)) continue;
    for (let i = 0; i < Math.min(20000, records.length); i++) {
      const row = records[i];
      if (!Array.isArray(row) || row.length < 6) continue;
      const value = row[0]?.[0], deps = row[5];
      if (!value || !Array.isArray(deps)) continue;
      const uuid = packedId(cfg, file, i);
      const refs = deps.slice(0, 16).map(n => compact(typeof n === 'string' ? n :
        Number.isSafeInteger(n) && Array.isArray(raw[1]) ? raw[1][n] : ''));
      const images = refs.map(ref => lookup(bundle, links.get(bundle + ':' + ref) || ref));
      const source = images.find(Boolean);
      const ref = {uuid, sourcePath:item.path, recordIndex:i};
      if (Array.isArray(value)) {
        if (typeof value[2] === 'string' && Array.isArray(value[3]) && value[4]?.skeleton) {
          if (source && out.spine.length < 48) {
            const spine = rebuildSpine(value, ref, images, validRect, warn, regionBudget);
            if (spine) {
              regionBudget -= spine.regions.length;
              out.spine.push(spine);
              source.role = 'spine';
              alias(names.get(source.path), spine.name);
            }
          }
        } else if (value[3]?.fontDefDictionary && fontRows.length < 64)
          fontRows.push({value, ref, target:refs[0]});
        continue;
      }
      if (!value.rect || !value.name) continue;
      if (out.frames.length >= 4096) { warn('帧索引达到 4096 项上限。'); break; }
      const rotated = value.rotated === true || value.rotated === 1;
      if (!source || !validRect(value.rect, source, rotated)) { missed++; continue; }
      const {x,y,width,height} = value.rect, name = label(value.name);
      if (!name) continue;
      const f = {...ref, name, path:source.path, textureUuid:source.uuid, rect:{x,y,width,height}, rotated,
        originalSize:pair(value.originalSize,'width','height',width,height),
        offset:pair(value.offset,'x','y',0,0), pivot:pair(value.pivot,'x','y',0.5,0.5),
        capInsets:Array.isArray(value.capInsets) && value.capInsets.length === 4 && value.capInsets.every(Number.isFinite) ?
          [...value.capInsets] : [0,0,0,0], aliases:[]};
      const pos = cfg?.packs?.[file]?.[i];
      const a = Number.isSafeInteger(pos) ? label(cfg?.paths?.[pos]?.[0]).replace(/\/spriteFrame$/i, '') : '';
      if (a && a !== name && safePath(a)) f.aliases.push(a);
      out.frames.push(f);
      grouped.get(source.path).push(f);
      frameById.set(uuid, f);
    }
  }
  if (missed) warn('有 ' + missed + ' 个精灵帧没有可验证的纹理或裁切范围，已略过。');
  for (const {value, ref, target} of fontRows) {
    const frame = frameById.get(target);
    if (!frame) continue;
    const font = rebuildFont(value, ref, frame, glyphBudget);
    if (font) { out.fonts.push(font); glyphBudget -= font.glyphs.length; }
  }
  for (const image of out.images) {
    const frames = grouped.get(image.path);
    if (!frames) continue;
    const aliases = names.get(image.path);
    image.frameCount = frames.length;
    const logical = [...aliases][0];
    if (logical) { image.logicalPath = logical; image.name = basename(logical); }
    else if (frames.length === 1) image.name = frames[0].name;
    if (frames.length > 1) image.role = 'atlas';
    for (const f of frames) alias(aliases, f.name);
    image.aliases = [...aliases].filter(v => v !== image.name);
  }
}
module.exports = {indexCocos, json, compact, stem};
