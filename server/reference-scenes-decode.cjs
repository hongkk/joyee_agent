'use strict';
const {record, list, safe, id, round} = require('./reference-scenes-util.cjs');

const objectLimit = 12000;
// Keep more precision than the human-readable text for chained transforms.
const coordinate = v => Number.isFinite(v) && Math.abs(v) < 1e9 ? Math.round(v * 1e6) / 1e6 : null;
const channel = v => Number.isInteger(v) && v >= 0 && v <= 255;
function packedColor(v) {
  if (Number.isInteger(v) && v >= -0x80000000 && v <= 0xffffffff)
    return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];
}
const nonVisual = /(?:^cc\.(?:Effect|Audio|Material|Texture)|(?:Audio|Music|Sound|SDK))/i;
const normalizedType = (kind, ids) => {
  if (typeof kind !== 'string' || !kind || kind.length > 96 || nonVisual.test(kind)) return '';
  return ids.get(kind) || safe(kind) || id(kind);
};

function literal(v) {
  if (typeof v === 'number') return round(v);
  if (typeof v === 'string') return safe(v);
  if (typeof v === 'boolean') return v;
  if (v == null) return null;
}
function index(v, max) {
  return Number.isSafeInteger(v) && v >= 0 && v < max;
}
function pick(v) {
  if (!record(v)) return literal(v);
  if (index(v.__id__, objectLimit)) return {ref:v.__id__};
  if (id(v.__uuid__)) return {asset:v.__uuid__};
  if (Number.isFinite(v.width) && Number.isFinite(v.height)) return [coordinate(v.width),coordinate(v.height)];
  if (Number.isFinite(v.x) && Number.isFinite(v.y)) return [v.x,v.y,v.z,v.w].filter(Number.isFinite).map(coordinate);
  if ([v.r,v.g,v.b].every(channel)) return [v.r,v.g,v.b,channel(v.a) ? v.a : 255];
  if (v.__type__ === 'cc.Color') return packedColor(v._val);
}

function valueType(v) {
  if (!Array.isArray(v)) return;
  if (v[0] === 4 && v.length === 2) return packedColor(v[1]);
  return v.slice(1,5).map(coordinate);
}

// Creator's typed arrays contain [values, kind0, kind1, ...]. A clipped
// polygon would silently introduce a new closing edge. Omit its geometry if
// even one vertex is invalid or over budget.
function polygon(v, kind, limits) {
  const mixed = kind === 12 || kind === 13;
  const points = mixed ? v?.[0] : v;
  if (!Array.isArray(points) || points.length < 3 ||
      (mixed && v.length !== points.length + 1)) return [];
  if (points.length > 1024 || points.length > limits.vertices) {
    limits.truncated = true;
    return [];
  }
  limits.vertices -= points.length;
  const out = [];
  for (const [i,p] of points.entries()) {
    const k = mixed ? v[i+1] : 0;
    const xy = k===5 || k===8 ? valueType(p) :
      Array.isArray(p) && p.length===2 ? p.map(coordinate) : pick(p);
    if (!Array.isArray(xy) || xy.length !== 2 || !xy.every(Number.isFinite)) return [];
    out.push(xy);
  }
  return out;
}

// Only bound structure here. JSON.parse still handles actual syntax and
// escapes. This also avoids allocating an enormous tree of empty arrays.
function boundedJson(text) {
  let quoted = false, depth = 0, containers = 0, values = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (quoted && c === 92) { i++; continue; }
    if (c === 34) { quoted = !quoted; continue; }
    if (quoted) continue;
    if (c === 91 || c === 123) {
      if (++depth > 96 || ++containers > 170000) return false;
    } else if (c === 93 || c === 125) depth--;
    else if (c === 44 && ++values > 700000) return false;
  }
  return true;
}

