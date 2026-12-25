'use strict';
// Projects intentionally use the same root allowlist and ordering as project.walk.
// No user-provided string is interpreted as a filesystem root.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isUtf8 } = require('node:buffer');
const {assert,dirOf,home,base,sha,shortId,sourceRootAllowed,excludedSourceName,validSourceName}=require('./project.cjs');

const TEXT_LIMIT = 2 * 1024 * 1024;
const UPLOAD_LIMIT = 16 * 1024 * 1024;
const media = {
  '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp',
  '.svg':'image/svg+xml','.avif':'image/avif','.bmp':'image/bmp','.ico':'image/x-icon',
  '.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.m4a':'audio/mp4','.aac':'audio/aac',
  '.flac':'audio/flac','.opus':'audio/ogg','.mp4':'video/mp4','.webm':'video/webm',
  '.mov':'video/quicktime','.glb':'model/gltf-binary','.gltf':'model/gltf+json',
  '.ttf':'font/ttf','.otf':'font/otf','.woff':'font/woff','.woff2':'font/woff2',
  '.zip':'application/zip','.wasm':'application/wasm',
};
function relative(rel, kind) {
  assert(typeof rel==='string' && rel.length>0 && rel.length<=2048, '请输入工程内的相对路径');
  const parts=rel.split('/');
  assert(parts.every(validSourceName), '不支持该路径、隐藏配置或保留文件名');
  if (parts.length>1 || kind==='directory') {
    assert(sourceRootAllowed(parts[0],'directory'), '请在 assets、src 等工程目录中操作');
  } else if (kind==='file') {
    assert(sourceRootAllowed(parts[0],'file'), '根目录仅支持已有工程配置，请在 assets 或 src 中新建文件');
  } else {
    assert(sourceRootAllowed(parts[0]), '路径不属于当前工程源码');
  }
  return rel;
}
function stat(file) {
  const s=fs.lstatSync(file,{throwIfNoEntry:false});
  if (!s) return null;
  assert(!s.isSymbolicLink() && (s.isDirectory() || (s.isFile() && s.nlink===1)),
    '工程内不支持链接或特殊文件',409);
  return s;
}
function folder(file, create=false) {
  let s=stat(file);
  if(!s && create) { fs.mkdirSync(file); s=stat(file) }
  assert(s?.isDirectory(),'工程目录不存在或不可用',404);
  return file;
}
function projectRoot(id) {
  const root=dirOf(id);
  folder(home);folder(base);folder(root);
  return root;
}
function storeDir(id, ...segments) {
  projectRoot(id);
  let dir=home;
  for (const seg of ['workfiles',id,...segments]) {
    assert(/^[A-Za-z0-9_-]+$/.test(seg),'无效的存储编号');
    dir=folder(path.join(dir,seg),true);
  }
  return dir;
}
// Check every component explicitly, rejecting e.g. NTFS short names and
// differently cased aliases rather than resolving them to a second name.
function location(id, rel, {kind,createParents=false}={}) {
  const parts=relative(rel,kind).split('/');
  const root=projectRoot(id);
  let current=root;
  for(let i=0;i<parts.length;i++){
    const next=path.join(current,parts[i]), isLeaf=i===parts.length-1;
    assert(next.startsWith(root+path.sep),'工程路径无效');
    let s=stat(next);
    if(s) assert(fs.readdirSync(current).includes(parts[i]),'请使用与磁盘完全一致的文件名',409);
    if(isLeaf) {
      if(s) {
        const actual=s.isFile()?'file':'directory';
        relative(rel,actual);
        assert(!kind||actual===kind,'同名目录或文件已存在',409);
      }
      return {file:next,stat:s};
    }
    if(!s && createParents) {fs.mkdirSync(next);s=stat(next)}
    assert(s?.isDirectory(),'父目录不存在或不可用',404);
    current=next;
  }
}
function classify(rel, bytes) {
  const ext=path.extname(rel).toLowerCase();
  const mime=media[ext];
  const binary=!!(mime && !['.svg','.gltf'].includes(ext)) || bytes.includes(0) || !isUtf8(bytes);
  return {mime:mime||(binary?'application/octet-stream':'text/plain'),binary};
}
function fileItem(rel, s, bytes){
  return {path:rel,name:path.posix.basename(rel),type:'file',size:bytes.length,mtime:Math.floor(s.mtimeMs),
    etag:sha(bytes),...classify(rel,bytes)};
}
function getBytes(id, rel){
  const loc=location(id,rel,{kind:'file'});
  assert(loc.stat,'文件不存在',404);
  const data=fs.readFileSync(loc.file);
  return {entry:fileItem(rel,loc.stat,data),data};
}
function readProjectFile(id, rel){
  const {entry,data}=getBytes(id,rel);
  const tooLarge=entry.size>TEXT_LIMIT;
  return {...entry,revision:entry.etag,tooLarge,content:entry.binary||tooLarge?null:data.toString('utf8')};
}
function atomicWrite(file, bytes, expected) {
  const dir=folder(path.dirname(file));
  const temp=path.join(dir,'.pc-temp-'+shortId());
  const initial=stat(file);
  assert(!initial||initial.isFile(),'写入位置不是文件',409);
  let created=false;
  try {
    const fd=fs.openSync(temp,'wx',initial?initial.mode:0o600);
    created=true;
    try{fs.writeFileSync(fd,bytes)}finally{fs.closeSync(fd)}
    const now=stat(file);
    assert(!now||now.isFile(),'写入位置已更改',409);
    if(expected!==undefined) {
      const current=now?sha(fs.readFileSync(file)):null;
      assert(current===expected,'文件已在别处变更，请刷新并核对内容后再保存',409);
    }
    fs.renameSync(temp,file);
    created=false;
  } finally { if(created&&stat(temp))fs.unlinkSync(temp) }
}
function checkRevision(etag) {
  assert(etag===null || (typeof etag==='string' && /^[0-9a-f]{64}$/.test(etag)),
    '请传入文件版本，新建文件用 null',428);
}
function saveBytes(id, rel, bytes, expected) {
  checkRevision(expected);
  assert(bytes.length<=UPLOAD_LIMIT,'单个文件最大为 16 MB',413);
  const loc=location(id,rel,{kind:'file',createParents:expected===null});
  atomicWrite(loc.file,bytes,expected);
  return fileItem(rel,stat(loc.file),bytes);
}
function encodeText(content) {
  assert(typeof content==='string' && content.isWellFormed() && !content.includes('\0'),'请输入有效的文本');
  assert(Buffer.byteLength(content)<=TEXT_LIMIT,'文本最大为 2 MB',413);
  return Buffer.from(content,'utf8');
}
function canReadProjectPath(rel) {
  try{relative(rel,'file');return true}catch{return false}
}
function canWriteProjectPath(rel) {
  return canReadProjectPath(rel) &&
    /^(?:(?:assets\/scripts|src\/theme)\/.+\.(?:ts|tsx|js|jsx|json|json5|txt|css|md)|assets\/resources\/.+\.(?:json|json5|txt|css|md)|src\/level-editor\.json5?)$/i.test(rel);
}
function writeProjectFile(id, rel, text, expectedHash) {
  assert(canWriteProjectPath(rel),'当前模型只能修改游戏脚本、文本配置和主题文件',403);
  return saveBytes(id,rel,encodeText(text),expectedHash);
}
function scan(id,visit){
  const root=projectRoot(id);
  const entries=[],source=createHash('sha256');
  const processDir=(rel,dir)=>{
    const hash=createHash('sha256');
    let size=0;
    const all=fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'));
    for(const ent of all){
      if(!rel&&!sourceRootAllowed(ent.name))continue;
      if(excludedSourceName(ent.name))continue;
      const key=rel?rel+'/'+ent.name:ent.name;
      const file=path.join(dir,ent.name);
      const s=stat(file);
      assert(s,'文件正在变化，请重试',409);
      const type=s.isDirectory()?'directory':'file';
      relative(key,type);
      let item;
      if(type==='directory'){
        item={path:key,name:ent.name,type,mtime:Math.floor(s.mtimeMs),mime:'inode/directory',binary:false};
        entries.push(item);Object.assign(item,processDir(key,file));
      }else{
        const bytes=fs.readFileSync(file);
        item=fileItem(key,s,bytes);
        entries.push(item);
        source.update(key+'\0'+bytes.length+'\0').update(bytes);
        visit?.(item,bytes);
      }
      hash.update(type+'\0'+ent.name+'\0'+item.etag+'\0');size+=item.size;
    }
    return {etag:hash.digest('hex'),size};
  };
  processDir('',root);
  return {files:entries,sourceHash:source.digest('hex')};
}
module.exports={TEXT_LIMIT,UPLOAD_LIMIT,relative,stat,folder,projectRoot,storeDir,location,classify,
  getBytes,readProjectFile,writeProjectFile,canReadProjectPath,canWriteProjectPath,atomicWrite,saveBytes,encodeText,checkRevision,scan};
