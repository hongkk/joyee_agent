'use strict';
const {assert,runSuite}=require('./test-editor-host.cjs');
const original='assets/scripts/game/GameRoot.ts';
function wave() {
  const b=Buffer.alloc(16044);
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);
  b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(16000,40);
  return b.toString('base64');
}
const tests=[
  ['I01 加载错误、可见反馈与原地重试',async({page,start,row,click})=>{
    await page.route('**/workfiles/tree',r=>r.fulfill({status:503,contentType:'application/json',body:'{"error":"模拟文件服务暂时不可用"}'}),{times:1});
    await start();await page.getByText('模拟文件服务暂时不可用').waitFor();
    await click('refresh',page.locator('.ed-list-state'));await row('assets').waitFor();
  }],
  ['I02 快速切换文件时忽略迟到响应',async({page,open,row})=>{
    await open('files',{path:original});await page.locator('.ed-filename').waitFor();
    let release;
    const gate=new Promise(resolve=>release=resolve);
    await page.route('**/workfiles/file?path=package.json',async route=>{await gate;await route.continue();},{times:1});
    const response=page.waitForResponse(r=>r.url().endsWith('/workfiles/file?path=package.json'));
    await row('package.json').click();
    await row('tsconfig.json').click();
    await page.locator('.ed-filename[title="tsconfig.json"]').waitFor();
    release();await response;
    await page.locator('.ed-code[data-engine=monaco]').waitFor();
    assert.equal(await page.locator('.ed-filename').textContent(),'tsconfig.json');
  }],
  ['I03 工程切换时草稿与真实文件相互隔离',async({page,project,call,click,read})=>{
    const other=(await call('/api/projects',{name:'工程隔离',build:false,kind:'starter'})).project;
    const setProject=async project=>page.evaluate(p=>{
      mounted.destroy();
      app.project=p;app.open('files',{path:'tsconfig.json'});
    },project);
    await click('edit');await page.locator('.ed-code[data-engine=monaco]').waitFor();
    await page.keyboard.press('Control+a');await page.keyboard.insertText('private draft');
    await page.locator('[data-ed=save]:enabled').waitFor();
    await setProject(other);await page.locator('[data-ed=edit]').waitFor();await page.locator('.ed-code[data-engine=monaco]').waitFor();
    assert.notEqual(await page.evaluate(()=>monaco.editor.getModels()[0].getValue()),'private draft');
    await setProject(project);await page.locator('.ed-code[data-engine=monaco]').waitFor();
    assert.equal(await page.evaluate(()=>monaco.editor.getModels()[0].getValue()),'private draft');
    assert.notEqual(read('tsconfig.json'),'private draft');await click('reload');await click('accept');
    await page.locator('dialog').waitFor({state:'hidden'});
  }],
  ['I04 工程内音频元数据和拖动播放',async({page,api,open,snap})=>{
    const path='assets/probe.wav';
    await api('upload',{path,base64:wave(),etag:null});await open('files',{path});
    await page.locator('.ed-details').filter({hasText:'1.00 秒'}).waitFor();
    const duration=await page.locator('audio').evaluate(async a=>{
      a.muted=true;a.currentTime=.3;await a.play();a.pause();return a.duration;
    });
    assert.equal(duration,1);await snap('assets-audio');
  }],
  ['I05 视频解码和播放',async({page,api,open,snap})=>{
    // Background Chrome may suspend captureStream frames under load. Encode
    // the fixture deterministically and keep decoding/playback in Chrome.
    const encoder=require('node:path').isAbsolute(process.env.FFMPEG_PATH||'')?process.env.FFMPEG_PATH:'ffmpeg';
    const video=require('node:child_process').execFileSync(encoder,[
      '-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=s=96x64:r=8:d=1',
      '-an','-c:v','libvpx','-threads','1','-f','webm','pipe:1'
    ],{windowsHide:true,timeout:15000}).toString('base64');
    assert(video.length>250);
    const path='assets/probe.webm';await api('upload',{path,base64:video,etag:null});await open('files',{path});
    await page.locator('.ed-details').filter({hasText:'96 × 64'}).waitFor();
    await page.locator('video').evaluate(async item=>{item.muted=true;await item.play();item.pause();});
    await snap('assets-video');
  }],
  ['I06 三维模型在资产页内渲染、调整和复位',async({page,open,write,snap})=>{
    const path='assets/triangle.obj';
    await write(path,'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
    await open('files',{path});await page.locator('.pp-canvas canvas').waitFor({timeout:15000});
    await page.locator('.pp-model-toolbar [data-act=home]').click();await snap('assets-model');
  }],
  ['I07 源文件拖至已有目录、关联 meta 同步移动',async({page,api,row,write,open,click,read})=>{
    const file='assets/drag.txt';await write(file,'drag');await write(file+'.meta','paired');
    await api('mkdir',{path:'assets/probe'});
    await open('files',{path:file});await page.locator('.ed-filename[title="assets/drag.txt"]').waitFor();
    await row(file).waitFor();
    await row(file).dragTo(row('assets/probe'));
    await page.locator('dialog .ed-input').waitFor();assert.equal(await page.locator('dialog .ed-input').inputValue(),'assets/probe/drag.txt');
    await click('accept');await page.locator('.ed-filename[title="assets/probe/drag.txt"]').waitFor();
    assert.equal(read('assets/probe/drag.txt'),'drag');assert.equal(read('assets/probe/drag.txt.meta'),'paired');
  }],
  ['I08 中文输入法回车不误创建、混合字符保留',async({page,click,read})=>{
    await click('more');await click('new-file');
    const path="assets/probe/引号 '& .txt";
    await page.locator('dialog input').fill(path);
    await page.locator('dialog input').dispatchEvent('keydown',{key:'Enter',isComposing:true});
    assert(await page.locator('dialog').isVisible());
    await click('accept');await page.locator('[data-ed=save]').waitFor();
    await page.locator('.ed-code[data-engine=monaco]').waitFor();
    assert.equal(await page.locator('.ed-filename').getAttribute('title'),path);
    await page.keyboard.insertText('中文 & emoji 🎨');await click('save');
    await page.locator('[data-ed=edit]').waitFor();assert.equal(read(path),'中文 & emoji 🎨');
  }],
  ['I09 主题切换与 Monaco 同步',async({page,snap})=>{
    await page.evaluate(()=>document.documentElement.classList.remove('dark'));
    await page.locator('.monaco-editor.vs').waitFor();await snap('assets-light');
    await page.evaluate(()=>document.documentElement.classList.add('dark'));
    await page.locator('.monaco-editor.vs-dark').waitFor();
  }],
  ['I10 全文搜索翻页、大小写切换与第 260 行定位',async({page,write,click,open})=>{
    const path='assets/long.txt';
    await write(path,Array.from({length:260},(_,i)=>i?'PG_Zebra':'pg_zebra').join('\n'));
    await open('files',{path});await page.locator('.ed-code[data-engine=monaco]').waitFor();
    await click('full-text');await page.locator('.ed-search input').fill('PG_Zebra');
    await page.locator('[data-ed=search-more]').waitFor();
    const rows=page.locator('[data-file-row="assets/long.txt"]');
    assert.equal(await rows.count(),250);
    await click('search-more');await rows.nth(259).waitFor({state:'attached'});
    assert.equal(await rows.count(),260);
    await rows.last().click();
    assert.equal(await page.evaluate(()=>monaco.editor.getEditors()[0].getPosition()?.lineNumber),260);
    await click('case');await page.locator('[data-ed=search-more]').waitFor();await click('search-more');
    await rows.nth(258).waitFor({state:'attached'});
    assert.equal(await rows.count(),259);await click('clear');await click('full-text');
  }],
  ['I11 已保存的素材处理记录、来源、批次筛选与修改和缺失提示',async({page,api,click,open,row,snap})=>{
    const path='assets/probe.wav',base64=wave();
    const item=await api('file?path='+path);
    const changed=Buffer.from(base64,'base64');changed.writeInt16LE(170,46);
    await api('upload',{path,base64:changed.toString('base64'),etag:item.etag,batchId:'music-group',source:'原音.wav',tool:'audioEdit'});
    const removed=await api('upload',{path:'assets/copy.wav',base64,etag:null,batchId:'music-group',source:'副本.wav',tool:'audioEdit'});
    await api('delete',{path:removed.path,etag:removed.etag});
    await open('files',{path});await row(path).waitFor();
    await click('history');await page.getByText(/批次 · 2 个文件/).waitFor();
    const dialog=page.locator('dialog.ed-assets-history');
    await dialog.getByText(/原音\.wav/).waitFor();
    assert(await dialog.locator('[data-state=missing] button').isDisabled());
    await dialog.getByText(/输出已被修改/).waitFor();
    await snap('assets-history');
    await click('current-file',dialog);
    assert.equal(await dialog.locator('.ed-receipt').count(),2);
    assert.equal(await dialog.locator('[data-state=missing]').count(),0);
    await click('all-files',dialog);
    await click('output',dialog.locator('[data-output="assets/probe.webm"]'));
    await dialog.waitFor({state:'hidden'});await page.locator('video').waitFor();
  }],
  ['I12 模型依赖检查、资源状态、材质通道推断与打开关联贴图',async({page,api,click,open,write,snap})=>{
    const path='assets/studio.gltf',source='assets/wood-basecolor.png',other='assets/wood-normal.png';
    const png=await page.evaluate(()=>{
      const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#a6adcb';ctx.fillRect(0,0,64,64);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    for(const name of [source,other])await api('upload',{path:name,base64:png,etag:null});
    await write(path,JSON.stringify({asset:{version:'2.0'},images:[
      {uri:'wood-basecolor.png'},{uri:'does-not-exist.png'},{uri:'../../other.png'},
      {uri:'https://example.invalid/external.png'},{uri:'data:image/png;base64,'+png}
    ]}));
    await open('files',{path,text:true});
    const modal=page.locator('dialog.ed-inspect');
    await click('inspect');await modal.locator('table').waitFor();
    assert.deepEqual(await modal.locator('tbody tr').evaluateAll(rows=>rows.map(r=>r.dataset.state)),['present','missing','unsafe','external','embedded']);
    await snap('assets-inspector');
    await click('open-dependency',modal);
    await page.locator('.ed-filename[title="'+source+'"]').waitFor();
    await click('inspect');await modal.locator('table').waitFor();
    assert.deepEqual(await modal.locator('tbody tr').evaluateAll(rows=>rows.map(r=>r.dataset.channel)),['baseColor','normal']);
    await click('open-dependency',modal.locator('[data-channel=normal]'));
    await page.locator('.ed-filename[title="'+other+'"]').waitFor();
    await page.locator('.ed-details').filter({hasText:'64 × 64'}).waitFor();
  }],
  ['I13 无页面异常与远端请求',async({outside,consoleErrors,pageErrors})=>{
    assert.deepEqual(pageErrors,[]);assert.deepEqual(outside,[]);assert.deepEqual(consoleErrors,[]);
  }]
];
runSuite('integration',tests).catch(error=>{console.error(error);process.exitCode=1;});
