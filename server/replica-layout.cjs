'use strict';

// Static Creator layout. Keep object numbers local to a scene/prefab. Do not
// resolve URLs, evaluate properties, or load any of the uploaded scripts.
const {safe,ignore,id,list} = require('./reference-scenes-util.cjs');
const {compact} = require('./reference-cocos-extract-index.cjs');
const MAX_LAYOUT_BYTES = 2 * 1024 * 1024;
const standard = /^(?:cc|sp|dragonBones|js)\./;
const validNumber = v => Number.isFinite(v) && Math.abs(v)<1e9;
const decimal = n => Math.round(n*1e6)/1e6;
const validPair = v => Array.isArray(v) && validNumber(v[0]) && validNumber(v[1]);
const pair = (v,x=0,y=x) => validPair(v) ? [v[0],v[1]] : [x,y];
const active = f => f._enabled!==false && f.enabled!==false;
const find = (n,type) => n.components.find(c=>c.type===type)?.fields;
const byteLength = v => Buffer.byteLength(JSON.stringify(v));
const name = s => safe(s) && !s.includes('/') ? safe(s) : '';
const privateKey = /(?:private|auth(?:entication)?key|bearer|keyfile|email|phone|address|username|user_?id|device_?id|tracking|telemetry|url|endpoint)/i;
function asset(s) {
  if (!id(s) || ignore.test(s) || privateKey.test(s)) return '';
  const base = s.split('@',1)[0];
  // Compact Creator UUIDs can contain a slash, ordinary path fragments cannot.
  if (base.includes('/') && !/^[0-9a-f]{2,5}[\w+/]{18,20}$/i.test(base)) return '';
  if (base.length>36 || /^[0-9]{12,}$/.test(base)) return '';
  return s;
}
function dimensions(n,canvas,resolution) {
  const ui = find(n,'cc.UITransform'), f = n.fields;
  const local = ui?._contentSize || f._contentSize;
  if (validPair(local)) return {width:local[0],height:local[1],sizeSource:ui?._contentSize?'ui':'node'};
  if (canvas) {
    const design = canvas._designResolution || [resolution?.width,resolution?.height];
    if (validPair(design) && design[0]>0 && design[1]>0)
      return {width:design[0],height:design[1],sizeSource:canvas._designResolution?'canvas':'settings'};
  }
  return {width:0,height:0,sizeSource:'unknown'};
}

