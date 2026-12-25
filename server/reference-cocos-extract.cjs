'use strict';
// Static reader for Cocos Creator web bundles. The caller supplies one HTML
// and optionally the already vetted companion files from unpackPackage().
const {unpack, readable} = require('./reference-cocos-extract-files.cjs');
const {imageCollector} = require('./reference-cocos-extract-images.cjs');
const {indexCocos, json} = require('./reference-cocos-extract-index.cjs');
const MiB = 1024 * 1024;
const priority = {settings:0, config:1, game:2, data:3, image:4, boot:5};

function emptyResult() {
  return {detected:false, images:[], scripts:[], data:[], frames:[], spine:[], fonts:[], bundles:[], warnings:[],
    stats:{ignoredAudio:0, tableEntries:0, zipEntries:0, zipBytes:0, imageBytes:0, uniqueImages:0,
      scriptBytes:0, dataBytes:0, images:0, scripts:0, modules:0, data:0, frames:0, spine:0, spineRegions:0,
      fonts:0, glyphs:0}};
}
function modulesOf(text) {
  const names = new Set();
  const pattern = /\bSystem\.register\s*\(\s*["']chunks:\/\/\/_virtual\/([^"'<>\\\x00-\x1f]{1,160})["']/g;
  let match;
  while (names.size < 1024 && (match = pattern.exec(text))) names.add(match[1]);
  return [...names];
}
function metadata(s, out, addImage, item) {
  if (typeof s.CocosEngine === 'string') out.engineVersion = s.CocosEngine.slice(0, 60);
  if (typeof s.launch?.launchScene === 'string') out.launchScene = s.launch.launchScene.slice(0, 256);
  const screen = s.screen, d = screen?.designResolution;
  if (d && [d.width,d.height].every(n => Number.isInteger(n) && n > 0 && n <= 16384))
    out.resolution = {width:d.width,height:d.height,policy:Number.isInteger(d.policy) ? d.policy : null};
  if (typeof screen?.orientation === 'string') out.orientation = screen.orientation.slice(0, 32);
  for (const key of ['logo','background']) {
    const raw = s.splashScreen?.[key]?.base64;
    if (typeof raw !== 'string') continue;
    const match = /^data:image\/(png|jpe?g|webp);base64,/i.exec(raw);
    if (!match) continue;
    const path = 'src/splash-' + key + '.' + match[1].toLowerCase();
    const image = addImage(path, raw, item.origin, 'splash');
    if (image) image.sourcePath = item.path;
  }
}
function extractCocosPackage(htmlString, options = {}) {
  if (typeof htmlString !== 'string') throw new TypeError('Cocos 参考应为 HTML 文本。');
  if (htmlString.length > 100000000 || Buffer.byteLength(htmlString) > 100000000)
    throw Object.assign(new Error('HTML 超过 100,000,000 字节。'), {status:413});
  const out = emptyResult(), {stats,warnings} = out;
  const warn = message => { if (warnings.length < 48 && !warnings.includes(message)) warnings.push(message); };
  if (!options.files?.size && !/__res|__zip/.test(htmlString)) return out;
  const {items,declared} = unpack(htmlString, options.files, warn, stats);
  if (!declared) return out;
  const addImage = imageCollector(out, warn);
  const files = [...items.values()].sort((a,b) => priority[a.type] - priority[b.type] ||
    Number(/^assets\/main\//.test(b.path)) - Number(/^assets\/main\//.test(a.path)));
  for (const item of files) {
    const {path,type,origin} = item;
    if (!out.detected && priority[type] > priority.game) break;
    let raw;
    try { raw = item.get(); }
    catch (e) {
      if (e.status === 413) throw e;
      warn('有资源未通过静态读取或校验，已略过。');
      continue;
    }
    if (type === 'image') { addImage(path, raw, origin); continue; }
    const text = readable(item, raw);
    if (!text) { warn('有配置或脚本不是受支持的可读文本，已略过。'); continue; }
    const size = Buffer.byteLength(text);
    if (size > 8 * MiB || size + stats.dataBytes + stats.scriptBytes > 24 * MiB) {
      warn('脚本与配置超过单项 8 MiB 或合计 24 MiB，已略过超出部分。');
      continue;
    }
    if (type === 'game' || type === 'boot') {
      const modules = modulesOf(text);
      if (type === 'game' && modules.length) out.detected = true;
      out.scripts.push({path, text, type, origin, modules});
      stats.scriptBytes += size;
      stats.modules += modules.length;
    } else {
      if (type === 'settings') {
        const s = json(text, warn);
        if (typeof s?.CocosEngine === 'string') {
          out.detected = true;
          metadata(s, out, addImage, item);
        }
      }
      if (type === 'config') {
        const cfg = json(text, warn);
        if (Array.isArray(cfg?.uuids) && (cfg.paths || cfg.packs || cfg.scenes || cfg.types)) out.detected = true;
      }
      if (/\.cconb$/i.test(path)) {
        const document = json(text, warn);
        if (!document || typeof document !== 'object') { warn('CCON 的 JSON 文档无效，已略过。'); continue; }
      }
      out.data.push({path, text, type, origin});
      stats.dataBytes += size;
    }
  }
  if (!out.detected) return {...emptyResult(), warnings};
  indexCocos(out, warn);
  for (const key of ['images','scripts','data','frames','spine','fonts']) stats[key] = out[key].length;
  stats.spineRegions = out.spine.reduce((sum,s) => sum + s.regions.length, 0);
  stats.glyphs = out.fonts.reduce((sum,f) => sum + f.glyphs.length, 0);
  return out;
}
module.exports = {extractCocosPackage};
