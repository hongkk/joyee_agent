'use strict';
const { assert, sha, walk, snapshot, buildDir } = require('./project.cjs');
const fs = require('node:fs');
const path = require('node:path');

// Resolve the reference against this specific version's immutable inputs.
// A renamed original is valid. Reusing its filename for new bytes is not.
function bindTextures(job, textures) {
  if (!textures?.length) return undefined;
  const dir = buildDir(job.id), src = path.join(dir, 'source');
  if (!job.hasSource || !job.sourceHash || !fs.existsSync(src)) return [];
  assert(!fs.lstatSync(dir).isSymbolicLink() && snapshot(src) === job.sourceHash,
    '构建源码已变化，无法核实本次素材来源。请重新编译。', 409);
  const wanted = new Set(textures.map(t=>t.sha256));
  const originals = new Map();
  for (const name of walk(src)) {
    if (!/^assets\/resources\/.+\.(?:png|webp|jpe?g)$/i.test(name)) continue;
    const file = path.join(src, name);
    if (fs.statSync(file).size > 8*1024*1024) continue;
    const hash = sha(fs.readFileSync(file));
    if (!wanted.has(hash)) continue;
    const matches = originals.get(hash) || [];
    if (matches.length < 24) matches.push(name);
    originals.set(hash, matches);
  }
  return textures.flatMap(({index,sha256})=>{
    const sources = originals.get(sha256);
    return sources ? [{ index, sha256, path:sources[0], aliases:sources.slice(1) }] : [];
  });
}

