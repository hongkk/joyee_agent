'use strict';
// One-click creation is tested against the production UI and Cocos queue.
// The fixture is never a user's active project or workspace.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const fixture=require('./test-pages-fixture.cjs');
const {snapshot,dirOf}=require('../server/project.cjs');
const {openBrowser}=require('./browser.cjs');
let browser;
async function main(){
  const {url,seed,job,request}=await fixture.setup();
  browser=await openBrowser();
  const page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url+'/gallery?workspace='+seed.id);
  const card=page.locator('.pg-results .pg-phone-card').first();
  await card.hover();
  const [created,queued]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/pages/remix')&&r.request().method()==='POST'),
    page.waitForResponse(r=>r.url().endsWith('/build')&&r.request().method()==='POST'),
    card.locator('[data-pg=quick]').click(),
  ]);
  assert.equal(created.status(),201);
  assert.equal(queued.status(),202);
  const copy=(await created.json()).projects[0],task=await queued.json();
  assert.match(copy.name,/^remix-\d{8}-[0-9a-f]{8}$/);
  assert.equal(copy.remix.sourceId,seed.id);
  assert.equal(copy.remix.branch,'remix/'+copy.name);
  assert.equal(copy.remix.sourceHash,job.sourceHash);
  assert.equal(task.projectId,copy.id);
  assert.equal(task.mode,'preview');
  await page.locator('#chat-input').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('workspace'),copy.id);
  const expires=Date.now()+12*60*1000;
  let current=task;
  while(['queued','running'].includes(current.status)){
    if(Date.now()>expires)throw new Error('快速创建的副本构建超时');
    await new Promise(resolve=>setTimeout(resolve,1500));
    current=(await request('/api/state?brief')).jobs.find(item=>item.id===task.id);
  }
  assert.equal(current.status,'success',current.error);
  assert.equal(snapshot(dirOf(seed.id)),job.sourceHash);
  assert.equal(snapshot(dirOf(copy.id)),job.sourceHash);
  const prefix='/api/projects/'+copy.id+'/';
  const catalog=await request(prefix+'pages/list');
  const fromLibrary=id=>catalog.items.find(item=>item.id===id);
  assert.equal(fromLibrary(seed.id).previewId,job.id);
  assert.equal(fromLibrary(copy.id).previewId,current.id);
  await page.goto(url+'/gallery?workspace='+copy.id);
  await page.locator('.pg-results .pg-card-face[data-key="'+copy.id+'"]').first().click();
  const dialog=page.locator('dialog.pg-dialog');
  await dialog.frameLocator('iframe').locator('canvas').first().waitFor();
  await page.waitForTimeout(1300);
  const evidence=path.join(__dirname,'../.local/pages/evidence');
  fs.mkdirSync(evidence,{recursive:true});
  await page.screenshot({path:path.join(evidence,'quick.png'),animations:'disabled'});
  const result={originalProject:seed.id,originalBuild:job.id,copy:copy.id,branch:copy.remix.branch,
    copyBuild:current.id,source:current.sourceHash,originalSource:job.sourceHash,status:current.status,errors};
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(evidence,'quick.json'),JSON.stringify(result,null,2)+'\n');
  console.log(result);
}
main().catch(err=>{console.error(err);process.exitCode=1}).finally(async()=>{await browser?.close();await fixture.stop()});
