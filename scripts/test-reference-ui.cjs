'use strict';
// Uses a disposable workspace, a loopback port and a controlled model transport.
// Neither test path needs a working CLI, credentials or an external service.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {once} = require('node:events');
const out = path.resolve(__dirname,'../.local/p0reference-ui');
fs.mkdirSync(out,{recursive:true});
const home = fs.mkdtempSync(path.join(out,'test-'));
process.env.PLAYCRAFT_HOME = home;
const {createStudio} = require('../server/index.cjs');
const store = require('../server/reference-store.cjs');
const {compareFrames} = require('../server/reference-compare.cjs');
const {controlledTransport} = require('./test-chat-fixture.cjs');
const {openBrowser} = require('./browser.cjs');
const realRecording=process.argv.includes('--record');
const shell = `<!doctype html><html lang="zh-CN" class="dark"><meta charset="utf-8">
  <link rel="stylesheet" href="/portal/shell.css">
  <link rel="stylesheet" href="/portal/chat.css">
  <link rel="stylesheet" href="/portal/reference.css">
  <script src="/vendor/lucide.js"></script>
  <body><div id="notifications"></div>
    <div class="pc-chat" style="max-width:440px"><div class="chat-bubble"></div><div class="chat-uploads"></div></div>
  </body></html>`;

// A self-contained sample written for this test. The portal reads source as
// text only. The separate, local capture worker can run this benign fixture.
function fixture(color='#ff9776') {
  return Buffer.from(`<!doctype html><html lang="zh"><meta charset="utf-8"><title>小球换色</title>
  <style>
  body{margin:0;min-height:100vh;text-align:center;color:white;background:linear-gradient(150deg,#275172,#142040);font:600 24px/1.5 sans-serif}
  header{display:flex;align-items:center;justify-content:space-between;padding:8vh 10vw 0;font-size:14px}
  h1{margin:10vh auto 5vh;font-size:32px}p{font-size:14px;font-weight:400;color:#b9d3f4}
  #ball{margin:5vh auto 9vh;width:32vw;height:32vw;border-radius:50%;background:radial-gradient(circle at 33% 25%,white,${color} 28%,#cf4571 98%);box-shadow:0 0 13vw #ffffff30}
  button{padding:12px 28px;border:0;background:#edb756;border-radius:34px;color:#1b2b48;font:inherit;font-size:17px}
  </style><body><header>第 01 关 <span>● ○ ○</span></header>
  <h1>小球换色</h1><div id="ball"></div><button>点一下换色</button><p>收集三种颜色</p>
  <script>window.sampleBooted=1; document.addEventListener('pointerdown',()=>{
    document.getElementById('ball').style.filter="hue-rotate(110deg)";
  });</script></body><!--${'文字'.repeat(9200)}第二页到此结束--></html>`);
}

// Tiny, original Cocos-style JSON package. The optional responsive HTML
// wrapper is used only in the isolated, no-network frame capture worker.
function replicaFixture(withScreen=false) {
  const {samplePng}=require('./test-reference-media.cjs');
  const files={
    'src/settings.json':JSON.stringify({CocosEngine:'3.8.2'}),
    'assets/main/index.js':'System.register("chunks:///_virtual/JumpController.ts",[],function(){return {execute(){window.staticOnlyMarker=1}}});',
    'assets/main/import/level.json':JSON.stringify([
      {__type__:'cc.SceneAsset',_name:'关卡一',scene:{__id__:1}},
      {__type__:'cc.Scene',_name:'关卡一',_children:[{__id__:2}]},
      {__type__:'cc.Node',_name:'方块',_parent:{__id__:1},_components:[]},
    ]),
    'assets/main/native/block.png':'data:image/png;base64,'+samplePng().toString('base64'),
  };
  const screen=withScreen?`<style>body{margin:0;min-height:100vh;display:flex;flex-direction:column;gap:22px;
    align-items:center;justify-content:center;color:white;background:#142232;font:700 30px sans-serif}
    img{width:80%;max-width:460px;image-rendering:pixelated;border-radius:18px}
    @media(orientation:landscape){body{flex-direction:row}}</style>
    <div>方块跳跃</div><img alt="" src="${files['assets/main/native/block.png']}">`:'';
  return Buffer.from('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body>'+screen+
    '<script>window.__res='+JSON.stringify(files)+'</script></body></html>');
}

