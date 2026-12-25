'use strict';
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { once } = require('node:events');

const sandbox = path.resolve(__dirname, '../.local',process.env.PAGES_P0==='1'?'p0-pages':'pages');
fs.mkdirSync(sandbox, { recursive:true });
assert.equal(fs.realpathSync(sandbox).toLowerCase(),sandbox.toLowerCase());
const requested = process.env.PAGES_FIXTURE;
assert(!requested || /^fixture-[a-zA-Z0-9_-]{6}$/.test(requested), 'PAGES_FIXTURE 仅接受测试目录名');
const home = fs.mkdtempSync(path.join(sandbox, requested?'browser-':'fixture-'));
assert(fs.lstatSync(home).isDirectory() && !fs.lstatSync(home).isSymbolicLink() && path.dirname(home)===sandbox);
if(requested){
  const prepared=path.join(sandbox,requested);
  assert(!fs.lstatSync(prepared).isSymbolicLink() && path.dirname(prepared)===sandbox);
  for(const rel of ['studio.json','builds','projects']){
    fs.cpSync(path.join(prepared,rel),path.join(home,rel),{
      recursive:true,force:false,errorOnExist:true,
      filter:source=>!fs.lstatSync(source).isSymbolicLink(),
    });
  }
}
process.env.PLAYCRAFT_HOME = home;
const { createStudio } = require('../server/index.cjs');
assert.equal(require('../server/project.cjs').home, home, '必须在独立临时目录运行');
const app=createStudio({ demo:false });
let url;

async function request(target, data) {
  const result=await fetch(url+target, data===undefined?{}:{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data),
  });
  const value=await result.json();
  if(!result.ok)throw new Error('HTTP '+result.status+' '+(value.error||target));
  return value;
}
async function setup(){
  const ready=once(app,'listening');
  app.listen(0,'127.0.0.1');
  await ready;
  url='http://127.0.0.1:'+app.address().port;
  const state=await request('/api/state?brief');
  const seed=state.projects.find(p=>p.name==='果冻消除 · 独立测试') ||
    (await request('/api/projects',{name:'果冻消除 · 独立测试',kind:'jelly',build:false})).project;
  const base='/api/projects/'+seed.id;
  const job=state.jobs.find(j=>j.projectId===seed.id && j.mode==='export' && j.status==='success') ||
    await request(base+'/build',{mode:'export',settings:{...seed.settings,channels:['applovin','google']}});
  console.log('独立测试工程',path.basename(home),seed.id,'渠道构建',job.id);
  let current=job;
  const maxTime=Date.now()+12*60*1000;
  while(current.status==='queued'||current.status==='running'){
    if(Date.now()>maxTime)throw new Error('构建超时');
    await new Promise(resolve=>setTimeout(resolve,1200));
    current=(await request('/api/state?brief')).jobs.find(j=>j.id===job.id);
  }
  assert.equal(current.status,'success',current.error);
  assert(current.artifacts.length>=2);
  console.log('已完成',current.id,current.artifacts.map(a=>[a.id,a.format,a.bytes]));
  return { home,seed,url,job:current,request };
}
async function stop() {
  if(!app.listening)return;
  const closed=once(app,'close');
  app.stop();
  app.closeIdleConnections();
  await closed;
}
// Poll the existing editor from Node. Playwright's waitForFunction attempts a
// string evaluation in the page, which the portal's content policy forbids.
async function waitForDraft(page,text,timeout=16000) {
  const input=page.locator('#chat-input');
  await input.waitFor();
  const until=Date.now()+timeout;
  while(Date.now()<until){
    const value=await input.evaluate(el=>el.value||el.innerText||el.textContent||'');
    if(value.includes(text))return;
    await new Promise(resolve=>setTimeout(resolve,80));
  }
  throw new Error('对话草稿缺少期望文字 '+text);
}
async function guardBrowser(page) {
  const blocked=[];
  await page.context().route('**/*',route=>{
    const req=route.request(),endpoint=new URL(req.url());
    if(!['http:','https:'].includes(endpoint.protocol))return route.continue();
    if(endpoint.origin!==url||(/\/agent\//.test(endpoint.pathname)&&req.method()!=='GET')){
      blocked.push(endpoint.origin!==url?'external':'agent');
      return route.abort();
    }
    return route.continue();
  });
  return blocked;
}
async function referenceDraft(page,project,expected,kind,index=0){
  const chip=page.locator('.chat-uploads .rf-chip [data-action=reference-edit]').nth(index);
  const fail=page.locator('dialog.pg-dialog .pg-dialog-error:visible').last();
  await chip.or(fail).first().waitFor({timeout:130000});
  if(await fail.isVisible())throw new Error(await fail.textContent());
  const id=await chip.getAttribute('data-value');
  const store=require('../server/reference-store.cjs');
  const record=store.readMetadata(project,id,'reference');
  const data=store.source(project,record);
  assert.equal(record.kind,kind);
  assert.equal(record.size,data.length);
  if(expected){
    assert.equal(data.length,expected.length);
    assert(data.equals(expected),'原件与本机参考存档内容不一致');
  }
  assert.equal(new URL(page.url()).searchParams.get('workspace'),project);
  const size=await chip.locator('img').count()?await chip.locator('img').evaluate(async img=>{
    await img.decode();return {width:img.naturalWidth,height:img.naturalHeight};
  }):null;
  if(process.env.PAGES_P0==='1'){
    assert(record.frames.length>0,'参考原件已存档，但本次未采到画面。请检查本机浏览器的隔离启动权限。');
    assert(size?.width>0&&size.height>0,'对话参考卡片缺少可见画面。');
  }
  return {id,kind,filename:record.name,bytes:data.length,sha256:record.source,mime:record.mime,
    entry:record.entry,fileCount:record.fileCount,frames:record.frames.length,
    exact:!!expected,size,positions:record.frames.map(f=>f.atMs),duration:record.durationMs,warningCount:record.warnings.length};
}
if(require.main===module)setup().catch(e=>{console.error(e);process.exitCode=1}).finally(stop);
module.exports = {setup,stop,waitForDraft,sandbox,guardBrowser,referenceDraft};
