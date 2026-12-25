'use strict';
// Exercise the production shell and model loader. Delay *real* responses and
// worker messages in the isolated browser, never in application code.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {once,EventEmitter}=require('node:events');
const {openBrowser}=require('./browser.cjs');
const {dracoTriangle,uastcTexture}=require('./test-params-model-fixtures.cjs');
const scratch=path.resolve(__dirname,'../.local/params');
fs.mkdirSync(scratch,{recursive:true});
const home=fs.mkdtempSync(path.join(scratch,'cancel-'));
process.env.PLAYCRAFT_HOME=home;
const p=require('../server/project.cjs'),model=require('../server/params-models.cjs');
const {createStudio}=require('../server/index.cjs');
const app=createStudio({demo:false});
const report={backend:[],browser:[],errors:[],external:[],events:{}};
const step=(text,group='browser')=>{console.log('✓',text);report[group].push(text);};
let browser,page;
const name=file=>'src/assets/'+file;
async function fixture(){
  const db=p.initialize(),project=p.makeProject('预览中断测试','starter'),other=p.makeProject('对照工程','starter');
  db.projects.push(project,other);p.jsonWrite(p.stateFile,db);
  const folder=path.join(p.dirOf(project.id),'src/assets');
  fs.mkdirSync(folder,{recursive:true});
  const write=(file,data)=>fs.writeFileSync(path.join(folder,file),data);
  write('a.obj','o A\nv -1 -1 0\nv 1 -1 0\nv 0 1 0\nf 1 2 3\n');
  write('b.obj','o B\nv -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nf 1 2 3 4\n');
  write('c.obj','o C\nv -1 -1 0\nv 1 -1 0\nv 0 1 0\nv 0 0 2\nf 1 2 3\nf 1 3 4\nf 1 4 2\nf 2 4 3\n');
  const {bytes,definition}=dracoTriangle();
  const shared={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}]};
  const doc={...shared,...definition,materials:[{doubleSided:true}],buffers:[{uri:'d.bin',byteLength:bytes.length}]};
  write('d.bin',bytes);write('d.gltf',JSON.stringify(doc));
  write('e.obj','o E\nv 0 0 0\nv 0 0 0\nv 0 0 0\nf 1 2 3\n');
  write('f.gltf',JSON.stringify({...doc,buffers:[{uri:'not-found.bin',byteLength:bytes.length}]}));
  write('red.ktx2',await uastcTexture());
  const xyzuv=Buffer.from(new Float32Array([-1,-1,0,1,-1,0,0,1,0,0,0,1,0,.5,1]).buffer);
  write('g.bin',xyzuv);
  write('g.gltf',JSON.stringify({...shared,
    buffers:[{uri:'g.bin',byteLength:xyzuv.length}],
    extensionsUsed:['KHR_texture_basisu'],extensionsRequired:['KHR_texture_basisu'],
    meshes:[{primitives:[{attributes:{POSITION:0,TEXCOORD_0:1},material:0}]}],
    materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorTexture:{index:0}}}],
    textures:[{extensions:{KHR_texture_basisu:{source:0}}}],images:[{uri:'red.ktx2',mimeType:'image/ktx2'}],
    bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteLength:24,byteOffset:36}],
    accessors:[{...definition.accessors[0],bufferView:0},{bufferView:1,componentType:5126,count:3,type:'VEC2'}],
  }));
  fs.mkdirSync(path.join(p.dirOf(other.id),'src/assets'),{recursive:true});
  fs.copyFileSync(path.join(folder,'a.obj'),path.join(p.dirOf(other.id),name('a.obj')));
  return {project,other};
}
async function serverChecks(project,other) {
  const request=(proj,op,body,req=new EventEmitter(),res=new EventEmitter())=>model.handle({
    project:proj,op:'model/'+op,req,res,url:new URL('http://127.0.0.1/'),json:value=>value,send:(_,buf)=>buf,
  },body);
  const id='preview_001',body={path:name('a.obj'),previewId:id};
  const first=request(project,'prepare',body);
  const stopped=assert.rejects(first,e=>e.status===409&&e.message.includes('取消'));
  const second=request(other,'prepare',body);
  const duplicate=assert.rejects(request(project,'prepare',body),e=>e.status===409&&e.message.includes('处理中'));
  assert.deepEqual(await request(project,'cancel',{previewId:id}),{interrupted:true,previewId:id});
  assert.equal((await request(project,'cancel',{previewId:id})).interrupted,false);
  await Promise.all([stopped,duplicate]);
  const metadata=await second;
  assert.equal(metadata.path,body.path);
  await assert.rejects(request(project,'content',{...body,packedHash:metadata.packedHash}),e=>e.status===409&&e.message.includes('取消'));
  assert.ok(Buffer.isBuffer(await request(other,'content',{...body,packedHash:metadata.packedHash})));
  await assert.rejects(request(project,'cancel',{previewId:'bad'}),e=>e.status===400);
  step('中止活动准备、重复取消、迟到读取、编号校验及同编号跨工程隔离','backend');
  for(const event of ['close','aborted']) {
    const req=new EventEmitter(),res=new EventEmitter();
    const input={...body,packedHash:metadata.packedHash,previewId:'preview_'+event};
    const loading=request(project,'content',input,req,res);
    const aborted=assert.rejects(loading,e=>e.status===409&&e.message.includes('取消'));
    (event==='close'?res:req).emit(event);
    await aborted;
    assert.equal(req.listenerCount('aborted'),0);assert.equal(res.listenerCount('close'),0);
  }
  assert.equal((await request(project,'prepare',{...body,previewId:'preview_after'})).path,body.path);
  step('关闭响应与中止请求均能终止读取、解绑监听并继续预览','backend');
}
function observe() {
  const stats=window.metrics={created:0,lost:0,workers:0,terminated:0,blobs:0,revoked:0,observers:0,
    cancelledStreams:0,cancelledRequests:0,badCancel:0,lateBodies:0,abortedBodies:0,frames:0,
    heldWorkerResults:0,faultsHandled:0,cancelledFiles:0,drawErrors:0};
  let next='',release;
  const prepared=new Set(),blobs=new Set(),seen=new WeakSet();
  window.plan=mode=>{if(next||window.held)throw Error('上次延迟未解除');next=mode;};
  const hold=mode=>{
    if(next!==mode)throw Error('延迟目标不一致');
    next='';window.held=mode;
    return new Promise(resolve=>{release=()=>{window.held='';resolve();release=null;};});
  };
  window.release=()=>release();
  const fileStream=File.prototype.stream;
  File.prototype.stream=function(){
    if(next!=='file')return fileStream.call(this);
    const source=this;
    let cancelled=false;
    return new ReadableStream({
      async start(c){
        const bytes=new Uint8Array(await source.arrayBuffer());
        c.enqueue(bytes.slice(0,4));
        hold('file').then(()=>{if(!cancelled){c.enqueue(bytes.slice(4));c.close();}});
      },
      cancel(){cancelled=true;stats.cancelledFiles++;},
    });
  };
  const original=window.fetch.bind(window);
  window.fetch=async(input,init)=>{
    const url=new URL(input.url||input,location.href);
    const api=url.pathname.split('/params/')[1];
    if(api==='model/prepare')prepared.add(JSON.parse(init.body).previewId);
    if(api==='model/cancel') {
      stats.cancelledRequests++;
      if(!prepared.delete(JSON.parse(init.body).previewId))stats.badCancel++;
    }
    const response=await original(input,init);
    const deferBody=method=>{
      const mode=next,read=response[method].bind(response);
      response[method]=async()=>{
        const value=await read();
        await hold(mode);stats.lateBodies++;
        if(init.signal?.aborted)stats.abortedBodies++;
        if(mode==='late-error')throw Error('迟到的错误');
        return value;
      };
    };
    if((api==='model/prepare'&&['late-success','late-error'].includes(next))||(api==='model'&&next==='list'))deferBody('json');
    if(url.pathname.endsWith('/draco_decoder.wasm')) {
      if(next==='codec')deferBody('arrayBuffer');
      if(next==='codec-error'){next='';return new Response(null,{status:503});}
    }
    if(api==='model/content'&&['stream','too-large'].includes(next)){
      const value=new Uint8Array(await response.arrayBuffer());
      let stopped=false;
      const large=next==='too-large';
      if(large)next='';
      const stream=new ReadableStream({
        start(c){
          if(large)return;
          const half=value.length>>1;
          c.enqueue(value.slice(0,half));
          hold('stream').then(()=>{if(!stopped){c.enqueue(value.slice(half));c.close();}});
        },
        cancel(){stats.cancelledStreams++;stopped=true;},
      });
      return new Response(stream,{headers:{'Content-Length':String(large?64*1024*1024+1:value.byteLength)}});
    }
    return response;
  };
  const get=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(type,...args){
    const gl=get.call(this,type,...args);
    if(gl&&type==='webgl2'&&!seen.has(gl)){
      seen.add(gl);stats.created++;
      this.addEventListener('webglcontextlost',()=>stats.lost++,{once:true});
    }
    return gl;
  };
  const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
  URL.createObjectURL=blob=>{const url=create(blob);blobs.add(url);stats.blobs++;return url;};
  URL.revokeObjectURL=url=>{if(blobs.delete(url))stats.revoked++;return revoke(url);};
  window.ResizeObserver=class extends ResizeObserver {
    observe(target,...args) {
      if(target.classList?.contains('pp-canvas')&&!this.tracked){stats.observers++;this.tracked=true;}
      return super.observe(target,...args);
    }
    disconnect(){if(this.tracked){stats.observers--;this.tracked=false;}return super.disconnect();}
  };
  window.Worker=class extends Worker {
    constructor(...args){
      super(...args);
      if(String(args[0]).startsWith('blob:')){
        this.tracked=true;stats.workers++;
        this.addEventListener('message',event=>{
          if(next!=='basis-result'||event.data.type!=='transcode')return;
          event.stopImmediatePropagation();stats.heldWorkerResults++;
          hold('basis-result').then(()=>{
            if(!this.dead)this.dispatchEvent(new MessageEvent('message',{data:event.data}));
          });
        },{capture:true});
      }
    }
    postMessage(...args){
      if(this.tracked&&args[0]?.type==='decode'&&next==='worker'){
        hold('worker').then(()=>{if(!this.dead)super.postMessage(...args);});return;
      }
      if(this.tracked&&next==='worker-error'&&['decode','transcode'].includes(args[0]?.type)){
        next='';
        // Inject a cancellable error event through the native worker object.
        queueMicrotask(()=>{
          if(!this.dispatchEvent(new ErrorEvent('error',{cancelable:true,message:'测试中断'})))stats.faultsHandled++;
        });
        return;
      }
      return super.postMessage(...args);
    }
    terminate(){if(this.tracked&&!this.dead)stats.terminated++;this.dead=true;return super.terminate();}
  };
  // Detached canvases can keep rendering after the tab closes. Count actual
  // draw calls to catch stale loops in addition to WebGL's lost event.
  for(const key of ['drawArrays','drawElements']){
    const proto=WebGL2RenderingContext.prototype,draw=proto[key];
    proto[key]=function(...args){
      if(seen.has(this)){
        stats.frames++;
        if(next==='draw-error'&&document.querySelector('[data-model]')?.value.endsWith('/c.obj')){
          next='';stats.drawErrors++;
          throw Error('单帧绘制中断');
        }
      }
      return draw.apply(this,args);
    };
  }
}
async function run(){
  const {project,other}=await fixture();
  const before=p.snapshot(p.dirOf(project.id));
  await serverChecks(project,other);
  await once(app.listen(0,'127.0.0.1'),'listening');
  const base='http://127.0.0.1:'+app.address().port;
  browser=await openBrowser();
  page=await browser.newPage({viewport:{width:1580,height:980},locale:'zh-CN'});
  page.setDefaultTimeout(13000);
  page.on('pageerror',e=>report.errors.push(e.message));
  page.on('response',r=>{
    const api=r.url().split('/params/')[1]?.split('?')[0];
    if(api==='model/cancel') {
      const key='cancelHTTP'+r.status();
      report.events[key]=(report.events[key]||0)+1;
    }
  });
  let delay=false,unblock,waiting=false,aborted=0;
  page.on('requestfailed',r=>{if(r.url().includes('/params/model/content?'))aborted++;});
  await page.route('**/*',async route=>{
    const url=route.request().url();
    if(!(url.startsWith(base+'/')||/^(?:blob|data):/.test(url))) {
      report.external.push(new URL(url).origin);return route.abort();
    }
    if(delay&&url.includes('/params/model/content?')){
      delay=false;
      const response=await route.fetch();
      await new Promise(resolve=>{waiting=true;unblock=resolve;});
      waiting=false;
      await route.fulfill({response}).catch(()=>{});
      return;
    }
    return route.continue();
  });
  await page.addInitScript(observe);
  await page.goto(base+'/agent?workspace='+project.id+'&view=model');
  const panel=page.locator('#tool-content .pc-params.pp-panel'),select=panel.locator('[data-model]');
  const choose=file=>select.selectOption(name(file));
  const plan=mode=>page.evaluate(mode=>window.plan(mode),mode);
  // Playwright waitForFunction compiles strings in the page. Poll with
  // evaluate so the test runs under the normal strict Content Security Policy.
  const until=async(check,arg)=>{
    for(let i=0;i<130;i++) {
      if(await page.evaluate(check,arg))return;
      await page.waitForTimeout(50);
    }
    throw Error('等待条件超时 '+check.toString()+' '+(arg??''));
  };
  const held=mode=>until(mode=>window.held===mode,mode);
  const unblockResponse=()=>page.evaluate(()=>window.release());
  const metrics=()=>page.evaluate(()=>({...window.metrics}));
  const capture=file=>page.locator('#inspector').screenshot({path:path.join(home,file+'.png')});
  const close=async()=>{
    await page.locator('#tabs [data-show=model]').hover();
    await page.locator('#tabs [data-drop=model]').click();
    await panel.waitFor({state:'detached'});
  };
  const reopen=async()=>{
    await page.locator('#tabs [data-pc=new-tab]').click();
    await page.locator('[role=menuitem][data-value=model]').click();
    await panel.waitFor();
  };
  const ready=async(file,triangles)=>{
    await panel.locator('.pp-canvas canvas').waitFor();
    await panel.locator('.pp-model-controls').getByText(new RegExp(triangles+' 个三角形')).waitFor({state:'attached'});
    assert.equal(await select.inputValue(),name(file));
    assert.equal(await panel.locator('.pp-canvas canvas').count(),1);
    assert.equal(await panel.locator('[data-phase],[role=alert]').count(),0);
    await until(()=>window.metrics.created-window.metrics.lost===1&&window.metrics.observers===1);
  };
  const idle=async()=>{
    await until(()=>{
      const m=window.metrics;
      return m.created===m.lost&&m.workers===m.terminated&&m.blobs===m.revoked&&!m.observers;
    });
  };
  const failed=async text=>{
    await panel.locator('[role=alert]').waitFor();
    assert.match(await panel.locator('.pp-canvas').textContent(),text);
    assert.equal(await panel.locator('.pp-canvas canvas,[data-phase]').count(),0);
    await idle();
  };
  const retry=()=>panel.locator('.pp-canvas [data-act=refresh]').click();
  await ready('a.obj',1);
  for(const [mode,old,winner,triangles] of [['late-success','b.obj','c.obj',4],['late-error','a.obj','b.obj',2]]) {
    await plan(mode);await choose(old);await held(mode);
    await choose(winner);await ready(winner,triangles);
    await unblockResponse();
    await page.waitForTimeout(100);
    await ready(winner,triangles);
    assert.doesNotMatch(await panel.textContent(),/迟到的错误/);
    step(mode==='late-success'?'重选后迟到的成功响应不能覆盖新模型':'重选后迟到的错误不能覆盖新模型');
  }
  delay=true;
  await choose('c.obj');
  for(let i=0;i<100&&!waiting;i++)await page.waitForTimeout(50);
  assert.ok(waiting);
  await choose('a.obj');await ready('a.obj',1);
  unblock();
  for(let i=0;i<50&&!aborted;i++)await page.waitForTimeout(40);
  assert.ok(aborted>=1);report.events.abortedHTTP=aborted;
  await ready('a.obj',1);
  step('延迟真实文件响应时重选，浏览器撤销旧下载且新模型可用');
  await plan('stream');await choose('b.obj');await held('stream');
  await panel.locator('[data-phase]').filter({hasText:/读取模型文件.*\//}).waitFor();
  await capture('progress');
  await panel.locator('[data-act=cancel]').click();
  await panel.getByText('本次模型预览已取消。').waitFor();
  assert.equal((await metrics()).cancelledStreams,1);
  await capture('cancelled');
  await retry();await ready('b.obj',2);await unblockResponse();await ready('b.obj',2);
  step('分段下载中显示字节进度、按钮停止、可重试且旧进度无残留');
  await plan('list');await panel.locator('.pp-head [data-act=refresh]').click();await held('list');
  await page.keyboard.press('Escape');
  await panel.getByText('本次模型预览已取消。').waitFor();
  await choose('c.obj');await ready('c.obj',4);await unblockResponse();await ready('c.obj',4);
  step('列表刷新时按 Esc，中止后到达的列表不替换已选模型');
  const previousCancels=(await metrics()).cancelledRequests;
  await plan('file');
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),panel.locator('[data-act=open]').click()]);
  await picker.setFiles({name:'temporary.obj',mimeType:'text/plain',buffer:fs.readFileSync(path.join(p.dirOf(project.id),name('c.obj')))});
  await held('file');
  await choose('b.obj');await ready('b.obj',2);await unblockResponse();
  assert.equal((await metrics()).cancelledFiles,1);
  assert.equal((await metrics()).cancelledRequests,previousCancels);
  step('文件选择器读取中重选工程模型，取消本机文件流且不生成无关的服务端取消请求');
  await plan('codec');await choose('d.gltf');await held('codec');
  assert.ok((await panel.locator('[data-phase]').textContent()).includes('解码'));
  const workers=(await metrics()).workers;
  await close();await idle();
  await unblockResponse();await page.waitForTimeout(150);
  assert.equal((await metrics()).workers,workers);
  await reopen();await ready('a.obj',1);
  step('解码器文件尚未就绪时关闭标签，释放 WebGL 并阻止迟到工作线程');
  await plan('worker');await choose('d.gltf');await held('worker');
  const decoding=await metrics();assert.equal(decoding.workers-decoding.terminated,1);
  await choose('b.obj');await ready('b.obj',2);
  await unblockResponse();
  await until(()=>window.metrics.workers===window.metrics.terminated&&window.metrics.blobs===window.metrics.revoked);
  await choose('d.gltf');await ready('d.gltf',1);
  await capture('recovered');
  assert.ok((await metrics()).workers>=workers+2);
  step('Draco 工作线程已启动时重选，释放临时地址和线程，重新解码成功');
  await plan('basis-result');await choose('g.gltf');await held('basis-result');
  const beforeSwitch=await metrics();
  assert.equal(beforeSwitch.workers-beforeSwitch.terminated,1);
  assert.equal(beforeSwitch.heldWorkerResults,1);
  await page.locator('#tabs [data-show=dist]').click();
  await panel.waitFor({state:'detached'});await idle();
  await unblockResponse();
  assert.equal(await page.locator('#tabs [aria-selected=true]').getAttribute('data-show'),'dist');
  assert.equal(await panel.count(),0);
  await page.locator('#tabs [data-show=model]').click();
  await ready('a.obj',1);await choose('g.gltf');await ready('g.gltf',1);
  step('压缩纹理工作线程实际转码完成时切换标签，旧结果丢弃，返回可再次加载');
  for(const [file,decoder] of [['d.gltf',/Draco/],['g.gltf',/Basis/]]) {
    await plan('worker-error');await choose(file);await failed(decoder);
    await retry();await ready(file,1);
  }
  assert.equal((await metrics()).faultsHandled,2);
  step('注入 Draco 和 Basis 解码线程故障，及时报错、清理并可重新加载');
  await choose('e.obj');await failed(/模型/);
  await choose('f.gltf');await failed(/资源|文件|依赖/);
  await choose('a.obj');await ready('a.obj',1);
  step('无有效尺寸网格及缺失依赖正确报错，不遗留画布和渲染上下文');
  await plan('too-large');await choose('c.obj');await failed(/64 MB/);
  assert.equal((await metrics()).cancelledStreams,2);
  await plan('codec-error');await choose('d.gltf');await failed(/503/);
  await retry();await ready('d.gltf',1);
  step('超限响应停止读取，解码器下载失败可重试并恢复渲染');
  await panel.locator('.pp-canvas canvas').evaluate(canvas=>canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await failed(/WebGL 上下文已丢失/);
  assert.equal(await panel.locator('[data-act=shot]').isDisabled(),true);
  assert.equal(await panel.locator('[data-act=adopt],[data-act=save]').count(),0);
  await retry();await ready('d.gltf',1);
  await plan('draw-error');await choose('c.obj');await failed(/单帧绘制中断/);
  await retry();await ready('c.obj',4);
  assert.equal((await metrics()).drawErrors,1);
  step('主动丢失 WebGL 上下文及绘制报错，关闭旧操作并可恢复预览');
  await close();await idle();
  const last=await metrics();await page.waitForTimeout(200);
  report.resources=await metrics();
  assert.ok(last.frames>0);assert.equal(report.resources.frames,last.frames);
  assert.equal(last.badCancel,0);
  assert.ok(last.cancelledRequests>=5);
  assert.equal(last.lateBodies,4);assert.equal(last.abortedBodies,last.lateBodies);
  assert.equal(report.events.cancelHTTP200,last.cancelledRequests);
  assert.deepEqual(report.external,[]);assert.deepEqual(report.errors,[]);
  assert.deepEqual(p.snapshot(p.dirOf(project.id)),before);
  step('关页后绘制停止，全部上下文、观察器、临时地址和线程释放，工程无变化');
}
console.log(home);
run().catch(async err=>{
  console.error(err);report.failure=err.message;process.exitCode=1;
  if(page){
    console.log(await page.evaluate(()=>({held:window.held,metrics:window.metrics,panel:document.querySelector('.pp-canvas')?.textContent})).catch(()=>{}));
    await page.screenshot({path:path.join(home,'failed.png')}).catch(()=>{});
  }
}).finally(async()=>{
  fs.writeFileSync(path.join(home,'report.json'),JSON.stringify(report,null,2));
  await browser?.close();app.stop();
});