// The packed format shares classes, property masks and asset UUIDs between
// chunks. Values before the mask's numeric boundary are already literals.
// Other slots use the type table at (class[2] + propertyIndex).
function decoder(doc, pack, ids, isJson, limits) {
  const [uuids, keys, classes, masks] = [1,2,3,4].map(i => list(doc?.[i]));
  const objects = isJson ? pack : list(pack[0]);
  const refs = isJson ? [] : list(pack[2]);
  const depIds = isJson ? [] : list(pack[5]);
  const patches = new Map();
  function bounded(values, max) {
    if (Array.isArray(values) && values.length > max) limits.truncated = true;
    return list(values).slice(0,max);
  }
  const tail = refs.at(-1);
  // First N triples patch forward references encoded as ~tripleIndex.
  // Remaining triples patch fields absent from the compact object itself.
  if (Number.isInteger(tail) && tail >= 0 && tail <= 50000 && refs.length <= 160000) {
    for (let i = tail * 3; i + 2 < refs.length; i += 3) {
      const [o, k, target] = [refs[i], refs[i+1], refs[i+2]];
      if (!index(o, objects.length) || !index(k, keys.length) || !index(target, objects.length)) continue;
      const key = id(keys[k]);
      if (!key) continue;
      if (!patches.has(o)) patches.set(o, Object.create(null));
      patches.get(o)[key] = {ref:target};
    }
  }
  function ref(v) {
    const n = Number.isSafeInteger(v) && v < 0 && v > -50001 && ~v < tail ? refs[(~v)*3+2] : v;
    return index(n, objects.length) ? {ref:n} : undefined;
  }
  function asset(v) {
    const a = index(v, depIds.length) ? depIds[v] : v;
    const key = index(a, uuids.length) ? uuids[a] : a;
    return id(key) ? {asset:key} : undefined;
  }
  function decodeObject(obj, i) {
    if (--limits.objects < 0) return;
    let type, fields = Object.create(null);
    if (isJson) {
      if (!record(obj) || !(type = normalizedType(obj.__type__, ids))) return;
      let n = 0;
      for (const key in obj) {
        if (++n > 96) { limits.truncated = true; break; }
        if (!Object.hasOwn(obj,key) || !id(key) || key === '__type__') continue;
        const v = obj[key];
        if (key === '_components' || key === '_children') fields[key] = bounded(v,key === '_children' ? 2048 : 32);
        else if ((key === '_points' || key === 'points') && /PolygonCollider/.test(type))
          fields[key] = polygon(v,0,limits);
        else if (key === '_trs' && Array.isArray(v?.array)) fields[key] = v.array.slice(0,10).map(coordinate);
        else if (key === '_skeletonJson') fields[key] = v;
        else fields[key] = Array.isArray(v) ? v.slice(0,18).map(pick) : pick(v);
      }
    } else {
      if (!Array.isArray(obj) || !index(obj[0], masks.length)) return;
      const mask = masks[obj[0]];
      if (!Array.isArray(mask) || !index(mask[0], classes.length) || mask.length < 2 ||
          mask.length > 130 || !index(mask.at(-1),mask.length)) return;
      const cl = classes[mask[0]];
      if (!Array.isArray(cl) || !(type = normalizedType(cl[0],ids)) || !Array.isArray(cl[1])) return;
      for (let j = 1; j < mask.length-1 && j < obj.length; j++) {
        if (!index(mask[j], cl[1].length)) continue;
        const key = id(cl[1][mask[j]]);
        if (!key) continue;
        const v = obj[j], kind = j < mask.at(-1) || !Number.isInteger(cl[2]) ? 0 : cl[cl[2]+mask[j]];
        let value;
        if (key === '_components') {
          // Prefab instances can mix inline data with object references.
          // In that case the components are [values, kind0, kind1, ...].
          const a = kind === 12 || kind === 13 || Array.isArray(v?.[0]?.[0]) ? v?.[0] : v;
          value = bounded(a,32);
        } else if (key === '_children') value = bounded(v,2048);
        else if ((key === '_points' || key === 'points') && /PolygonCollider/.test(type))
          value = polygon(v,kind,limits);
        else if (key === '_skeletonJson') value = v;
        else if (kind === 1) value = ref(v);
        else if (kind === 2) value = list(v).slice(0,24).map(ref);
        else if (kind === 3) value = list(v).slice(0,24).map(asset);
        else if (kind === 6) value = asset(v);
        else if (kind === 5 || kind === 8) value = valueType(v);
        else if (kind === 12 && Array.isArray(v?.[0]))
          value = v[0].slice(0,24).map((item,j)=>{
            const k = v[j+1];
            return k===1 ? ref(item) : k===6 ? asset(item) :
              k===5 || k===8 ? valueType(item) : !k ? literal(item) : undefined;
          });
        else if (!kind) value = Array.isArray(v) ? v.slice(0,18).map(literal) : literal(v);
        fields[key] = value;
      }
      if (patches.has(i)) Object.assign(fields, patches.get(i));
    }
    return {i, type, fields};
  }

  const obj = new Map();
  function object(i) {
    if (!index(i,objects.length)) return;
    if (!obj.has(i)) obj.set(i,decodeObject(objects[i],i));
    return obj.get(i);
  }
  function link(v) {
    return isJson && !Number.isSafeInteger(v) ? pick(v)?.ref : ref(v)?.ref;
  }
  function component(v) {
    const i = link(v);
    return Number.isInteger(i) ? object(i) : decodeObject(v);
  }
  return {object, component, link, count:objects.length};
}

