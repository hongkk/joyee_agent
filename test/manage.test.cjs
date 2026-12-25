'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),test=require('node:test');
const parent=path.resolve(__dirname,'../.local/management');
fs.mkdirSync(parent,{recursive:true});
const home=fs.mkdtempSync(path.join(parent,'scope-'));
process.env.PLAYCRAFT_HOME=home;
// This test never invokes the compiler. A fixture path keeps cache IDs
// deterministic even when Cocos is not installed on the test computer.
process.env.COCOS_CLI_JS=__filename;
const p=require('../server/project.cjs'),manage=require('../server/manage.cjs');
const {getResources}=require('../server/system-resources.cjs');
const {claimWorkspace}=require('../server/instance.cjs');
const {engineKey}=require('../server/engine.cjs');
const {buildEnv}=require('../server/build-env.cjs');
p.initialize();
const conflict=e=>e.status===409;
function fixture(){
  const project={id:p.shortId(),name:'操作验证'},data={jobs:[],projects:[]},queue={save:()=>{}};
  const source=p.dirOf(project.id);fs.mkdirSync(source);data.projects.push(project);
  const file=path.join(source,'keep.txt');fs.writeFileSync(file,'preserve');
  const call=(op,body,busy=false)=>manage.handle({project,data,op,queue,busy:()=>busy,req:{method:body?'POST':'GET'},body:async()=>body,json:x=>x});
  const item=(id=project.id)=>{
    const folder=fs.mkdtempSync(path.join(p.cache,'engine-'));
    assert.equal(path.dirname(folder),path.join(home,'.cache'));
    const sourceHash=p.sha(p.shortId()),job={id:p.shortId(),sourceHash,projectId:id,status:'success'};
    const file=path.join(folder,'payload.bin');fs.writeFileSync(file,'cache-me');
    const index=path.join(p.cache,engineKey(sourceHash,p.findCLI())+'.json');
    const row={dir:path.basename(folder),sourceHash,webHash:p.sha('view')};
    p.jsonWrite(index,row);
    data.jobs.push(job);
    return {index,folder,file,job,row};
  };
  return {project,data,queue,source,file,call,item};
}
test.after(()=>{
  assert.equal(fs.realpathSync.native(home),home);assert.equal(path.dirname(home),parent);
  assert.match(path.basename(home),/^scope-[\w-]{6}$/);
  fs.rmSync(home,{recursive:true,maxRetries:3});
});
test('归档支持恢复，过时确认、执行中和写入失败均保留原状态',async()=>{
  const f=fixture(),args={archived:true,expected:0};
  await assert.rejects(f.call('archive',args,true),conflict);
  const row=await f.call('archive',args);assert(row.archivedAt>0);
  await assert.rejects(f.call('archive',args),conflict);
  const restore={archived:false,expected:row.archivedAt};
  f.queue.save=()=>{throw Error('fixture')};await assert.rejects(f.call('archive',restore),/fixture/);
  assert.equal(f.project.archivedAt,row.archivedAt);
  f.queue.save=()=>{};await f.call('archive',restore);
  assert(!f.project.archivedAt);assert.equal(fs.readFileSync(f.file,'utf8'),'preserve');
});
test('缓存只清理当前工程独占的编译结果，保留工程源文件、共享记录及其他工程',async()=>{
  const f=fixture(),mine=f.item(),shared=f.item(),other=f.item(p.shortId());
  f.data.jobs.push({...shared.job,id:p.shortId(),projectId:p.shortId()});
  const first=await f.call('cache');
  assert.equal(first.items.length,1);assert.equal(first.items[0].jobId,mine.job.id);
  assert.equal(first.size,8);
  await assert.rejects(f.call('clear',{stamp:first.stamp}),conflict);
  await assert.rejects(f.call('clear',{stamp:first.stamp,confirm:true},true),conflict);
  other.job.status='running';
  await assert.rejects(f.call('clear',{stamp:first.stamp,confirm:true}),conflict);
  other.job.status='success';
  fs.appendFileSync(mine.file,'new');
  await assert.rejects(f.call('clear',{stamp:first.stamp,confirm:true}),conflict);
  const final=await f.call('cache');
  assert.equal(final.size,11);
  assert.deepEqual(await f.call('clear',{stamp:final.stamp,confirm:true}),{cleared:1,bytes:11});
  assert(!fs.existsSync(mine.index)&&!fs.existsSync(mine.folder));
  for(const name of [shared.index,shared.folder,other.index,other.folder,f.file])assert(fs.existsSync(name));
  assert.deepEqual((await f.call('cache')).items,[]);
});
test('忽略不属于缓存目录的索引、重复目录和多硬链接文件',async()=>{
  const f=fixture(),escaped=f.item(),duplicate=f.item(),linked=f.item();
  p.jsonWrite(escaped.index,{...escaped.row,dir:'../projects'});
  const extra=path.join(p.cache,p.sha('collision')+'.json');
  p.jsonWrite(extra,{...duplicate.row});
  fs.linkSync(linked.file,path.join(f.source,'keep.bin'));
  const result=await f.call('cache');
  assert.equal(result.ignored,3);assert.equal(result.items.length,0);
  await assert.rejects(f.call('clear',{stamp:result.stamp,confirm:true}),conflict);
  assert.equal(fs.readFileSync(f.file,'utf8'),'preserve');
  for(const r of [escaped,duplicate,linked])assert(fs.existsSync(r.file));
});
test('同一真实目录只允许一个工作台实例，不同工作区互不影响且可再次取得',async()=>{
  const release=await claimWorkspace(home);
  try{
    await assert.rejects(claimWorkspace(path.join(home,'.')),conflict);
    const releaseOther=await claimWorkspace(path.join(home,'other'));
    await releaseOther();
  }finally{await release()}
  await (await claimWorkspace(home))();
});
test('请求本机用量时复用同一次采样，百分比有效且刷新后不跨实例',async()=>{
  const [x,y]=await Promise.all([getResources(),getResources()]);
  assert.deepEqual(x,y);assert(x.at>0&&x.instance.length===8);
  for(const k of ['memory','cpu','disk']){
    if(!x[k]){assert.notEqual(k,'memory');continue}
    assert(x[k].total>0&&x[k].used>=0&&x[k].used<=x[k].total);
    assert(x[k].percent>=0&&x[k].percent<=100);
  }
  assert.equal(x,await getResources());
});
test('编译环境只传入系统路径和构建选项，无模型或外部服务配置',()=>{
  const safe={Path:'os',SystemRoot:'root',COCOS_ENGINE:'engine',PLAYCRAFT_HOME:'test',TEMP:'tmp'};
  assert.deepEqual(buildEnv({...safe,NODE_OPTIONS:'unused',CUSTOM_VALUE:'unused',PLAYCRAFT_MEDIA_TOKEN:'excluded',
    PLAYCRAFT_MCP_URL:'unused',OPENAI_API_KEY:'excluded',CODEX_HOME:'excluded'}),safe);
});
