'use strict';
const fs = require('node:fs');
const { AppError,assert } = require('./project.cjs');
const { scan,readProjectFile,saveBytes,getBytes,location,relative,encodeText,checkRevision,UPLOAD_LIMIT,TEXT_LIMIT } = require('./workfiles-io.cjs');
const {checkpoint,listCheckpoints,diff,restore,capture,readRecord,writeRecord,recordFile,recordList,
  applySelection,digest,belongs,recordAssets} = require('./workfiles-history.cjs');

function revision(args) {
  const hash=Object.hasOwn(args,'etag')?args.etag:args.expectedRevision;
  checkRevision(hash);
  return hash;
}
function current(entries,rel,expected) {
  relative(rel);
  const item=entries.find(e=>e.path===rel);
  assert(item, '文件或目录已不存在',404);
  assert(item.etag===expected,'文件已在别处变更，请刷新后重试',409);
  return item;
}
function noExecutable(rel) {
  assert(!/\.(?:com|bat|cmd|exe|lnk|dll|scr|pif|vbs|ps1|reg|url|msi|hta|msix|appx)$/i.test(rel),
    '请仅上传工程素材和源码，不能写入可执行程序或快捷方式',415);
}
function decoded(text) {
  assert(typeof text==='string'&&text.length%4===0&&!/[^a-zA-Z0-9+/=]/.test(text),'上传内容必须是 Base64');
  const data=Buffer.from(text,'base64');
  assert(data.toString('base64')===text,'上传的 Base64 数据不完整');
  assert(data.length<=UPLOAD_LIMIT,'单个文件最大为 16 MB',413);
  return data;
}
function save(id,args,binary){
  const name=relative(args.path,'file');
  noExecutable(name);
  const etag=revision(args);
  const bytes=binary?decoded(args.base64):encodeText(args.content);
  let undoId=null;
  if(etag!==null) {
    const prior=getBytes(id,name).entry;
    assert(prior.etag===etag,'文件已在别处变更，请刷新后重试',409);
    assert(binary||!prior.binary,'二进制文件不能按文本覆盖',415);
    undoId=checkpoint(id,{label:'保存前 · '+name,kind:'save'}).id;
  }
  const entry=saveBytes(id,name,bytes,etag);
  const recorded=binary?recordAssets(id,[{
    path:name,etag:entry.etag,size:entry.size,mime:entry.mime,source:args.source,tool:args.tool,
    batchId:args.batchId,checkpointId:undoId,
  }]):null;
  return {...entry,revision:entry.etag,undoId,...(recorded?.warning?{warning:recorded.warning}:{})};
}
function createDirectory(id,name){
  const loc=location(id,name,{kind:'directory',createParents:true});
  assert(!loc.stat,'同名文件或目录已存在',409);
  fs.mkdirSync(loc.file);
  return scan(id).files.find(e=>e.path===name);
}
function paired(entries,rel){
  const sibling=rel+'.meta';
  const hasMeta=rel.startsWith('assets/')&&!rel.endsWith('.meta')&&
    entries.some(e=>e.path===sibling&&e.type==='file');
  return hasMeta?[rel,sibling]:[rel];
}
// A move must not implicitly take configuration, excluded files or links along.
function checkContents(id,element,entries) {
  if(element.type!=='directory')return;
  const names=new Set(entries.map(e=>e.path));
  function visit(rel) {
    const file=location(id,rel,{kind:'directory'}).file;
    for(const ent of fs.readdirSync(file,{withFileTypes:true})) {
      const child=rel+'/'+ent.name;
      assert(names.has(child)&&!ent.isSymbolicLink(),'该目录包含隐藏配置或未追踪内容，无法整体移动或删除',409);
      if(ent.isDirectory())visit(child);
    }
  }
  visit(element.path);
}
function move(id,args){
  const {path:from,to}=args;
  const expected=revision(args);
  const inventory=scan(id).files;
  const item=current(inventory,from,expected);
  relative(to,item.type);noExecutable(to);
  assert(!to.toLowerCase().startsWith(from.toLowerCase()+'/'),'不能将目录移入它自己');
  checkContents(id,item,inventory);
  const group=paired(inventory,from);
  for (const entry of inventory) {
    if(belongs(entry.path,group))relative(to+entry.path.slice(from.length),entry.type);
  }
  const steps=group.map(rel=>{
    const src=location(id,rel),dest=location(id,to+rel.slice(from.length));
    assert(!dest.stat,'目标位置已存在同名内容，未覆盖',409);
    return {from:src.file,to:dest.file};
  });
  const before=capture(id,{kind:'move',label:'移动前 · '+from});
  current(before.entries,from,expected);
  const done=[];
  try{
    for(const step of steps){
      fs.renameSync(step.from,step.to);
      done.push(step);
    }
  }catch(err){
    for(const step of done.reverse()) if(!fs.existsSync(step.from)) fs.renameSync(step.to,step.from);
    throw err;
  }
  return {...scan(id).files.find(e=>e.path===to),undoId:before.id,previousPath:from};
}
function trash(id,args){
  const rel=args.path,expected=revision(args);
  const first=scan(id);
  checkContents(id,current(first.files,rel,expected),first.files);
  const now=capture(id,{kind:'delete',label:'移入回收站 · '+rel});
  const entry=current(now.entries,rel,expected);
  const paths=paired(now.entries,rel);
  const data={id:now.id,projectId:id,path:rel,paths,type:entry.type,size:entry.size,
    created:now.created,undoId:now.id};
  writeRecord(id,'trash',data);
  try{applySelection(id,now,{entries:[]},paths)}
  catch(err){fs.unlinkSync(recordFile(id,'trash',data.id));throw err}
  return data;
}
function recover(id,code){
  const record=readRecord(id,'trash',code);
  const entries=scan(id).files;
  assert(Array.isArray(record.paths)&&record.paths.length&&record.paths[0]===record.path,'回收站记录不可用',409);
  for(const rel of record.paths){
    relative(rel);
    assert(!entries.some(e=>e.path.toLowerCase()===rel.toLowerCase()),'原位置已被占用，请先更名或移走同名文件',409);
  }
  const restored=restore(id,record.id,{label:'还原前 · '+record.path,paths:record.paths});
  fs.unlinkSync(recordFile(id,'trash',code));
  return {...scan(id).files.find(e=>e.path===record.path),undoId:restored.undoId};
}
function search(id,params) {
  const q=(params.get('q')||'').trim();
  assert(q&&q.length<=256,'请输入 1 至 256 个字符的搜索内容');
  const limit=Math.min(Math.max(parseInt(params.get('limit'),10)||250,1),1000);
  const start=Math.max(0,parseInt(params.get('cursor'),10)||0);
  const matchCase=params.get('case')==='1',pathOnly=params.get('mode')==='path';
  const needle=matchCase?q:q.toLowerCase();
  const matches=[];
  let count=0,truncated=false;
  function add(name,line,column,text){
    if(count++<start)return;
    if(matches.length>=limit){truncated=true;return}
    matches.push({path:name,line,column,text});
  }
  scan(id,(item,bytes)=>{
    if(truncated)return;
    if(pathOnly){
      const index=(matchCase?item.path:item.path.toLowerCase()).indexOf(needle);
      if(index>=0)add(item.path,1,index+1,item.path);
    }else if(!item.binary&&bytes.length<=TEXT_LIMIT){
      const lines=bytes.toString('utf8').split(/\r?\n/);
      for(let i=0;i<lines.length&&!truncated;i++){
        const line=lines[i], value=matchCase?line:line.toLowerCase();
        let index=0;
        while(!truncated&&(index=value.indexOf(needle,index))!==-1){
          const begin=Math.max(0,index-100);
          const excerpt=(begin?'…':'')+line.slice(begin,index+needle.length+160)+
            (index+needle.length+160<line.length?'…':'');
          add(item.path,i+1,index+1,excerpt);
          index+=needle.length;
        }
      }
    }
  });
  return {matches,truncated,nextCursor:truncated?String(start+matches.length):null};
}