// Runs in the existing opaque child frame. No candidate names, filesystem
// paths, Node bindings or script strings cross into the game.
function readSprites() {
  const cc = window.cc || window.cclegacy || window.legacyCC;
  const scene = cc?.director?.getScene?.();
  const canvas = cc?.game?.canvas || document.querySelector('#GameCanvas,canvas');
  if (!scene || !canvas) return { status: 'no-scene' };
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height || rect.right <= 0 || rect.bottom <= 0 ||
      rect.left >= innerWidth || rect.top >= innerHeight) return { status: 'hidden' };
  for (let el = canvas; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return { status: 'hidden' };
  }
  const resources = cc.resources || cc.assetManager?.resources || cc.assetManager?.getBundle?.('resources');
  const cameras = (scene.renderScene?.cameras || []).slice(0, 16);
  const viewport = {
    left: Math.max(0, -rect.left / rect.width), right: Math.min(1, (innerWidth - rect.left) / rect.width),
    bottom: Math.max(0, (rect.bottom - innerHeight) / rect.height), top: Math.min(1, rect.bottom / rect.height),
  };
  const size = cc.view?.getVisibleSize?.(), origin = cc.view?.getVisibleOrigin?.() || { x: 0, y: 0 };
  const component = (node, name) => node.getComponent?.(cc[name] || 'cc.' + name);
  const valid = value => value && value.isValid !== false && value.enabled !== false && value.enabledInHierarchy !== false;
  const string = value => typeof value === 'string' && value.length <= 512 && !/^(data|blob):/i.test(value) ? value : '';
  const records = new Map(), visited = new Set();
  let skipped = 0, clipped = scene.renderScene?.cameras?.length > cameras.length;

  function inView(node) {
    const t = node._uiProps?.uiTransformComp || component(node, 'UITransform') || node;
    const w = t.width, h = t.height, x = -w * t.anchorX, y = -h * t.anchorY;
    if (![w, h, x, y].every(Number.isFinite)) return null;
    if (!(w > 0 && h > 0)) return false;
    const matrix = node.worldMatrix;
    const vector = (x, y, z) => cc.Vec3 ? new cc.Vec3(x, y, z) : { x, y, z };
    const world = (u, v) => matrix ? vector(
      matrix.m00 * u + matrix.m04 * v + matrix.m12,
      matrix.m01 * u + matrix.m05 * v + matrix.m13,
      matrix.m02 * u + matrix.m06 * v + matrix.m14) :
      t.convertToWorldSpaceAR?.(vector(u, v, 0));
    const corners = [world(x, y), world(x + w, y), world(x + w, y + h), world(x, y + h)];
    if (!corners.every(v => Number.isFinite(v?.x) && Number.isFinite(v?.y))) return null;
    const overlaps = (points, left, bottom, width, height, clip) => {
      const xs = points.map(p => p.x), ys = points.map(p => p.y);
      const x1 = Math.max(viewport.left, clip?.x ?? 0), y1 = Math.max(viewport.bottom, clip?.y ?? 0);
      const x2 = Math.min(viewport.right, clip ? clip.x + clip.width : 1);
      const y2 = Math.min(viewport.top, clip ? clip.y + clip.height : 1);
      return Math.min(left + x2 * width, Math.max(...xs)) > Math.max(left + x1 * width, Math.min(...xs)) &&
        Math.min(bottom + y2 * height, Math.max(...ys)) > Math.max(bottom + y1 * height, Math.min(...ys));
    };
    // Creator 3.x render cameras account for screen adaptation and the
    // visibility mask. Older 2D canvases can expose only the visible rect.
    if (scene.renderScene?.cameras) {
      for (const camera of cameras) {
        if (camera.enabled === false || camera.node?.activeInHierarchy === false ||
            (Number.isInteger(camera.visibility) && !(camera.visibility & node.layer))) continue;
        if (typeof camera.worldToScreen !== 'function') { skipped++; continue; }
        const screen = corners.map(p => camera.worldToScreen(vector(0, 0, 0), p));
        if (screen.every(p => p.z < 0) || screen.every(p => p.z > 1)) continue;
        if (overlaps(screen, 0, 0, camera.width || canvas.width, camera.height || canvas.height, camera.viewport)) return true;
      }
      return false;
    }
    return size ? overlaps(corners, origin.x, origin.y, size.width, size.height) : null;
  }

  function inspect(node) {
    const sprite = component(node, 'Sprite'), frame = sprite?.spriteFrame;
    const texture = frame?.texture || frame?.getTexture?.();
    if (!valid(sprite) || !valid(frame) || !valid(texture) || sprite.color?.a === 0 ||
        (sprite.fillRange === 0 && sprite.type !== undefined && sprite.type === cc.Sprite?.Type?.FILLED)) return;
    const seen = inView(node);
    if (seen === null) skipped++;
    if (!seen) return;
    if (records.has(frame)) { records.get(frame).count++; return; }
    if (records.size >= 1024) { clipped = true; return; }
    const paths = [], urls = [], names = [];
    // Creator's dynamic atlas swaps the live texture for a shared page.
    // A runtime crop may have no UUID of its own. Follow the saved source
    // texture of that exact SpriteFrame, never the other sprites on its page.
    const original = frame.original?._texture || frame._original?._texture || texture;
    for (const asset of [frame, original, original.image]) {
      if (!asset) continue;
      const uuid = string(asset.uuid || asset._uuid);
      if (uuid && resources?.getAssetInfo) {
        const path = string(resources.getAssetInfo(uuid)?.path);
        if (path) paths.push(path);
      }
      const url = string(asset.nativeUrl || asset.url);
      const name = string(asset.name);
      if (url) urls.push(url);
      if (name) names.push(name);
    }
    records.set(frame, { paths, urls, names, count: 1 });
  }

  const stack = [scene];
  while (stack.length && visited.size < 8192) {
    const node = stack.pop();
    if (!node || visited.has(node)) continue;
    visited.add(node);
    if (node.activeInHierarchy === false || node.active === false || node.isValid === false ||
        node.scale?.x === 0 || node.scale?.y === 0 || node.opacity === 0) continue;
    try {
      const opacity = component(node, 'UIOpacity');
      if (valid(opacity) && opacity.opacity === 0) continue;
      inspect(node);
    } catch { skipped++; }
    const children = node.children || [];
    for (let i = 0; i < children.length; i++) {
      if (stack.length >= 8192) { clipped = true; break; }
      stack.push(children[i]);
    }
  }
  return { status: 'scene', records: [...records.values()], skipped, clipped: clipped || !!stack.length };
}