function skeletonInfo(ctx, fields, uuid) {
  if (ctx.skeletons.length >= 40) return;
  let data = fields._skeletonJson;
  if (typeof data === 'string' && data.length < 1000000 && boundedJson(data)) {
    try { data = JSON.parse(data); } catch { return; }
  }
  if (!record(data) || !record(data.animations)) return;
  const names = [];
  let count = 0;
  for (const n in data.animations) {
    if (++count > 256) break;
    if (Object.hasOwn(data.animations, n) && safe(n)) names.push(safe(n));
    if (names.length >= 48) break;
  }
  const assets = list(fields.textures).map(a => a?.asset).filter(Boolean);
  ctx.skeletons.push({name:safe(fields._name), uuid, assets, names, bones:list(data.bones).length});
}

function group(ctx, doc, pack, isJson, source, uuid) {
  const {ids, limits, warnings} = ctx;
  const reader = decoder(doc,pack,ids,isJson,limits);
  if (!reader.count) return;
  if (reader.count > objectLimit) { warnings.add('单个场景对象过多，已跳过该场景。'); return; }
  const nodes = new Map();
  let root = '', name = '', prefab = false, rootId, rootOrder = [];
  for (let i = 0; i < reader.count; i++) {
    const obj = reader.object(i);
    if (limits.objects < 0 || limits.nodes < 0) break;
    if (!obj) continue;
    const {type, fields} = obj;
    if (type === 'sp.SkeletonData') {
      skeletonInfo(ctx, fields, uuid); continue;
    }
    if (type === 'cc.SceneAsset' || type === 'cc.Scene') {
      if (type === 'cc.Scene') {
        rootId = i;
        rootOrder = list(fields._children).map(reader.link).filter(Number.isInteger);
      }
      root = type; name = safe(fields._name) || name; continue;
    }
    if (type === 'cc.Prefab') {
      prefab = true;
      if (Number.isInteger(fields.data?.ref)) rootOrder = [fields.data.ref];
      name = safe(fields._name) || name; continue;
    }
    if (type !== 'cc.Node') continue;
    if (--limits.nodes < 0) break;
    const components = [], seen = new Set();
    for (const [order,value] of list(fields._components).entries()) {
      if (limits.components <= 0) { limits.truncated = true; break; }
      const c = reader.component(value);
      if (!c || seen.has(c)) continue;
      seen.add(c);
      components.push({...c, order});
      limits.components--;
    }
    const children = list(fields._children).map(reader.link).filter(Number.isInteger);
    const parent = fields._parent?.ref;
    nodes.set(i,{i, name:safe(fields._name), fields, parent, children, components});
  }
  if (!nodes.size) return;
  for (const n of nodes.values()) {
    for (const c of n.children) {
      const child = nodes.get(c);
      if (child && child.parent == null) child.parent = n.i;
    }
  }
  const item = {name:name || nodes.values().next().value?.name || '未命名',nodes,source,uuid,rootId,rootOrder};
  if (root || (!prefab && (source.endsWith('.scene') ||
      [...nodes.values()].some(n=>n.components.some(c=>c.type==='cc.Canvas'))))) {
    if (ctx.scenes.length < 12) ctx.scenes.push(item);
    else { limits.truncated = true; warnings.add('场景数量超过索引上限，仅收录前 12 个。'); }
  } else if (prefab || source.endsWith('.prefab')) {
    if (ctx.prefabs.length < 60) ctx.prefabs.push(item);
    else { limits.truncated = true; warnings.add('预制体数量超过索引上限，仅收录前 60 个。'); }
  }
}