function bytesResponse(ctx,id,name,attachment) {
  const {entry,data}=getBytes(id,name);
  const etag='"'+entry.etag+'"';
  const headers={
    'ETag':etag,
    'Cache-Control':'private, no-cache',
    'X-Content-Type-Options':'nosniff',
    'Cross-Origin-Resource-Policy':'same-origin',
    'Content-Security-Policy':"sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'",
    'Accept-Ranges':'bytes'
  };
  const inline=/^(?:image|video|audio|font|model)\//.test(entry.mime);
  const mime=attachment?'application/octet-stream':(inline?entry.mime:entry.binary?'application/octet-stream':'text/plain; charset=utf-8');
  if(attachment) {
    const filename=encodeURIComponent(entry.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
    headers['Content-Disposition']='attachment; filename="file"; filename*=UTF-8\'\''+filename;
  }
  const req=ctx.req.headers||{};
  if(req['if-none-match']===etag)return ctx.send(mime,Buffer.alloc(0),304,headers);
  if(req.range&&(!req['if-range']||req['if-range']===etag)){
    const match=/^bytes=(\d*)-(\d*)$/.exec(req.range);
    const start=match?.[1]?Number(match[1]):Math.max(0,data.length-Number(match?.[2]||0));
    const end=Math.min(data.length-1,match?.[2]&&match[1]?Number(match[2]):data.length-1);
    if(start>end||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)){
      headers['Content-Range']='bytes */'+data.length;
      return ctx.send(mime,Buffer.alloc(0),416,headers);
    }
    headers['Content-Range']='bytes '+start+'-'+end+'/'+data.length;
    headers['Content-Length']=String(end-start+1);
    return ctx.send(mime,data.subarray(start,end+1),206,headers);
  }
  headers['Content-Length']=String(data.length);
  return ctx.send(mime,data,200,headers);
}

