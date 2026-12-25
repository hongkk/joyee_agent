'use strict';
const {openBrowser}=require('./browser.cjs');
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const origin='http://127.0.0.1:'+Number(process.env.TEST_PORT||4527);
const state=async()=>fetch(origin+'/api/state').then(r=>r.json());
(async()=>{
  const db=await state();
  assert(path.resolve(db.home).startsWith(path.resolve(__dirname,'../.local')+path.sep),'仅限独立验收工作区。');
  const target=process.env.TEST_PROJECT||db.projects.find(p=>p.name==='月港点灯 · 原创验收')?.id;
  const latest=db.projects.find(p=>p.id===target);
  assert(latest?.previewId,'尚无有效预览');
  const out=path.resolve(__dirname,'../.local/live-e2e/lunar',latest.previewId+(process.env.TEST_RUN?'-'+process.env.TEST_RUN.replace(/[^a-zA-Z0-9-]/g,''):''));
  fs.mkdirSync(out,{recursive:true});
  const browser=await openBrowser();
  const log={id:latest.id,jobId:latest.previewId,errors:[],events:[],pages:[],clicks:[]};
  const page=await browser.newPage({viewport:{width:1792,height:1054},deviceScaleFactor:1});
  page.on('pageerror',e=>log.errors.push(e.message.slice(0,220)));
  await page.addInitScript(()=>{
    if(window===window.top){
      window.uiObserved=[];
      window.addEventListener('message',e=>{
        if(!Array.from(document.querySelectorAll('iframe')).some(f=>e.source===f.contentWindow))return;
        const data=e.data;
        if(!data||!['trackingEvent','studioHost'].includes(data.type))return;
        const event=data.type==='trackingEvent'?data.event:data.name;
        if(typeof event==='string')window.uiObserved.push({event,via:data.type,at:Date.now()});
      });
    }
  });
  const frame=page.locator('iframe[data-ready="true"][data-job-id="'+latest.previewId+'"]').first();
  const observe=()=>page.evaluate(()=>window.uiObserved);
  const snap=async name=>{log.pages.push(name);await frame.screenshot({path:path.join(out,name+'.png')})};
  const tap=async(name,x,y,delay=700)=>{
    const box=await frame.boundingBox();assert(box?.width>100&&box?.height>160);
    const start=(await observe()).length;
    await page.mouse.move(box.x+box.width*x,box.y+box.height*y,{steps:3});
    await sleep(100);await page.mouse.down();await sleep(Number(process.env.TEST_PRESS||180));await page.mouse.up();
    await sleep(delay);const events=(await observe()).slice(start).map(r=>r.event);
    log.clicks.push({name,x,y,events});console.log(name,events.join(' '));
  };
  try {
    await page.goto(origin+'/agent?workspace='+latest.id+'&view=dist');
    await frame.waitFor({timeout:50000});await sleep(2100);
    await snap('01-home');await tap('start',.5,.76);await snap('02-begin');
    await tap('right-first',.75,.58,1150);await snap('03-lose');
    await tap('install',.5,.82,900);await tap('retry',.5,.70,950);await snap('04-retry');
    for(let i=0;i<6;i++){
      await tap('lighthouse-'+i,i%2?.75:.25,Number(process.env.TEST_Y||.53),900);
      await snap('tower-'+(i+1));
      if(i===2)await snap('05-progress');
    }
    await sleep(900);await snap('06-win');
    await page.screenshot({path:path.join(out,'win-full.png')});
    await tap('end-download',.5,.82,650);
    await tap('another-retry',.5,.70,750);
    await snap('07-again');
    log.events=await observe();
    console.log('all',log.events.map(e=>e.event).join(' '));
    const events=log.events.map(e=>e.event);
    for(const v of ['CHALLENGE_STARTED','CHALLENGE_FAILED','CHALLENGE_RETRY','CHALLENGE_SOLVED','ENDCARD_SHOWN','install'])assert(events.includes(v),'未看到 '+v);
    for(const v of ['CHALLENGE_PASS_25','CHALLENGE_PASS_50','CHALLENGE_PASS_75','CTA_CLICKED'])assert(events.includes(v),'未看到 '+v);
    assert.equal(log.errors.length,0);
    log.ok=true;
  }finally{
    fs.writeFileSync(path.join(out,'play.json'),JSON.stringify(log,null,2));await browser.close();
  }
})().catch(e=>{console.error(e.stack.slice(0,470));process.exitCode=1});
