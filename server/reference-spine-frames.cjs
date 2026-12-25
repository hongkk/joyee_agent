'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {Worker, isMainThread, workerData, parentPort} = require('node:worker_threads');
const {sha,findCLI,home} = require('./project.cjs');
const {decodeAtlas, readMesh, bounds, raster} = require('./reference-spine-raster.cjs');

// Allow only the paired 3.8 bindings and binary verified against Cocos CLI
// 0.2.0-beta.2 + engine 4.0.0-beta.2. Never use files supplied by the page.
const trusted = {
  glue:'7582f8c551f1f486370889e141e04e323a3e39dda38aa4d48c63759c8522d73b',
  binary:'b24c7f3c5f50a69a545c1f1101351a858ab1402907944d605963f7a3061d88a2'
};
const valid=(n,normal,cap)=>Number.isSafeInteger(n)&&n>=0&&n<=cap?n:normal;
function check(ok,message) { if(!ok)throw new Error(message); }
function runtimeFiles() {
  const engine=findCLI()?.engine;
  check(engine,'未安装本机 Cocos CLI');
  function file(filename,digest) {
    const p=path.join(engine,'native/external/emscripten/spine/3.8',filename);
    check(fs.existsSync(p),'本机引擎缺少 Spine 3.8 运行库');
    const actual=fs.realpathSync(p),s=fs.lstatSync(p);
    const relative=path.relative(path.resolve(home),actual);
    check(s.isFile()&&!s.isSymbolicLink()&&s.size<2*1024**2 &&
      (relative.startsWith('..'+path.sep)||path.isAbsolute(relative)),'骨骼运行库路径不可信');
    const bytes=fs.readFileSync(actual);
    check(sha(bytes)===digest,'本机 Spine 运行库版本尚未验证');
    return {actual,bytes};
  }
  return {js:file('spine.wasm.js',trusted.glue),wasm:file('spine.wasm',trusted.binary)};
}
async function loadRuntime() {
  const {js,wasm}=runtimeFiles();
  const factory=(await import(pathToFileURL(js.actual).href)).default;
  const w=await factory({wasmBinary:wasm.bytes});
  w.SpineWasmUtil.spineWasmInit();
  return w;
}
function priority(name,def) {
  if(name===def)return 0;
  if(/跑|run|walk|move|移动|走/i.test(name))return 1;
  if(/待机|idle|stand|rest/i.test(name))return 2;
  if(/推|push|action|jump|attack|win|lose/i.test(name))return 3;
  return 4;
}
function clipTasks(rigs) {
  const tasks=[];
  for(const [rigIndex,rig] of rigs.slice(0,24).entries()){
    if(!rig?.animations?.length)continue;
    const anims=rig.animations.slice(0,160).map((anim,index)=>({anim,index}));
    anims.sort((a,b)=>Number(b.anim.name===rig.defaultAnimation)-Number(a.anim.name===rig.defaultAnimation)||
      (b.anim.mentions||0)-(a.anim.mentions||0)||priority(a.anim.name,rig.defaultAnimation)-priority(b.anim.name,rig.defaultAnimation));
    for(const [rank,{anim,index}] of anims.entries())
      tasks.push({rigIndex,index,rank,anim,active:!!rig.node?.active});
  }
  return tasks.sort((a,b)=>Number(b.rank===0)-Number(a.rank===0)||
    Number(!!b.anim.mentions)-Number(!!a.anim.mentions)||a.rank-b.rank||
    Number(b.active)-Number(a.active)||a.rigIndex-b.rigIndex);
}
function initRig(rig,images,w,budget) {
  check(/^3\.8(?:\.|-|$)/.test(rig.version),'当前动画采样仅支持 Spine 3.8');
  check(rig.pages.length===1,'暂不自动采样多页图集');
  const page=rig.pages[0], img=images[page.imageIndex];
  check(img&&img.path===page.path&&page.path&&Number.isInteger(page.imageIndex),'骨骼图集原图无法确认');
  check((budget.inputPixels-=page.width*page.height)>=0,'骨骼图集合计超过处理上限');
  const texture=decodeAtlas(img.bytes,page);
  const content=JSON.stringify(rig.skeleton);
  check(content.length<=10*1024*1024 && (budget.characters-=content.length)>=0,'骨骼数据过大');
  check(!rig.atlasText.includes('\0')&&rig.atlasText.length<=512*1024,'骨骼图集无效');
  const data=w.SpineWasmUtil.createSpineSkeletonDataWithJson(content,rig.atlasText,[page.name],['texture']);
  check(data,'无法装入骨骼数据');
  return {data,texture};
}
function render(rig,runtime,task,count,side,w,budget) {
  const {index,anim,rigIndex}=task;
  const inst=new w.SkeletonInstance();
  try {
    check(inst.initSkeleton(runtime.data),'骨骼实例初始化失败');
    inst.setPremultipliedAlpha(false);
    inst.setUseTint(false);
    const entry=inst.setAnimation(0,anim.name,true);
    check(entry,'未找到对应动画');
    const duration=entry.animationEnd;
    check(Number.isFinite(duration)&&duration>=0&&duration<=300,'动画时间不适合采样');
    if(duration===0)count=1;
    const meshes=[];
    for(let i=0;i<count;i++){
      inst.updateAnimation(i===0?0:duration/count);
      meshes.push(readMesh(w,inst.updateRenderData()));
    }
    const targetScale=Math.abs(rig.node?.scaleY)||Math.abs(rig.node?.scaleX)||1;
    const frame=bounds(meshes,Math.min(8,targetScale),side);
    const {width,height}=frame;
    const clip={rigIndex,name:anim.name,defaultAnimation:anim.name===rig.defaultAnimation,
      ...frame,durationMs:Math.round(duration*1000),frames:[]};
    const images=[];
    for(const [i,mesh] of meshes.entries()){
      const bytes=raster(runtime.texture,mesh,frame,budget);
      check((budget.bytes-=bytes.length)>=0,'动画图片采样超过总字节数限制');
      const name='rig-'+rigIndex+'-clip-'+index+'-'+i;
      const imgPath='__spine/'+name+'.png';
      images.push({name,path:imgPath,width,height,mime:'image/png',bytes,aliases:[anim.name,name],
        sourceKind:'spine'});
      clip.frames.push({path:imgPath,sha256:sha(bytes),atMs:Math.round(i*duration*1000/count)});
    }
    return {clip,images};
  } finally { inst.destroy(); }
}
async function renderFrames(rigs,images,opts={}) {
  const generated=[],clips=[],warnings=[];
  let attempts=0,ready=0;
  const result=()=>({images:generated,clips,warnings,stats:{renderedRigs:ready,
    renderedClips:clips.length,renderedFrames:generated.length,bytes:generated.reduce((v,f)=>v+f.bytes.length,0)}});
  const warn=s=>{if(warnings.length<10&&!warnings.includes(s))warnings.push(s)};
  if(!Array.isArray(rigs)||!Array.isArray(images)||!rigs.length)return result();
  const maxFrames=valid(opts.maxFrames,64,128),maxSide=Math.max(32,valid(opts.maxSide,240,512));
  if(!maxFrames)return result();
  const budget={pixels:90e6,inputPixels:10e6,characters:15e6,colors:opts.indexed===false?0:700000,
    bytes:valid(opts.maxBytes,8*1024**2,16*1024**2)};
  let w;
  try{w=await loadRuntime()}catch(e){
    warn((/^未安装|^本机|^骨骼运行库/.test(e.message)?e.message:'本机 Spine 运行库不可用')+'，只保留图集和动画索引');
    return result();
  }
  const runtime=new Map();
  try{
    const tasks=clipTasks(rigs);
    for (const task of tasks) {
      const room=maxFrames-generated.length;
      if(room<1||attempts>=36||budget.bytes<=0||budget.pixels<=0)break;
      if(task.rank>0 && !task.active && !task.anim.mentions && tasks.some(t=>t.active&&t.rank>0))continue;
      const {rigIndex}=task,rig=rigs[rigIndex];
      if(!runtime.has(rigIndex)){
        if(runtime.size>=8)break;
        try{runtime.set(rigIndex,initRig(rig,images,w,budget));ready++}
        catch(e){
          if(e instanceof WebAssembly.RuntimeError)throw e;
          warn('骨骼 '+rigIndex+' 保留图集。'+(/^(?:当前|暂不|骨骼|图集|无法)/.test(e.message)?e.message:'无法读取骨骼数据'));
          runtime.set(rigIndex,null);
        }
      }
      if(!runtime.get(rigIndex))continue;
      attempts++;
      try {
        const n=Math.min(room,task.rank===0?8:task.rank===1?6:4);
        const item=render(rig,runtime.get(rigIndex),task,n,maxSide,w,budget);
        generated.push(...item.images);
        clips.push(item.clip);
      } catch(e) {
        if(e instanceof WebAssembly.RuntimeError)throw e;
        warn('未采样骨骼 '+rigIndex+' 的第 '+(task.index+1)+' 个动画。'+
          (/^(?:动画|当前|骨骼)/.test(e.message)?e.message:'缺少可渲染数据'));
      }
    }
    if(clips.length<tasks.length)warn('仅采样已支持且在限额内的动画，完整动作仍以源文件为准');
  } catch {
    warn('骨骼采样未能全部完成，保留已有帧及原始图集');
  }
  return result();
}
// A malformed skeleton must not take the main HTML index and all its usable
// textures down with it. Do not transfer the original scripts, archive, HTML,
// secrets, unreferenced images or user-specified executable paths to the worker.
function empty(reason){
  return {images:[],clips:[],warnings:reason?[reason]:[],
    stats:{renderedRigs:0,renderedClips:0,renderedFrames:0,bytes:0}};
}
async function bakeSpines(rigs,images,opts={}) {
  if(!Array.isArray(rigs)||!Array.isArray(images)||!rigs.length||opts.maxFrames===0)return empty();
  if(opts.signal?.aborted)return empty('已停止骨骼帧提取');
  const selected=rigs.slice(0,24),atlas=[];
  let bytes=0,json;
  try{
    json=JSON.stringify(selected);
    if(Buffer.byteLength(json)>16*1024**2)return empty('骨骼内容超过 16 MiB，保留原图集');
    for(const rig of selected)for(const page of rig.pages||[]){
      const index=page?.imageIndex;
      if(!Number.isInteger(index)||index<0||index>=4096||atlas[index])continue;
      const image=images[index];
      if(!image||image.path!==page.path||!Buffer.isBuffer(image.bytes))continue;
      bytes+=image.bytes.length;
      if(bytes>16*1024**2)return empty('动画图集超过 16 MiB，保留原图集');
      atlas[index]={path:image.path,bytes:Uint8Array.from(image.bytes)};
    }
  }catch{return empty('骨骼数据结构不完整，保留原图集')}
  const options={maxFrames:opts.maxFrames,maxSide:opts.maxSide,maxBytes:opts.maxBytes,indexed:opts.indexed};
  return new Promise(resolve=>{
    let worker,timer,settled=false;
    function end(value){
      if(settled)return;
      settled=true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort',abort);
      if(worker)void worker.terminate().catch(()=>{});
      resolve(value);
    }
    function abort(){end(empty('已停止骨骼帧提取'))}
    function fail(){end(empty('骨骼采样进程未能完成，保留原图集和动画索引'))}
    try{
      worker=new Worker(__filename,{workerData:{task:'bake-spine',json,atlas,options},
        env:require('./build-env.cjs').buildEnv(),execArgv:[],stdout:true,stderr:true,
        resourceLimits:{maxOldGenerationSizeMb:192,maxYoungGenerationSizeMb:24,stackSizeMb:3}});
      worker.stdout.resume();worker.stderr.resume();
      worker.once('error',fail);
      worker.once('exit',fail);
      worker.once('message',result=>{
        try{
          for(const image of result.images)image.bytes=Buffer.from(image.bytes);
          end(result);
        }catch{fail()}
      });
      opts.signal?.addEventListener('abort',abort,{once:true});
      timer=setTimeout(()=>end(empty('骨骼采样达到时间上限，保留原图集和动画索引')),9000);
    }catch{fail()}
  });
}
if(!isMainThread && require.main===module && workerData?.task==='bake-spine'){
  const images=workerData.atlas.map(item=>item&&{...item,bytes:Buffer.from(item.bytes)});
  renderFrames(JSON.parse(workerData.json),images,workerData.options)
    .then(result=>parentPort.postMessage(result))
    .catch(()=>parentPort.postMessage(empty('骨骼帧读取异常，保留原图集和动画索引')));
}
module.exports={bakeSpines};
