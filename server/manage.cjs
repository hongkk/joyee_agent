'use strict';
const fs=require('node:fs'),path=require('node:path');
const {cache,home,sha,AppError,assert,readJSON,findCLI}=require('./project.cjs');
const {engineKey}=require('./engine.cjs');
const {active}=require('./jobs.cjs');

function unlinked(target,wantFolder){
  const stat=fs.lstatSync(target);
  assert(!stat.isSymbolicLink()&&(wantFolder?stat.isDirectory():stat.isFile()&&stat.nlink===1),
    '缓存包含不支持的链接或特殊文件，已保留。',409);
  return stat;
}
function cacheDetails(ctx){
  const cc=findCLI();
  const projectJobs=ctx.data.jobs.filter(j=>j.projectId===ctx.project.id);
  const shared=new Set(ctx.data.jobs.filter(j=>j.projectId!==ctx.project.id).map(j=>j.sourceHash));
  const hashes=new Set(projectJobs.map(j=>j.sourceHash).filter(h=>/^[a-f0-9]{64}$/.test(h)&&!shared.has(h)));
  const items=[],files=[],entries=[];
  let size=0,ignored=0;
  const base=fs.realpathSync.native(home);
  unlinked(cache,true);
  const target=fs.realpathSync.native(cache);
  assert(target===path.join(base,'.cache'),'缓存目录无法验证。',409);
  const owners=new Map();
  for(const name of fs.readdirSync(target)){
    if(!/^[a-f0-9]{64}\.json$/i.test(name))continue;
    try{
      const index=path.join(target,name);
      if(unlinked(index,false).size>8192)continue;
      const dir=readJSON(index)?.dir;
      if(typeof dir==='string'){
        const key=dir.toLowerCase();
        owners.set(key,(owners.get(key)||0)+1);
      }
    }catch{}
  }
  if(cc)for(const hash of hashes){
    const key=engineKey(hash,cc);
    const manifest=path.join(target,key+'.json');
    if(!fs.existsSync(manifest))continue;
    try{
      assert(unlinked(manifest,false).size<=8192,'缓存索引过大',409);
      const meta=readJSON(manifest);
      assert(meta.sourceHash===hash&&/^engine-[a-z0-9_-]{6}$/i.test(meta.dir)&&/^[0-9a-f]{64}$/.test(meta.webHash),'缓存索引不匹配',409);
      assert(owners.get(meta.dir.toLowerCase())===1,'缓存存在多个引用，已保留',409);
      const folder=path.resolve(target,meta.dir);
      assert(path.dirname(folder)===target&&fs.realpathSync.native(folder)===folder,'无法确认目录位置',409);
      const stats=unlinked(folder,true);
      const bytes=[];
      function walk(dir,depth){
        assert(depth<50&&bytes.length<200000,'缓存层级过深或项目过大。',409);
        for(const f of fs.readdirSync(dir,{withFileTypes:true})){
          const part=path.join(dir,f.name);
          assert(!f.isSymbolicLink()&&part.startsWith(folder+path.sep),'保留带有链接的缓存',409);
          if(f.isDirectory()){walk(part,depth+1)}
          else{const s=unlinked(part,false);bytes.push([path.relative(folder,part),s.size,s.mtimeMs])}
        }
      }
      walk(folder,0);
      const total=bytes.reduce((n,r)=>n+r[1],0);
      entries.push([key,meta.dir,meta.webHash,stats.ino,sha(JSON.stringify(bytes))]);
      items.push({key,sourceHash:hash,jobId:projectJobs.find(j=>j.sourceHash===hash)?.id,size:total,count:bytes.length});
      files.push({folder,manifest});size+=total;
    }catch{ignored++}
  }
  const summary={items,size,ignored,stamp:sha(JSON.stringify([ctx.project.id,entries]))};
  return {summary,files,target};
}
function idle(ctx){
  assert(!ctx.busy()&&!ctx.data.jobs.some(active),'有任务仍在运行，请等待完成。',409);
}
async function handle(ctx){
  const {req,op,project,json}=ctx;
  if(req.method==='GET'&&op==='cache')return json(cacheDetails(ctx).summary);
  if(req.method==='POST'&&op==='clear'){
    const args=await ctx.body();
    idle(ctx);
    const {summary,files,target}=cacheDetails(ctx);
    assert(args.confirm===true&&args.stamp===summary.stamp,'缓存状态发生变化，请重新查看后确认。',409);
    assert(files.length,'当前没有可清理的本工程独立构建缓存。',409);
    for(const {folder,manifest} of files){
      // Both paths come only from the local, freshly checked manifests. No
      // frontend filename or absolute path participates in removal.
      assert(path.dirname(folder)===target&&path.dirname(manifest)===target&&
        fs.realpathSync.native(folder)===folder&&fs.realpathSync.native(manifest)===manifest,'缓存位置已变化。',409);
      unlinked(folder,true);unlinked(manifest,false);
      fs.rmSync(folder,{recursive:true,force:false,maxRetries:2});
      fs.unlinkSync(manifest);
    }
    return json({cleared:files.length,bytes:summary.size});
  }
  if(req.method==='POST'&&op==='archive'){
    const args=await ctx.body();
    assert(typeof args.archived==='boolean'&&args.expected===(project.archivedAt||0),'项目归档状态已变化，请刷新后重试。',409);
    assert(!ctx.busy(),'工程正在执行，请等待完成后再归档。',409);
    const old=project.archivedAt;
    if(args.archived)project.archivedAt=Date.now();
    else delete project.archivedAt;
    try{ctx.queue.save()}catch(e){if(old)project.archivedAt=old;else delete project.archivedAt;throw e}
    return json({id:project.id,archivedAt:project.archivedAt||null});
  }
  throw new AppError('没有这个项目管理操作',404);
}
module.exports={handle};