// Optional recording check. Some background Chromium sessions throttle canvas
// updates, so keep the ordinary regression clip deterministic.
async function recordWebm(page) {
  await page.bringToFront();
  const data=await page.evaluate(async()=>{
    const canvas=document.createElement('canvas');
    canvas.width=360;canvas.height=240;
    canvas.style.cssText='position:fixed;right:0;bottom:0;z-index:10000';
    document.body.append(canvas);
    const ctx=canvas.getContext('2d'),stream=canvas.captureStream(15);
    const [track]=stream.getVideoTracks(),chunks=[];
    const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
    const finished=new Promise((resolve,reject)=>{
      recorder.onstop=resolve;
      recorder.onerror=e=>reject(e.error);
    });
    recorder.ondataavailable=e=>chunks.push(e.data);
    try {
      recorder.start(350);
      for(let i=0;i<16;i++) {
        ctx.fillStyle='#123657';ctx.fillRect(0,0,360,240);
        ctx.fillStyle='#feae68';ctx.beginPath();ctx.arc(39+i*18,120,35,0,2*Math.PI);ctx.fill();
        track.requestFrame?.();
        await new Promise(resolve=>requestAnimationFrame(resolve));
        await new Promise(resolve=>setTimeout(resolve,90));
      }
      // Give a loaded headless browser time to encode the first real chunk.
      // An empty EBML header is never accepted as a playable recording.
      for(let n=0;n<25&&!chunks.some(c=>c.size>200);++n){
        ctx.fillStyle=n%2?'#123657':'#feae68';ctx.fillRect(4,4,12,12);
        track.requestFrame?.();
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      recorder.stop();
      await finished;
      return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
    } finally {track.stop();canvas.remove()}
  });
  const bytes=Buffer.from(data);
  fs.writeFileSync(path.join(home,'canvas.webm'),bytes);
  assert.ok(bytes.length>200&&bytes.includes(Buffer.from('1f43b675','hex')),'Browser returned an empty WebM header');
  return bytes;
}

async function main() {
  const runtime = controlledTransport();
  const app = createStudio({demo:false,agentOptions:{runtime}});
  const errors=[], blocked=[], checks=[], images=[], requests=[];
  const ok = (label,detail={})=>{checks.push({label,...detail});console.log('OK',label)};
  let browser,page;
  app.listen(0,'127.0.0.1');
  try {
    await once(app,'listening');
    const origin = 'http://127.0.0.1:'+app.address().port;
    async function api(route,data) {
      const res = await fetch(origin+route,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      const result=await res.json();
      assert.ok(res.ok,route+' '+res.status+' '+(result.error||''));
      return result;
    }
    const {project} = await api('/api/projects',{name:'本机参考素材验收',kind:'jelly',build:false});
    const prefix = '/api/projects/'+project.id+'/references/';
    const upload = (name,bytes,staticOnly=false)=>api(prefix+(/\.webm$/.test(name)?'video':'upload'),{
      name,size:bytes.length,data:bytes.toString('base64'),staticOnly,
    });
    browser=await openBrowser({showScrollbars:true});
    page=await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(25000);
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const req = route.request(), url = new URL(req.url());
      if (!['http:','https:'].includes(url.protocol)) return route.continue();
      if (url.origin!==origin || url.pathname.endsWith('/agent/turn')) {
        blocked.push(url.pathname);
        return route.abort();
      }
      if (url.pathname==='/reference-test') return route.fulfill({contentType:'text/html; charset=utf-8',body:shell});
      if (url.pathname.includes('/references/')) requests.push(url.pathname.split('/').at(-1));
      return route.continue();
    });
    await page.goto(origin+'/reference-test');
    await page.evaluate(async project=>{
      const ui=await import('/portal/ui.js');
      const mod=await import('/portal/reference.js');
      const context={...ui,...ui.bus(),project,agent:{currentId:'first'},api:s=>'/api/projects/'+project.id+'/'+s};
      const calls={saved:[],cancelled:0};
      function open(args) {
        calls.controller=new AbortController();
        mod.openReferences(context,{...args,signal:calls.controller.signal,
          onSave:(refs,options,text)=>{calls.saved.push({refs,options,text})},
          onUpload:(files,{onProgress,signal})=>new Promise((resolve,reject)=>{
            onProgress({name:files[0].name,stage:'测试传输',loaded:7,total:10});
            signal.addEventListener('abort',()=>{calls.cancelled++;reject(new DOMException('Aborted','AbortError'))},{once:true});
            calls.resolve=resolve;
          })});
      }
      Object.assign(window,{calls,openRefs:open,context,mod});
    },project);
    const dialog=page.locator('.rf-dialog');
    const btn=name=>dialog.locator('[data-rf="'+name+'"]').first();
    const open=args=>page.evaluate(args=>window.openRefs(args),args);
    const close=()=>page.keyboard.press('Escape');
    const saved=()=>page.evaluate(()=>window.calls.saved.at(-1));
    const shot=async name=>{
      await page.evaluate(()=>document.fonts.ready);
      const file=name+'.png';
      await page.screenshot({path:path.join(home,file),animations:'disabled'});
      images.push(file);
    };
    const fits=async()=>{
      const overflow=await page.locator('.rf-dialog,.rf-tools,.rf-content,.rf-preview-column,.rf-options,.rf-footer,.rf-sub,.rf-conditions,.rf-known,.rf-layout,.rf-report,.rf-inventory,.rf-texture-grid,.rf-texture-details,.rf-proof,.rf-metrics,.rf-reuse').evaluateAll(elements=>
        elements.filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.scrollWidth,el.clientWidth]));
      assert.deepEqual(overflow,[],'Horizontal overflow '+JSON.stringify(overflow));
      const footer=await dialog.locator('.rf-footer').boundingBox();
      assert.ok(footer && footer.y+footer.height<=page.viewportSize().height,'Footer outside viewport');
    };
    const waitImage=async(selector='.rf-picture img')=>page.waitForFunction(selector=>{
      const imgs=[...document.querySelectorAll(selector)];
      return imgs.length>0 && imgs.every(i=>i.complete && i.naturalWidth>0);
    },selector);
    assert.deepEqual(requests,[]);
    await open({});
    await dialog.locator('.rf-empty').waitFor();
    assert.ok(await btn('save').isDisabled());
    await shot('library-empty');
    await dialog.locator('input[type=file]').setInputFiles({name:'参考.png',mimeType:'image/png',buffer:Buffer.from('fixture')});
    assert.equal(await dialog.locator('progress').getAttribute('value'),'70');
    await btn('cancel').click();
    assert.equal(await page.evaluate(()=>calls.cancelled),1);
    assert.equal(await dialog.locator('.rf-progress').isVisible(),false);
    await dialog.locator('input[type=file]').setInputFiles({name:'参考.exe',mimeType:'text/plain',buffer:Buffer.from('invalid')});
    assert.match(await dialog.locator('.rf-message').innerText(),/未上传/);
    await close();
    ok('空项目、显式上传进度、取消与不支持格式提示');
    await page.evaluate(()=>{
      const request=context.request;
      let once=true;
      context.request=(url,body)=>{
        if (once && url.endsWith('references/list')) {
          once=false;
          return Promise.reject(new Error('测试连接失败'));
        }
        return request(url,body);
      };
    });
    await open({});
    await dialog.locator('.rf-known [role=alert]').waitFor();
    await dialog.locator('.rf-known button').click();
    await dialog.locator('.rf-empty').waitFor();
    await dialog.locator('[data-static]').check();
    assert.equal(await dialog.locator('.rf-static-hint').isVisible(),true);
    await dialog.locator('[data-ref-files]').setInputFiles({name:'cancel.html',mimeType:'text/html',buffer:fixture()});
    await page.evaluate(()=>calls.controller.abort());
    await dialog.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>calls.cancelled),2);
    ok('素材列表失败后重试，离开会话中止上传');
    const evil={id:'" onmouseover="alert(1)',name:'<img src=x onerror="alert(1)">',kind:'html',
      frames:[{atMs:0,url:'https://example.invalid/external.png'}]};
    await page.evaluate(ref=>{
      document.querySelector('.chat-bubble').innerHTML=mod.referenceCard({id:ref.id,references:[ref]});
      document.querySelector('.chat-uploads').innerHTML=mod.referenceChips([ref],{},true);
    },evil);
    assert.equal(await page.locator('.pc-chat img,.pc-chat [onmouseover]').count(),0);
    assert.equal(await page.locator('.rf-chip button:not([disabled])').count(),0);
    assert.equal(await page.locator('.rf-ref').getAttribute('data-value'),evil.id);
    await page.evaluate(()=>document.querySelectorAll('.pc-chat>div').forEach(node=>node.replaceChildren()));
    ok('引用标签和卡片转义名称与 ID，拒绝外站缩略图，锁定时禁用编辑');
    const source=await upload('小球换色.html',fixture(),true);
    assert.equal(source.frames.length,0);
    await open({});
    await dialog.locator('[data-item]').first().click();
    await dialog.locator('[data-source]').click();
    await page.locator('.rf-source').getByText(/sampleBooted/).waitFor();
    assert.equal(await page.locator('.rf-source script,.rf-source iframe,.rf-source style').count(),0);
    assert.equal(await page.evaluate(()=>window.sampleBooted),undefined);
    await page.locator('[data-next]').click();
    await page.locator('.rf-source').getByText(/第二页到此结束/).waitFor();
    await page.locator('[data-prev]').click();
    await page.locator('.rf-source').getByText(/sampleBooted/).waitFor();
    await close();
    await dialog.locator('[data-detail]').click();
    await page.locator('.rf-assets li').first().waitFor();
    await close();
    ok('从本项目选取静态解析的 HTML，源码以纯文本分页，明细可查');
    const times = dialog.locator('[data-times]');
    await times.fill('0, 0.5, 0.1');
    await btn('sample').click();
    assert.match(await dialog.locator('.rf-message').innerText(),/顺序/);
    assert.equal(requests.includes('sample'),false);
    await times.fill('0，0.4，0.9');
    await btn('sample').click();
    await waitImage();
    assert.equal(await dialog.locator('[data-frame]').count(),3);
    await fits();
    await shot('html-reference');
    const firstId=await dialog.locator('[data-rf=select]').getAttribute('data-id');
    assert.notEqual(source.id,firstId);
    const first = await api(prefix+'detail?id='+firstId);
    assert.equal((await api(prefix+'detail?id='+source.id)).frames.length,0);
    ok('采样时间校验、实际隔离采样与原素材保留',{samples:first.frames.map(f=>f.atMs)});
    await dialog.locator('[data-preview=play]').click();
    await dialog.locator('[data-frame="1"][aria-pressed=true]').waitFor();
    await dialog.locator('[data-frame="0"]').click();
    await dialog.locator('[data-preview=zoom]').click();
    await page.locator('[data-fit]').click();
    assert.ok(await page.locator('.rf-zoom-image.rf-original').isVisible());
    await close();
    await dialog.locator('[data-add=tap]').click();
    const surface=dialog.locator('.rf-surface');
    const box=await surface.boundingBox();
    assert.ok(Math.abs(box.width/box.height-390/844)<.005);
    await page.mouse.click(box.x+box.width*.3,box.y+box.height*.7);
    await dialog.locator('[data-done]').click();
    await dialog.locator('[data-frame="1"]').click();
    await dialog.locator('[data-add=drag]').click();
    const board=await surface.boundingBox();
    await page.mouse.move(board.x+board.width*.2,board.y+board.height*.25);
    await page.mouse.down();
    await page.mouse.move(board.x+board.width*.8,board.y+board.height*.75,{steps:6});
    await page.mouse.up();
    await dialog.locator('[data-duration]').fill('79');
    await btn('save').click();
    assert.match(await dialog.locator('.rf-message').innerText(),/时长/);
    await dialog.locator('[data-duration]').fill('200');
    await dialog.locator('[data-round="2"]').click();
    await dialog.locator('[data-target]').fill('101');
    await btn('save').click();
    assert.match(await dialog.locator('.rf-message').innerText(),/目标分数/);
    await dialog.locator('[data-target]').fill('92');
    await shot('gesture-editor');
    await btn('save').click();
    await dialog.waitFor({state:'detached'});
    const after=await saved();
    assert.notEqual(after.options.primaryId,firstId);
    assert.equal(after.options.iterations,2);
    assert.equal(after.options.target,92);
    assert.equal(after.options.actions.length,2);
    const [tap,drag]=after.options.actions;
    for (const [n,want] of [[tap.x,.3],[tap.y,.7],[drag.x,.2],[drag.y,.25],[drag.toX,.8],[drag.toY,.75]]) assert.ok(Math.abs(n-want)<.01,JSON.stringify({n,want}));
    assert.equal(drag.atMs,400);
    assert.equal(drag.durationMs,200);
    ok('关键帧轮播、放大、按实际图片标记点击与拖动、目标校验和保存时自动采样');
    const mainRef=after.refs[0];
    const png=Buffer.from(await (await fetch(origin+mainRef.frames[0].url)).arrayBuffer());
    const picture=await upload('首屏.png',png);
    assert.equal(picture.frames.length,1);
    await page.route(origin+picture.frames[0].url,route=>route.fulfill({status:503,body:'offline'}),{times:1});
    await open({refs:[mainRef,picture],options:after.options,selectedId:picture.id});
    await dialog.locator('[data-retry-frame]').click();
    await waitImage();
    await btn('primary').click();
    assert.equal(await dialog.locator('[data-times]').count(),0);
    await dialog.locator('[data-round="0"]').click();
    await dialog.locator('[data-compare]').uncheck();
    await btn('save').click();
    const staticRef=await saved();
    assert.equal(staticRef.options.primaryId,picture.id);
    assert.equal(staticRef.options.compare,false);
    assert.equal(staticRef.options.iterations,0);
    assert.equal(staticRef.options.actions.length,0);
    assert.deepEqual(staticRef.options.times,[0]);
    ok('PNG 实际解析、预览失败重试、切换主参考、图片仅首帧、关闭自动对比');
    const {sampleWebm}=require('./test-reference-media.cjs');
    const video=await upload('方块横移.webm',sampleWebm());
    assert.ok(video.durationMs>450);
    const choices={refs:[mainRef,picture,video],options:after.options,selectedId:video.id};
    await open(choices);
    await dialog.locator('[data-rf=remove][data-id="'+mainRef.id+'"]').click();
    await btn('save').click();
    assert.equal((await saved()).options.primaryId,picture.id);
    await open({refs:[mainRef],maxRefs:1});
    assert.equal(await btn('upload').isDisabled(),true);
    await btn('remove').click();
    await btn('save').click();
    assert.deepEqual((await saved()).refs,[]);
    assert.equal((await saved()).options,null);
    ok('附件上限、查看其他素材时移除主参考、移除全部后保存');
    await open({refs:[mainRef],options:after.options});
    await times.fill('0, 0.55');
    assert.match(await dialog.locator('.rf-changed').innerText(),/补一帧/);
    await page.evaluate(()=>{
      const request=context.request;
      let once=true;
      context.request=(url,body)=>{
        if (once && url.endsWith('references/sample')) {
          once=false;
          return Promise.reject(new Error('测试采样失败'));
        }
        return request(url,body);
      };
    });
    await btn('save').click();
    await dialog.locator('.rf-message').getByText('测试采样失败').waitFor();
    assert.equal(await times.inputValue(),'0, 0.55');
    assert.equal(await dialog.locator('[data-rf=select]').getAttribute('data-id'),mainRef.id);
    await btn('reset').click();
    await dialog.locator('[data-size=width]').fill('99');
    await btn('save').click();
    assert.match(await dialog.locator('.rf-message').innerText(),/采样宽高/);
    await btn('reset').click();
    await dialog.locator('[data-step="1"]').click();
    await dialog.locator('[data-at]').fill('0');
    await btn('save').click();
    assert.match(await dialog.locator('.rf-message').innerText(),/重叠/);
    await btn('reset').click();
    await btn('save').click();
    assert.equal((await saved()).options.primaryId,mainRef.id);
    ok('模拟采样失败保留编辑，宽高与动作冲突校验，复原后保存');
    await open(choices);
    await btn('primary').click();
    assert(await dialog.locator('[data-infer]').isChecked());
    await dialog.locator('[data-delete="0"]').click();
    assert(!await dialog.locator('[data-infer]').isChecked());
    await dialog.locator('[data-infer]').check();
    assert.equal(await dialog.locator('[data-delete]').count(),1);
    await dialog.locator('[data-infer]').uncheck();
    assert.equal(await dialog.locator('[data-delete]').count(),0);
    await times.fill('0,0.5,2');
    await dialog.locator('[data-round="1"]').click();
    await page.setViewportSize({width:390,height:844});
    await waitImage();
    await fits();
    await shot('video-narrow');
    await btn('save').click();
    await dialog.waitFor({state:'detached'});
    const videoSave=await saved();
    assert.deepEqual(videoSave.options.actions,[]);
    assert.equal(videoSave.options.inferActions,false);
    assert.deepEqual(videoSave.options.times,[0,500,2000]);
    assert.equal(videoSave.options.iterations,1);
    assert.notEqual(videoSave.options.primaryId,video.id);
    ok('真实视频通道、重采样、自定义空操作与窄屏');
    await page.setViewportSize({width:320,height:640});
    await open(choices);
    await btn('primary').click();
    await fits();
    await btn('library').click();
    await dialog.locator('[data-item]').first().waitFor();
    await dialog.locator('input[type=search]').fill('方块横移');
    assert.ok((await dialog.locator('[data-item]').count())>=1);
    await fits();
    await shot('library-narrow');
    await close();
    ok('320 像素窄窗、素材搜索及取消保留原草稿');
    await page.setViewportSize({width:1440,height:900});
    // Run real frame metrics and real store serialization over two controlled
    // captures. These IDs label test recordings, not a Cocos build or AI turns.
    const readFrames=ref=>{
      const record=store.readMetadata(project.id,ref.id,'reference');
      return record.frames.map((f,i)=>({...f,bytes:store.binary(project.id,record,'frame-'+i+'.png')}));
    };
    const expected=readFrames(mainRef);
    const comparisons=[];
    for(const ref of [first,mainRef]) {
      const frames=readFrames(ref);
      const result=await compareFrames(expected,frames);
      const capture={frames,actions:ref.actions,events:ref.events};
      const row=store.saveComparison(project.id,mainRef,{id:'界面测试-'+(comparisons.length+1)},capture,result,after.options.times,after.options.times);
      comparisons.push(store.publicRecord(row));
    }
    assert.ok(comparisons[0].score<comparisons[1].score);
    const turn={id:'test-turn',message:'微调小球颜色',references:[mainRef,picture],referenceOptions:after.options,
      comparisons,comparisonState:'matched'};
    await page.evaluate(turn=>{
      document.querySelector('.chat-bubble').innerHTML=mod.referenceCard(turn);
      document.querySelector('.chat-uploads').innerHTML=mod.referenceChips(turn.references,turn.referenceOptions,false);
    },turn);
    assert.equal(await page.locator('.rf-result').getAttribute('data-turn'),turn.id);
    assert.equal(await page.locator('.rf-ref').count(),2);
    assert.equal(await page.locator('.rf-chip [data-action=reference-edit]').count(),2);
    await open({turn,readOnly:true});
    await waitImage('.rf-grid-images img');
    assert.match(await dialog.locator('.rf-grade').innerText(),/画面达标/);
    assert.equal(await dialog.locator('[data-version="1"]').getAttribute('aria-pressed'),'true');
    await dialog.locator('[data-pair="1"]').click();
    await dialog.locator('[data-version="0"]').click();
    await waitImage('.rf-grid-images img');
    assert.equal(await dialog.locator('[data-pair="1"]').getAttribute('aria-pressed'),'true');
    assert.equal(await dialog.locator('[data-picture="2"] img').getAttribute('src'),comparisons[0].pairs[1].heatmapUrl);
    await fits();
    await shot('comparison');
    await dialog.locator('[data-picture="2"]').click();
    await page.locator('.rf-zoom [data-index="1"]').click();
    assert.equal(await page.locator('.rf-zoom-image img').getAttribute('src'),comparisons[0].pairs[1].actualUrl);
    await close();
    await page.setViewportSize({width:390,height:844});
    await fits();
    await shot('comparison-narrow');
    await btn('refs').click();
    assert.ok(await dialog.locator('[data-times]').isDisabled());
    assert.equal(await dialog.locator('[data-rf=remove]').count(),0);
    await dialog.locator('[data-reuse]').check();
    await btn('save').click();
    assert.equal((await saved()).text,turn.message);
    for (const [comparisonId,expected] of [[comparisons[0].id,'0'],['unknown','1']]) {
      await page.evaluate(({turn,comparisonId})=>{
        calls.controller=new AbortController();
        mod.openReferences(context,{turn,readOnly:true,comparisonId,signal:calls.controller.signal});
      },{turn,comparisonId});
      assert.equal(await dialog.locator('[data-version][aria-pressed=true]').getAttribute('data-version'),expected);
      assert.equal(await btn('save').count(),0);
      await btn('refs').click();
      await btn('comparison').click();
      assert.equal(await dialog.locator('[data-version][aria-pressed=true]').getAttribute('data-version'),expected);
      await page.evaluate(()=>calls.controller.abort());
      await dialog.waitFor({state:'detached'});
    }
    // Mount the actual build-history component with job keys matching the
    // two controlled captures, then follow its production compare buttons.
    await page.evaluate(async turn=>{
      const {mount}=await import('/portal/works/history.js');
      const host=document.createElement('div');
      host.id='test-builds';
      host.style.cssText='position:fixed;inset:0;overflow:auto;background:var(--surface)';
      document.body.append(host);
      const session={id:context.agent.currentId,turns:[turn]};
      const jobs=turn.comparisons.map(c=>({id:c.jobId,created:c.createdAt,status:'success',mode:'preview',
        projectId:context.project.id,turnId:turn.id,sessionId:session.id,settings:{version:'1'}}));
      calls.history=mount(host,{...context,jobs,data:{channels:[]},agent:{currentId:session.id,sessions:[session]}});
    },turn);
    for(const i of [0,1]) {
      await page.locator('#test-builds [data-wk=compare]').nth(i).click();
      await dialog.waitFor();
      assert.equal(await dialog.locator('[data-version][aria-pressed=true]').getAttribute('data-version'),String(i));
      assert.match(await dialog.locator('.rf-line').innerText(),new RegExp(comparisons[i].jobId));
      if (!i) await close();
    }
    await page.evaluate(()=>{calls.history.destroy();document.querySelector('#test-builds').remove()});
    await dialog.waitFor({state:'detached'});
    ok('真实帧双版本、热图与大图、同一时间点、只读复用、构建记录按编号定位和回退',{scores:comparisons.map(r=>r.score)});
    await checkReplica({page,open,saved,close,btn,dialog,shot,fits,waitImage,source,turn,prefix,ok});
    const packaged=await upload('方块跳跃.html',replicaFixture(),true);
    assert.deepEqual([packaged.replica?.textureCount,packaged.replica?.moduleCount,packaged.replica?.sceneCount],[1,1,1]);
    assert.equal(packaged.frames.length,0);
    await open({refs:[packaged]});
    await waitImage('.rf-texture-strip img');
    assert.equal(await dialog.locator('[data-reuse-mode=auto]').getAttribute('aria-pressed'),'true');
    await fits();
    await shot('static-package');
    await dialog.locator('[data-inspect=textures]').click();
    await waitImage('.rf-texture-details img');
    const detail=page.locator('.rf-texture-details');
    assert.equal(await detail.locator('img').evaluate(img=>img.naturalWidth),160);
    assert.match(await detail.innerText(),/assets\/main\/native\/block\.png/);
    assert.match(await detail.innerText(),/assets\/resources\/textures/);
    await page.locator('[data-inventory=modules]').click();
    await page.locator('.rf-assets li').filter({hasText:'JumpController.ts'}).first().locator('button').click();
    await page.locator('.rf-source').getByText(/staticOnlyMarker/).waitFor();
    assert.equal(await page.evaluate(()=>window.staticOnlyMarker||window.__res),undefined);
    await close();
    await page.locator('[data-inventory=scenes]').click();
    assert.match(await page.locator('.rf-inventory-content').innerText(),/1 个场景/);
    await page.locator('.rf-assets li').filter({hasText:'场景坐标'}).first().locator('button').click();
    await page.locator('.rf-source').getByText(/方块/).waitFor();
    await close();await close();await close();
    assert.ok(requests.includes('texture') && requests.includes('section'));
    ok('自制 HTML 实际静态解析、提取原图、模块和场景，读取真实图片及区段接口');
    const sampled=await upload('方块跳跃双屏.html',replicaFixture(true));
    assert.equal(sampled.replica.sampling,'automatic');
    const wide=sampled.replica.survey?.find(s=>s.orientation==='wide');
    assert.ok(sampled.frames.length && sampled.height>sampled.width && wide?.width>wide?.height,
      '未生成横竖屏对照。'+sampled.warnings.join(' '));
    await open({refs:[sampled]});
    await waitImage();
    const snapshot=dialog.locator('[data-survey]').first();
    await snapshot.scrollIntoViewIfNeeded();
    await waitImage('.rf-survey-row img');
    await fits();
    await shot('wide-sample');
    await snapshot.click();
    assert.equal(await page.locator('.rf-zoom-image img').getAttribute('src'),wide.url);
    assert.equal(await page.locator('.rf-zoom-image img').evaluate(async img=>{await img.decode();return img.naturalWidth}),wide.width);
    await close();await close();
    ok('自制响应式 HTML 真实横竖屏采样、补充画面与大图',{main:[sampled.width,sampled.height],wide:[wide.width,wide.height]});
    const oldList=(await api(prefix+'list')).items.map(r=>r.id);
    await open({refs:[sampled]});
    await dialog.locator('[data-verify=original]').click();
    const repeat=page.locator('.rf-verify-detail');
    await repeat.locator('.rf-grade').waitFor({timeout:58000});
    assert.match(await repeat.innerText(),/原件两次采样相似度/);
    assert.doesNotMatch(await repeat.innerText(),/画面达标|当前预览|目标 85 分/);
    assert.equal(await repeat.locator('[data-pair]').count(),sampled.frames.length);
    await repeat.locator('[data-pair]').last().click();
    assert.equal(await repeat.locator('.rf-grid-images img').first().getAttribute('src'),sampled.frames.at(-1).url);
    await close();
    await dialog.locator('[data-verify=history]').click();
    await repeat.locator('[data-verification]').first().click();
    await repeat.locator('.rf-grade').waitFor();
    await repeat.locator('button').filter({hasText:'所有对照记录'}).click();
    await repeat.locator('[data-verification]').first().waitFor();
    await close();await close();
    const pastRuns=(await api(prefix+'history?id='+sampled.id)).items;
    assert.equal(pastRuns[0].subject,'original');assert(!pastRuns[0].jobId);
    assert.deepEqual((await api(prefix+'list')).items.map(r=>r.id),oldList);
    for(const [payload,status] of [[{id:sampled.id,actions:[]},400],[{id:pastRuns[0].id},404]]){
      const response=await fetch(origin+prefix+'repeat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      assert.equal(response.status,status);
    }
    ok('独立原件复测沿用已采样时间轴，历史隔离、不改草稿与主参考、拒绝跨类型或新增手势');
    await page.evaluate(()=>document.documentElement.classList.remove('dark'));
    await page.setViewportSize({width:1280,height:720});
    await open({turn:{...turn,comparisonState:'review'},readOnly:true});
    assert.match(await dialog.locator('.rf-grade').innerText(),/需人工复核/);
    await fits();
    await shot('review-light');
    await close();
    await open({turn:{...turn,comparisonState:'unavailable'},readOnly:true});
    assert.match(await dialog.locator('.rf-pending').innerText(),/之前保存/);
    await close();
    await open({turn:{...turn,comparisonState:'insufficient',comparisons:[{...comparisons[0],usable:false,pairs:[]}]},readOnly:true});
    assert.match(await dialog.locator('.rf-grade').innerText(),/不可评分/);
    assert.match(await dialog.locator('.rf-pair').innerText(),/没有保存/);
    await page.evaluate(()=>{context.project={id:'different'};context.emit('state')});
    await dialog.waitFor({state:'detached'});
    ok('浅色主题、高分复核、对比失败区分历史版本、证据不足与切换工程');
    await page.goto(origin+'/agent?workspace='+project.id+'&environment=local');
    await page.locator('#chat-input').waitFor();
    await page.locator('[data-attach]').click();
    await page.locator('#chat-menu [data-value=uploads]').click();
    await page.locator('#chat-menu [data-action=reference-edit]').click();
    await dialog.locator('[data-static]').check();
    const localFiles=dialog.locator('[data-ref-files]');
    await localFiles.setInputFiles({name:'纯文本查看.html',mimeType:'text/html',buffer:fixture()});
    await dialog.locator('[data-source]').waitFor();
    assert.equal(await dialog.locator('.rf-picture img').count(),0);
    await dialog.locator('[data-reuse-mode=never]').click();
    await btn('save').click();
    await page.locator('.rf-chip').waitFor();
    assert.match(await page.locator('.rf-chip').innerText(),/仅参考/);
    await page.reload();
    await page.locator('.rf-chip [data-action=reference-edit]').click();
    assert.equal(await dialog.locator('[data-reuse-mode=never]').getAttribute('aria-pressed'),'true');
    await dialog.locator('[data-reuse-mode=auto]').click();
    await btn('save').click();
    await page.locator('[data-action=reference-prompt]').click();
    assert.match(await page.locator('#chat-input').inputValue(),/帮我复刻这个可玩广告/);
    await page.locator('#chat-input').fill('');
    await page.locator('[data-action=reference-remove]').click();
    await page.locator('input[data-upload]').setInputFiles({name:'对话首屏.png',mimeType:'image/png',buffer:png});
    await page.locator('.rf-chip').waitFor();
    await page.locator('.rf-chip [data-action=reference-edit]').click();
    await dialog.locator('[data-round="0"]').click();
    await btn('save').click();
    await page.locator('#chat-input').fill('保留提示词，不发送');
    await page.reload();
    await page.locator('.rf-chip').waitFor();
    assert.match(await page.locator('.rf-chip').innerText(),/仅对比/);
    assert.equal(await page.locator('#chat-input').inputValue(),'保留提示词，不发送');
    await page.locator('#tool-content').getByText('正在加载产物…',{exact:true}).waitFor({state:'hidden'});
    await shot('chat-draft');
    await page.locator('.rf-chip [data-action=reference-edit]').click();
    await btn('library').click();
    await dialog.locator('[data-item="'+mainRef.id+'"]').click();
    await btn('primary').click();
    await waitImage();
    await fits();
    await shot('chat-modal');
    await btn('save').click();
    await dialog.waitFor({state:'detached'});
    assert.equal(await page.locator('.rf-chip').count(),2);
    ok('本机 Agent 菜单、静态 HTML、直接上传图片、草稿刷新、选取已解析文件、切换主参考');
    if (realRecording) {
      const bytes=await recordWebm(page);
      await page.locator('input[data-upload]').setInputFiles({name:'浏览器录制.webm',mimeType:'video/webm',buffer:bytes});
      const chip=page.locator('.rf-chip').filter({hasText:'浏览器录制.webm'});
      await chip.locator('[data-action=reference-edit]').click();
      await btn('primary').click();
      await waitImage();
      const shots=await dialog.locator('[data-frame]').count();
      assert.ok(shots>1);
      await fits();
      await shot('chat-recording');
      await close();
      ok('可选现场录制 VP8 WebM，经真实对话上传后查看关键帧',{bytes:bytes.length,frames:shots});
    }
    // Last, feed a completed read-only turn to the real conversation page.
    // The texture and section requests still resolve against the local project.
    const state=await api('/api/projects/'+project.id+'/agent/state');
    const currentId='abcdef000001', created=new Date().toISOString();
    const history={id:'abcdef000002',created,status:'completed',message:'帮我复刻这个可玩广告',
      references:[packaged],referenceOptions:{primaryId:packaged.id,importTextures:true,compare:false},
      replica:{referenceId:packaged.id,state:'review',textureCount:1,moduleCount:1,sceneCount:1,importedCount:1,
        usedCount:null,staticCount:1,readModules:['JumpController.ts'],warnings:['未取得运行时可见节点记录。']}};
    Object.assign(state,{currentId,sessions:[{id:currentId,created,title:'历史附件回看',turns:[history]}]});
    await page.route('**/agent/state',route=>route.fulfill({json:state}));
    await page.addInitScript(state=>{
      const Live=window.EventSource;
      window.EventSource=class {
        constructor(url,...options) {
          if (!url.endsWith('/agent/events')) return new Live(url,...options);
          queueMicrotask(()=>{this.onopen?.();this.onmessage?.({data:JSON.stringify(state)})});
        }
        close() {}
      };
    },state);
    await page.reload();
    const proofCard=page.locator('.pc-chat .rf-replica-card');
    await proofCard.waitFor();
    assert.match(await proofCard.innerText(),/尚未核验/);
    assert.equal(await proofCard.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await shot('chat-proof');
    await proofCard.click();
    assert.match(await dialog.locator('.rf-proof').innerText(),/JumpController\.ts/);
    await btn('refs').click();
    assert.equal(await dialog.locator('.rf-texture-strip img').evaluate(async img=>{await img.decode();return img.naturalWidth}),160);
    await close();
    await page.setViewportSize({width:390,height:844});
    await proofCard.waitFor();
    assert.equal(await proofCard.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await proofCard.click();
    await fits();
    await close();
    ok('受控历史回合经真实 Agent 卡片进入复用记录和素材明细');
    assert.deepEqual(errors,[]);
    assert.deepEqual(blocked,[]);
    assert.equal(runtime.rows.length,0);
    const report={checks,images,requests,errors,blocked,modelCalls:runtime.rows.length,realRecording};
    fs.writeFileSync(path.join(home,'results.json'),JSON.stringify(report,null,2));
    for(const file of [...images,'results.json']) fs.copyFileSync(path.join(home,file),path.join(out,file));
    console.log(home);
  } catch (error) {
    if(page) {
      await page.screenshot({path:path.join(home,'failed.png')}).catch(()=>{});
      console.log('状态',await page.locator('.rf-message').allTextContents().catch(()=>[]));
    }
    console.log(home,errors);
    throw error;
  } finally {await browser?.close();app.stop();app.closeAllConnections()}
}
// Controlled metadata and original PNG fixtures for pagination, hostile values
// and sparse historical records. No request is sent to an agent.
async function checkReplica({page,open,saved,close,btn,dialog,shot,fits,waitImage,source,turn,prefix,ok}) {
  const {samplePng}=require('./test-reference-media.cjs');
  const id='ab0123456789';
  const script='<script>window.inventoryExecuted=true</script>';
  const textureBase=prefix+'texture?id='+id+'&index=';
  const textures=Array.from({length:27},(_,index)=>({
    index,name:'方块-'+index+'.png',path:'assets/tiles/block-'+index+'.png',key:'Tile_'+index,
    width:160,height:96,mime:'image/png',source:'自制测试图集',size:samplePng(1,index%8).length,
    sha256:'a'.repeat(64),url:textureBase+index,
  }));
  textures[24].url='https://outside.invalid/forbidden.png';
  textures[25].url=textureBase+'25&extra=1';
  textures[25].path='<img onerror="window.inventoryExecuted=true" src="https://outside.invalid/asset">';
  const modules=Array.from({length:22},(_,i)=>({name:i?'方块控制器 '+i:'入口模块',section:i,size:script.length}));
  const data={...source,id,textures,sections:modules.map(({name,size})=>({name,size})),replica:{
    version:1,format:'受控样例',textureCount:textures.length,moduleCount:modules.length,
    sceneCount:2,summary:'两个场景，主菜单与方块跳跃。',modules,folder:'assets/resources/demo',
  }};
  const compact=await page.evaluate(async ref=>(await import('/portal/chat/references.js')).compactRefs([ref])[0],data);
  assert.equal(compact.textures.length,12);
  assert.equal(compact.replica.modules.length,16);
  const match=url=>url.pathname.startsWith(prefix) && url.searchParams.get('id')===id;
  const sections=[];
  await page.route(match,route=>{
    const url=new URL(route.request().url());
    if (url.pathname.endsWith('/detail')) return route.fulfill({json:data});
    if (url.pathname.endsWith('/texture')) return route.fulfill({contentType:'image/png',body:samplePng(1,Number(url.searchParams.get('index'))%8)});
    if (url.pathname.endsWith('/section')) {
      sections.push(url.search);
      const offset=Number(url.searchParams.get('offset')), text=offset?'第二页':script;
      return route.fulfill({json:{name:'入口模块',text,offset,total:script.length+3,next:offset?null:script.length}});
    }
    return route.abort();
  });
  await page.setViewportSize({width:1280,height:840});
  await open({refs:[compact]});
  await dialog.locator('[data-inspect=textures]').click();
  const inventory=page.locator('.rf-inventory'), details=inventory.locator('.rf-texture-details');
  await waitImage('.rf-texture-details img');
  assert.equal(await inventory.locator('[data-texture]').count(),24);
  assert.match(await details.innerText(),/160 × 96/);
  assert.match(await details.innerText(),/自制测试图集/);
  await fits();
  await shot('textures');
  await inventory.locator('[data-more]').click();
  assert.equal(await inventory.locator('[data-texture] img').count(),1);
  await inventory.locator('[data-texture="25"]').click();
  assert.equal(await details.locator('img').count(),0);
  assert.match(await details.innerText(),/inventoryExecuted/);
  await inventory.locator('input').fill('block-26');
  assert.match(await details.innerText(),/assets\/tiles\/block-26\.png/);
  await page.setViewportSize({width:320,height:640});
  await waitImage('.rf-texture-details img');
  await fits();
  await shot('textures-narrow');
  await inventory.locator('[data-inventory=modules]').click();
  assert.equal(await inventory.locator('[data-section]').count(),22);
  await inventory.locator('input').fill('入口');
  assert.equal(await inventory.locator('[data-section]:visible').count(),1);
  await fits();
  await inventory.locator('[data-section="0"]').click();
  await page.locator('.rf-source').getByText('inventoryExecuted',{exact:false}).waitFor();
  assert.equal(await page.locator('.rf-source script,.rf-source iframe').count(),0);
  assert.equal(await page.evaluate(()=>window.inventoryExecuted),undefined);
  await page.locator('[data-next]').click();
  await page.locator('.rf-source').getByText('第二页').waitFor();
  assert.deepEqual(sections,['?id='+id+'&index=0&offset=0','?id='+id+'&index=0&offset='+script.length]);
  await close();
  await inventory.locator('[data-inventory=scenes]').click();
  assert.match(await inventory.innerText(),/主菜单与方块跳跃/);
  await close();
  await fits();
  await close();
  ok('受控原图分页、搜索、路径与来源、外站拦截、代码分段纯文本和场景摘要');

  for (const [mode,value] of [['always',true],['never',false],['auto',undefined]]) {
    await open({refs:[compact],options:{primaryId:id,importTextures:!value}});
    await dialog.locator('[data-reuse-mode='+mode+']').click();
    await btn('save').click();
    const result=await saved();
    assert.equal(result.options.importTextures,value);
    assert.equal(Object.hasOwn(result.options,'importTextures'),value!==undefined);
    const payload=await page.evaluate(async result=>{
      const {makePayload}=await import('/portal/chat/drafts.js');
      return makePayload({text:'帮我复刻这个可玩广告',uploads:[],skills:[],files:[],conversations:[],
        references:result.refs,referenceOptions:result.options});
    },result);
    assert.deepEqual(payload.referenceIds,[id]);
    assert.equal(payload.referenceOptions.importTextures,value);
    assert.equal(payload.references,undefined);
  }
  ok('原图复用三态保存及提交参数，自动模式省略字段，仅传引用编号');
  const proof={...turn,references:[compact],referenceOptions:{primaryId:id,target:85,importTextures:true},
    comparisons:[{...turn.comparisons[0],referenceId:id,score:48}],comparisonState:'matched',
    replica:{...data.replica,referenceId:id,state:'imported',importedCount:23,usedCount:null,staticCount:19,
      readModules:['入口模块','入口模块'],skills:['交互检查'],warnings:['有 4 张纹理未写入。']}};
  await page.evaluate(turn=>{
    document.querySelector('.chat-bubble').innerHTML=mod.referenceCard(turn);
    context.currentSession={turns:[turn]};
  },proof);
  const card=page.locator('.rf-replica-card');
  assert.match(await card.innerText(),/写入 23 张.*尚未核验.*读取 1 个模块/);
  assert.match(await card.innerText(),/4 张纹理未写入/);
  assert.doesNotMatch(await page.locator('.rf-result').innerText(),/画面达标/);
  const initialPane=await card.getAttribute('data-reference-pane');
  await open({turn:proof,readOnly:true,initialPane});
  const report=dialog.locator('.rf-proof');
  assert.match(await report.innerText(),/画面未通过/);
  await fits();
  for (const [state,usedCount] of [['review',0],['verified',7]]) {
    await page.evaluate(values=>{Object.assign(context.currentSession.turns[0].replica,values);context.emit('agent')},
      {state,usedCount,usedIndices:usedCount?[1,2,3,4,5,6,26]:[]});
    assert.match(await report.locator('.rf-metrics').innerText(),new RegExp(usedCount+' 张'));
    assert.match(await report.innerText(),/源码提及 19 张/);
    assert.match(await report.innerText(),/画面未通过/);
  }
  await page.setViewportSize({width:1280,height:820});
  await fits();
  await shot('replica-proof');
  await report.locator('[data-used-images]').click();
  await inventory.locator('[data-observed]').waitFor();
  assert.equal(await inventory.locator('[data-texture]').count(),7);
  assert.match(await inventory.innerText(),/方块-26\.png/);
  await inventory.locator('[data-observed]').uncheck();
  assert.equal(await inventory.locator('[data-texture]').count(),24);
  await close();
  await report.locator('[data-rf=comparison]').click();
  assert.match(await dialog.locator('.rf-grade').innerText(),/画面未通过/);
  await btn('refs').click();
  assert.equal(await dialog.locator('[data-reuse-mode=always]').isDisabled(),true);
  await btn('save').click();
  assert.equal((await saved()).options.importTextures,true);
  await open({turn:{id:proof.id,references:[source],referenceOptions:{primaryId:source.id}},readOnly:true});
  await page.evaluate(({turn,originalReferenceId})=>{
    context.currentSession.turns=[{...turn,originalReferenceId}];
    context.emit('agent');
  },{turn:proof,originalReferenceId:source.id});
  assert.equal(await dialog.locator('[data-rf=select]').getAttribute('data-id'),compact.id);
  assert.equal(await dialog.locator('[data-reuse-mode=always]').getAttribute('aria-pressed'),'true');
  await close();
  await page.unroute(match);
  ok('受控复用记录、实时更新、未知与零、工具显式读取、低分和只读回填');

  // Controlled viewport metadata, plus the real local report and heatmap
  // recorded for version one. One view failing must remain visible at 100.
  const original=turn.references[0], secondary=turn.comparisons[0];
  const reportId=secondary.id;
  const wide={orientation:'wide',width:844,height:390};
  const mixed={...turn,comparisonState:'matched',referenceOptions:{...turn.referenceOptions,target:100},
    comparisons:[{...secondary,score:100,usageCount:7,views:[{...wide,score:48,usable:true,reportId}]}],
    replica:{...proof.replica,referenceId:original.id,surveys:[{
      orientation:'tall',width:390,height:844,selected:true,frames:original.frames,readyMs:700,
      actions:[{type:'tap',x:.4,y:.3,atMs:200}],warnings:['受控画面。'],
    }]}};
  await open({turn:mixed,readOnly:true,initialPane:'replica'});
  assert.match(await report.innerText(),/横屏未通过/);
  await dialog.locator('.rf-survey-row details summary').click();
  assert.match(await dialog.locator('.rf-survey-row').innerText(),/40%.*30%/);
  await dialog.locator('[data-survey]').first().click();
  assert.equal(await page.locator('.rf-zoom-image img').getAttribute('src'),original.frames[0].url);
  await close();
  await page.setViewportSize({width:320,height:640});
  await fits();
  await btn('comparison').click();
  assert.match(await dialog.locator('.rf-grade').innerText(),/横屏未通过/);
  assert.match(await dialog.locator('.rf-comparison-summary').innerText(),/观察到 7 张原图/);
  await dialog.locator('[data-view]').first().click();
  await waitImage('.rf-view-detail .rf-grid-images img');
  assert.equal(await page.locator('.rf-view-detail [data-picture="2"] img').getAttribute('src'),secondary.pairs[0].heatmapUrl);
  await fits();
  await close();await close();
  await page.setViewportSize({width:1280,height:820});
  ok('受控横竖屏选取、操作和大图，补充视图低分及真实分屏报告读取');
}
main().catch(error=>{console.error(error);process.exitCode=1});