async function handleFiles(ctx){
  const {op,project:{id},req,url,json}=ctx;
  const params=url.searchParams;
  if(req.method==='GET'){
    const p=params.get('path');
    switch(op){
      case 'tree': return json(scan(id));
      case 'file': {
        const info=readProjectFile(id,p);
        ctx.res?.setHeader?.('ETag','"'+info.etag+'"');
        return json(info);
      }
      case 'raw': case 'download': return bytesResponse(ctx,id,p,op==='download');
      case 'search': return json(search(id,params));
      case 'trash': return json({items:recordList(id,'trash')});
      case 'asset-history': return json({items:recordList(id,'asset-history').flatMap(row=>row.items)});
      case 'checkpoints': return json({items:listCheckpoints(id)});
      case 'diff': return json(diff(id,params.get('fromId'),params.get('toId')||null));
    }
  } else if(req.method==='POST'){
    const args=await ctx.body(op==='upload'?24*1024*1024:op==='write'?13*1024*1024:512*1024);
    assert(args&&typeof args==='object'&&!Array.isArray(args),'请求参数格式错误');
    assert(!ctx.busy(),'项目正在执行任务，请稍后重试',409);
    switch(op){
      case 'write': case 'upload': return json(save(id,args,op==='upload'));
      case 'mkdir': return json(createDirectory(id,args.path));
      case 'move': return json(move(id,args));
      case 'delete': return json(trash(id,args));
      case 'recover': return json(recover(id,args.id));
      case 'checkpoint': return json(checkpoint(id,{label:args.label}));
      case 'save': {
        if(Object.hasOwn(args,'expectedHash')){
          assert(digest(args.expectedHash)&&scan(id).sourceHash===args.expectedHash,
            '工程已发生变化，请先刷新后再保存',409);
        }
        const item=checkpoint(id,{label:args.label||'保存工作区',kind:'workspace.save'});
        return json({...item,status:'saved',savedAt:item.created});
      }
      case 'restore':
        assert(digest(args.expectedHash),'请先刷新差异并提供当前工程版本',428);
        return json(restore(id,args.id,{expectedHash:args.expectedHash,paths:args.paths}));
    }
  } else throw new AppError('不支持该请求方式',405);
  throw new AppError('没有该文件操作',404);
}
module.exports={handleFiles};
