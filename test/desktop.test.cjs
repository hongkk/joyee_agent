'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {once}=require('node:events');
const {setTimeout:wait}=require('node:timers/promises');
const base=path.resolve(__dirname,'../.local/desktop-tests');
fs.mkdirSync(base,{recursive:true});
const home=process.env.PLAYCRAFT_HOME=fs.mkdtempSync(path.join(base,'run-'));
const P=require('../server/project.cjs');
const {claimWorkspace,stopWorkspace}=require('../server/instance.cjs');
const {inventory,status}=require('../scripts/workspace-backup.cjs');
const {createStudio}=require('../server/index.cjs');
const db=P.initialize();
const project=P.makeProject('未编译独立副本','jelly');
db.projects.push(project);P.jsonWrite(P.stateFile,db);
test.after(()=>{
  assert.equal(path.dirname(home),base);assert.match(path.basename(home),/^run-[\w-]{6}$/);
  assert.equal(fs.realpathSync.native(home),home);fs.rmSync(home,{recursive:true,maxRetries:4});
});
test('桌面守卫 · 不同工作区的停止请求互相隔离，忙碌时拒绝，关闭后可重新占用',async()=>{
  const mirror=path.join(home,'mirror');let live=true;
  const release=await claimWorkspace(home,()=>!live);
  try{
    assert.equal(await stopWorkspace(mirror),'absent');
    fs.mkdirSync(mirror);assert.equal(await stopWorkspace(mirror),'absent');
    assert.equal(await stopWorkspace(home),'busy');
    await assert.rejects(claimWorkspace(home),e=>e.status===409);
    live=false;assert.equal(await stopWorkspace(home),'stopping');
  }finally{await release()}
  assert.equal(await stopWorkspace(home),'absent');await (await claimWorkspace(home))();
});
test('桌面守卫 · 恢复未经编译的项目不自动执行构建，待批准时不能关闭',async()=>{
  const runtime={status:()=>({authenticated:true,installed:true}),inspect:async()=>{},
    run:async()=>({text:JSON.stringify({answer:'需要确认',question:'请确认保持原有玩法。'})}),
    stop(){},release(){}};
  const app=createStudio({agentOptions:{runtime}});app.listen(0,'127.0.0.1');await once(app,'listening');
  const origin='http://127.0.0.1:'+app.address().port+'/api/';
  async function api(route,body){
    const r=await fetch(origin+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    assert(r.ok);return r.json();
  }
  const signal=once(app,'close');
  try{
    assert.equal((await api('state')).jobs.length,0);
    const prefix='projects/'+project.id+'/agent/';
    await api(prefix+'turn',{mode:'edit',message:'修改前先提问。'});
    let last;
    for(let i=0;i<120;i++){
      last=(await api(prefix+'state')).sessions[0].turns[0];
      if(last.approval)break;await wait(25);
    }
    assert.equal(last.status,'approval');
    assert.equal(app.stopIfIdle(),false);assert(app.listening);
    assert.throws(()=>status(home),/会话或设计任务/);
    await api(prefix+'respond',{approved:false,approvalId:last.approval.id,turnId:last.id});
    for(let i=0;i<120;i++){
      last=(await api(prefix+'state')).sessions[0].turns[0];
      if(last.status==='cancelled')break;await wait(20);
    }
    assert.equal(last.status,'cancelled');
    assert.equal(app.stopIfIdle(),true);assert.equal(app.listening,false);
    await signal;
  }finally{if(app.listening)app.stop()}
});
test('工作区备份 · 复制源码、构建、技能、素材和历史，不复制缓存、运行环境及分享入口',()=>{
  for(const folder of ['.agent/runtime','.agent/shares','media','skills','playtest','pages','workfiles','.works','builds','.cache']){
    const d=path.join(home,folder);fs.mkdirSync(d,{recursive:true});
    fs.writeFileSync(path.join(d,'check-copy.txt'),folder);
  }
  const before=inventory(home),counts=status(home);
  assert.equal(counts.projects,1);assert.equal(counts.jobs,0);
  const paths=before.map(x=>x.path);
  assert(paths.some(p=>p.endsWith('/JellyBoard.ts')));
  assert(paths.some(p=>p.endsWith('/sessions.json')));
  for(const folder of ['media','skills','playtest','pages','workfiles','.works','builds'])
    assert(paths.includes(folder+'/check-copy.txt'));
  for(const folder of ['.agent/runtime','.agent/shares','.cache'])
    assert(!paths.includes(folder+'/check-copy.txt'));
  const copy=path.join(home,'test-target');fs.mkdirSync(copy);
  assert.deepEqual(inventory(home,copy),before);assert.deepEqual(inventory(copy),before);
  fs.appendFileSync(path.join(copy,'media','check-copy.txt'),'changed');
  assert.notDeepEqual(inventory(copy),before);assert.deepEqual(inventory(home),before);
});
test('工作区备份 · 构建中、外部链接和敏感文件名都会中止复制',()=>{
  const other=path.join(home,'test-target'),file=path.join(other,'studio.json');
  const state=P.readJSON(file);state.jobs.push({status:'running'});P.jsonWrite(file,state);
  assert.throws(()=>status(other),/构建正在执行/);
  const a=path.join(other,'media','sample.env'),b=path.join(other,'media','twice.txt');
  fs.writeFileSync(a,'synthetic');fs.linkSync(a,b);
  assert.throws(()=>inventory(other),/硬链接/);
  fs.unlinkSync(b);
  fs.writeFileSync(path.join(other,'media','.env'),'synthetic');
  assert.throws(()=>inventory(other),/凭据类/);
});
