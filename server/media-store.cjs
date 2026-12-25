'use strict';
// Workspace-wide library. Names and virtual folders never become filesystem paths.
// All index updates are synchronous read-modify-write sections on the studio process.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {assert, AppError, home, sha, shortId, readJSON, jsonWrite,excludedSourceName} = require('./project.cjs');
const cocosMeta=require('./media-meta.cjs');
const {stat, folder} = require('./workfiles-io.cjs');

const MB = 1 << 20;
const MAX_FILE = 200 * MB;
const CHUNK = 2 * MB;
const MAX_TOTAL = 128 * MB;
const settings = {
  image: ['background','ui','icon','reference','photo'],
  animation: ['frame','spine','lottie','video','gif'],
  model3d: ['static','skeleton','material','hdri'],
  audio: ['bgm','sfx','voice'],
  sprite2d: ['cta','sprite-set','card-set','particle']
};
const mediaTypes = {
  png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp',
  bmp:'image/bmp', avif:'image/avif', ico:'image/x-icon', svg:'image/svg+xml',
  mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg', opus:'audio/ogg', flac:'audio/flac',
  mid:'audio/midi', midi:'audio/midi', m4a:'audio/mp4', aac:'audio/aac',
  mp4:'video/mp4', webm:'video/webm', mov:'video/quicktime', m4v:'video/mp4',
  glb:'model/gltf-binary', gltf:'model/gltf+json', obj:'model/obj', stl:'model/stl',
  fbx:'model/fbx', dae:'model/vnd.collada+xml',
  ttf:'font/ttf', otf:'font/otf', woff:'font/woff', woff2:'font/woff2',
  json:'application/json', meta:'application/json', zip:'application/zip',
  ...Object.fromEntries('atlas txt fnt md csv mtl plist material anim prefab effect ts js jsx tsx css'.split(' ').map(k=>[k,'text/plain'])),
  ...Object.fromEntries('bin skel basis hdr ktx ktx2 dds pvr astc exr psd'.split(' ').map(k=>[k,'application/octet-stream']))
};
const isScript = name => /\.(ts|tsx|js|jsx|css|effect)$/i.test(name);
const defaultFolders = ['图片/背景','图片/UI','图片/图标','图片/参考图','动画/帧动画','动画/Spine','动画/视频','3D 模型/静态模型','3D 模型/材质','音频/BGM','音频/音效','音频/语音','2D 精灵/精灵集','2D 精灵/粒子'];
const normalize = s => s.normalize('NFC').toLowerCase();
const join = (...parts) => parts.filter(Boolean).join('/');
const inside = (p, base) => !base || p===base || p.startsWith(base+'/');
function validName(value,isDir=false) {
  assert(typeof value === 'string' && value.isWellFormed() && value.length>0 && value.trim()===value && !excludedSourceName(value) &&
    [...value].length <= (isDir ? 30 : 180) && !value.startsWith('.') && !value.endsWith('.') &&
    !/[\\/:?*"<>|\u0000-\u001f\u007f]/.test(value) && !(isDir && value.includes('..')) &&
    !/^(?:nul|aux|prn|con|clock\$|conin\$|conout\$|lpt[0-9¹²³]|com[0-9¹²³]|node_modules)(?:\s*\.|$)/i.test(value),
    isDir?'目录名需要 1–30 个字符，不能含路径符号、连续句点或首尾空格':'文件名无效或超过 180 个字符');
  return value;
}
function directory(value,root=true) {
  if (value==='' && root) return '';
  assert(typeof value==='string' && value.length<=768 && value.split('/').length<=25,'目录层级或长度超出限制');
  value.split('/').forEach(p=>validName(p,true));
  return value;
}
function describe(name) {
  validName(name);
  const ext = path.posix.extname(name).slice(1).toLowerCase();
  assert(Object.hasOwn(mediaTypes,ext),'不支持的文件类型。可选择图片、音频、视频、模型、字体或配套数据文件',415);
  const mime=mediaTypes[ext];
  const type = mime.startsWith('image/')?'image':mime.startsWith('audio/')?'audio':
    mime.startsWith('model/')?'model':isScript(name)?'script':ext==='json'||ext==='meta'?'json':
    /^(ktx2?|dds|astc|pvr|hdr|exr|basis)$/.test(ext)?'texture':'other';
  const category = ext==='gif'||mime.startsWith('video/')?'animation':type==='image'?'image':
    type==='audio'?'audio':type==='model'||type==='texture'?'model3d':'';
  return {ext,mime,type,category};
}
function tags(value) {
  assert(Array.isArray(value) && value.length<=24 && value.every(x=>typeof x==='string' && [...x].length<=32 && !/[\u0000-\u001f]/.test(x)),'请最多添加 24 个标签，每个不超过 32 字');
  return [...new Set(value.map(x=>x.trim()).filter(Boolean))];
}
function metadata(input,prior={}) {
  const name=input.name??prior.name;
  const info=describe(name);
  if (prior.ext) assert(info.ext===prior.ext,'重命名不能更改文件后缀');
  const category=input.category??prior.category??info.category;
  const subcategory=input.subcategory??(prior.category===category?prior.subcategory:'')??'';
  assert(typeof category==='string' && (category===''||Object.hasOwn(settings,category)) &&
    typeof subcategory==='string' && (!subcategory||settings[category]?.includes(subcategory)),'请选择有效的大类与子类');
  return {name,...info,category,subcategory,tags:tags(input.tags??prior.tags??[]),path:directory(input.path??prior.path??'')};
}
function basis(kind='') {
  const dir=folder(path.join(folder(home),'media'),true);
  return kind?folder(path.join(dir,kind),true):dir;
}
function indexPath() {return path.join(basis(),'library.json')}
function load() {
  const file=indexPath();
  if(!stat(file))return {schema:1,items:[],folders:[],tasks:[]};
  const db=readJSON(file);
  assert(db.schema===1&&Array.isArray(db.items)&&Array.isArray(db.folders)&&Array.isArray(db.tasks),'素材库索引格式异常，请先备份再检查',409);
  return db;
}
function save(db) {
  const file=indexPath();
  stat(file);
  jsonWrite(file,db);
}
function getItem(db,id) {
  const item=db.items.find(x=>x.id===id);
  assert(item,'素材不存在，请刷新后重试',404);
  return item;
}
function selection(db,ids) {
  assert(Array.isArray(ids)&&ids.length>0&&ids.length<=500,'每次可选择 1–500 个素材');
  return [...new Set(ids)].map(id=>getItem(db,id));
}
function unique(name,taken,isFolder=false) {
  if(!taken(name))return name;
  const ext=isFolder&&!/\.(aiimage|aiaudio)$/i.test(name)?'':path.posix.extname(name);
  const stem=ext?name.slice(0,-ext.length):name;
  for(let n=2;n<100000;n++){
    const suffix=' ('+n+')'+ext;
    const next=[...stem].slice(0,(isFolder?30:180)-[...suffix].length).join('').trimEnd()+suffix;
    if(!taken(next))return next;
  }
  throw new AppError('同名项目过多，请更改名称');
}
function names(db,except) {
  return new Set([...db.folders,...db.items.filter(x=>x.id!==except).map(x=>join(x.path,x.name))].map(normalize));
}
function destination(db,p) {
  directory(p);
  assert(!p||db.folders.includes(p),'目标目录不存在，请刷新后重试',404);
  return p;
}
function createFolders(db,{paths,base='',numbered=false,defaults=false}) {
  if(defaults)paths=defaultFolders;
  destination(db,base);
  assert(Array.isArray(paths)&&paths.length&&paths.length<=5000,'请先选择目录，单次最多 5000 个');
  const mapping=new Map(), added=[], occupied=names(db);
  for(const source of paths) {
    const parts=directory(source,false).split('/');
    let parent=base;
    for(let i=0;i<parts.length;i++){
      const current=parts.slice(0,i+1).join('/');
      if(mapping.has(current)){parent=mapping.get(current);continue}
      const name=!i&&numbered?unique(parts[i],n=>occupied.has(normalize(join(base,n))),true):parts[i];
      const next=directory(join(parent,name));
      if(!db.folders.includes(next)) {
        assert(!occupied.has(normalize(next)),'目标存在同名素材或大小写不同的目录',409);
        db.folders.push(next);added.push(next);occupied.add(normalize(next));
      } else if(!defaults&&!numbered&&paths.length===1&&i===parts.length-1)throw new AppError('目录已存在',409);
      mapping.set(current,next);parent=next;
    }
  }
  save(db);
  return {added,mapping:Object.fromEntries(mapping)};
}
function moveFolder(db,from,to) {
  destination(db,directory(from,false));directory(to,false);
  const parent=to.split('/').slice(0,-1).join('/');
  assert(!inside(parent,from),'不能将目录移入自身');
  destination(db,parent);
  assert(normalize(from)===normalize(to)||!names(db).has(normalize(to)),'目标目录已存在同名素材或目录',409);
  const companion=db.items.find(x=>join(x.path,x.name)===from+'.meta');
  if(companion&&normalize(from)!==normalize(to)){
    assert(!names(db).has(normalize(to+'.meta')),'目标已有同名 Cocos 元数据',409);
  }
  const remap=p=>inside(p,from)?directory(to+p.slice(from.length)):p;
  db.folders=db.folders.map(remap);
  for(const item of db.items)if(inside(item.path,from)){
    item.path=remap(item.path);item.modifiedAt=Date.now();
  }
  if(companion){
    companion.path=parent;companion.name=path.posix.basename(to)+'.meta';companion.modifiedAt=Date.now();
  }
  save(db);
  return {path:to};
}
function edit(db,input) {
  const targets=selection(db,input.ids);
  assert(targets.length===1||input.name===undefined,'批量移动时不能统一命名');
  const moving=new Set(targets.map(x=>x.id));
  const occupied=names({...db,items:db.items.filter(x=>!moving.has(x.id))});
  for(const item of targets){
    const next=metadata(input,item);
    destination(db,next.path);
    if(next.path!==item.path||next.name!==item.name){
      assert(item.ext!=='meta'&&!db.items.some(x=>x.path===item.path&&x.name===item.name+'.meta'),
        '存在 Cocos 配套元数据，请移动整个目录，避免破坏资源引用',409);
    }
    const name=normalize(join(next.path,next.name));
    assert(!occupied.has(name),'目标目录已存在同名素材或目录',409);
    occupied.add(name);
    Object.assign(item,next,{modifiedAt:Date.now()});
  }
  save(db);
  return {items:targets};
}
function remove(db,{ids,folder:dir,confirmed}) {
  assert(confirmed===true,'请先确认删除',428);
  let targets;
  if(dir!==undefined){
    destination(db,directory(dir,false));
    db.folders=db.folders.filter(p=>!inside(p,dir));
    targets=db.items.filter(x=>inside(x.path,dir)||join(x.path,x.name)===dir+'.meta');
  }else targets=selection(db,ids);
  const removed=new Set(targets.map(x=>x.id));
  for(const item of targets){
    if(item.ext==='meta')continue;
    const companion=db.items.find(x=>x.path===item.path&&x.name===item.name+'.meta');
    assert(!companion||removed.has(companion.id),'请同时选择与 '+item.name+' 配对的 .meta 文件再删除',409);
  }
  db.items=db.items.filter(x=>!removed.has(x.id));
  save(db);
  // Only unreferenced immutable blobs can be removed. Existing project files remain independent.
  const kept=new Set(db.items.map(x=>x.hash));
  for(const hash of new Set(targets.map(x=>x.hash)))if(!kept.has(hash)){
    const f=blobPath(hash);
    if(stat(f)?.isFile())fs.unlinkSync(f);
  }
  return {removed:[...removed]};
}
function blobPath(hash) {
  assert(typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash),'素材摘要无效');
  return path.join(basis('objects'),hash);
}
const verified=new Map();
function sourceFile(item,verify=false) {
  const f=blobPath(item.hash), s=stat(f);
  assert(s?.isFile() && s.size===item.size,'素材文件缺失或已损坏，请重新上传',410);
  if(verify){
    // A seekable video may trigger many small range requests. Hash each
    // immutable object on first access and whenever its identity changes.
    const signature=[s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join('/');
    if(verified.get(item.hash)!==signature){
      assert(hashFile(f)===item.hash,'素材校验失败，请重新上传',409);
      if(verified.size>1024)verified.delete(verified.keys().next().value);
      verified.set(item.hash,signature);
    }
  }
  return f;
}
function bytes(item) {
  const data=fs.readFileSync(sourceFile(item));
  assert(sha(data)===item.hash,'素材校验失败，请重新上传',409);
  return data;
}
function decode(value,limit=CHUNK) {
  assert(typeof value==='string'&&value.length>0&&value.length<=Math.ceil(limit/3)*4,'数据为空或超过大小限制',413);
  const data=Buffer.from(value,'base64');
  assert(data.length&&data.length<=limit&&data.toString('base64')===value,'文件编码错误');
  return data;
}
function chunkPath(id) {
  assert(typeof id==='string'&&/^[a-f0-9]{12}$/.test(id),'上传编号无效');
  return path.join(basis('staging'),id);
}
function chunk({id,offset=0,data}) {
  const input=decode(data), initial=!id;
  if(initial) {
    id=shortId();
    const temp=basis('staging');
    for(const prior of fs.readdirSync(temp)){
      if(!/^[a-f0-9]{12}$/.test(prior))continue;
      const f=chunkPath(prior),s=stat(f);
      if(s?.isFile()&&Date.now()-s.mtimeMs>86400000)fs.unlinkSync(f);
    }
  }
  const file=chunkPath(id),s=stat(file);
  assert(initial?!s&&offset===0:s?.isFile()&&s.size===offset,'分块位置不匹配，请重新上传',409);
  assert(offset+input.length<=MAX_FILE,'单个素材不能超过 200 MB',413);
  fs.writeFileSync(file,input,{flag:initial?'wx':'a'});
  return {id,offset:offset+input.length};
}
function hashFile(file) {
  const h=createHash('sha256'),buf=Buffer.allocUnsafe(CHUNK);
  const fd=fs.openSync(file,'r');
  try {
    let size;
    while((size=fs.readSync(fd,buf,0,buf.length,null)))h.update(buf.subarray(0,size));
  } finally {fs.closeSync(fd)}
  return h.digest('hex');
}
function ingest(db,input,source,origin='upload',params) {
  const meta=metadata(input);
  destination(db,meta.path);
  const data=Buffer.isBuffer(source);
  const size=data?source.length:stat(source)?.size;
  assert(size>0&&size<=MAX_FILE,'单个素材不能为空或超过 200 MB',413);
  if(meta.ext==='meta'){
    assert(meta.path&&input.preserveName===true&&input.duplicate==='copy'&&meta.name.endsWith('.meta'),
      'Cocos 元数据请与原素材一起上传目录',415);
    assert(size<=cocosMeta.maxBytes,'Cocos 元数据不能超过 2 MB',413);
    cocosMeta.parse(data?source:fs.readFileSync(source),meta.name);
  }
  const hash=data?sha(source):hashFile(source);
  if(input.hash)assert(input.hash===hash,'文件校验失败，请重新上传',409);
  if(input.size!==undefined)assert(input.size===size,'文件上传不完整，请重试',409);
  const duplicate=db.items.find(x=>x.hash===hash&&x.ext===meta.ext);
  const reuse=duplicate&&input.duplicate!=='copy';
  if(!reuse){
    const occupied=names(db);
    const taken=n=>occupied.has(normalize(join(meta.path,n)));
    if(input.preserveName)assert(!taken(meta.name),'目录内文件重名，请检查文件名',409);
    meta.name=unique(meta.name,taken);
  }
  const file=blobPath(hash),prior=stat(file);
  if(!prior) {
    if(data)fs.writeFileSync(file,source,{flag:'wx'});
    else fs.copyFileSync(source,file,fs.constants.COPYFILE_EXCL);
  } else assert(prior.isFile()&&prior.size===size&&hashFile(file)===hash,'素材缓存损坏，请备份并检查',409);
  // A re-upload of a missing object should restore all its referenced items,
  // even when the user selected “reuse” in the duplicate dialog.
  if(reuse)return {item:duplicate,reused:true};
  const now=Date.now();
  const item={...meta,id:shortId(),hash,size,createdAt:now,modifiedAt:now,referenceCount:0,origin,visibility:'team'};
  if(params)item.generation=params;
  db.items.push(item);
  return {item,reused:false};
}
function upload(db,input) {
  const file=input.uploadId?chunkPath(input.uploadId):null;
  if(file)assert(stat(file)?.isFile()&&input.size>0,'未找到分块文件，请重新上传',404);
  const result=ingest(db,input,file||decode(input.data,16*MB));
  save(db);
  if(file)fs.unlinkSync(file);
  return result;
}
function catalog(db,query) {
  const list=db.items.filter(item=>{
    const p=query.get('directPath')??query.get('path');
    if(p!==null&&(query.has('directPath')||query.get('exactPath')==='true'?item.path!==p:!inside(item.path,p)))return false;
    for(const prop of ['type','visibility','category','subcategory']){
      const v=query.get(prop);
      if(v&&(v==='__uncategorized__'?!!item[prop]:v==='__has_subcategory__'?!item[prop]:item[prop]!==v))return false;
    }
    if(!query.getAll('tags').every(t=>item.tags.includes(t)))return false;
    const needle=normalize((query.get('search')||'').trim());
    return !needle||normalize([item.name,item.path,...item.tags].join(' ')).includes(needle);
  });
  const sort=query.get('sortBy'),desc=query.get('sortOrder')==='asc'?1:-1;
  if(['name','createdAt','modifiedAt','referenceCount','size'].includes(sort))list.sort((a,b)=>desc*(sort==='name'?a.name.localeCompare(b.name,'zh-CN',{numeric:true}):a[sort]-b[sort]));
  const total=list.length;
  const page=Math.max(1,parseInt(query.get('page'),10)||1);
  const limit=query.has('limit')?Math.max(1,Math.min(500,parseInt(query.get('limit'),10)||30)):total;
  const usage=[...new Map(db.items.map(x=>[x.hash,x.size])).values()].reduce((n,size)=>n+size,0);
  let available=null;
  try{const disk=fs.statfsSync(home);available=disk.bavail*disk.bsize}catch{}
  return {items:list.slice((page-1)*limit,page*limit),folders:db.folders,total,page,usage,available,
    tags:[...new Set(db.items.flatMap(x=>x.tags))],extensions:Object.keys(mediaTypes),categories:settings,maxSize:MAX_FILE};
}
module.exports={MB,MAX_FILE,MAX_TOTAL,CHUNK,load,save,catalog,getItem,selection,directory,destination,join,normalize,unique,
  createFolders,moveFolder,edit,remove,describe,isScript,decode,ingest,upload,chunk,bytes,sourceFile,validName};
