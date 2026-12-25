'use strict';

// Creator 3.x serializes its SkeletonData, atlas and texture references inside
// import packs. Read only the JSON field tables. Never resolve project paths.
const {posix:path} = require('node:path');
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LIMIT = {files:512, bytes:32*1024**2, rigs:24, atlas:512*1024,
  depth:56, records:240000, nodes:1000000, pages:8, images:4096, warnings:12};
const clean = (s,n=120)=>typeof s==='string'?s.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,n).toWellFormed():'';
const dimensions = x=>Number.isFinite(x)&&Math.abs(x)<=1e6?x:0;
const arr = x=>Array.isArray(x)?x:[];
const string = s=>typeof s==='string'?s:'';
function uuid(value) {
  const s=string(value).split('@',1)[0];
  if (/^[0-9a-fA-F-]{32,36}$/.test(s)) return s.toLowerCase().replaceAll('-','');
  if (!/^[0-9a-fA-F]{2}[A-Za-z0-9+/]{20}$/.test(s)) return '';
  let id=s.slice(0,2).toLowerCase();
  for(let i=2; i<22; i+=2)
    id+=((alphabet.indexOf(s[i])<<6) | alphabet.indexOf(s[i+1])).toString(16).padStart(3,'0');
  return id;
}
function safePath(p) {
  return typeof p==='string' && p.length>0 && p.length<=800 && !/[\\\x00-\x1f\x7f:*?<>"]/.test(p) &&
    !p.startsWith('/') && !p.split('/').some(part=>!part || part==='.' || part==='..');
}
function readSkeleton(s,budget) {
  if(typeof s==='string' && s.length<12*1024**2) s=JSON.parse(s);
  if (!s || typeof s!=='object' || Array.isArray(s) || !s.skeleton || !arr(s.bones).length ||
    s.bones.length>1024 || arr(s.slots).length>2048 || !s.animations || typeof s.animations!=='object' ||
    Array.isArray(s.animations) || Object.keys(s.animations).length>160) throw new Error('骨骼结构不完整或超出限额');
  // The JSON document is a private parse, so dropping external editor paths
  // and audio references cannot mutate any supplied file or user project.
  delete s.skeleton.images;
  delete s.skeleton.audio;
  for(const event of Object.values(s.events || {}))if(event&&typeof event==='object')delete event.audio;
  function visit(v,depth) {
    if (--budget.nodes<0 || depth>LIMIT.depth) throw new Error('骨骼数据过于复杂');
    if(v==null||typeof v==='boolean')return 0;
    if(typeof v==='number'){
      if(!Number.isFinite(v)||Math.abs(v)>1e9)throw new Error('骨骼数据包含非法数值');
      return 0;
    }
    if(typeof v==='string'){
      if(v.length>8192||v.includes('\0'))throw new Error('骨骼字符串过长或含空字符');
      return 0;
    }
    let max=0;
    if(Array.isArray(v)) {
      if(v.length>65536)throw new Error('骨骼数据表过大');
      for(const x of v)max=Math.max(max,visit(x,depth+1));
    } else for(const [key,val] of Object.entries(v)) {
      if(key==='__proto__'||key==='prototype'||key==='constructor'||key.length>512||key.includes('\0'))
        throw new Error('骨骼字段名称无效');
      if(key==='time'&&typeof val==='number')max=Math.max(max,val);
      max=Math.max(max,visit(val,depth+1));
    }
    return max;
  }
  for(const [key,value] of Object.entries(s))if(key!=='animations')visit(value,0);
  const animations=Object.entries(s.animations).map(([key,value])=>{
    if(clean(key,240)!==key || !key || key==='__proto__' || key==='constructor'||key==='prototype')throw new Error('动画名称无效');
    const t=visit(value,0);
    if(t>3600)throw new Error('动画时间过长');
    return {name:key,durationMs:Math.round(t*1000)};
  });
  return {skeleton:s,animations};
}
function pagesOf(atlas,names,refs,images) {
  if(typeof atlas!=='string'||atlas.length>LIMIT.atlas||atlas.includes('\0'))throw new Error('图集过大或缺失');
  const rows=atlas.replace(/\r/g,'').split('\n');
  if(rows.length>30000 || rows.some(l=>l.length>1024))throw new Error('图集行过长或过多');
  const pages=[];
  for(let i=0;i<rows.length;i++){
    const name=rows[i].trim();
    if(!name || (i>0 && rows[i-1].trim()) || !/\.(?:png|webp|jpe?g)$/i.test(name))continue;
    if(!safePath(name) || pages.length>=LIMIT.pages)throw new Error('图集页名或页数无效');
    const next=(rows[i+1]||'').trim();
    const m=/^size:\s*(\d+)\s*,\s*(\d+)$/i.exec(next);
    const width=m?+m[1]:0,height=m?+m[2]:0;
    if(width>8192||height>8192 || width*height>16*1024**2)throw new Error('图集尺寸过大');
    const ix=names.indexOf(name),id=uuid(refs[ix>=0?ix:pages.length]);
    const possible=images.filter(t=>!width||!height||(width===t.width && height===t.height));
    // A UUID wins over an ambiguous human name. Size alone is only sufficient
    // if no stable texture UUID is present and exactly one image can fit.
    const matches=id?possible.filter(t=>t.uuid===id):
      possible.filter(t=>path.basename(t.path)===path.basename(name));
    const found=matches.length===1?matches[0]:(!id&&!matches.length&&possible.length===1?possible[0]:null);
    pages.push({name,width:width||found?.width||0,height:height||found?.height||0,
      path:found?.path||'',imageIndex:found?.index??null,uuid:id});
  }
  if(!pages.length)throw new Error('未识别 Spine 图集页');
  return pages;
}
function extractSpines(input) {
  const images=arr(input?.images).slice(0,LIMIT.images).map((img,index)=>{
    if(!safePath(img?.path))return null;
    return {index,path:img.path,width:img.width,height:img.height,
      uuid:uuid(img.uuid)||uuid(path.basename(img.path,path.extname(img.path)))};
  }).filter(Boolean);
  const rigs=[],warnings=[],configs=new Map(),defaults=new Map();
  const budget={nodes:LIMIT.nodes,records:LIMIT.records,bytes:LIMIT.bytes};
  const warn=msg=>{if(!warnings.includes(msg)&&warnings.length<LIMIT.warnings)warnings.push(msg)};
  const docs=arr(input?.data).slice(0,LIMIT.files).filter(row=>safePath(row?.path)&&typeof row.text==='string');
  for(const row of docs) {
    if(!/(?:^|\/)config\.json$/i.test(row.path)||row.text.length>2*1024**2)continue;
    if((budget.bytes-=Buffer.byteLength(row.text))<0)break;
    try {
      const c=JSON.parse(row.text);
      if(c?.packs && Array.isArray(c.uuids))configs.set(path.dirname(row.path),c);
    }catch{/* unrelated configuration */}
  }
  function add(fields,sourcePath,refs,id) {
    if(rigs.length>=LIMIT.rigs){warn('只保留前 24 个骨骼资源');return}
    try {
      const {skeleton,animations}=readSkeleton(fields._skeletonJson??fields.skeletonJson,budget);
      const atlasText=fields._atlasText??fields.atlasText;
      const pages=pagesOf(atlasText,arr(fields.textureNames),refs,images);
      if(pages.some(p=>p.imageIndex===null))warn('部分骨骼图集没有唯一对应的原始纹理');
      const sk=skeleton.skeleton;
      rigs.push({name:clean(fields._name||fields.name)||'Spine '+(rigs.length+1),sourcePath,
        version:clean(sk.spine,64),uuid:id,x:dimensions(sk.x),y:dimensions(sk.y),
        width:dimensions(sk.width),height:dimensions(sk.height),bones:skeleton.bones.length,
        slots:arr(skeleton.slots).length,animations,pages,atlasText,skeleton});
    } catch(e){warn('忽略无法安全解析的骨骼数据。'+(e instanceof SyntaxError?'JSON 无效':clean(e.message)))}
  }
  for(const row of docs) {
    if(!/\.json$/i.test(row.path)||!/(?:sp\.Skeleton|_skeletonJson|_atlasText)/.test(row.text))continue;
    if((budget.bytes-=Buffer.byteLength(row.text))<0||budget.nodes<=0||budget.records<=0){warn('骨骼分析达到处理上限');break}
    let json;
    try{json=JSON.parse(row.text)}catch{warn('骨骼导入文件不是有效的 JSON');continue}
    const packed=Array.isArray(json)&&Number.isInteger(json[0])&&Array.isArray(json[3])&&Array.isArray(json[4]);
    if(!packed){
      for(const o of (Array.isArray(json)?json:[json])){
        if(--budget.records<0)break;
        if(o?.__type__==='sp.SkeletonData' || (o?._skeletonJson && o?._atlasText))
          add(o,row.path,arr(o.textures).map(t=>t?.__uuid__),uuid(o._uuid));
      }
      continue;
    }
    const aliases=arr(json[1]),classes=json[3],masks=json[4];
    const bundle=row.path.split('/import/')[0],config=configs.get(bundle);
    const packName=path.basename(row.path,'.json').split('.')[0];
    const pack=arr(config?.packs?.[packName]);
    const nested=Array.isArray(json[5]?.[0]?.[0])&&(pack.length>0 ||
      (json.length===6 && json[5][0].length===6));
    const rows=nested?json[5]:[json.slice(5)];
    for(let i=0;i<rows.length;i++) {
      if(--budget.records<0)break;
      const record=rows[i];
      if(!Array.isArray(record))continue;
      const slot=pack[i],id=uuid(typeof slot==='string'?slot:config?.uuids?.[slot])||uuid(packName);
      const resolve=idx=>{
        if(!Number.isInteger(idx)||idx<0)return '';
        const entry=record[5]?.[idx];
        return typeof entry==='string'?entry:aliases[entry];
      };
      // Components can be inline in node records. Match class and field mask
      // before reading offsets, never depend on a particular pack row number.
      function scan(v,depth,node){
        if(!Array.isArray(v)||--budget.records<0||depth>20)return;
        const mask=Number.isInteger(v[0])?masks[v[0]]:null;
        const type=Array.isArray(mask)?classes[mask[0]]:null;
        if(Array.isArray(type)&&['cc.Node','sp.SkeletonData','sp.Skeleton'].includes(type[0])&&
          Array.isArray(type[1]) && mask.length===v.length+1 && mask.length<=128) {
          const fields=Object.create(null);
          for(let ix=1;ix<v.length;ix++){
            const key=type[1][mask[ix]];
            if(typeof key==='string')fields[key]=v[ix];
          }
          if(type[0]==='cc.Node'){
            const pos=arr(fields._lpos),scale=arr(fields._lscale);
            const context={name:clean(fields._name),x:dimensions(pos[1]),y:dimensions(pos[2]),
              scaleX:dimensions(scale[1]??1),scaleY:dimensions(scale[2]??1),
              active:fields._active!==false&&scale[1]!==0&&scale[2]!==0};
            if(Array.isArray(fields._components))scan(fields._components,depth+1,context);
            return;
          }
          if(type[0]==='sp.SkeletonData'&&fields._skeletonJson&&fields._atlasText)
            add(fields,row.path,arr(fields.textures).map(resolve),id);
          if(type[0]==='sp.Skeleton'&&fields.defaultAnimation){
            const key=uuid(resolve(fields._skeletonData));
            if(key&&(!defaults.has(key)||(!defaults.get(key).node?.active&&node?.active)))
              defaults.set(key,{name:clean(fields.defaultAnimation,240),node});
          }
          return;
        }
        for(const x of v){if(budget.records<0)break;if(Array.isArray(x))scan(x,depth+1,node)}
      }
      scan(record[0],0);
    }
  }
  // Prefer actions that appear as game-code literals over unused variants in
  // the rig. Presence in the source alone is not proof an action was played.
  const mentions=new Map(rigs.flatMap(r=>r.animations.map(a=>[a.name,0])));
  if(mentions.size){
    let remaining=4*1024**2;
    for(const script of arr(input?.scripts).slice(0,128)){
      if(remaining<=0)break;
      const text=string(script?.text).slice(0,remaining);
      remaining-=text.length;
      for(const m of text.matchAll(/"([^"\\\n\r]{1,240})"|'([^'\\\n\r]{1,240})'/g)){
        const key=m[1]||m[2];
        if(mentions.has(key))mentions.set(key,mentions.get(key)+1);
      }
    }
  }
  for(const rig of rigs){
    for(const a of rig.animations)a.mentions=mentions.get(a.name)||0;
    const {name,node}=defaults.get(rig.uuid)||{};
    if(node)rig.node=node;
    if(name&&rig.animations.some(a=>a.name===name))rig.defaultAnimation=name;
  }
  return {rigs,warnings,stats:{rigCount:rigs.length,animationCount:rigs.reduce((n,r)=>n+r.animations.length,0),
    boundPages:rigs.reduce((n,r)=>n+r.pages.filter(p=>p.imageIndex!==null).length,0)}};
}
module.exports={extractSpines};