function resource(value) {
  if (typeof value !== 'string' || value.length > 512 || /[\x00-\x1f]/.test(value)) return '';
  let key = value.replace(/\\/g, '/').split(/[?#]/)[0];
  try { key = decodeURIComponent(key); } catch { return ''; }
  return key.replace(/^.*?(?:^|\/)assets\/resources\//, '').replace(/^(?:\.\/|\/|resources\/)/, '')
    .replace(/\/(?:spriteFrame|texture)$/, '').replace(/\.(?:png|jpe?g|webp)$/i, '');
}

function catalog(textures) {
  assert(Array.isArray(textures) && textures.length <= 1024, '纹理观察清单最多 1024 项。');
  const paths = new Map(), names = new Map(), indices = new Set();
  function add(map, key, item) {
    if (!key) return;
    const prior = map.get(key);
    map.set(key, prior === null || (prior && prior.id !== item.id) ? null : prior || item);
  }
  Array.from(textures).forEach((row, i) => {
    const index = row?.index ?? i;
    assert(Number.isSafeInteger(index) && index >= 0 && !indices.has(index), '纹理观察序号应为不重复的非负整数。');
    indices.add(index);
    const key = resource(row?.key), path = resource(row?.path), stem = resource(row?.stem);
    assert(key || path || stem, '每张观察纹理需要资源键、路径或图名。');
    assert(row.sha256 == null || (typeof row.sha256 === 'string' && /^[a-f\d]{64}$/i.test(row.sha256)), '观察纹理摘要格式无效。');
    const item = { index, id: row.sha256?.toLowerCase() || path || key || stem,
      qualified: [key, path, stem].some(name => name.includes('/')) };
    const aliases = Array.isArray(row.aliases) ? row.aliases.slice(0,23).map(resource).filter(Boolean) : [];
    for (const alias of [key, path, stem, ...aliases]) {
      if (!alias) continue;
      if (alias.includes('/')) add(paths, alias, item);
      add(names, alias.split('/').at(-1), item);
    }
  });
  return { paths, names };
}

function resolve(record, map) {
  const values = value => Array.isArray(value) ? value.slice(0, 3).map(resource).filter(Boolean) : [];
  const paths = values(record?.paths);
  const urls = values(record?.urls);
  const names = values(record?.names);
  for (const key of paths) if (map.paths.has(key)) return { item: map.paths.get(key), via: 'bundle' };
  const qualified = paths.some(key => key.includes('/'));
  if (!qualified) for (const url of urls) {
    const key = url.replace(/^.*?\/(textures\/)/, '$1');
    if (map.paths.has(key)) return { item: map.paths.get(key), via: 'url' };
  }
  // Never override a conflicting known path with an ambiguous basename.
  const hasPath = qualified || urls.some(url => /(?:^|\/)textures\//.test(url));
  const candidates = new Map();
  for (const name of [...paths, ...names, ...urls]) {
    const item = map.names.get(name.split('/').at(-1));
    if (item && !(hasPath && item.qualified)) candidates.set(item.id, item);
  }
  return candidates.size === 1 ? { item: candidates.values().next().value, via: 'name' } : {};
}

function observeTextures(textures) {
  const map = catalog(textures), samples = [], union = new Map();
  const byIndex = entries => [...entries.values()].sort((a, b) => a - b);
  return {
    async sample(child, atMs, actualAtMs = atMs) {
      const sample = { atMs, actualAtMs, indices: [], visibleSprites: 0, matchedSprites: 0,
        evidence: { bundle: 0, url: 0, name: 0 }, status: 'unknown' };
      samples.push(sample);
      try {
        const data = await child.evaluate(readSprites);
        if (!['scene', 'no-scene', 'hidden'].includes(data?.status)) return;
        sample.status = data.status;
        if (data.status !== 'scene' || !Array.isArray(data.records)) return;
        sample.partial = !!(data.clipped || data.skipped);
        const matches = new Map();
        for (const record of data.records.slice(0, 1024)) {
          if (!Number.isInteger(record?.count) || record.count < 1 || record.count > 8192) continue;
          sample.visibleSprites += record.count;
          const { item, via } = resolve(record, map);
          if (!item) continue;
          sample.matchedSprites += record.count;
          sample.evidence[via] += record.count;
          if (!union.has(item.id)) union.set(item.id, item.index);
          matches.set(item.id, union.get(item.id));
        }
        sample.indices = byIndex(matches);
      } catch { sample.status = 'unknown'; }
    },
    result() {
      const indices = byIndex(union), observed = indices.length > 0;
      const partial = samples.some(s => s.partial || s.status !== 'scene');
      const reason = observed ? '在采样画面范围内的 Cocos Sprite 上确认 ' + indices.length +
        ' 张独立候选纹理。' + (partial ? '部分节点或时刻无法核验。' : '') :
        samples.some(s => s.visibleSprites) ? '可见 SpriteFrame 未能唯一匹配候选纹理，使用量未知。' :
        samples.some(s => s.status === 'scene') ? '未观察到可确认的可见 Cocos Sprite，使用量未知。' :
        '未能读取可见的 Cocos 场景，纹理使用量未知。';
      return { observed, indices, reason, partial, samples };
    },
  };
}

module.exports = { observeTextures, bindTextures };
