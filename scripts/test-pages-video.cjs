'use strict';
// Exercise the three real video sources of the Inspiration page in a disposable
// project. Capture a five-second local recording, upload a copy, import it as an
// asset, then verify the complete MP4 and frame timeline in each chat draft.
const path=require('node:path');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const fixture=require('./test-pages-fixture.cjs');
const {openBrowser}=require('./browser.cjs');
const {dirOf,cache}=require('../server/project.cjs');
let browser;

async function chunkCheck({page,url,project,dir,seed,bytes,request,evidence,cases}){
  // Add a standards-compliant empty MP4 "free" box to the real recording to
  // exercise the 8 MiB split. No new frames, audio, or external inputs.
  const free=Buffer.alloc(9*1024*1024-bytes.length);
  free.writeUInt32BE(free.length);
  free.write('free',4,'ascii');
  const data=Buffer.concat([bytes,free]);
  const name="分片回归 'A+B' #1.mp4";
  fs.writeFileSync(path.join(dir,'assets',name),data,{flag:'wx'});
  await page.goto(url+'/inspiration?workspace='+seed.id);
  await page.locator('[data-pg=kind][data-key=video]').click();
  await page.locator('[data-pg=detail][data-key^="work-"]').filter({hasText:name}).click();
  const part='**'+project+'references/part',cancel='**'+project+'references/cancel';
  const create=page.locator('dialog [data-pg=create]');
  const entries=path.join(cache,'reference-uploads');
  assert.equal(path.dirname(cache),require('../server/project.cjs').home);
  const partial=()=>fs.readdirSync(entries).filter(f=>f.endsWith('.part'));
  let count=0,release;
  const hold=new Promise(resolve=>{release=resolve});
  await page.route(part,async route=>{
    if(++count!==2)return route.fallback();
    await hold;
    await route.abort().catch(()=>{});
  });
  try{
    await create.click();
    await page.locator('dialog [data-transfer] [role=status]').getByText(/分片上传 1 \/ 2/).waitFor();
    assert.equal(partial().length,1);
    assert.equal(fs.statSync(path.join(entries,partial()[0])).size,8388608);
    await page.screenshot({path:path.join(evidence,'video-chunk-progress.png'),animations:'disabled'});
    const cancelled=page.waitForResponse(cancel);
    await page.locator('dialog [data-pg=cancel-transfer]').click();
    release();
    assert.equal((await (await cancelled).json()).cancelled,true);
    await page.locator('dialog [data-transfer]').waitFor({state:'hidden'});
    assert.deepEqual(partial(),[]);
    assert.equal(count,2);
    assert.equal((await request(project+'references/list')).items.length,4);
    cases.push('9 MiB 传输到第 1 片时显示进度，取消第 2 片后清除未完成存档');
  }finally{
    release();
    await page.unroute(part);
  }
  const received=[];
  const observe=async response=>{
    if(response.url()===url+project+'references/part')received.push((await response.json()).received);
  };
  page.on('response',observe);
  await create.click();
  const item=await fixture.referenceDraft(page,seed.id,data,'video',4);
  page.off('response',observe);
  assert.deepEqual(received,[8388608,data.length]);
  assert.deepEqual(partial(),[]);
  assert(item.frames>=2);
  assert.equal((await request(project+'references/list')).items.length,5);
  await page.screenshot({path:path.join(evidence,'video-chunk-draft.png'),animations:'disabled'});
  cases.push('取消后重试，2 片合并保存并得到完整时间轴，存档与测试文件逐字节相同');
  return {fixture:'测试录屏追加标准 free 占位块',padding:free.length,received,reference:item};
}

