'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {openBrowser}=require('./browser.cjs');
const {pixels,tap}=require('./playtest.cjs');
const scratch=path.resolve(__dirname,'../.local/params');
fs.mkdirSync(scratch,{recursive:true});
const home=fs.mkdtempSync(path.join(scratch,'ui-'));
process.env.PLAYCRAFT_HOME=home;
const {createStudio}=require('../server/index.cjs');
const {dirOf}=require('../server/project.cjs');
const app=createStudio({demo:false});
const build=process.argv.includes('--build');
let browser,page,base,apiRoot;
const report={home,checks:[],errors:[],build};
const step=text=>{report.checks.push(text);console.log('✓',text);};
async function api(route,body) {
  const res=await fetch(base+route,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
  const data=await res.json();
  assert.ok(res.ok,data.error);
  return data;
}
function modelFixture(dir) {
  const folder=path.join(dir,'src/assets/models');
  fs.mkdirSync(folder,{recursive:true});
  const xyz=[-1,-1,0,1,-1,0,0,1,0];
  const bytes=Buffer.from(new Float32Array(xyz).buffer);
  fs.writeFileSync(path.join(folder,'mesh.bin'),bytes);
  fs.writeFileSync(path.join(folder,'sample.gltf'),JSON.stringify({
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name:'示例三角形'}],
    meshes:[{primitives:[{attributes:{POSITION:0},material:0}]}],
    materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorFactor:[.86,.3,.78,1],metallicFactor:0,roughnessFactor:.8}}],
    buffers:[{uri:'mesh.bin',byteLength:bytes.length}],bufferViews:[{buffer:0,byteLength:bytes.length}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',max:[1,1,0],min:[-1,-1,0]}],
  }));
}
// Same HTTP paths, project data and preview module used by the full application.
// Minimal shell for running this module independently, also while the shell changes.
const fixture=`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/portal/works.css">
<link rel="stylesheet" href="/portal/params.css">
<style>*{box-sizing:border-box}body{margin:0;color-scheme:dark;font:13px system-ui;color:#e2e8f0;--bg:#0f172a;--surface:#1e293b;--elevated:#263449;--border:#334155;--text:#e2e8f0;--muted:#94a3b8;--accent:#8b5cf6;--primary:#7c3aed;--ok:#4ade80}
button{font:inherit;background:transparent;padding:0;color:inherit;border:0}main{width:100%;height:100vh}</style>
<script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/examples/jsm/"}}</script>
<script src="/vendor/lucide.js"></script><main></main><script type="module">
import {mount} from '/portal/params.js';
let child;
const events=new EventTarget();
const ctx={
 get project(){return this.data.projects[0]},get jobs(){return this.data.jobs},
 icon(n,size=15){const data=lucide.icons[n.split('-').map(x=>x[0].toUpperCase()+x.slice(1)).join('')];if(!data)return '';const el=lucide.createElement(data);el.setAttribute('width',size);el.setAttribute('height',size);return el.outerHTML;},
 esc:v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
 toast:msg=>console.log(msg),open:v=>window.destination=v,confirm:async()=>true,
 api(s){return '/api/projects/'+this.project.id+'/'+s;},
 on(k,fn){const cb=e=>fn(e.detail);events.addEventListener(k,cb);return ()=>events.removeEventListener(k,cb);},
 emit(k,detail){events.dispatchEvent(new CustomEvent(k,{detail}));},
 async request(route,body){const res=await fetch(route,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
  const data=await res.json();if (!res.ok) throw Error(data.error);return data;},
 async refresh(){this.data=await this.request('/api/state');this.emit('state',this.data);},
 async build(mode){const job=await this.request(this.api('build'),{mode});window.buildId=job.id;return job;},
 modal({title,html,onMount}){const el=document.createElement('dialog');el.innerHTML=html;document.body.append(el);el.showModal();const close=()=>el.remove();onMount?.(el,close);return close;},
};
await ctx.refresh();
window.showPanel=(view,detail={})=>{child?.destroy();ctx.view=view;ctx.detail=detail;child=mount(document.querySelector('main'),ctx);};
window.showPanel('params');
</script>`;
async function snap(name) {await page.screenshot({path:path.join(home,name+'.png')});}
async function panel(view) {await page.evaluate(v=>window.showPanel(v),view);}
async function waitReady() {await page.waitForFunction(()=>!document.querySelector('[aria-busy=true]'));}
async function go(){
  await once(app.listen(0,'127.0.0.1'),'listening');
  base='http://127.0.0.1:'+app.address().port;
  console.log('Evidence',home);
  const {project}=await api('/api/projects',{name:'果冻参数测试',kind:'jelly',build:false});
  apiRoot='/api/projects/'+project.id+'/';
  browser=await openBrowser();
  page=await browser.newPage({viewport:{width:1216,height:780},locale:'zh-CN'});
  page.setDefaultTimeout(9000);
  page.on('pageerror',err=>{report.errors.push(err.message);console.error('pageerror',err.message);});
  page.on('console',msg=>{if(msg.type()==='error')console.log('console',msg.text().slice(0,180));});
  await page.route('**/*',route=>{
    const url=route.request().url();
    if (url===base+'/__params') return route.fulfill({status:200,contentType:'text/html',body:fixture});
    if (url.startsWith(base+'/') || url.startsWith('blob:') || url.startsWith('data:')) return route.continue();
    report.errors.push('outbound request prevented');return route.abort();
  });
  await page.goto(base+'/__params');
  const q=selector=>page.locator(selector).first();
  const field=key=>q('[data-key="'+key+'"] [data-field]');
  const action=name=>q('[data-act="'+name+'"]').click();
  await field('jelly.goal').waitFor();
  assert.equal(await field('jelly.goal').inputValue(),'28');
  await snap('params');
  await field('jelly.goal').fill('35');await field('jelly.turns').fill('15');
  await field('jelly.prompt').fill('点击连接的果冻');
  await field('visual.backgroundColor').fill('#9933dd');
  await action('verify');await waitReady();
  assert.match(await q('.pp-notice').innerText(),/通过/);
  await action('save');await waitReady();
  const info=await api(apiRoot+'params/list');
  assert.equal(info.fields[0].value,35);assert.equal(info.fields[1].value,15);
  assert.equal(info.data.visual.backgroundColor,0x9933dd);assert.equal(info.translations.jelly_prompt.zh,'点击连接的果冻');
  step('参数、主题颜色与中文文案跨文件保存');
  await q('[data-lang]').selectOption('en');await waitReady();
  await field('jelly.prompt').fill('Match a pair');
  await action('save');await waitReady();
  const english=await api(apiRoot+'params/list?locale=en');
  assert.deepEqual(english.translations.jelly_prompt,{zh:'点击连接的果冻',en:'Match a pair'});
  step('语言切换与独立文案');
  await page.setViewportSize({width:420,height:800});await snap('params-narrow');
  await page.setViewportSize({width:1050,height:770});
  await panel('levels');await q('[data-row]').waitFor();
  await q('[data-brush="3"]').click();
  const first=q('[data-row="0"][data-column="0"]');
  await first.click();await waitReady();assert.equal(await first.innerText(),'3');
  await action('undo');await waitReady();assert.equal(await first.innerText(),'0');
  await action('redo');await waitReady();assert.equal(await first.innerText(),'3');
  await snap('levels');
  await action(build?'build':'save');await waitReady();
  const levels=await api(apiRoot+'params/levels');
  assert.equal(levels.documents.level.cells[0][0],3);
  step('棋盘涂色、撤销、重做和写入源码');
  if (build) {
    const jobId=await page.evaluate(()=>window.buildId);
    assert.ok(jobId,'未提交构建');
    report.buildId=jobId;
    console.log('Build',jobId);
    const start=Date.now();
    for (;;) {
      const state=await api('/api/state?brief=1'), job=state.jobs.find(j=>j.id===jobId);
      assert.ok(job);
      if (job.status==='success') break;
      if (!['running','queued'].includes(job.status)) throw Error(job.error||job.status);
      assert.ok(Date.now()-start<780000,'构建超时');
      await delay(450);
    }
    step('Cocos 真实构建');
    await page.addInitScript(()=>{
      const fill=CanvasRenderingContext2D.prototype.fillText;
      window.painted=new Set;
      CanvasRenderingContext2D.prototype.fillText=function(t,...args){window.painted.add(String(t));return fill.call(this,t,...args);};
    });
    await page.evaluate(jobId=>{
      const iframe=document.createElement('iframe');iframe.id='probe';iframe.src='/api/jobs/'+jobId+'/view/applovin?lng=zh';
      iframe.style='display:block;position:fixed;inset:0;width:390px;height:700px;border:0';document.body.replaceChildren(iframe);
    },jobId);
    const frame=q('#probe');
    const child=await (await frame.elementHandle()).contentFrame();
    await child.waitForFunction(()=>window.painted?.has('点击连接的果冻'),null,{timeout:30000});
    await page.waitForTimeout(480);
    const board=await pixels(page,frame);
    assert.equal(board[0],3);assert.ok(await child.evaluate(()=>window.painted.has('0 / 35')));
    await frame.screenshot({path:path.join(home,'game-board.png')});
    await tap(page,frame,20);
    await child.waitForFunction(()=>window.painted?.has('剩余 14 步'));
    await frame.screenshot({path:path.join(home,'game-play.png')});
    step('真实画面验证 35 颗、15 步、首格颜色与点击后剩余 14 步');
    await page.evaluate(()=>{document.querySelector('#probe').src=document.querySelector('#probe').src.replace('lng=zh','lng=en');});
    await child.waitForFunction(()=>window.painted?.has('Match a pair'),null,{timeout:30000});
    await frame.screenshot({path:path.join(home,'game-en.png')});
    step('同一构建英文运行时文案');
    await page.goto(base+'/__params');await field('jelly.goal').waitFor();
    const sourceBefore=require('../server/project.cjs').snapshot(dirOf(project.id));
    await q('[data-lang]').selectOption('zh');await waitReady();
    await field('jelly.goal').fill('41');
    await field('jelly.prompt').fill('未保存的引导');
    await action('draft');await waitReady();
    const trial=q('.pp-trial iframe');
    const preview=await (await trial.elementHandle()).contentFrame();
    await preview.waitForFunction(()=>window.painted?.has('0 / 41') && window.painted?.has('未保存的引导'),null,{timeout:30000});
    await page.waitForTimeout(310);
    await trial.screenshot({path:path.join(home,'trial-params.png')});
    await action('dismiss');
    await panel('levels');
    await q('[data-brush="2"]').click();
    await q('[data-row="0"][data-column="0"]').click();await waitReady();
    await action('draft');await waitReady();
    const boardPreview=await (await trial.elementHandle()).contentFrame();
    await boardPreview.waitForFunction(()=>window.painted?.has('0 / 35'),null,{timeout:30000});
    await page.waitForTimeout(350);
    assert.equal((await pixels(page,trial))[0],2);
    await trial.screenshot({path:path.join(home,'trial-level.png')});
    await action('dismiss');
    assert.equal(sourceBefore,require('../server/project.cjs').snapshot(dirOf(project.id)));
    assert.equal((await api('/api/state')).projects.find(p=>p.id===project.id).previewId,jobId);
    step('参数和棋盘草稿在隔离 iframe 中试玩，不修改源码或替换正式预览');
  }
  modelFixture(dirOf(project.id));
  await panel('model');
  await q('.pp-canvas canvas').waitFor({timeout:18000});await page.waitForTimeout(420);
  await snap('model');
  await q('[data-tune="spin"]').check();await action('save');await waitReady();
  assert.equal(await q('[data-version] option').locator('..').first().locator('option').count(),2);
  const [download]=await Promise.all([page.waitForEvent('download'),action('download')]);
  const bytes=fs.readFileSync(await download.path());
  assert.equal(bytes.toString('ascii',0,4),'glTF');
  await action('adopt');await waitReady();
  const modelList=await api(apiRoot+'params/model');
  assert.equal(modelList.models.length,2);
  step('外部 GLTF 缓冲区合包、WebGL 预览、版本、下载和保存到工程');
  assert.deepEqual(report.errors,[]);
}
go().catch(async error=>{
  console.error(error);report.failure=error.message;process.exitCode=1;
  if(page){await snap('failed').catch(()=>{});console.log((await page.locator('body').innerText().catch(()=>'' )).slice(0,550));}
}).finally(async()=>{
  fs.writeFileSync(path.join(home,'report.json'),JSON.stringify(report,null,2));
  await browser?.close();app.stop();
});