// One iterative traversal feeds the readable index, gesture estimates and the
// numeric layout. Honor _children order even when packed object IDs differ.
function* walkGraph(root,warnings,resolution) {
  const {nodes,rootId,rootOrder} = root, children = new Map(), roots = new Set();
  for (const i of rootOrder) if (nodes.has(i) && !nodes.has(nodes.get(i).parent)) roots.add(i);
  for (const n of nodes.values()) {
    children.set(n.i,new Set(n.children.filter(i=>nodes.get(i)?.parent===n.i)));
    if (!nodes.has(n.parent)) roots.add(n.i);
  }
  for (const n of nodes.values()) children.get(n.parent)?.add(n.i);
  const identity = {a:1,b:0,c:0,d:1,x:0,y:0,active:true,reliable:true,opacity:255,canvas:null};
  const seen = new Set(), others = [...nodes.keys()].reverse();
  const stack = [...roots].map(i=>({i,parent:null,p:identity})).reverse();
  while (stack.length || others.length) {
    if (!stack.length) {
      const i = others.pop();
      if (seen.has(i)) continue;
      warnings.add('节点层级含断链或循环，对应位置仅列局部参考。');
      stack.push({i,parent:null,p:{...identity,reliable:false}});
    }
    const {i,parent,p} = stack.pop();
    if (seen.has(i)) continue;
    seen.add(i);
    const n = nodes.get(i), f = n.fields, ui = find(n,'cc.UITransform') || {};
    const canvas = find(n,'cc.Canvas');
    const {width,height,sizeSource} = dimensions(n,canvas,resolution);
    const [ax,ay] = pair(ui._anchorPoint || f._anchorPoint,.5);
    const trs = list(f._trs);
    const pos = f._lpos || f._position || trs.slice(0,2);
    const scale = f._lscale || f._scale || trs.slice(7,9);
    const [x,y] = pair(pos), [sx,sy] = pair(scale,1);
    const q = f._lrot || f._rotation || trs.slice(3,7);
    const quaternion = validNumber(q?.[2]) && validNumber(q?.[3]) ? 2*Math.atan2(q[2],q[3])*180/Math.PI : 0;
    const angle = validNumber(f._euler?.[2]) ? f._euler[2] : validNumber(f._angle) ? f._angle : quaternion;
    const cos = Math.cos(angle*Math.PI/180), sin = Math.sin(angle*Math.PI/180);
    const opacityComponent = find(n,'cc.UIOpacity');
    const value = opacityComponent?._opacity ?? f._opacity;
    const opacity = validNumber(value) ? Math.min(255,Math.max(0,value)) : 255;
    const affects = !opacityComponent || active(opacityComponent);
    const t = canvas ? {...identity} : {
      x:p.x+p.a*x+p.c*y, y:p.y+p.b*x+p.d*y,
      a:(p.a*cos+p.c*sin)*sx, b:(p.b*cos+p.d*sin)*sx,
      c:(p.c*cos-p.a*sin)*sy, d:(p.d*cos-p.b*sin)*sy,
    };
    t.canvas = canvas ? {id:i,width,height,anchor:[ax,ay]} : p.canvas;
    t.active = p.active && f._active!==false;
    t.opacity = affects ? p.opacity*opacity/255 : p.opacity;
    t.reliable = p.reliable && (parent!==null || n.parent==null || n.parent===rootId) &&
      !(q?.[0] || q?.[1] || f._euler?.[0] || f._euler?.[1] || f._skewX || f._skewY) &&
      (!pos.length || validPair(pos)) && (!scale.length || validPair(scale)) && sx!==0 && sy!==0;
    if (![t.a,t.b,t.c,t.d,t.x,t.y].every(validNumber)) {
      Object.assign(t,{a:1,b:0,c:0,d:1,x:0,y:0,reliable:false});
      warnings.add('部分变换超出数值范围，已标注为不可靠。');
    }
    yield {n,i,parent,canvas,t,width,height,sizeSource,ax,ay,x,y,sx,sy,angle,opacity};
    for (const child of [...children.get(i)].reverse()) stack.push({i:child,parent:i,p:t});
  }
}

// Match the actual planner output, never a filename or a node name. When two
// SpriteFrames share the very same crop, pixel dedup may keep just one UUID.
function textureLookup(input,textures) {
  const byFrame = new Map(), byCrop = new Map(), byImage = new Map(), source = new Map();
  const byBytes = new Map();
  const key = s => compact(asset(s));
  function set(map,k,value) {
    if (k) map.set(k,map.has(k) && map.get(k)!==value ? null : value);
  }
  function crop(frame) {
    const r = frame?.rect, texture = key(frame?.textureUuid);
    if (!texture || !r || ![r.x,r.y,r.width,r.height].every(validNumber)) return '';
    const image = byImage.get(texture);
    return [image!=null ? '#'+image : texture,r.x,r.y,r.width,r.height,Number(!!frame.rotated),
      frame.originalSize?.width ?? r.width,frame.originalSize?.height ?? r.height,
      frame.offset?.x ?? 0,frame.offset?.y ?? 0].join(':');
  }
  const planned = list(textures).slice(0,1024);
  for (const [i,t] of planned.entries()) {
    if (!t || t.kind==='spine') continue;
    set(byFrame,key(t.frame?.uuid),i);
    if (t.kind==='frame') set(byFrame,key(t.uuid),i);
    else {
      set(byImage,key(t.uuid),i);
      if (Buffer.isBuffer(t.bytes)) set(byBytes,t.bytes,i);
    }
  }
  // The validated Cocos collector shares the same Buffer for exact duplicate
  // images. Their different UUIDs remain meaningful to the source scene.
  for (const im of list(input?.images).slice(0,1024)) {
    const i = byBytes.get(im?.bytes);
    if (i!=null) set(byImage,key(im.uuid),i);
  }
  for (const [i,t] of planned.entries()) {
    if (t && t.kind!=='spine') set(byCrop,crop(t.frame),i);
  }
  for (const f of list(input?.frames).slice(0,4096)) {
    const uuid = key(f?.uuid);
    if (!uuid) continue;
    if (source.has(uuid) && crop(source.get(uuid))!==crop(f)) source.set(uuid,null);
    else if (!source.has(uuid)) source.set(uuid,f);
  }
  return value=>{
    const uuid = asset(value), k = key(uuid), f = source.get(k);
    let index = f===null ? null : byFrame.get(k);
    if (index===undefined && f) {
      index = byCrop.get(crop(f));
      if (index===undefined) {
        const i = byImage.get(key(f.textureUuid)), t = planned[i], r = f.rect;
        if (t && r) {
          const atlas = require('./reference-textures-atlas.cjs');
          try { if (atlas.isOriginal(atlas.geometry(f,t),t)) index=i; }
          catch { /* A malformed frame is not evidence for a texture match. */ }
        }
      }
    }
    const textureUuid = asset(f?.textureUuid) || asset(planned[index]?.frame?.textureUuid);
    return {uuid,textureUuid,index:index ?? null};
  };
}

