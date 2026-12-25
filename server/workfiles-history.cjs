'use strict';
const fs=require('node:fs'),path=require('node:path');
const {structuredPatch,formatPatch}=require('diff');
const {assert,AppError,shortId,sha}=require('./project.cjs');
const {relative,stat,storeDir,location,atomicWrite,scan,getBytes,TEXT_LIMIT}=require('./workfiles-io.cjs');

const key=(v)=>typeof v==='string'&&/^[a-f0-9]{12}$/.test(v);
const digest=(v)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function recordFile(id, group, code){
  assert(key(code),'无效历史编号');
  return path.join(storeDir(id,group),code+'.json');
}
function writeRecord(id,group,data){
  const bytes=Buffer.from(JSON.stringify(data,null,2)+'\n');
  atomicWrite(recordFile(id,group,data.id),bytes,null);
}
function readRecord(id,group,code){
  const file=recordFile(id,group,code);
  assert(stat(file)?.isFile(),'没有找到记录，请刷新后重试',404);
  let item;
  try{item=JSON.parse(fs.readFileSync(file,'utf8'))}catch{}
  assert(item?.projectId===id&&item.id===code,'记录损坏或不属于当前工程',409);
  return item;
}
function recordList(id,group){
  const files=fs.readdirSync(storeDir(id,group)).filter(name=>/^[a-f0-9]{12}\.json$/.test(name));
  return files.map(name=>readRecord(id,group,name.slice(0,12))).sort((a,b)=>b.created-a.created);
}
// Only the in-project image/audio batch tools may link an output back to a
// source path. Match the formats supported by portal/editor/batch-transform.js.
function assetSource(id,row){
  if(typeof row.source!=='string'||row.source.length>2048||!row.source.isWellFormed())return '';
  const formats=row.tool==='batchImage'?/\.(?:png|jpe?g|webp)$/i:
    row.tool==='batchAudio'?/\.(?:wav|mp3|ogg|oga|opus|m4a|aac|flac|aiff?|weba)$/i:null;
  if(formats?.test(row.source)&&formats.test(row.path)){
    try{
      if(location(id,row.source,{kind:'file'}).stat?.isFile())return row.source;
    }catch{/* Unverified sources get a display name only. */}
  }
  const leaf=path.posix.basename(row.source.replaceAll('\\','/').split(/[?#]/)[0]);
  return leaf.replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,255);
}
// Asset history is supplementary. Record a complete batch only after its
// files have been committed, never undo a successful import for a log error.
function recordAssets(id,rows){
  const clean=(s,n=120)=>typeof s==='string'?s.replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,n):'';
  const tag=s=>typeof s==='string'&&/^[a-z0-9_.:-]{1,100}$/i.test(s)?s:'';
  try{
    assert(Array.isArray(rows)&&rows.length>0&&rows.length<=5000,'素材处理记录为空');
    const created=Date.now(),batch=shortId();
    const items=rows.map(row=>{
      const name=relative(row.path,'file');
      assert(digest(row.etag)&&Number.isSafeInteger(row.size)&&row.size>=0,'素材写入信息无效');
        const source=assetSource(id,row);
      return {
        id:shortId(),created,path:name,etag:row.etag,size:row.size,source:source||path.posix.basename(name),
        tool:clean(row.tool)||'文件上传',batchId:tag(row.batchId)||batch,
        mime:clean(row.mime),kind:clean(row.kind,40),assetId:tag(row.assetId),taskId:tag(row.taskId),
        checkpointId:tag(row.checkpointId),
      };
    });
    writeRecord(id,'asset-history',{id:batch,projectId:id,created,items});
    return {ok:true,items};
  }catch{
    return {ok:false,warning:'素材已写入，但未能保存处理记录'};
  }
}
function object(id,hash){
  assert(digest(hash),'检查点文件摘要无效',409);
  const file=path.join(storeDir(id,'objects'),hash);
  assert(stat(file)?.isFile(),'检查点内容缺失，未执行恢复',409);
  const buf=fs.readFileSync(file);
  assert(sha(buf)===hash,'检查点内容校验失败，未执行恢复',409);
  return buf;
}
function meta(data){
  const {entries,...info}=data;
  return info;
}
function persistBlob(id,bytes,etag=sha(bytes),folder=storeDir(id,'objects')){
  assert(digest(etag),'检查点摘要无效',409);
  const file=path.join(folder,etag);
  const existing=stat(file);
  if(!existing)atomicWrite(file,bytes,null);
  else assert(existing.isFile()&&existing.size===bytes.length&&sha(fs.readFileSync(file))===etag,
    '检查点存储校验失败，请备份并检查工作区',409);
  return etag;
}
function capture(id,{label,sessionId,turnId,kind}={}){
  const folder=storeDir(id,'objects');
  const {files,sourceHash}=scan(id,(item,bytes)=>persistBlob(id,bytes,item.etag,folder));
  const entries=files.map(({path,type,etag,binary,size})=>({path,type,etag,binary,size}));
  const data={id:shortId(),projectId:id,created:Date.now(),sourceHash,files:entries.filter(e=>e.type==='file').length,
    label:String(label||'手动检查点').trim().slice(0,160),kind:String(kind||'manual').slice(0,50),
    sessionId:sessionId?String(sessionId).slice(0,160):null,turnId:turnId?String(turnId).slice(0,160):null,entries};
  writeRecord(id,'checkpoints',data);
  return data;
}
function checkpoint(id,opts){return meta(capture(id,opts))}
function listCheckpoints(id){return recordList(id,'checkpoints').map(meta)}
function manifest(id,code){
  const data=readRecord(id,'checkpoints',code);
  assert(Array.isArray(data.entries)&&digest(data.sourceHash),'检查点数据不完整',409);
  const seen=new Set();
  for(const e of data.entries){
    assert(e&&['file','directory'].includes(e.type)&&digest(e.etag)&&!seen.has(e.path),'检查点结构无效',409);
    relative(e.path,e.type);seen.add(e.path);
  }
  return data;
}
function index(entries){return new Map(entries.map(e=>[e.path,e]))}
function textDiff(name,before,after,binary=false,budget=180000){
  const res={added:0,removed:0,diff:'',truncated:false,binary};
  if(binary)return {...res,diff:'二进制文件的内容发生了变化'};
  if((before?.length||0)>TEXT_LIMIT||(after?.length||0)>TEXT_LIMIT||budget<1)
    return {...res,truncated:true,diff:'内容过大，请在工程文件中查看'};
  const patch=structuredPatch(before?'a/'+name:'/dev/null',after?'b/'+name:'/dev/null',
    before?.toString('utf8')||'',after?.toString('utf8')||'','','',{context:3,timeout:180,maxEditLength:10000});
  if(!patch)return {...res,truncated:true,diff:'差异过大，请在工程文件中查看'};
  for(const hunk of patch.hunks)for(const line of hunk.lines){
    if(line[0]==='+')res.added++;
    else if(line[0]==='-')res.removed++;
  }
  const text=formatPatch(patch).replace(/^=+\r?\n/,'');
  res.diff=text.slice(0,budget);res.truncated=text.length>budget;
  return res;
}
function diff(id,fromId,toId=null){
  const from=manifest(id,fromId);
  const to=toId?manifest(id,toId):scan(id);
  const old=index(from.entries.filter(e=>e.type==='file'));
  const latest=index((toId?to.entries:to.files).filter(e=>e.type==='file'));
  const names=[...new Set([...old.keys(),...latest.keys()])].sort();
  const changes=[];
  let added=0,removed=0,budget=850000;
  for(const name of names){
    const before=old.get(name),after=latest.get(name);
    if(before?.etag===after?.etag)continue;
    const binary=!!(before?.binary||after?.binary);
    const info=textDiff(name,
      before&&!binary?object(id,before.etag):null,
      after&&!binary?(toId?object(id,after.etag):getBytes(id,name).data):null,binary,Math.min(budget,180000));
    budget-=info.diff.length;
    const status=before?(after?'modified':'deleted'):'added';
    changes.push({path:name,status,beforeHash:before?.etag||null,afterHash:after?.etag||null,...info});
    added+=info.added;removed+=info.removed;
  }
  return {fromId,toId,sourceHash:to.sourceHash,changes,added,removed};
}
function belongs(name,prefixes){
  return !prefixes||prefixes.some(prefix=>name===prefix||name.startsWith(prefix+'/'));
}
function validateSelection(paths){
  if(paths===undefined)return;
  assert(Array.isArray(paths)&&paths.length>0&&paths.length<=5000,'请选择恢复范围');
  paths.forEach(p=>relative(p));
}
function safeRemove(id,entry){
  const {file,stat:s}=location(id,entry.path,{kind:'file'});
  assert(s&&sha(fs.readFileSync(file))===entry.etag,'文件已变更，请重新核对后恢复',409);
  fs.unlinkSync(file);
}
// Apply only managed paths. The inverse journal rolls back partial edits without
// recursively removing directories or replacing unrelated, externally changed files.
function applySelection(id, now, wanted, selection){
  validateSelection(selection);
  const current=index(now.entries.filter(e=>belongs(e.path,selection)));
  const target=index(wanted.entries.filter(e=>belongs(e.path,selection)));
  const erase=[],removeDirs=[],makeDirs=[],write=[];
  for(const [name,old] of current){
    if(old.type!==target.get(name)?.type)(old.type==='file'?erase:removeDirs).push(old);
  }
  for(const [name,entry] of target){
    const old=current.get(name);
    if(entry.type==='directory'){
      if(old?.type!=='directory')makeDirs.push(entry);
    }else if(old?.type!=='file'||old.etag!==entry.etag){
      object(id,entry.etag); // Reject a damaged store before touching the worktree.
      write.push(entry);
    }
  }
  // If the caller selected one file inside a missing subtree, journal the
  // implicit parent directories as well so a failed write leaves no residue.
  if(selection){
    const known=new Set(now.entries.filter(e=>e.type==='directory').map(e=>e.path));
    for(const e of makeDirs)known.add(e.path);
    for(const entry of target.values()){
      let parent=path.posix.dirname(entry.path);
      while(parent!=='.'&&!known.has(parent)){
        makeDirs.push({path:parent,type:'directory'});
        known.add(parent);
        parent=path.posix.dirname(parent);
      }
    }
  }
  const done=[],undo=[];
  try{
    for(const entry of erase){
      safeRemove(id,entry);done.push(entry.path);
      undo.push(()=>atomicWrite(location(id,entry.path,{createParents:true}).file,object(id,entry.etag),null));
    }
    for(const entry of removeDirs.sort((a,b)=>b.path.length-a.path.length)){
      const {file,stat:s}=location(id,entry.path,{kind:'directory'});
      if(!s)continue;
      assert(fs.readdirSync(file).length===0,'目录包含未纳入检查点的文件，保留原目录',409);
      fs.rmdirSync(file);
      undo.push(()=>fs.mkdirSync(location(id,entry.path,{createParents:true}).file));
      done.push(entry.path);
    }
    for(const entry of makeDirs.sort((a,b)=>a.path.length-b.path.length)){
      const {file,stat:s}=location(id,entry.path,{kind:'directory',createParents:true});
      if(s)continue;
      fs.mkdirSync(file);
      undo.push(()=>fs.rmdirSync(location(id,entry.path,{kind:'directory'}).file));
      done.push(entry.path);
    }
    for(const entry of write){
      const {file}=location(id,entry.path,{kind:'file',createParents:true});
      const old=current.get(entry.path);
      atomicWrite(file,object(id,entry.etag),old?.type==='file'?old.etag:null);
      undo.push(()=>old?.type==='file'?
        atomicWrite(location(id,old.path).file,object(id,old.etag),entry.etag):safeRemove(id,entry));
      done.push(entry.path);
    }
    const after=scan(id);
    if(!selection)assert(after.sourceHash===wanted.sourceHash,'恢复后摘要不一致，请重新核对',409);
    return {sourceHash:after.sourceHash,restored:[...new Set(done)]};
  }catch(err){
    let incomplete=false;
    for(const inverse of undo.reverse()){try{inverse()}catch{incomplete=true}}
    if(incomplete)throw new AppError('恢复被中断。请从自动检查点 '+now.id+' 继续恢复。',409);
    if(err instanceof AppError)throw err;
    throw new AppError('恢复未完成，已撤回更改。请检查文件占用和写入权限。',409);
  }
}
function restore(id,code,{expectedHash,paths,label}={}){
  validateSelection(paths);
  const target=manifest(id,code);
  if(expectedHash!==undefined){
    assert(digest(expectedHash)&&scan(id).sourceHash===expectedHash,'源码已变更，请刷新差异后重试',409);
  }
  if(paths){
    const names=new Set([...target.entries,...scan(id).files].map(e=>e.path));
    for(const p of paths)assert(names.has(p),'所选路径在两个版本中都不存在',404);
  }
  const current=capture(id,{label:label||'恢复前 · '+target.label,kind:'restore'});
  if(expectedHash!==undefined) assert(current.sourceHash===expectedHash,'源码已变更，请重试',409);
  const result=applySelection(id,current,target,paths);
  return {id:code,undoId:current.id,...result};
}
module.exports={checkpoint,listCheckpoints,diff,restore,textDiff,readRecord,recordFile,recordList,writeRecord,manifest,
  capture,applySelection,belongs,digest,persistBlob,recordAssets};