function consume(ctx, raw, source, uuidAt) {
  if (!Array.isArray(raw) || !raw.length) return;
  if (record(raw[0])) {
    if (raw.length <= objectLimit && raw.some(r=>r?.__type__ === 'cc.Node')) group(ctx,null,raw,true,source,'');
    return;
  }
  if (!Number.isInteger(raw[0]) || !Array.isArray(raw[3]) || !Array.isArray(raw[4]) ||
      !Array.isArray(raw[5]) || raw[3].length > 4096 || raw[4].length > 8192) return;
  if (!raw[3].some(o=>Array.isArray(o) && ['cc.Node','sp.SkeletonData'].includes(o[0]))) return;
  const packs = raw.length > 6 ? [raw.slice(5,11)] : raw[5];
  for (let i = 0; i < Math.min(packs.length,2048); i++) {
    if (ctx.limits.objects <= 0 || ctx.limits.nodes <= 0) break;
    if (Array.isArray(packs[i])) group(ctx,raw,packs[i],false,source,uuidAt(i));
  }
}

function readScenes(input, ids, warnings) {
  const limits = {objects:50000,nodes:2800,components:6400,vertices:16384,truncated:false};
  const ctx = {limits,ids,warnings,scenes:[],prefabs:[],skeletons:[],frames:new Map()};
  for (const f of list(input?.frames).slice(0,3000)) {
    const uuid = id(f?.uuid), name = safe(f?.name);
    if (uuid && name) ctx.frames.set(uuid,name);
  }
  const conf = new Map();
  let bytes = 20 * 1024 * 1024;
  const files = list(input?.data).slice(0,512).filter(f=>typeof f?.text==='string' &&
    typeof f.path==='string' && f.path.length < 400 && !/^(?:[\\/]|[a-z]+:)|\\|(?:^|\/)\.\.\/|(?:^|\/)(?:internal|sdk|cocos-js)\//i.test(f.path));
  files.sort((a,b)=>Number(b.path.endsWith('config.json'))-Number(a.path.endsWith('config.json')));
  for (const {path,text} of files) {
    if (!/\.(?:json|scene|prefab|cconb?)$/i.test(path) || !text) continue;
    if (limits.objects <= 0 || limits.nodes <= 0 || limits.components <= 0) break;
    const isConfig = path.endsWith('config.json');
    if (text.length > 8*1024*1024 || (isConfig && text.length > 512*1024) ||
        (bytes -= Buffer.byteLength(text)) < 0) {
      warnings.add('场景或配置超过静态分析预算，部分内容未收录。'); continue;
    }
    if (!isConfig && !text.includes('cc.Node') && !text.includes('sp.SkeletonData')) continue;
    if (!boundedJson(text)) { warnings.add('场景结构过深或条目过多，未展开该文件。'); continue; }
    try {
      const doc = JSON.parse(text);
      if (isConfig && record(doc) && record(doc.packs) && Array.isArray(doc.uuids)) {
        if (conf.size < 32) conf.set(path.slice(0,-11),doc);
        continue;
      }
      const root = path.slice(0,path.lastIndexOf('/import/')+1);
      const c = conf.get(root), source = safe(path.split('/').pop()) || 'scene';
      const key = id(source.replace(/\.\w+$/,''));
      const keys = c && key && Object.hasOwn(c.packs,key) ? list(c.packs[key]) : [];
      const uuidAt = n => index(keys[n], c?.uuids.length) ? id(c.uuids[keys[n]]) :
        id(keys[n]) || (n===0 && !keys.length && /^[a-f\d]{8}-[a-f\d-]{27}$/i.test(key) ? key : '');
      consume(ctx, doc, source, uuidAt);
    } catch {
      warnings.add('部分场景 JSON 或序列化格式无法静态读取。');
    }
  }
  if (limits.nodes <= 0 || limits.objects <= 0 || limits.components <= 0) limits.truncated = true;
  if (limits.truncated) warnings.add('节点、组件或多边形数量超过索引预算，部分数据未收录。');
  return ctx;
}

module.exports = {readScenes};