function scalar(v) {
  if (validNumber(v) || typeof v==='boolean') return v;
  if (Number.isSafeInteger(v?.ref) && v.ref>=0 && v.ref<12000) return {ref:v.ref};
  const key = asset(v?.asset);
  if (key) return {asset:key};
}
function fieldsOf(fields) {
  const entries = [];
  for (const [k,v] of Object.entries(fields)) {
    if (k==='node' || k==='_id' || k.startsWith('__') || !id(k) || ignore.test(k) ||
        privateKey.test(k) || !/^[\p{L}_][\p{L}\p{N}_]{0,63}$/u.test(k)) continue;
    if (Array.isArray(v)) {
      const values = v.slice(0,24).map(x=>scalar(x) ?? null);
      if (values.some(x=>x!==null)) entries.push([k,values]);
    } else {
      const value = scalar(v);
      if (value!==undefined) entries.push([k,value]);
    }
    if (entries.length>=48) break;
  }
  return Object.fromEntries(entries);
}
function numeric(target,fields,keys) {
  for (const k of keys) {
    const v = fields['_'+k] ?? fields[k];
    if (validNumber(v) || typeof v==='boolean') target[k] = v;
  }
}
function collider(base,f,shape) {
  const offset = f._offset ?? f.offset;
  const c = {...base,shape,offset:pair(offset),sensor:!!(f._sensor ?? f.sensor ?? f._isSensor ?? f.isSensor),
    complete:offset==null || validPair(offset)};
  numeric(c,f,['density','friction','restitution','group','tag']);
  if (shape==='box') {
    const size = f._size ?? f.size;
    if (validPair(size) && size[0]>0 && size[1]>0) c.size=pair(size);
    else c.complete=false;
  } else if (shape==='circle') {
    const r = f._radius ?? f.radius;
    if (validNumber(r) && r>0) c.radius=r;
    else c.complete=false;
  } else {
    const points = f._points ?? f.points;
    if (Array.isArray(points) && points.length>=3 && points.every(validPair)) c.points=points;
    else c.complete=false;
  }
  return c;
}
function describe(row,lookup) {
  const {n,i,parent,t,width,height,sizeSource,ax,ay,x,y,sx,sy,angle,opacity} = row;
  const node = {id:i,name:name(n.name),parent,children:[],order:0,sibling:0,canvas:t.canvas?.id ?? null,
    x,y,width,height,sizeSource,scale:[sx,sy],anchor:[ax,ay],angle:decimal(angle),
    active:n.fields._active!==false,activeInHierarchy:t.active,opacity,worldOpacity:decimal(t.opacity),
    matrix:[t.a,t.b,t.c,t.d,t.x,t.y].map(decimal),reliable:t.reliable,
    sprites:[],colliders:[],bindings:[],components:[]};
  if (Number.isInteger(n.fields._layer)) node.layer=n.fields._layer;
  for (const c of n.components) {
    const f=c.fields, type=name(c.type) || asset(c.type);
    if (!type || privateKey.test(type) || ignore.test(type)) continue;
    const base={id:c.i ?? null,order:c.order,type,enabled:active(f)};
    const match=/^cc\.(?:Physics)?(Box|Circle|Polygon)Collider(?:2D)?$/.exec(type);
    if (match) {
      node.colliders.push(collider(base,f,match[1].toLowerCase()));
    } else if (type==='cc.RigidBody2D' || type==='cc.RigidBody') {
      const value=f._type ?? f.type;
      const body={...base,bodyType:Number.isInteger(value)?value:null};
      numeric(body,f,['gravityScale','linearDamping','angularDamping','angularVelocity',
        'fixedRotation','bullet','allowSleep','awakeOnLoad','enabledContactListener','group']);
      if (validPair(f._linearVelocity ?? f.linearVelocity)) body.linearVelocity=pair(f._linearVelocity ?? f.linearVelocity);
      node.body=body;
    } else if (type==='cc.Sprite') {
      const tint=f._color ?? n.fields._color;
      const color=Array.isArray(tint) && tint.length===4 && tint.every(v=>Number.isInteger(v)&&v>=0&&v<=255)
        ? tint.slice() : [255,255,255,255];
      const sprite={...base,...lookup(f._spriteFrame?.asset ?? f.spriteFrame?.asset),color};
      numeric(sprite,f,['sizeMode','fillType','fillRange','fillStart','isTrimmedMode','grayscale']);
      if (Number.isInteger(f._type)) sprite.spriteType=f._type;
      node.sprites.push(sprite);
    } else {
      if (type==='cc.Sorting' && base.enabled && validNumber(f._sortingOrder)) node.sortingOrder=f._sortingOrder;
      const binding={...base,fields:fieldsOf(f)};
      (standard.test(type) ? node.components : node.bindings).push(binding);
    }
  }
  return node;
}

