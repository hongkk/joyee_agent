'use strict';
// Optional, explicit compile after restoring a known built-in fixture.
// No project path, bundle, source, credentials or URL is accepted as input.
// Every restored file must equal this run's freshly generated Jelly project.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {setTimeout:wait}=require('node:timers/promises');
const {openBrowser}=require('../scripts/browser.cjs');
const root=path.resolve(__dirname,'../.local/workfiles');
const output=path.resolve(__dirname,'../docs/evidence/workfiles');
fs.mkdirSync(root,{recursive:true});
fs.mkdirSync(output,{recursive:true});
const home=fs.mkdtempSync(path.join(root,'trusted-build-'));
process.env.PLAYCRAFT_HOME=home;
const P=require('../server/project.cjs');
const {createStudio}=require('../server/index.cjs');
assert.equal(P.home,home);
function inventory(id){
  const dir=P.dirOf(id),items=new Map();
  function visit(folder){
    const d=fs.lstatSync(folder);
    assert.ok(d.isDirectory()&&!d.isSymbolicLink());
    for(const name of fs.readdirSync(folder)){
      const entry=path.join(folder,name),stat=fs.lstatSync(entry);
      if(stat.isDirectory())visit(entry);
      else{
        assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1);
        items.set(path.relative(dir,entry).replaceAll('\\','/'),fs.readFileSync(entry));
      }
    }
  }
  visit(dir);
  return items;
}
async function verify(){
  const runtime={status:()=>({}),async inspect(){},release(){},stop(){}};
  const server=createStudio({demo:false,agentOptions:{runtime}});
  let browser,finished=false;
  try{
    assert.ok(P.environment().installed,'本机 Cocos 依赖未就绪');
    server.listen(0,'127.0.0.1');await once(server,'listening');
    const origin='http://127.0.0.1:'+server.address().port;
    const api=async (route,body)=>{
      const file=Buffer.isBuffer(body);
      const response=await fetch(origin+route,body===undefined?{}:{
        method:'POST',headers:{'Content-Type':file?'application/octet-stream':'application/json'},
        body:file?body:JSON.stringify(body),
      });
      const result=await response.json();
      assert.ok(response.ok,result.error||route);
      return result;
    };
    const source=(await api('/api/projects',{name:'原生模板验收',kind:'jelly',build:false})).project;
    const route='/api/projects/'+source.id+'/';
    const trusted=inventory(source.id);
    assert.equal(trusted.size,P.walk(P.dirOf(source.id)).length);
    const script=trusted.get('assets/scripts/game/JellyBoard.ts');
    assert.ok(script.equals(fs.readFileSync(path.join(P.root,'templates/jelly/JellyBoard.ts'))));
    assert.match(script.toString('utf8'),/GOAL = 28,\s*TURNS = 12;/);
    const initial=await api(route+'workfiles/git/init',{});
    const response=await fetch(origin+route+'workfiles/git/bundle');
    assert.ok(response.ok);
    const bytes=Buffer.from(await response.arrayBuffer());
    const review=await api(route+'importer/bundle/inspect',bytes);
    assert.equal(review.hash,P.sha(bytes));
    assert.equal(review.head,initial.head);
    const {project}=await api(route+'importer/bundle/restore',{
      token:review.token,head:review.head,branch:review.defaultBranch,name:'原生模板恢复验收',confirmed:true,
    });
    assert.notEqual(project.id,source.id);
    assert.equal(project.sourceHash,source.sourceHash);
    const target='/api/projects/'+project.id+'/';
    const status=await api(target+'workfiles/git/status');
    assert.equal(status.head,initial.head);
    assert.equal(status.branch,review.defaultBranch);
    assert.deepEqual(status.files,[]);
    assert.equal((await api('/api/state?brief')).jobs.length,0);
    assert.deepEqual(inventory(project.id),trusted);
    const report={
      date:new Date().toISOString(),environment:P.environment(),source:source.id,restored:project.id,
      head:initial.head,bundleBytes:bytes.length,bundleSha256:review.hash,sourceHash:source.sourceHash,
      restoredSourceHash:project.sourceHash,identicalFiles:trusted.size,jobsBeforeClick:0,events:[],errors:[],
    };
    browser=await openBrowser();
    report.browser=browser.version();
    const page=await browser.newPage({viewport:{width:1700,height:980},locale:'zh-CN'});
    page.setDefaultTimeout(30000);
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      return url.origin===origin||['data:','blob:'].includes(url.protocol)?route.continue():route.abort();
    });
    page.on('pageerror',e=>report.errors.push(e.message));
    const url=origin+'/agent?workspace='+project.id+'&view=desktop';
    const pane=page.locator('.pc-runtime[data-view=desktop]');
    const preview=pane.locator('.rt-apps [data-value=preview]');
    await page.goto(url);
    await preview.click();
    const build=pane.locator('[data-rt=build]');
    await build.waitFor();
    assert.equal((await api('/api/state?brief')).jobs.length,0);
    assert.deepEqual(inventory(project.id),trusted);
    const requested=page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===origin+target+'build');
    await build.click();
    const started=await requested;
    assert.equal(started.status(),202);
    const initialJob=await started.json();
    assert.equal(initialJob.projectId,project.id);
    assert.equal(initialJob.mode,'preview');
    const deadline=Date.now()+360000;
    let job;
    do{
      const {jobs}=await api('/api/state?brief');
      assert.equal(jobs.length,1);
      job=jobs[0];
      assert.equal(job.id,initialJob.id);
      if(!['queued','running'].includes(job.status))break;
      await wait(1000);
    }while(Date.now()<deadline);
    assert.equal(job.status,'success',job.error||job.stage);
    assert.equal(job.sourceHash,project.sourceHash);
    assert.equal(job.projectId,project.id);
    report.build={trigger:'网页手动点击生成预览',jobId:job.id,sourceHash:job.sourceHash,
      status:job.status,durationMs:job.ended-job.started,reused:!!job.reused};
    console.log('独立手动预览构建成功',job.id,report.build.durationMs);
    await page.goto(url);
    await pane.locator('.rt-explorer').waitFor();
    await page.evaluate(()=>{
      window.testEvents=[];
      window.addEventListener('message',event=>{
        if(event.source!==document.querySelector('.rt-game iframe')?.contentWindow)return;
        const data=event.data;
        if(data?.type==='trackingEvent')window.testEvents.push({event:data.event,channel:data.channel});
        if(data?.type==='studioHost'&&data.name==='error')window.testEvents.push({error:data.detail});
      });
    });
    await preview.click();
    const frame=pane.locator('.rt-game iframe');
    await frame.waitFor();
    const src=await frame.getAttribute('src');
    assert.ok(src.startsWith('/api/jobs/'+job.id+'/view/'));
    assert.equal(await frame.getAttribute('sandbox'),'allow-scripts');
    await pane.locator('[data-rt=maximize]').click();
    const canvas=page.frameLocator('.rt-game iframe').locator('canvas').first();
    await canvas.waitFor();
    const events=async()=>page.evaluate(()=>window.testEvents);
    for(let n=0;n<150&&!(await events()).some(row=>row.event==='DISPLAYED');n++)await wait(150);
    await wait(800);
    const rect=await canvas.boundingBox();
    assert.ok(rect.height>240&&rect.width>100);
    assert.equal((await events()).some(row=>row.event==='CHALLENGE_STARTED'),false);
    await page.mouse.move(2,2);
    await pane.screenshot({path:path.join(output,'bundle-preview-before.png')});
    await page.mouse.click(rect.x+rect.width*.428,rect.y+rect.height*.56);
    await wait(1000);
    await page.mouse.move(2,2);
    report.events=await events();
    await pane.screenshot({path:path.join(output,'bundle-preview-after.png')});
    assert.ok(report.events.some(row=>row.event==='CHALLENGE_STARTED'));
    assert.ok(!report.events.some(row=>row.error));
    assert.deepEqual(report.errors,[]);
    assert.deepEqual(inventory(project.id),trusted);
    assert.deepEqual(inventory(source.id),trusted);
    assert.equal((await api(target+'workfiles/git/status')).head,initial.head);
    assert.equal((await api(route+'workfiles/git/status')).head,initial.head);
    report.bothProjectsUnchanged=true;
    fs.writeFileSync(path.join(output,'bundle-preview.json'),JSON.stringify(report,null,2)+'\n');
    console.log('已实际点击并核对本地挑战开始消息，原工程和恢复工程逐字节相同。');
    finished=true;
  }finally{
    await browser?.close();
    if(server.listening){const done=once(server,'close');server.stop();await done}
    if(finished){
      assert.equal(path.dirname(home),root);
      assert.match(path.basename(home),/^trusted-build-[a-zA-Z0-9_-]{6}$/);
      assert(!fs.lstatSync(home).isSymbolicLink());
      fs.rmSync(home,{recursive:true,maxRetries:3});
    }else console.error('本轮临时目录保留备查',home);
  }
}
verify().catch(err=>{console.error(err);process.exitCode=1});
