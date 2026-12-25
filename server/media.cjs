'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {pipeline}=require('node:stream');
const {zipSync}=require('fflate');
const {assert,AppError,dirOf}=require('./project.cjs');
const io=require('./workfiles-io.cjs');
const history=require('./workfiles-history.cjs');
const store=require('./media-store.cjs');
const generated=require('./media-generate.cjs');
const DEFAULT_DIR='assets/resources/playcraft';
function projectPath(rel,kind='file'){
  io.relative(rel,kind);
  assert(/^(?:assets|resources|src)(?:\/|$)/.test(rel)&&!rel.split('/').some(x=>x.startsWith('.')),'请在工程的 assets、resources 或 src 目录下操作');
  if(kind==='file')store.describe(path.posix.basename(rel));
  return rel;
}
function projectFile(id,rel){
  const location=io.location(id,projectPath(rel),{kind:'file'});
  assert(location.stat,'工程文件不存在',404);
  assert(location.stat.size<=store.MAX_FILE,'单个素材最大 200 MB',413);
  return io.getBytes(id,rel);
}
function projectList(id){
  return {files:io.scan(id).files.filter(f=>{
    if(f.type!=='file'||f.path.endsWith('.meta'))return false;
    try{projectPath(f.path);return true}catch{return false}
  })};
}
function contribute(id,input){
  assert(Array.isArray(input.paths)&&input.paths.length>0&&input.paths.length<=500,'请先选择 1–500 个工程素材');
  const db=store.load(), items=[];let total=0;
  for(const rel of new Set(input.paths)){
    const {entry,data}=projectFile(id,rel);
    total+=entry.size;
    assert(total<=store.MAX_TOTAL,'单次贡献请控制在 128 MB 以内',413);
    items.push(store.ingest(db,{path:input.path,name:entry.name,tags:input.tags,duplicate:input.duplicate},data,'project'));
  }
  store.save(db);
  return {results:items};
}
// A sprite atlas or an uploaded directory can include paths in a manifest.
// Keep the names inside such a group intact and move the whole group together
// when the destination already contains different data.
function importLayout(db,files,selected,dest,input){
  const source=input.sourceFolder===undefined?null:store.destination(db,store.directory(input.sourceFolder,false));
  if(source){
    const members=new Set(db.items.filter(x=>x.path===source||x.path.startsWith(source+'/')).map(x=>x.id));
    assert(members.size===selected.length&&selected.every(item=>members.has(item.id)),'所选目录的内容已发生变化，请刷新后重试',409);
  }
  const task=selected[0].generation?.taskId;
  const grouped=source||selected.length>1&&(input.preservePath||task&&selected.every(x=>x.generation?.taskId===task));
  const nested=item=>source?item.path.slice(source.length+1):input.preservePath?item.path:'';
  if(!grouped||input.target)return {base:item=>store.join(dest,nested(item))};
  const keys=selected.map(item=>store.normalize(store.join(nested(item),item.name)));
  assert(new Set(keys).size===selected.length,'组内同名文件会破坏相对引用，请保留目录结构或分别导入',409);
  function conflicts(root){
    for(const item of selected){
      const rel=store.join(root,nested(item),item.name);
      const existing=files.get(store.normalize(rel));
      if(existing&&(existing.type!=='file'||existing.etag!==item.hash||existing.path!==rel))return true;
      for(let dir=path.posix.dirname(rel);dir!==dest&&dir!=='.';dir=path.posix.dirname(dir)){
        const existing=files.get(store.normalize(dir));
        if(existing&&(existing.type!=='directory'||existing.path!==dir))return true;
      }
    }
    return false;
  }
  let root=source?store.join(dest,path.posix.basename(source)):dest;
  if(conflicts(root)){
    const label=source?path.posix.basename(source):'素材组合';
    root=store.join(dest,store.unique(label,name=>conflicts(store.join(dest,name)),true));
  }
  return {base:item=>store.join(root,nested(item)),bundleRoot:root===dest?undefined:root,grouped:true};
}
function importAssets(ctx,input) {
  const id=ctx.project.id;
  assert(!ctx.busy(),'当前工程正在处理其他任务，请稍后再导入素材',409);
  const db=store.load();
  const selected=store.selection(db,input.ids);
  const dest=projectPath(input.dir||DEFAULT_DIR,'directory');
  const target=input.target?projectPath(input.target):null;
  assert(!target||selected.length===1,'替换时请选择一个素材');
  let references;
  if(input.asContext){
    assert(!input.contextIds||Array.isArray(input.contextIds),'请选择需要引用的工程文件');
    references=new Set(input.contextIds||selected.map(item=>item.id));
    assert(references.size&&references.size<=24&&[...references].every(id=>selected.some(item=>item.id===id)),'每条消息最多可引用 24 个已选工程文件');
  }
  assert(selected.every(item=>item.size<=io.UPLOAD_LIMIT),'单个素材导入工程不能超过 16 MB，建议先压缩或分割',413);
  assert(selected.reduce((n,x)=>n+x.size,0)<=store.MAX_TOTAL,'单次导入不能超过 128 MB',413);
  assert(selected.every(item=>!store.isScript(item.name)),'脚本仅可在素材库中预览或下载。请从工程编辑器检查和编辑代码',415);
  if(target){
    assert(input.confirmed===true,'替换前需明确确认',428);
    assert(path.posix.extname(target).slice(1).toLowerCase()===selected[0].ext,'替换时请使用相同后缀的文件',415);
    assert(projectFile(id,target).entry.etag===input.etag,'目标文件已发生变化，请重新选择',409);
  }
  const metadata=selected.some(x=>x.ext==='meta')?require('./media-meta.cjs').inspect():null;
  assert(!metadata||!target&&!!input.sourceFolder&&dest.startsWith('assets/'),'含 Cocos 元数据的资源请使用“整组导入”，目标需在 assets 下',415);
  const files=new Map(io.scan(id,metadata?.visit).files.map(f=>[store.normalize(f.path),f]));
  const layout=importLayout(db,files,selected,dest,input);
  const plan=[];
  for(const item of selected){
    const base=layout.base(item);
    let rel=target||store.join(base,item.name);
    let existing=files.get(store.normalize(rel));
    const reuse=!target&&existing?.etag===item.hash&&existing.path===rel&&existing.type==='file';
    assert(!layout.grouped||!existing||reuse,'素材组合内存在重名文件，请重命名后再导入',409);
    if(!reuse&&!target&&existing)rel=store.join(base,store.unique(item.name,n=>files.has(store.normalize(store.join(base,n)))));
    projectPath(rel);
    assert(!references?.has(item.id)||rel.length<=230,'附件路径过长，请缩短目录或素材名称');
    for(const segment of rel.split('/').slice(0,-1).map((_,i)=>rel.split('/').slice(0,i+1).join('/'))){
      const check=files.get(store.normalize(segment));
      assert(!check||check.type==='directory'&&check.path===segment,'路径中存在同名文件或大小写不匹配的目录',409);
      if(!check)files.set(store.normalize(segment),{path:segment,type:'directory'});
    }
    files.set(store.normalize(rel),{path:rel,etag:item.hash,type:'file'});
    plan.push({item,rel,data:reuse?null:store.bytes(item),reuse});
  }
  metadata?.validate(plan);
  const checkpoint=plan.some(x=>!x.reuse)?history.checkpoint(id,{kind:'assets',label:(target?'替换素材 · ':'导入素材 · ')+selected[0].name+(selected.length>1?' 等 '+selected.length+' 项':'')}):null;
  const written=[];
  try{
    const results=plan.map(({item,rel,data,reuse})=>{
      if(!reuse){io.saveBytes(id,rel,data,target?input.etag:null);written.push(rel)}
      item.referenceCount++;
      return {id:item.id,path:rel,name:path.posix.basename(rel),size:item.size,mime:item.mime,etag:item.hash,reused:reuse};
    });
    store.save(db);
    const rows=results.flatMap((entry,i)=>{
      if(entry.reused)return [];
      const source=plan[i].item,taskId=source.generation?.taskId;
      return [{...entry,source:source.name,tool:target?'素材库替换':'素材库导入',batchId:checkpoint?.id,
        checkpointId:checkpoint?.id,assetId:entry.id,kind:source.generation?.kind||source.type,taskId}];
    });
    const record=rows.length?history.recordAssets(id,rows):null;
    return {files:results,checkpoint,warning:record?.warning,bundleRoot:layout.bundleRoot};
  }catch(e){
    if(written.length){
      try{history.restore(id,checkpoint.id,{paths:written,label:'恢复未成功的素材导入'})}
      catch{throw new AppError('导入未完成，请在工程历史恢复检查点 '+checkpoint.id,409)}
    }
    throw e;
  }
}
function disposition(name,download) {
  return (download?'attachment':'inline')+"; filename*=UTF-8''"+encodeURIComponent(name).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
}
function preview(ctx,item,data) {
  const {req,res,url,send}=ctx;
  const headers={'Content-Disposition':disposition(item.name,url.searchParams.get('download')==='1'),
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox", 'Accept-Ranges':'bytes',
    'Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'};
  const mime=item.mime==='text/plain'?'text/plain; charset=utf-8':item.mime;
  const range=req.headers.range,size=data?.length??item.size;
  let start=0,end=size-1;
  if(range){
    const match=/^bytes=(\d*)-(\d*)$/.exec(range);
    start=match?.[1]?Number(match[1]):Math.max(0,size-Number(match?.[2]));
    end=match?.[1]&&match?.[2]?Math.min(size-1,Number(match[2])):size-1;
    if(!match||start>end||start>=size)return send(mime,Buffer.alloc(0),416,{...headers,'Content-Range':'bytes */'+size});
    headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
  }
  const status=range?206:200;
  headers['Content-Length']=end-start+1;
  if(!data&&res&&size>store.CHUNK){
    const file=store.sourceFile(item,true);
    const stream=fs.createReadStream(file,{start,end,flags:fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)});
    res.writeHead(status,{'Content-Type':mime,'Cache-Control':'no-store','Referrer-Policy':'no-referrer',...headers});
    pipeline(stream,res,error=>{if(error&&!res.destroyed)res.destroy()});
    return;
  }
  return send(mime,(data??store.bytes(item)).subarray(start,end+1),status,headers);
}
function archive(ctx,ids) {
  const selected=store.selection(store.load(),ids);
  assert(selected.reduce((n,x)=>n+x.size,0)<=store.MAX_TOTAL,'单次下载请控制在 128 MB 以内',413);
  const entries=Object.create(null);
  for(const item of selected)entries[store.join(item.path,item.name)]=store.bytes(item);
  return ctx.download('playcraft-assets.zip',Buffer.from(zipSync(entries,{level:0})));
}
async function handle(ctx) {
  const {op,req,project,dir,url,body,json}=ctx;
  const id=project.id;
  assert(dir===dirOf(id),'素材请求与当前工程不匹配',409);
  const q=url.searchParams;
  if(req.method==='GET'){
    switch(op){
      case '':case 'list':return json({...store.catalog(store.load(),q),...generated.options(),defaultDir:DEFAULT_DIR});
      case 'file':{
        const item=store.getItem(store.load(),q.get('id'));
        return preview(ctx,item);
      }
      case 'zip':return archive(ctx,q.getAll('id'));
      case 'project-list':return json(projectList(id));
      case 'project-file':{
        const {entry,data}=projectFile(id,q.get('path'));
        const meta={...entry,...store.describe(entry.name)};
        return q.has('info')?json(meta):preview(ctx,meta,data);
      }
      case 'tasks':return json(generated.list(id));
      case 'design':{
        const task=store.load().tasks.find(t=>t.projectId===id&&t.id===q.get('id'));
        return json(require('./media-score.cjs').restoreDesign(task));
      }
    }
  }
  if(req.method==='POST'){
    const limit=op==='chunk'?3:op==='upload'?23:op==='local'||op==='bundle'?48:1;
    const input=await body(limit*store.MB);
    switch(op){
      case 'chunk':return json(store.chunk(input));
      case 'upload':return json(store.upload(store.load(),input));
      case 'folders':return json(store.createFolders(store.load(),input));
      case 'move-folder':return json(store.moveFolder(store.load(),input.from,input.to));
      case 'edit':return json(store.edit(store.load(),input));
      case 'remove':return json(store.remove(store.load(),input));
      case 'contribute':return json(contribute(id,input));
      case 'import':case 'replace':{
        assert(op==='import'?!input.target:!!input.target,'请检查素材导入目标');
        return json(importAssets(ctx,input));
      }
      case 'local':return json(generated.local(id,input));
      case 'bundle':return json(require('./media-bundle.cjs').saveBundle(input));
      case 'generate':return json(await generated.generate(id,input));
      case 'cancel':return json(generated.cancel(id,input.id));
    }
  }
  throw new AppError('素材操作不存在',404);
}
module.exports={handle,importAssets,projectFile,contribute,preview};
