'use strict';
// Exercise real compiler rejection, the preceding preview, a real model tool
// read, and an explicitly limited approval. Does not open existing projects.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
assert(process.argv.includes('--account'),'本验收使用本机账号额度。确认后请带 --account。');
const parent=path.resolve(__dirname,'../.local');
fs.mkdirSync(parent,{recursive:true});
const dest=fs.mkdtempSync(path.join(parent,'repair-'));
process.env.PLAYCRAFT_HOME=path.join(dest,'home');
const {snapshot,sha}=require('../server/project.cjs');
const {createStudio}=require('../server/index.cjs');
const {verifyJelly}=require('./qa-jelly.cjs');
const {openBrowser}=require('./browser.cjs');
const request='请使用 build_log 读取当前工程最新失败的构建日志，结合源码找出遗漏的 SDK 埋点，补回缺失的调用并重新编译。仅修复这一个调用，不改动其他逻辑、格式或资源。请说明证据。';
async function run(){
  console.log('修复专项',path.basename(dest));
  const result={checks:[],request,errors:[]};
  const save=()=>fs.writeFileSync(path.join(dest,'result.json'),JSON.stringify(result,null,2)+'\n');
  function pass(step){result.checks.push(step);save();console.log(step)}
  async function poll(test){
    const end=Date.now()+400000;
    while(Date.now()<end){const r=await test();if(r)return r;await wait(450)}
    throw Error('等待任务超时');
  }
  const app=createStudio({demo:false});
  await new Promise(r=>app.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+app.address().port;
  async function api(route,body){
    const r=await fetch(base+route,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
    const j=await r.json();assert(r.ok,j.error);return j;
  }
  const state=()=>api('/api/state');
  async function finish(job){
    return poll(async()=>{
      const j=(await state()).jobs.find(v=>v.id===job.id);
      if(['success','cancelled','failed'].includes(j?.status))return j;
    });
  }
  const browser=await openBrowser(),page=await browser.newPage({viewport:{width:1920,height:1080}});
  page.setDefaultTimeout(25000);
  page.on('pageerror',e=>result.errors.push(e.message.slice(0,140)));
  const shot=file=>page.screenshot({path:path.join(dest,file+'.png')});
  const frame=id=>page.locator('iframe[data-job-id="'+id+'"][data-ready=true]').first();
  try{
    const {project:p,job}=await api('/api/projects',{name:'构建修复验收',kind:'jelly',build:true});
    assert(p.directory.startsWith(process.env.PLAYCRAFT_HOME+path.sep));
    const src='assets/scripts/game/JellyBoard.ts',file=path.join(p.directory,src);
    const url='/api/projects/'+p.id+'/';
    const agent=()=>api(url+'agent/state');
    const turn=async()=>{const a=await agent();return a.sessions.find(s=>s.id===a.currentId)?.turns.at(-1)};
    const original=fs.readFileSync(file,'utf8');
    const before=snapshot(p.directory);
    await page.goto(base+'/agent?workspace='+p.id+'&view=dist');
    const initial=await finish(job);
    assert.equal(initial.status,'success',initial.error);assert.equal(initial.sourceHash,before);
    await frame(job.id).waitFor();await shot('initial');
    result.initial={id:job.id,sourceHash:before};
    pass('已建立成功构建和可操作的首版预览');
    const broken=original.replace('sdk.playcraftRecordSuccess()','void 0');
    assert.notEqual(broken,original);fs.writeFileSync(file,broken);
    const failure=await finish(await api(url+'build',{mode:'preview'}));
    assert.equal(failure.status,'failed');assert.notEqual(before,failure.sourceHash);
    const old=(await state()).projects.find(x=>x.id===p.id);
    assert.equal(old.previewId,initial.id);
    result.rejected={id:failure.id,sourceHash:failure.sourceHash,error:failure.error};
    await page.locator('.wk-error').filter({hasText:'最新修改未生效'}).first().waitFor();
    await frame(job.id).waitFor();await shot('failed-preview');
    const oldHud=await verifyJelly(page,{frame:frame(job.id),goal:28,turns:12,dir:dest,prefix:'previous'});
    assert.equal(oldHud.remaining,11);
    pass('删去一个成功事件后构建失败，明确提示新修改未生效，旧版仍能消除且剩 11 步');
    const cli=(await poll(async()=>{const c=(await agent()).cli;return !c.checking&&c}));
    assert(cli.installed&&cli.authenticated!==false);
    const permission=page.locator('[aria-label="Agent 权限"]').first();
    if(!(await permission.innerText()).includes('需要时确认')){
      await permission.click();await page.getByText('需要时确认',{exact:true}).last().click();
    }
    await page.locator('#chat-input').fill(request);
    await page.locator('#chat-send[data-action=send]').click();
    const active=await poll(async()=>{
      const t=await turn();if(!t)return;
      assert(!['completed','failed','cancelled'].includes(t.status),t.error||t.answer);
      if(t.status==='approval')return t;
    });
    assert(!active.approval.questions);
    assert.equal(active.proposedChanges.length,1);const diff=active.proposedChanges[0];
    assert.equal(diff.path,src);assert.equal(diff.afterHash,sha(original),'只准还原一条已知的调用');
    assert.equal(fs.readFileSync(file,'utf8'),broken);
    assert(active.activity.some(v=>v.tool==='build_log'&&v.status==='completed'));
    await page.locator('[data-action=approve]').waitFor();await shot('approval');
    pass('真实模型读取了 build_log，补丁与原正确文件逐字节相符，用户确认前保持失败版本');
    await page.locator('[data-action=approve]').click();
    const t=await poll(async()=>{
      const a=await turn();
      assert(!['failed','cancelled'].includes(a?.status),a?.error);if(a?.status==='completed')return a;
    });
    assert(t.checkpointId&&t.jobId&&t.codexTurnId&&t.threadId);
    assert.equal(t.afterHash,before);assert.notEqual(t.jobId,job.id);assert.notEqual(t.jobId,failure.id);
    const restored=await state();
    assert.equal(restored.projects[0].previewId,t.jobId);
    const recent=restored.jobs.find(j=>j.id===t.jobId);
    assert.equal(recent.status,'success');assert.equal(recent.sourceHash,before);
    assert.equal(fs.readFileSync(file,'utf8'),original);
    result.fix={session:(await agent()).currentId,thread:sha(t.threadId).slice(0,16),codexTurn:sha(t.codexTurnId).slice(0,16),
      model:t.model,tools:t.activity.filter(e=>e.tool).map(e=>e.tool),answer:t.answer,checkpoint:t.checkpointId,
      diff:diff.diff,job:t.jobId,sourceHash:t.afterHash,usedCache:recent.cached??null};
    await frame(t.jobId).waitFor();await shot('repaired');
    const hud=await verifyJelly(page,{frame:frame(t.jobId),goal:28,turns:12,dir:dest,prefix:'repaired'});
    assert.equal(hud.remaining,11);assert.equal(await page.locator('.wk-error').count(),0);
    pass('批准后建立检查点，新构建成功，源文件摘要恢复，点击后果冻剩余 11 步');
    const ended=await api(url+'agent/releaseRuntime',{});
    assert.equal(ended.currentId,result.fix.session);assert.equal((await turn()).id,t.id);
    assert.deepEqual(result.errors,[]);pass('主动释放本工程运行环境，历史继续可读，页面无未处理异常');
  }catch(e){result.failure=e.message.slice(0,320);save();await shot('failure').catch(()=>{});throw e}
  finally{await browser.close();app.stop()}
}
run().catch(e=>{console.error(e.stack.slice(0,630));process.exitCode=1});
