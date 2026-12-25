'use strict';
// Explicit end-to-end preview test. Import itself must not schedule a build.
const fs=require('node:fs');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {setup,assert}=require('./test-editor-host.cjs');
const {pixels,tap,groups}=require('./playtest.cjs');
async function test() {
  const h=await setup({width:390,height:844});
  const {page,project,site,read,write,call,output}=h;
  const file='assets/scripts/game/JellyBoard.ts';
  try {
    const edited=read(file).replace('GOAL = 28','GOAL = 35').replace('TURNS = 12','TURNS = 15');
    assert.match(edited,/GOAL = 35/);assert.match(edited,/TURNS = 15/);
    await write(file,edited);
    const prefix='/api/projects/'+project.id+'/';
    const downloaded=await fetch(site+prefix+'source.zip');
    assert.equal(downloaded.status,200);
    const base64=Buffer.from(await downloaded.arrayBuffer()).toString('base64');
    const imported=await call(prefix+'importer/zip',{name:'导入试玩',base64});
    const target=imported.project;
    assert.notEqual(target.id,project.id);
    assert.equal(fs.readFileSync(path.join(target.directory,file),'utf8'),edited);
    assert.equal((await call('/api/state?brief=1')).jobs.length,0);
    const started=Date.now();
    const queued=await call('/api/projects/'+target.id+'/build',{mode:'preview'});
    console.log('开始导入后预览',queued.id);
    let job,stage='';
    while(Date.now()-started<780000){
      job=(await call('/api/state?brief=1')).jobs.find(j=>j.id===queued.id);
      if(!['running','queued'].includes(job.status))break;
      if(job.stage!==stage){stage=job.stage;console.log(stage);}
      await delay(1000);
    }
    assert.equal(job.status,'success',job.error || '编译超时');
    assert(job.report.success);
    assert.equal(job.sourceHash,target.sourceHash);
    const url='/api/jobs/'+job.id+'/view/applovin';
    await page.route(site+'/__import-preview',route=>route.fulfill({contentType:'text/html',
      body:'<!doctype html><meta charset="utf-8"><style>*{margin:0;padding:0;border:0}iframe{display:block;width:100vw;height:100dvh}</style><iframe sandbox="allow-scripts allow-pointer-lock"></iframe>'}));
    await page.goto(site+'/__import-preview');
    await page.evaluate(url=>{
      window.messages=[];
      const frame=document.querySelector('iframe');
      addEventListener('message',event=>{if(event.source===frame.contentWindow)messages.push(event.data);});
      frame.src=url;
    },url);
    const frame=page.locator('iframe');
    await frame.contentFrame().locator('canvas').first().waitFor({timeout:30000});
    let colors;
    for(let i=0;i<45;i++){
      colors=await pixels(page,frame);
      if(new Set(colors).size>2)break;
      await delay(250);
    }
    assert(new Set(colors).size>2,'没有显示可玩的棋盘');
    await delay(650);
    const before=await pixels(page,frame);
    await h.snap('import-before');
    await tap(page,frame,groups(before)[0][0]);
    await delay(900);
    const after=await pixels(page,frame);
    await h.snap('import-after');
    assert.notDeepEqual(before,after);
    assert.deepEqual(h.pageErrors,[]);assert.deepEqual(h.outside,[]);
    const summary={status:job.status,goal:35,turns:15,files:imported.imported.length,skipped:imported.skipped.length,
      sourceHash:job.sourceHash,previewId:job.id,trackingScan:job.report.success,boardBefore:before.join(''),boardAfter:after.join(''),
      events:await page.evaluate(()=>messages.filter(m=>m?.type==='studioHost').map(m=>m.name)),durationMs:Date.now()-started};
    fs.writeFileSync(path.join(output,'import-preview.json'),JSON.stringify(summary,null,2));
    console.log(summary);
  }catch(error){await h.snap('import-error');throw error;}
  finally{await h.close();}
}
test().catch(error=>{console.error(error);process.exitCode=1;});