async function main(){
  const {seed,job,url,request,home}=await fixture.setup();
  const project='/api/projects/'+seed.id+'/';
  const plan={width:360,height:640,steps:[
    {action:'wait',ms:350},{action:'tap',x:.428,y:.56},
    {action:'assert',event:'CHALLENGE_STARTED',ms:3500},
  ]};
  const video={quality:'360p',frameRate:30,duration:5,renderMode:'offline'};
  const {active}=await request(project+'playtest/export',{jobId:job.id,channel:'applovin',video,plan,savePlan:false});
  const until=Date.now()+180000;
  let run;
  while(Date.now()<until){
    const {runs}=await request(project+'playtest/list');
    run=runs.find(item=>item.id===active.id);
    if(run?.ok || run?.error) break;
    await new Promise(resolve=>setTimeout(resolve,900));
  }
  assert(run?.ok && run.url,run?.error || '未生成可用的试玩视频');
  const bytes=Buffer.from(await (await fetch(url+run.url)).arrayBuffer());
  assert.equal(bytes.length,run.bytes);
  await request(project+'media/upload',{name:'本机试玩.mp4',data:bytes.toString('base64'),size:bytes.length});
  const dir=dirOf(seed.id);
  assert.equal(path.dirname(dir),path.join(home,'projects'));
  const example=path.join(dir,'assets','本机参考.mp4');
  fs.writeFileSync(example,bytes,{flag:'wx'});
  browser=await openBrowser();
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const blocked=await fixture.guardBrowser(page);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url+'/inspiration?workspace='+seed.id);
  await page.locator('[data-pg=kind][data-key=video]').click();
  await page.locator('.pg-idea').nth(2).waitFor();
  assert.equal(await page.locator('.pg-idea').count(),3);
  const evidence=path.join(fixture.sandbox,'evidence');
  fs.mkdirSync(evidence,{recursive:true});
  await page.locator('.pg-art video').first().evaluate(v=>new Promise((resolve,reject)=>{
    if(v.readyState>=2)return resolve();
    v.addEventListener('loadeddata',resolve,{once:true});
    v.addEventListener('error',()=>reject(new Error('视频不可读')),{once:true});
    v.preload='auto';
  }));
  await page.screenshot({path:path.join(evidence,'video-list.png'),animations:'disabled'});
  const durations=[],references=[],cases=[];
  for(const kind of ['work','record','media']){
    if(references.length){
      await page.goto(url+'/inspiration?workspace='+seed.id);
      await page.locator('[data-pg=kind][data-key=video]').click();
    }
    await page.locator('[data-pg=detail][data-key^="'+kind+'-"]').first().click();
    const video=page.locator('dialog.pg-dialog video');
    await video.waitFor();
    const duration=await video.evaluate(async v=>{
      await v.play();
      v.pause();
      v.currentTime=1.2;
      await new Promise(resolve=>v.addEventListener('seeked',resolve,{once:true}));
      return v.duration;
    });
    assert(duration>=4.9);
    durations.push({kind,duration});
    if(kind==='work'){
      const changed=Buffer.from(bytes);
      changed[changed.length-1]^=1;
      try{
        fs.writeFileSync(example,changed);
        await page.locator('dialog [data-pg=create]').click();
        await page.locator('dialog .pg-dialog-error').getByText(/版本已变化/).waitFor();
        assert.equal((await request(project+'references/list')).items.length,0);
        await page.screenshot({path:path.join(evidence,'video-changed.png'),animations:'disabled'});
      }finally{fs.writeFileSync(example,bytes)}
      cases.push('相同路径与大小的工程视频被替换时停止导入');
    }
    if(kind==='media')await page.screenshot({path:path.join(evidence,'video-detail.png'),animations:'disabled'});
    const action=kind==='media'?'analyze':'create';
    await page.locator('dialog [data-pg='+action+']').click();
    const item=await fixture.referenceDraft(page,seed.id,bytes,'video',references.length);
    assert(item.frames>=2&&item.positions.at(-1)>item.positions[0],'缺少完整时间轴');
    assert.equal(item.sha256,run.sha256);
    assert(item.filename.startsWith('reference-'+kind+'-'));
    await fixture.waitForDraft(page,'视频位置 1.2 秒');
    await fixture.waitForDraft(page,'参考卡片为完整视频');
    if(action==='analyze')assert.match(await page.locator('.chat-permission').getAttribute('title'),/只读/);
    references.push({action,...item,source:kind});
    cases.push(kind+' 原件与存档逐字节一致，时间轴、暂停位置、参考卡片正确');
    console.log('已核对',kind,item.bytes,'字节',item.frames,'帧');
    await page.screenshot({path:path.join(evidence,'video-draft-'+kind+'.png'),animations:'disabled'});
  }
  const image=references.at(-1).size;
  assert(image?.width>0);
  assert(image.height>image.width);
  await page.goto(url+'/inspiration?workspace='+seed.id);
  await page.locator('[data-pg=kind][data-key=video]').click();
  await page.locator('[data-pg=detail][data-key^="work-"]').first().click();
  const still=await page.locator('dialog.pg-dialog video').evaluate(async v=>{
    await v.play();
    v.pause();
    await new Promise(resolve=>{
      v.addEventListener('seeked',resolve,{once:true});
      v.currentTime=1.2;
    });
    const canvas=document.createElement('canvas');
    canvas.width=v.videoWidth;
    canvas.height=v.videoHeight;
    canvas.getContext('2d').drawImage(v,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/jpeg',.9).split(',')[1];
  });
  const videoUpload='**'+project+'references/video';
  const deny=route=>route.fulfill({status:415,json:{error:'隔离测试拒绝 MP4 解析'}});
  const changed=Buffer.from(bytes);
  changed[changed.length-1]^=1;
  await page.route(videoUpload,route=>{
    fs.writeFileSync(example,changed);
    return deny(route);
  });
  try{
    await page.locator('dialog [data-pg=create]').click();
    await page.locator('dialog .pg-dialog-error').getByText(/版本已变化/).waitFor();
    assert.equal((await request(project+'references/list')).items.length,3);
    cases.push('模拟视频解析中原件被替换，禁止回退成先前缓存的旧截图');
  }finally{
    fs.writeFileSync(example,bytes);
    await page.unroute(videoUpload);
  }
  await page.route(videoUpload,deny);
  await page.locator('dialog [data-pg=create]').click();
  const fallback=await fixture.referenceDraft(page,seed.id,Buffer.from(still,'base64'),'image',3);
  assert.equal(fallback.filename,'reference-1200.jpg');
  assert.equal(fallback.frames,1);
  await fixture.waitForDraft(page,'仅附单张截图');
  await page.screenshot({path:path.join(evidence,'video-fallback.png'),animations:'disabled'});
  cases.push('模拟 MP4 解析失败，真实回退到暂停时的 1200 毫秒 JPEG');
  await page.unroute(videoUpload);
  const chunks=process.env.PAGES_P0==='1'?
    await chunkCheck({page,url,project,dir,seed,bytes,request,evidence,cases}):undefined;
  assert.deepEqual(blocked,[]);
  assert.deepEqual(errors,[]);
  const result={jobId:job.id,bytes:bytes.length,durations,image,errors,references,fallback,chunks,cases,blocked,
    injected:['模拟 MP4 解析失败','模拟 MP4 解析中工程文件被替换',...(chunks?['暂缓第 2 个分片直至用户取消']:[])]};
  fs.writeFileSync(path.join(evidence,'video.json'),JSON.stringify(result,null,2)+'\n');
  console.log(result);
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(async()=>{await browser?.close();await fixture.stop()});