function layoutSummary(layout) {
  const {version,scenes,prefabs,truncated} = layout;
  const summary = {version,sceneCount:scenes.length,prefabCount:prefabs.length,nodeCount:0,
    canvasCount:0,spriteCount:0,frameReferenceCount:0,linkedSpriteCount:0,colliderCount:0,bindingCount:0,
    truncated,bytes:byteLength(layout)};
  for (const graph of [...scenes,...prefabs]) {
    summary.nodeCount += graph.nodes.length;
    summary.canvasCount += graph.canvases.length;
    for (const node of graph.nodes) {
      summary.spriteCount += node.sprites.length;
      summary.frameReferenceCount += node.sprites.filter(s=>s.uuid).length;
      summary.linkedSpriteCount += node.sprites.filter(s=>s.index!==null).length;
      summary.colliderCount += node.colliders.length;
      summary.bindingCount += node.bindings.length;
    }
  }
  return summary;
}

function createLayout(input,ctx,options={}) {
  const layout = {version:1,scenes:[],prefabs:[],truncated:ctx.limits.truncated};
  const lookup = textureLookup(input,options.textures);
  const cap = Number.isSafeInteger(options.maxLayoutBytes) ?
    Math.max(128,Math.min(MAX_LAYOUT_BYTES,options.maxLayoutBytes)) : MAX_LAYOUT_BYTES;
  let remaining = cap - byteLength(layout), full = false;
  function append(root,prefab) {
    const graph = {name:name(root.name),uuid:asset(root.uuid),roots:[],canvases:[],nodes:[]};
    const rows = new Map(), header = byteLength(graph)+1;
    return row=>{
      if (full) return;
      const node = describe(row,lookup), parent=rows.get(node.parent);
      const children = parent ? parent.children : graph.roots;
      node.sibling=children.length;
      node.order=graph.nodes.length;
      // Reserve room for both the node and its incoming edge. Stop at a
      // complete node, keeping the parent/child graph closed under truncation.
      const bytes = byteLength(node)+1 + String(node.id).length+1 +
        (row.canvas ? byteLength(row.t.canvas)+1 : 0) + (!node.order ? header : 0);
      if (bytes>remaining) {
        layout.truncated=full=true;
        ctx.warnings.add('结构化布局超过容量上限，已保留完整节点及其父子关系。');
        return;
      }
      remaining-=bytes;
      if (!node.order) (prefab ? layout.prefabs : layout.scenes).push(graph);
      if (row.canvas) graph.canvases.push(row.t.canvas);
      children.push(node.id);
      graph.nodes.push(node);
      rows.set(node.id,node);
    };
  }
  function finish() {
    return {layout,layoutSummary:layoutSummary(layout)};
  }
  return {append,finish};
}

module.exports={MAX_LAYOUT_BYTES,walkGraph,createLayout,layoutSummary};
