'use strict';
// Isolated browser harness. The host context is deliberately minimal, all
// project and library requests still go through the real loopback HTTP server.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const tmp=path.resolve(__dirname,'../.local/media');
fs.mkdirSync(tmp,{recursive:true});
const home=fs.mkdtempSync(path.join(tmp,'browser-'));
process.env.PLAYCRAFT_HOME=home;
delete process.env.PLAYCRAFT_MEDIA_ENDPOINT;
delete process.env.PLAYCRAFT_MEDIA_TOKEN;
const {createStudio}=require('../server/index.cjs');
const {openBrowser}=require('./browser.cjs');
const {waitForMedia}=require('./test-media-wait.cjs');
const app=createStudio({demo:false,agentOptions:{file:null}});
const pageErrors=[],passed=[];
const fixture=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
let browser,page,project,base;
async function check(name,fn){await fn();passed.push(name);console.log('✓ '+name)}
async function boot(){
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+app.address().port;
  const res=await fetch(base+'/api/projects',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'素材浏览器测试',kind:'starter',build:false})});
  project=(await res.json()).project;
  assert.ok(project?.id);
  browser=await openBrowser();
  page=await browser.newPage({viewport:{width:1380,height:840},locale:'zh-CN',colorScheme:'dark'});
  page.setDefaultTimeout(9000);
  page.on('console',msg=>{if(['error','warning'].includes(msg.type()))console.log('浏览器 '+msg.text().slice(0,300))});
  page.on('pageerror',error=>{pageErrors.push(error.message);console.error(error)});
  // Keep the isolated host under the same CSP and import map as the real portal.
  const portal=await fetch(base+'/asset-library');
  assert.ok(portal.ok);
  const policy=portal.headers.get('content-security-policy');
  assert.match(policy,/script-src 'self'/);
  assert.doesNotMatch(policy,/'unsafe-eval'/);
  const map=(await portal.text()).match(/<script type="importmap">[^<]*<\/script>/)?.[0];
  assert.ok(map,'素材库缺少 import map');
  await page.route(base+'/media-test',r=>r.fulfill({
    status:200,contentType:'text/html; charset=utf-8',headers:{'content-security-policy':policy},
    body:'<!doctype html><html lang="zh-CN" class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+map+'<script src="/vendor/lucide.js"></script><link rel="stylesheet" href="/portal/media.css"><link rel="stylesheet" href="/portal/params.css"><style>html{font-family:system-ui;color-scheme:dark}body{margin:0;background:#0f172a}main{height:100dvh;display:flex;overflow:hidden;min-width:0}</style><body><main></main></body></html>'
  }));
  await page.addInitScript(()=>{
    window.mediaPolicyViolations=[];
    document.addEventListener('securitypolicyviolation',event=>{
      window.mediaPolicyViolations.push({directive:event.effectiveDirective,blocked:event.blockedURI});
    });
  });
  const response=await page.goto(base+'/media-test');
  assert.equal(await response.headerValue('content-security-policy'),policy);
  await page.evaluate(async project=>{
    const api=op=>'/api/projects/'+project.id+'/'+op;
    const request=async(url,body)=>{
      const res=await fetch(url,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
      const data=await res.json();
      if(!res.ok)throw new Error(data.error||'请求失败');
      return data;
    };
    window.events=[];window.notices=[];
    const icon=(key,size=16)=>{
      const name=key.replace(/(^|-)([a-z0-9])/g,(_,pre,c)=>c.toUpperCase());
      const vector=lucide.icons[name]||lucide.icons.File;
      const svg=lucide.createElement(vector);
      svg.setAttribute('height',size);svg.setAttribute('width',size);return svg.outerHTML;
    };
    window.host={api,request,project,view:'assets',detail:{},icon,refresh:()=>request('/api/state'),emit:(event,payload)=>events.push({event,payload}),
      toast:(message,type)=>notices.push({message,type}),open:async page=>events.push({event:'open',page})};
    window.media=await import('/portal/media.js');
    window.lib=media.mount(document.querySelector('main'),host);
  },project);
}
const act=(name,prefix='main')=>page.locator(prefix+' [data-act="'+name+'"]').first();
const popup=()=>page.locator('[role="dialog"]').last();
const shot=async name=>page.screenshot({path:path.join(tmp,name+'.png')});
async function library(){
  await check('空状态、默认目录及新建目录',async()=>{
    await page.getByText('开始整理你的素材库').waitFor();
    await shot('empty');
    await act('defaults').click();
    await page.locator('[data-path="图片/图标"]').waitFor();
    await act('new-folder').click();
    await popup().locator('input[name=name]').fill('用于测试');
    await popup().locator('[data-act=accept]').click();
    await page.locator('[data-path="用于测试"]').waitFor();
  });
  await check('批量上传、重复提示、存副本和预览',async()=>{
    await act('upload').click();
    await page.locator('[data-files]').setInputFiles(['图标.png','第二张.png'].map(name=>({name,mimeType:'image/png',buffer:fixture})));
    await page.locator('[data-field=action]').waitFor();
    await page.locator('[data-field=action]').selectOption('copy');
    await page.locator('[data-field=tags]').first().fill('角色, 背景');
    await popup().locator('[data-act=recommend]').click();
    await waitForMedia(page,()=>document.querySelector('[data-field=tags]')?.value.includes('1×1'));
    assert.match(await page.locator('[data-field=tags]').first().inputValue(),/角色.*背景.*PNG/);
    await shot('upload');
    await act('upload','.pm-upload').click();
    await page.locator('.pm-card').nth(1).waitFor();
    await page.locator('.pm-card').first().locator('[data-act=open]').click();
    await page.locator('.pm-preview img').waitFor();
    await waitForMedia(page,()=>document.querySelector('.pm-preview img').naturalWidth===1);
    await shot('preview');
    await page.keyboard.press('Escape');
  });
  await check('关键字、标签、列表、编辑与工程导入',async()=>{
    const search=page.locator('main [data-filter=search]');
    await search.fill('图标');
    assert.equal(await page.locator('.pm-card').count(),1);
    await search.clear();
    await page.locator('main [data-filter=tag]').selectOption('角色');
    assert.equal(await page.locator('.pm-card').count(),1);
    await act('list').click();
    await act('edit').click();
    await popup().locator('input[name=stem]').fill('红心');
    await popup().locator('[data-act=accept]').click();
    await page.locator('.pm-card').getByText('红心.png').waitFor();
    await act('select').click();
    await act('import').click();
    await popup().locator('[data-act=accept]').click();
    await waitForMedia(page,()=>events.some(e=>e.event==='fileChanged'));
    assert.ok(fs.readFileSync(path.join(project.directory,'assets/resources/playcraft/红心.png')).equals(fixture));
    await page.locator('main [data-filter=tag]').selectOption('');
    await act('grid').click();
  });
  await check('聊天上下文选择器、取消和文件复用',async()=>{
    await page.evaluate(()=>{window.pickerPromise=media.pickAssets(host,{mode:'context'})});
    await page.locator('.pm-picker .pm-card').nth(1).waitFor();
    await act('all','.pm-picker').click();
    await shot('picker');
    await act('import','.pm-picker').click();
    const files=await page.evaluate(()=>window.pickerPromise);
    assert.equal(files.length,2);
    assert.ok(files.some(x=>x.reused));
    await page.evaluate(()=>{window.pickerPromise=media.pickAssets(host,{mode:'context'})});
    await page.locator('.pm-picker').waitFor();await page.keyboard.press('Escape');
    assert.deepEqual(await page.evaluate(()=>window.pickerPromise),[]);
    // The shell swaps the active project while a picker is still mounted.
    // Capturing the click must close this stale dialog before any request.
    const imports=[];
    const collect=r=>{if(r.url().endsWith('/media/import'))imports.push(r.url())};
    page.on('request',collect);
    await page.evaluate(()=>{window.pickerPromise=media.pickAssets(host,{mode:'context'})});
    await page.locator('.pm-picker .pm-card').nth(1).waitFor();
    await act('all','.pm-picker').click();
    await page.evaluate(()=>{window.prevProject=host.project;host.project={id:'different-project'}});
    await act('import','.pm-picker').click();
    assert.deepEqual(await page.evaluate(()=>window.pickerPromise),[]);
    await page.evaluate(()=>{host.project=window.prevProject});
    page.off('request',collect);
    assert.equal(imports.length,0);
  });
  await check('目录上传保留路径、批量下载和窄窗口',async()=>{
    const source=path.join(home,'上传目录','一级','二级');
    fs.mkdirSync(source,{recursive:true});
    fs.writeFileSync(path.join(source,'图标.png'),fixture);
    fs.writeFileSync(path.join(source,'图标.png.meta'),JSON.stringify({ver:'1.0.0',importer:'image',uuid:'7e5c6a54-53c0-40fb-8cc1-94f496c8ab62',subMetas:{}}));
    fs.writeFileSync(path.join(source,'布局.json'),'{"type":"test"}');
    await act('upload').click();
    await page.locator('[data-directory]').setInputFiles(path.join(home,'上传目录'));
    await page.locator('.pm-queue tbody tr').nth(1).waitFor();
    await act('upload','.pm-upload').click();
    await page.locator('[data-path="上传目录/一级/二级"]').waitFor();
    await page.locator('[data-path="上传目录/一级/二级"] button[data-act=folder]').click();
    await page.locator('.pm-card input').first().click();
    await act('all').click();
    const [download]=await Promise.all([page.waitForEvent('download'),act('download').click()]);
    assert.equal(download.suggestedFilename(),'playcraft-assets.zip');
    await act('clear').click();
    await page.locator('[data-path="*"] button[data-act=folder]').click();
    await shot('library');
    await page.setViewportSize({width:390,height:760});
    await shot('narrow');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    await act('show-tree').click();
    await page.locator('[data-path="*"] button[data-act=folder]').click();
    await page.setViewportSize({width:1380,height:840});
  });
  await check('整组导入目录与 ZIP，保留子目录文件名',async()=>{
    await page.locator('[data-path="上传目录"] button[data-act=folder]').click();
    const [download]=await Promise.all([page.waitForEvent('download'),act('download-folder').click()]);
    const entries=require('fflate').unzipSync(fs.readFileSync(await download.path()));
    assert.deepEqual(Object.keys(entries).sort(),['上传目录/一级/二级/图标.png','上传目录/一级/二级/图标.png.meta','上传目录/一级/二级/布局.json'].sort());
    await act('import-folder').click();
    await popup().locator('[data-act=accept]').waitFor();
    await shot('folder-import');
    await popup().locator('[data-act=accept]').click();
    await waitForMedia(page,()=>events.some(e=>e.event==='fileChanged'&&e.payload.paths?.some(p=>p.endsWith('上传目录/一级/二级/图标.png'))));
    assert.ok(fs.readFileSync(path.join(project.directory,'assets/resources/playcraft/上传目录/一级/二级/图标.png')).equals(fixture));
    assert.equal(JSON.parse(fs.readFileSync(path.join(project.directory,'assets/resources/playcraft/上传目录/一级/二级/图标.png.meta'),'utf8')).uuid,'7e5c6a54-53c0-40fb-8cc1-94f496c8ab62');
    await page.locator('[data-path="*"] button[data-act=folder]').click();
  });
}
async function studio(){
  const st=()=>page.locator('.pm-studio').last();
  const ctl=name=>st().locator('form [name="'+name+'"]');
  const button=name=>st().locator('[data-act="'+name+'"]').first();
  const enter=async (kind,options={})=>{
    await page.evaluate(opt=>{window.studioDone=media.openStudio(host,opt)}, {kind,...options});
    await st().waitFor();
  };
  const leave=async()=>{
    await button('back').click();
    await page.locator('.pm-studio').waitFor({state:'detached'});
  };
  const gen=async (mode='generate')=>{
    const prior=await page.evaluate(async()=> (await host.request(host.api('media/tasks'))).tasks[0]?.id);
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/media/local')&&r.request().method()==='POST',{timeout:20000}),button(mode).click()]);
    const receipt=await response.json();
    assert.ok(response.ok(),receipt.error);
    const task=receipt.task;
    await st().locator('.pm-studio-busy').waitFor({state:'hidden'});
    assert.equal(task.id!==prior,true,JSON.stringify({task,prior}));
    assert.equal(task.status,'completed',JSON.stringify(task));
    return task;
  };
  const item=async output=>page.evaluate(async id=>(await host.request(host.api('media/list'))).items.find(x=>x.id===id),output.id);
  const bytes=async output=>{
    const res=await fetch(base+'/api/projects/'+project.id+'/media/file?id='+output.id);
    assert.equal(res.status,200);
    return Buffer.from(await res.arrayBuffer());
  };
  const decoded=async output=>page.evaluate(async id=>{
    const source=await fetch(host.api('media/file?id='+id));
    const bmp=await createImageBitmap(await source.blob());
    const canvas=new OffscreenCanvas(bmp.width,bmp.height),g=canvas.getContext('2d');
    g.drawImage(bmp,0,0);
    const {data}=g.getImageData(0,0,bmp.width,bmp.height);
    const visible=data.filter((v,i)=>i%4===3&&v).length;
    const alpha=data.filter((_,i)=>i%4===3);
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',alpha))).join('.');
    return {w:bmp.width,h:bmp.height,visible,hash};
  },output.id);
  const choose=async(name,value)=>{
    const field=ctl(name);
    await field.evaluate(el=>{for(let node=el;node;node=node.parentElement)if(node.tagName==='DETAILS')node.open=true});
    return field.selectOption(value);
  };
  const pack=async(name,download=false)=>{
    await button('package').click();
    await popup().locator('input[name=name]').fill(name);
    if(download)await popup().locator('[name=download]').check();
    const [res,zip]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/media/bundle'),{timeout:45000}),
      download?page.waitForEvent('download',{timeout:45000}):null,
      popup().locator('[data-act=accept]').click()
    ]);
    const out=await res.json();assert.ok(res.ok(),JSON.stringify(out));
    await st().getByText('已存为 '+out.path).waitFor();
    if(zip){
      const zipBytes=fs.readFileSync(await zip.path());
      const content=require('fflate').unzipSync(zipBytes);
      assert.equal(Object.keys(content).length,out.items.length);
      assert.ok(content[out.path+'/manifest.json']);
      if(out.path==='跳跃动作.aiimage'){
        fs.writeFileSync(path.join(tmp,'animation.aiimage.zip'),zipBytes);
        for(const [name,data] of Object.entries(content)){
          assert.match(name,/^跳跃动作\.aiimage\/(?:manifest\.json|layout\.json|sprite\.png|frames\/frame_\d{3}\.png)$/);
          const target=path.join(home,'reimport',name);
          fs.mkdirSync(path.dirname(target),{recursive:true});
          fs.writeFileSync(target,data);
        }
      }
    }
    const manifest=JSON.parse((await bytes(out.items.find(x=>x.name==='manifest.json'))).toString());
    return {...out,manifest};
  };
  let blue,red,audio,video;
  await check('图片工作室、宽高比、文字改色与导入实际 PNG',async()=>{
    await act('studio-image').click();
    await st().waitFor();await shot('image-empty');
    await ctl('prompt').fill('蓝色水晶');
    await st().locator('[data-ratio="16:9"]').click();
    const a=await gen();
    await waitForMedia(page,()=>document.querySelector('.pm-stage img')?.naturalWidth===768);
    blue=await item(a.outputs[0]);
    await shot('image');
    await ctl('prompt').fill('红色爱心');
    const b=await gen();
    red=await item(b.outputs[0]);
    assert.notEqual(blue.hash,red.hash);
    await button('adopt').click();
    await popup().locator('[data-act=accept]').click();
    await page.getByText('已导入 1 个文件').waitFor();
    const content=fs.readFileSync(path.join(project.directory,'assets/resources/playcraft',red.name));
    assert.equal(content.readUInt32BE(16),768);assert.equal(content.readUInt32BE(20),432);
    const imagePack=await pack('图标参考');
    assert.equal(imagePack.manifest.generation.outputFile,'image.png');
    assert.equal(imagePack.manifest.generation.kind,'image-studio');
    await leave();
    await page.locator('[data-path="图标参考.aiimage"] button[data-act=folder]').click();
    await act('preview-package').click();
    await waitForMedia(page,()=>document.querySelector('.pm-preview img')?.naturalWidth===768);
    await page.keyboard.press('Escape');
    await page.locator('[data-path="*"] button[data-act=folder]').click();
  });
  await check('裁剪、翻转、WebP、双图比较和手绘草图',async()=>{
    await enter('image',{items:[blue]});
    await ctl('width').fill('128');await ctl('height').fill('128');
    await ctl('rotate').selectOption('90');await ctl('flipX').check();await ctl('format').selectOption('webp');
    const task=await gen();
    assert.equal(task.outputs[0].mime,'image/webp',JSON.stringify(task));
    await waitForMedia(page,()=>document.querySelector('.pm-stage img')?.naturalHeight===128);
    await leave();
    await enter('image',{items:[blue,red]});
    await ctl('operation').selectOption('diff');
    const diff=await gen();
    assert.equal(diff.outputs[1].mime,'application/json');
    assert.match(await st().locator('.pm-selected-result').innerText(),/差异像素/);
    await button('sketch').click();
    const box=await page.locator('.pm-sketch canvas').boundingBox();
    await page.mouse.move(box.x+40,box.y+45);await page.mouse.down();
    await page.mouse.move(box.x+150,box.y+200);await page.mouse.up();
    await popup().locator('[data-act=use]').click();
    await st().getByText('手绘草图.png').waitFor();
    await leave();
  });
  await check('分屏透明度往返与亮度分层的像素覆盖',async()=>{
    const original=await decoded(red);
    await enter('image',{items:[red]});
    await choose('alpha','split');
    const split=(await gen()).outputs[0];
    assert.equal((await decoded(split)).w,original.w*2);
    await leave();await enter('image',{items:[await item(split)]});
    await choose('alpha','merge');
    assert.deepEqual(await decoded((await gen()).outputs[0]),original);
    await leave();await enter('image',{items:[red]});
    await choose('operation','layers');
    const layers=(await gen()).outputs;
    assert.equal(layers.length,3);
    const results=await Promise.all(layers.map(decoded));
    assert.equal(results.reduce((n,r)=>n+r.visible,0),original.visible);
    await shot('layers');await leave();
  });
  await check('边缘连通抠图、色键移除、裁透明边和处理失败重试',async()=>{
    const source=await page.evaluate(async()=>{
      const c=document.createElement('canvas');c.width=40;c.height=32;
      const g=c.getContext('2d');g.fillStyle='#00ff00';g.fillRect(0,0,40,32);
      g.fillStyle='#0000ff';g.fillRect(5,4,30,24);g.fillStyle='#00ff00';g.fillRect(10,10,4,4);
      return (await host.request(host.api('media/upload'),{name:'带孔色块.png',data:c.toDataURL().split(',')[1]})).item;
    });
    await enter('image',{items:[source]});
    await choose('remove','edge');await ctl('trim').check();
    const edge=await decoded((await gen()).outputs[0]);
    assert.deepEqual([edge.w,edge.h,edge.visible],[30,24,720]);
    await choose('remove','green');
    const keyed=await decoded((await gen()).outputs[0]);
    assert.deepEqual([keyed.w,keyed.h,keyed.visible],[30,24,704]);
    await ctl('tolerance').fill('255');
    const [failure]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/media/local')),button('generate').click()]);
    assert.equal((await failure.json()).task.status,'failed');
    await st().getByText('处理结果完全透明，请降低容差').waitFor();
    await ctl('tolerance').fill('10');
    assert.equal((await decoded((await gen()).outputs[0])).visible,704);
    await leave();
  });
  await check('合成音效、可解码 WAV、BGM、混音与频谱',async()=>{
    await act('studio-audio').click();await st().waitFor();await shot('audio-empty');
    await ctl('prompt').fill('清脆的金币拾取声');
    const a=await gen();
    audio=await item(a.outputs[0]);
    assert.equal(audio.mime,'audio/wav');
    await waitForMedia(page,()=>document.querySelector('.pm-stage audio')?.duration>.1);
    await shot('audio');
    const audioPack=await pack('提示声音');
    assert.equal(audioPack.path,'提示声音.aiaudio');assert.equal(audioPack.manifest.generation.outputFile,'audio.wav');
    await ctl('bgm').fill('轻快休闲的森林配乐');await ctl('bpm').fill('120');
    const b=await gen('bgm');
    const music=await item(b.outputs[0]);
    assert.ok(music.size>audio.size);
    await leave();
    await page.locator('[data-path="提示声音.aiaudio"] button[data-act=folder]').click();
    await act('preview-package').click();
    await waitForMedia(page,()=>document.querySelector('.pm-preview audio')?.duration>.1);
    await page.keyboard.press('Escape');
    await page.locator('[data-path="*"] button[data-act=folder]').click();
    await enter('audio',{items:[audio,music]});
    await button('spectral').click();await ctl('to').fill('1');
    await ctl('high').fill('3');
    const mixed=await gen();
    assert.equal(mixed.outputs[0].size,88244);
    await shot('spectrum');
    await button('board').click();
    await popup().locator('[data-act=pad]').first().click();
    await popup().locator('[data-act=stop]').click();
    await page.keyboard.press('Escape');await leave();
  });
  await check('音效板替换、保存、重新打开及加载 8 个按键',async()=>{
    await enter('audio');await button('board').click();
    await popup().locator('select[data-index="0"]').selectOption(audio.id);
    await popup().locator('[data-act=save]').click();
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/media/upload')),popup().locator('[data-act=accept]').click()]);
    const board=(await response.json()).item,config=JSON.parse((await bytes(board)).toString());
    assert.equal(config.ids.length,8);assert.equal(config.ids[0],audio.id);
    await page.locator('.pm-pads').waitFor({state:'detached'});
    await leave();await enter('audio');await button('board').click();
    await popup().locator('select[data-board]').selectOption(board.id);
    await popup().locator('[data-act=load]').click();
    await popup().getByText(audio.name,{exact:false}).first().waitFor();
    assert.equal(await popup().locator('select[data-index="0"]').inputValue(),audio.id);
    await shot('soundboard');await page.keyboard.press('Escape');await leave();
  });
  await check('音频拼接、批处理、截取、倒放和 8 位 WAV 采样',async()=>{
    await enter('audio',{items:[audio,audio]});await choose('combine','concat');
    await choose('bits','8');await choose('rate','16000');await ctl('reverse').check();
    const single=decodedWav(await bytes(audio));
    const merged=await bytes((await gen()).outputs[0]);
    assert.equal(merged.readUInt16LE(34),8);assert.equal(merged.readUInt32LE(24),16000);
    assert.ok(Math.abs((merged.length-44)/16000-single*2)<.002);
    await choose('combine','batch');await ctl('from').fill('0.01');await ctl('to').fill('0.08');
    const batch=await gen();
    assert.equal(batch.outputs.length,2);assert.ok(batch.outputs.every(o=>o.size===1164));
    await leave();
    function decodedWav(b){return (b.length-44)/b.readUInt32LE(28)}
  });
  await check('图集分析、手动切片、JSON 与打包下载',async()=>{
    await enter('sprite');
    await ctl('cols').fill('2');await ctl('rows').fill('2');
    const task=await gen();
    assert.equal(task.outputs.length,6);
    await shot('sprite');
    const [download]=await Promise.all([page.waitForEvent('download'),button('bundle').click()]);
    assert.match(download.suggestedFilename(),/\.aiimage\.zip$/);
    const report=JSON.parse(require('fflate').strFromU8(require('fflate').unzipSync(fs.readFileSync(await download.path()))[task.outputs.at(-1).name]));
    assert.equal(report.frames.length,4);assert.equal(report.frames[3].x,128);
    const c=st().locator('.pm-sprite-screen canvas');
    await c.click({position:{x:20,y:30}});await button('remove').click();await button('recut').click();
    await button('save').waitFor();await button('save').click();
    await st().getByText('已保存到素材库').waitFor();
    await leave();
    await enter('sprite',{items:[red]});
    await ctl('method').selectOption('auto');
    const boxes=await gen();assert.ok(boxes.outputs.length>=3);
    await leave();
  });
  await check('九宫格边距及多图合并的坐标与输出像素',async()=>{
    await enter('sprite',{items:[blue]});await choose('method','nine');
    await ctl('borderX').fill('17');await ctl('borderY').fill('25');
    const cuts=(await gen()).outputs;
    const result=JSON.parse((await bytes(cuts.at(-1))).toString());
    assert.equal(result.frames.length,9);
    const center=result.frames[4];
    assert.deepEqual([center.x,center.y,center.w,center.h],[17,25,734,382]);
    await leave();await enter('sprite',{items:[blue,red]});
    await choose('method','pack');await ctl('cols').fill('2');await ctl('cell').fill('64');await ctl('padding').fill('2');
    const pack=(await gen()).outputs,meta=JSON.parse((await bytes(pack.at(-1))).toString());
    assert.equal(meta.frames.length,2);assert.equal(meta.frames[1].x,66);
    const atlas=await decoded(pack[0]);
    assert.deepEqual([atlas.w,atlas.h],[128,64]);
    await leave();
  });
  await check('动画播放、暂停、逐帧和 GLB 文件格式',async()=>{
    await enter('animation',{prompt:'跳跃的粉色宝石'});
    const a=await gen();assert.equal(a.outputs[0].mime,'image/png');
    await button('play').click();await button('step').click();
    await st().locator('.pm-quality summary').click();
    await shot('animation');
    const animationPack=await pack('跳跃动作',true);
    const descriptor=animationPack.manifest.bundle;
    assert.equal(descriptor.entryPath,'sprite.png');assert.equal(descriptor.animation.framePaths.length,12);
    assert.equal(descriptor.animation.frameWidth,256);
    assert.equal(descriptor.qualityReport.metrics.frameCount,12);
    assert.equal(descriptor.qualityReport.metrics.coordinatesComplete,true);
    assert.ok(descriptor.qualityReport.metrics.transparentPixelRatio>0);
    assert.ok(descriptor.qualityReport.metrics.averageContentJitterPx>0);
    assert.equal(descriptor.files.length,14);
    for(const info of descriptor.files){
      const data=await bytes({id:info.fileId});
      assert.equal(data.length,info.size);
      assert.equal(require('node:crypto').createHash('sha256').update(data).digest('hex'),info.contentHash);
    }
    await leave();
    await page.evaluate(()=>{lib.destroy();window.lib=media.mount(document.querySelector('main'),host)});
    await page.locator('[data-path="跳跃动作.aiimage"] button[data-act=folder]').click();
    await act('preview-package').click();
    await waitForMedia(page,()=>document.querySelector('.pm-package img')?.naturalWidth===256);
    await popup().locator('[data-act=next]').click();
    assert.match(await popup().locator('.pm-package-bar span').innerText(),/2 \/ 12/);
    await popup().locator('[data-act=play]').click();
    await waitForMedia(page,()=>Number(document.querySelector('.pm-package-bar input')?.value)>2);
    await popup().locator('[data-act=play]').click();
    await shot('bundle');
    await page.keyboard.press('Escape');
    await act('import-folder').click();
    const [adopted]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/media/import')),popup().locator('[data-act=accept]').click()]);
    const adoptedData=await adopted.json();
    assert.ok(adopted.ok(),JSON.stringify(adoptedData));
    const root=path.join(project.directory,adoptedData.bundleRoot);
    assert.ok(fs.existsSync(path.join(root,'manifest.json')));
    assert.ok(fs.existsSync(path.join(root,descriptor.animation.framePaths[11])));
    await act('compose-package').click();
    await popup().locator('[data-act=accept]').click();
    await waitForMedia(page,()=>events.some(event=>event.event==='compose'));
    const draft=await page.evaluate(()=>events.findLast(event=>event.event==='compose').payload.files);
    assert.deepEqual(draft.map(x=>x.name).sort(),['layout.json','manifest.json','sprite.png']);
    assert.ok(draft.every(f=>f.reused));
    await page.locator('[data-path="*"] button[data-act=folder]').click();
    await act('upload').click();
    await page.locator('[data-directory]').setInputFiles(path.join(home,'reimport','跳跃动作.aiimage'));
    await page.locator('.pm-queue tbody tr').nth(14).waitFor();
    await act('upload','.pm-upload').click();
    await page.locator('[data-path="跳跃动作 (2).aiimage"] button[data-act=folder]').click({timeout:30000});
    await act('preview-package').click();
    await waitForMedia(page,()=>document.querySelector('.pm-package img')?.naturalWidth===256);
    await page.keyboard.press('Escape');
    await page.locator('[data-path="*"] button[data-act=folder]').click();
    await enter('model',{prompt:'红色火箭'});
    const m=await gen();assert.equal(m.outputs[0].mime,'model/gltf-binary');
    const file=await (await fetch(base+'/api/projects/'+project.id+'/media/file?id='+m.outputs[0].id)).arrayBuffer();
    const glb=Buffer.from(file);
    assert.equal(glb.toString('ascii',0,4),'glTF');assert.equal(glb.readUInt32LE(8),glb.length);
    await page.waitForTimeout(200);await shot('model');await leave();
  });
  await check('WebM 视频编码、回放与逐帧提取',async()=>{
    await enter('video',{prompt:'金币跳跃'});await ctl('width').fill('240');await ctl('height').fill('240');await ctl('seconds').fill('1');
    const task=await gen();video=await item(task.outputs[0]);
    assert.equal(video.mime,'video/webm');
    await waitForMedia(page,()=>document.querySelector('.pm-stage video')?.videoWidth===240);
    await shot('video');await leave();
    await enter('video',{items:[video]});await ctl('frames').fill('3');await ctl('to').fill('0.6');
    const frames=await gen();
    assert.equal(frames.outputs.length,4);assert.equal(frames.outputs[0].mime,'image/png');
    await leave();
  });
  await check('本地回环生成器的逐次授权、取消与结果校验',async()=>{
    const received=[],server=require('node:http').createServer(async(req,res)=>{
      const body=[];for await(const buf of req)body.push(buf);
      received.push(JSON.parse(Buffer.concat(body)));
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({ext:'png',data:fixture.toString('base64')}));
    });
    await new Promise(ready=>server.listen(0,'127.0.0.1',ready));
    process.env.PLAYCRAFT_MEDIA_ENDPOINT='http://127.0.0.1:'+server.address().port+'/generate';
    try{
      await enter('image',{prompt:'回环测试图片'});
      assert.equal(await ctl('provider').inputValue(),'local');
      await choose('provider','endpoint');await button('generate').click();
      await popup().getByText('确认调用生成服务').waitFor();
      assert.equal(received.length,0);
      await popup().locator('.pm-dialog-footer [data-act=close], [data-act=close]').last().click();
      await button('generate').click();
      await popup().getByText('确认调用生成服务').waitFor();
      assert.equal(received.length,0);
      const [res]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/media/generate')),popup().locator('[data-act=accept]').click()]);
      assert.equal(res.status(),200);
      const {task}=await res.json();assert.equal(task.source,'endpoint');assert.equal(task.status,'completed');
      assert.equal(received.length,1);assert.equal(received[0].prompt,'回环测试图片');
      assert.ok((await bytes(task.outputs[0])).equals(fixture));
      await st().getByText('已保存到素材库').waitFor();
      await leave();
      await enter('video',{prompt:'抽帧不发送请求'});
      await choose('provider','endpoint');await choose('videoAction','extract');
      await st().locator('[data-input-files]').setInputFiles({name:video.name,buffer:await bytes(video),mimeType:video.mime});
      await ctl('frames').fill('2');await ctl('to').fill('0.6');
      assert.equal((await gen()).outputs.length,3);
      assert.equal(received.length,1);await leave();
    }finally{
      delete process.env.PLAYCRAFT_MEDIA_ENDPOINT;
      server.closeAllConnections();server.close();
    }
  });
  await check('AIGC 项目列表筛选、搜索、任务详情与预览',async()=>{
    await page.evaluate(()=>{lib.destroy();window.lib=media.mount(document.querySelector('main'),{...host,view:'aigc'})});
    await page.locator('.pm-task-grid article').first().waitFor();
    await page.locator('[data-kind=audio]').first().click();
    await page.locator('[data-filter=query]').fill('森林');
    assert.equal(await page.locator('.pm-task-grid article').count(),1);
    await act('detail').click();await page.getByText('生成任务详情').waitFor();await page.keyboard.press('Escape');
    await shot('aigc');
    await act('preview').click();await page.locator('.pm-preview audio').waitFor();await page.keyboard.press('Escape');
  });
  await check('AIGC 复用参数、写入自定目录、工程文件检索',async()=>{
    await act('retry').click();await st().waitFor();
    assert.equal(await ctl('bgm').inputValue(),'轻快休闲的森林配乐');
    assert.equal(await ctl('bpm').inputValue(),'120');
    await leave();
    await act('dir').click();
    await popup().locator('input[name=path]').fill('assets/resources/测试目录');
    await popup().locator('[data-act=accept]').click();
    await act('adopt').click();
    assert.equal(await popup().locator('input[name=dir]').inputValue(),'assets/resources/测试目录/aigc/audio');
    const [res]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/media/import')),popup().locator('[data-act=accept]').click()]);
    const {files}=await res.json();assert.ok(files[0].path.startsWith('assets/resources/测试目录/aigc/audio/'));
    assert.ok(fs.existsSync(path.join(project.directory,files[0].path)));
    await page.locator('[data-filter=query]').fill('测试目录');
    await page.locator('[data-filter=scope]').selectOption('files');
    await page.locator('.pm-task-grid article').getByText(files[0].path).waitFor();
    await shot('aigc-project');
  });
}
async function main(){
  await boot();await library();
  if(!process.argv.includes('--library-only'))await studio();
  assert.deepEqual(pageErrors,[]);
  const policyViolations=await page.evaluate(()=>window.mediaPolicyViolations);
  assert.deepEqual(policyViolations,[]);
  fs.writeFileSync(path.join(tmp,'browser-report.json'),JSON.stringify({passed:passed.length,cases:passed,pageErrors,policyViolations,notices:await page.evaluate(()=>notices)},null,2));
}
main().catch(async e=>{
  console.error(e);process.exitCode=1;
  if(page){await shot('failure').catch(()=>{});console.log(await page.evaluate(()=>({errors:[...document.querySelectorAll('.pm-error')].map(x=>x.textContent),notices:window.notices})).catch(()=>[]))}
}).finally(async()=>{
  if(browser)await browser.close();
  if(app.listening)app.stop();
  if(fs.realpathSync(path.dirname(home))===fs.realpathSync(tmp)&&/^browser-\w+$/.test(path.basename(home)))fs.rmSync(home,{recursive:true,force:true,maxRetries:3});
});
