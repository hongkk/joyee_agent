'use strict';
// Historical re-runs must compile the captured source, not the later edit.
// Both the live folder and previous export below belong to a disposable fixture.
const path=require('node:path');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const fixture=require('./test-pages-fixture.cjs');
const { snapshot, dirOf, sha }=require('../server/project.cjs');
const {openBrowser}=require('./browser.cjs');
let browser;
async function main(){
  const {seed,job,home,url,request}=await fixture.setup();
  const project='/api/projects/'+seed.id+'/';
  const source=dirOf(seed.id);
  assert.equal(path.dirname(source),path.join(home,'projects'));
  const current=path.join(source,'assets/scripts/game/GameRoot.ts');
  fs.appendFileSync(current,'\n// 本机历史构建测试，当前版本保留此行。\n');
  const changed=snapshot(source);
  assert.notEqual(changed,job.sourceHash);
  const settings=await request(project+'settings',{...seed.settings,version:'2.4.7',channels:['unity']});
  browser=await openBrowser();
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  await page.goto(url+'/builds?workspace='+seed.id);
  await page.locator('.pg-build-file').first().locator('[data-pg=details][title="详情"]').click();
  await page.locator('dialog.pg-dialog [data-pg=retry]').click();
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/pages/rerun')),
    page.locator('.pc-dialog .pc-shell-form button.strong').click(),
  ]);
  const created=await response.json();
  assert.equal(response.status(),202,JSON.stringify(created.error));
  assert.equal(created.sourceJobId,job.id);
  assert.equal(created.sourceHash,job.sourceHash);
  assert.equal(created.settings.version,job.settings.version);
  assert.deepEqual(created.settings.channels,['applovin']);
  const max=Date.now()+12*60*1000;
  let running=created;
  while(['queued','running'].includes(running.status)){
    if(Date.now()>max)throw new Error('历史构建超时');
    await new Promise(resolve=>setTimeout(resolve,1400));
    running=(await request('/api/state?brief')).jobs.find(j=>j.id===created.id);
  }
  assert.equal(running.status,'success',running.error);
  const p=(await request('/api/state')).projects.find(p=>p.id===seed.id);
  assert.deepEqual(p.settings,settings);
  assert.equal(p.previewId,job.id);
  assert.equal(p.sourceHash,changed);
  assert.equal(running.sourceHash,job.sourceHash);
  assert.equal(running.artifacts.length,1);
  const file=running.artifacts[0];
  const bytes=Buffer.from(await (await fetch(url+'/api/jobs/'+running.id+'/download/'+file.id)).arrayBuffer());
  assert.equal(sha(bytes),file.sha256);
  const evidence=path.join(__dirname,'../.local/pages/evidence');
  fs.mkdirSync(evidence,{recursive:true});
  const result={previous:job.id,rerun:running.id,previousSource:job.sourceHash,rerunSource:running.sourceHash,
    workspaceSource:p.sourceHash,previewAfter:p.previewId,settingsAfter:p.settings.version,
    rerunVersion:running.settings.version,channel:file.id,bytes:bytes.length,verified:true};
  console.log(result);
  fs.writeFileSync(path.join(evidence,'history.json'),JSON.stringify(result,null,2)+'\n');
  await page.reload();
  await page.locator('.pg-build-header').nth(1).waitFor();
  await page.locator('.pg-build-file [data-pg=details]').first().click();
  await page.getByText('重跑来源').waitFor();
  await page.screenshot({path:path.join(evidence,'history.png'),animations:'disabled'});
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(async()=>{await browser?.close();await fixture.stop()});
