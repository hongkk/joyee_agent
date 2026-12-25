'use strict';
// Exercise hand-off and error paths over the real local app in a disposable
// workspace. Network fault injection is limited to this browser and each
// injected condition is recorded. The model and external origins are blocked.
const path=require('node:path');
const fs=require('node:fs');
const assert=require('node:assert/strict');
process.env.PAGES_P0='1';
const fixture=require('./test-pages-fixture.cjs');
const {openBrowser}=require('./browser.cjs');
const {buildDir,home}=require('../server/project.cjs');
const out=path.join(fixture.sandbox,'evidence');
fs.mkdirSync(out,{recursive:true});
let browser,page,step;
const report={checks:[],errors:[],references:[],injected:[]};
const start=label=>{console.log('验证',label);step=label};
const pass=()=>report.checks.push(step);
async function main(){
  const {seed,job,request,url}=await fixture.setup();
  assert.equal(path.dirname(home),path.resolve(__dirname,'../.local/p0-pages'));
  const other=(await request('/api/projects',{name:'灵感接收端 · 隔离',kind:'starter',build:false})).project;
  const root=id=>'/api/projects/'+id+'/';
  const refs=async id=>(await request(root(id)+'references/list')).items;
  const routeFor=op=>'**'+root(seed.id)+op;
  browser=await openBrowser();
  page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});
  page.on('pageerror',err=>report.errors.push(err.message));
  page.setDefaultTimeout(21000);
  const blocked=await fixture.guardBrowser(page);
  const q=selector=>page.locator(selector);
  const modal=()=>q('dialog.pg-dialog[open]').last();
  const click=action=>modal().locator('[data-pg="'+action+'"]').click();
  const detail=async (channel='applovin',id=seed.id)=>{
    await page.goto(url+'/inspiration?workspace='+id);
    await q('[data-pg=detail][data-key="'+job.id+'-'+channel+'"]').click();
    await modal().locator('iframe').waitFor();
  };
  const shot=name=>page.screenshot({path:path.join(out,'idea-'+name+'.png'),animations:'disabled'});
  const blank=async()=>{
    assert.equal(new URL(page.url()).pathname,'/inspiration');
    assert.equal((await refs(seed.id)).length,0);
    assert.equal((await refs(other.id)).length,0);
  };
  const raw='**/api/jobs/'+job.id+'/download/applovin';
  const upload=routeFor('references/upload');

  start('忽略伪造的外部录屏记录，屏幕及请求中不出现外部素材');
  const runs=routeFor('playtest/list');
  report.injected.push('录屏清单附带外部测试地址');
  await page.route(runs,async route=>{
    const source=await route.fetch();
    const data=await source.json();
    data.runs.push({id:'0123456789ab',ok:true,url:'https://example.invalid/source.mp4',coverUrl:'https://example.invalid/thumb.jpg'});
    await route.fulfill({response:source,json:data});
  });
  await page.goto(url+'/inspiration?workspace='+seed.id);
  await page.getByText('已忽略来源不符的试玩录屏。',{exact:false}).first().waitFor();
  await q('[data-pg=kind][data-key=video]').click();
  assert.equal(await q('.pg-idea').count(),0);
  assert.equal(await q('[src*="example.invalid"]').count(),0);
  await page.unroute(runs);
  assert.deepEqual(blocked,[]);
  pass();

  start('原件读取进度可见，可取消，重复点击未发起第二次读取');
  await detail();
  let hits=0,release;
  const hold=new Promise(resolve=>{release=resolve});
  await page.route(raw,async route=>{hits++;await hold;await route.abort().catch(()=>{})});
  report.injected.push('暂缓 HTML 原件响应直至取消');
  const reading=page.waitForRequest(raw);
  await click('create');
  await reading;
  assert(await modal().locator('[data-pg=analyze]').isDisabled());
  assert(await modal().locator('[data-pg=create]').isDisabled());
  await modal().locator('[data-transfer] [role=status]').getByText('正在读取可玩 HTML…').waitFor();
  await shot('progress');
  await click('cancel-transfer');
  await modal().locator('[data-transfer]').waitFor({state:'hidden'});
  release();
  await page.unroute(raw);
  assert.equal(hits,1);
  assert(await modal().locator('[data-pg=create]').isEnabled());
  await blank();
  pass();

  start('离开详情并切换到另一工程时中断上传，不把来源加入新工程');
  let free;
  const paused=new Promise(resolve=>{free=resolve});
  report.injected.push('暂缓参考上传直至离开页面');
  await page.route(upload,async route=>{await paused;await route.abort().catch(()=>{})});
  const uploading=page.waitForRequest(upload);
  await click('analyze');
  await uploading;
  await modal().locator('[data-transfer] [role=status]').getByText(/100%/).waitFor();
  await page.keyboard.press('Escape');
  await q('dialog.pg-dialog').waitFor({state:'hidden'});
  await page.goto(url+'/inspiration?workspace='+other.id);
  free();
  await page.unroute(upload);
  await q('.pg-idea').first().waitFor();
  await blank();
  pass();

  start('原工程改为私密后，不从旧详情读取或转交作品');
  await detail();
  await request(root(seed.id)+'pages/update',{visibility:'private'});
  await click('analyze');
  await modal().locator('.pg-dialog-error').getByText(/版本已变化/).waitFor();
  await blank();
  await request(root(seed.id)+'pages/update',{visibility:'team'});
  pass();

  start('同一构建编号的文件内容变化时明确提示，禁止导入旧版本或退为截图');
  await detail();
  const html=job.artifacts.find(f=>f.id==='applovin');
  assert.equal(path.dirname(buildDir(job.id)),path.join(home,'builds'));
  const file=path.join(buildDir(job.id),'files',html.filename);
  assert.equal(path.dirname(file),path.join(buildDir(job.id),'files'));
  const saved=fs.readFileSync(file);
  const changed=Buffer.from(saved);
  changed[changed.length-1]^=1;
  try{
    fs.writeFileSync(file,changed);
    await click('create');
    await modal().locator('.pg-dialog-error').getByText(/版本已变化/).waitFor();
    await shot('changed-source');
    await blank();
  }finally{fs.writeFileSync(file,saved)}
  pass();

  start('拒绝与所选原件不匹配的参考回执，不将错误编号带入草稿');
  report.injected.push('模拟上传成功但回执的文件名与所选 HTML 不匹配');
  await page.route(upload,route=>{
    const {size}=route.request().postDataJSON();
    return route.fulfill({json:{id:'000000000000',name:'other.html',size,kind:'html',frames:[]}});
  });
  await click('create');
  await modal().locator('.pg-dialog-error').getByText(/回执与所选文件不一致/).waitFor();
  await blank();
  await page.unroute(upload);
  pass();

  start('上传原件及截图同时失败时保留详情并给出两个错误，可重试');
  report.injected.push('HTML 和截图上传同时返回 415');
  let rejected=0;
  await page.route(upload,route=>route.fulfill({status:415,json:{error:'隔离测试拒绝 '+(++rejected)}}));
  await click('create');
  await modal().locator('.pg-dialog-error').getByText(/隔离测试拒绝 1.*隔离测试拒绝 2/).waitFor();
  assert.equal(rejected,2);
  await shot('double-failure');
  await blank();
  await page.unroute(upload);
  pass();

  start('HTML 解析失败后真实截图只作为单张图片进入草稿');
  report.injected.push('仅 HTML 上传返回 415，允许本机 JPEG 解析');
  await page.route(upload,route=>route.request().postDataJSON().name.endsWith('.html')?
    route.fulfill({status:415,json:{error:'隔离测试拒绝 HTML'}}):route.fallback());
  await click('create');
  const image=Buffer.from(await (await fetch(url+root(seed.id)+'playtest/cover?job='+job.id+'&channel=applovin')).arrayBuffer());
  const screenshot=await fixture.referenceDraft(page,seed.id,image,'image');
  assert.equal(screenshot.frames,1);
  await fixture.waitForDraft(page,'仅附单张截图');
  assert(!/渠道 HTML 原文件/.test(await q('#chat-input').inputValue()));
  assert.equal((await refs(seed.id)).length,1);
  await shot('fallback-image');
  report.references.push(screenshot);
  await page.unroute(upload);
  pass();

  start('跨工程拆解 Google 渠道 ZIP 原包，核对存档、入口与原工程隔离');
  await detail('google',other.id);
  const zipped=Buffer.from(await (await fetch(url+'/api/jobs/'+job.id+'/download/google')).arrayBuffer());
  await click('analyze');
  const archive=await fixture.referenceDraft(page,other.id,zipped,'html');
  assert.equal(archive.filename,'reference-'+job.id+'-google.zip');
  assert.equal(archive.mime,'application/zip');
  assert.match(archive.entry,/\.html?$/i);
  assert(archive.fileCount>=1);
  await fixture.waitForDraft(page,'参考卡片为渠道 ZIP 原包');
  assert.match(await q('.chat-permission').getAttribute('title'),/只读/);
  assert.equal((await refs(other.id)).length,1);
  assert.equal((await refs(seed.id)).length,1);
  const firstDraft=await q('#chat-input').inputValue();
  await shot('zip-draft');
  report.references.push(archive);
  pass();

  start('ZIP 解析失败后回退本机试玩 HTML，保留已有参考与草稿内容');
  await detail('google',other.id);
  report.injected.push('仅 ZIP 上传返回 415，允许解包后的本机试玩 HTML 解析');
  const zipUpload='**'+root(other.id)+'references/upload';
  let failedZip=0;
  await page.route(zipUpload,route=>{
    if(!route.request().postDataJSON().name.endsWith('.zip'))return route.fallback();
    failedZip++;
    return route.fulfill({status:415,json:{error:'隔离测试拒绝 ZIP'}});
  });
  const expected=Buffer.from(await (await fetch(url+'/api/jobs/'+job.id+'/view/google')).arrayBuffer());
  await click('create');
  const unpacked=await fixture.referenceDraft(page,other.id,expected,'html',1);
  assert.equal(failedZip,1);
  assert.equal(unpacked.mime,'text/html');
  assert.equal(unpacked.filename,'reference-'+job.id+'-google.html');
  await fixture.waitForDraft(page,'不包含原始 ZIP');
  assert((await q('#chat-input').inputValue()).startsWith(firstDraft));
  const chips=q('.chat-uploads .rf-chip [data-action=reference-edit]');
  assert.equal(await chips.first().getAttribute('data-value'),archive.id);
  assert.equal((await refs(other.id)).length,2);
  assert.equal((await refs(seed.id)).length,1);
  await shot('zip-fallback');
  report.references.push(unpacked);
  await page.unroute(zipUpload);
  pass();

  start('达到八个附件时不覆盖原草稿，额外参考只留在本机参考列表');
  const keep=await q('#chat-input').inputValue();
  const extra=Array.from({length:6},(_,i)=>({name:'note-'+i+'.txt',mimeType:'text/plain',buffer:Buffer.from('参考文本 '+i)}));
  await q('input[data-upload]').setInputFiles(extra);
  await q('.chat-uploads .chat-upload').nth(7).waitFor();
  await page.waitForTimeout(400);
  await detail('applovin',other.id);
  await click('create');
  await page.getByText(/本轮最多 8 个附件/).waitFor({timeout:80000});
  assert.equal(await q('.chat-uploads .chat-upload').count(),8);
  assert.equal(await chips.count(),2);
  assert.equal(await chips.first().getAttribute('data-value'),archive.id);
  assert.equal(await chips.nth(1).getAttribute('data-value'),unpacked.id);
  assert.equal(await q('#chat-input').inputValue(),keep);
  assert.equal((await refs(other.id)).length,3);
  assert.equal((await refs(seed.id)).length,1);
  await shot('attachment-limit');
  pass();

  report.blocked=blocked;
  assert.deepEqual(blocked,[]);
  assert.deepEqual(report.errors,[]);
  report.date=new Date().toISOString();
  fs.writeFileSync(path.join(out,'inspiration.json'),JSON.stringify(report,null,2)+'\n');
  console.log('通过',report.checks.length,'项',report.references);
}
main().catch(async error=>{
  process.exitCode=1;
  console.error('失败',step,error);
  await page?.screenshot({path:path.join(out,'idea-failure.png'),animations:'disabled'}).catch(()=>{});
}).finally(async()=>{await browser?.close();await fixture.stop()});
