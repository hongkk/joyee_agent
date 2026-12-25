
'use strict';
const {assert,AppError,buildDir}=require('./project.cjs');
const store=require('./reference-store.cjs');
const uploads=require('./reference-upload.cjs');
const plan=require('./reference-plan.cjs');
const survey=require('./replica-survey.cjs');
const routes=require('./replica-routes.cjs');
const {parse}=require('./reference-parser.cjs');
const active=new Set();
const routeProgress=new Map();
let last=Promise.resolve();
// The browser and HTML parser are intentionally not started en masse for a
// multi-file drop. Do not keep a cancelled request alive in the analysis queue.
async function limited(signal,task){
  assert(active.size<10,'等待解析和试玩的任务过多，请稍后重试。',429);
  const done=last;
  let release;
  const p=new Promise(ok=>{release=ok});
  last=p;
  active.add(p);
  try{await done;signal?.throwIfAborted();return await task()}finally{active.delete(p);release()}
}
async function analyze(project,info,bytes,options={}){
  const {signal}=options;
  assert(bytes.length===info.size,'附件长度与声明不一致。',409);
  signal?.throwIfAborted();
  let result;
  if(info.kind==='html'){
    const packaged=info.mime==='application/zip';
    const parsed=await parse(bytes,info.name,signal,packaged);
    const bundle=packaged?parsed.bundle:null;
    result=packaged?parsed.analysis:parsed;
    if(bundle)Object.assign(result,{entryHtml:bundle.html,entry:bundle.entry,fileCount:bundle.files.size+1});
    const sample=survey.surveyOptions(result,options);
    if(result.replica?.sceneCount)sample.observeScene=true;
    Object.assign(result,{frames:[],actions:[],width:sample.width||390,height:sample.height||844});
    if(options.staticOnly===true)result.warnings.push('仅做静态解析。需要画面对照时可在参考设置中重新采样。');
    else try{
      const engine=require('./reference-capture.cjs');
      const run=opts=>bundle?engine.captureBundle(bundle,opts):engine.captureHtml(bytes,opts);
      const capture=await run(sample);
      await survey.wideSurvey(result,sample,run);
      if(capture.frames.length>12)capture.frames.splice(1,1);
      const events=capture.events.filter(e=>!['pointerdown','pointerup','pointermove'].includes(e.name))
        .slice(0,80).map(e=>e.atMs+' ms · '+String(e.name).slice(0,100));
      result.sections.unshift({name:'本机隔离试玩',text:JSON.stringify({width:capture.width,height:capture.height,
        actions:capture.actions,frameTimes:capture.frames.map(f=>f.atMs),events},null,2)});
      Object.assign(result,capture,{warnings:[...new Set([...result.warnings,...capture.warnings])],
        durationMs:capture.frames.at(-1)?.atMs||0});
    }catch(e){
      signal?.throwIfAborted();
      if(options.resample)throw e;
      result.warnings.push('已解析代码，未采集到 HTML 试玩画面。'+(e instanceof AppError?e.message:'请核对本机浏览器。'));
    }
  }else{
    result=await require('./reference-media.cjs').analyzeMedia(bytes,{mime:info.mime,name:info.name,times:options.times,signal});
    const end=result.frames.at(-1)?.atMs;
    if(info.kind==='video'&&end>450){
      result.actions=[{type:'tap',x:.5,y:.64,atMs:Math.min(800,Math.round(end*.3))}];
      result.warnings.push('视频没有触摸记录。默认探索点击仅供参考，可手动标注操作。');
    }
  }
  signal?.throwIfAborted();
  return store.publicRecord(store.saveReference(project,info,bytes,result));
}
async function compare(project,job,options,signal){
  return limited(signal,async()=>{
    assert(job&&job.projectId===project&&job.status==='success','请先选取当前工程已成功的构建。',409);
    const primary=store.readMetadata(project,options.primaryId,'reference');
    const ref=survey.readSurvey(project,primary,options);
    const normalized=plan.normalized(ref,{...options,compare:true});
    assert(normalized.compare,'主参考暂无画面，请重新采样。',409);
    const {sourceTimes,warnings,...play}=plan.playback(ref,normalized);
    if(options.actionSource==='model')warnings.push('试玩操作由模型根据视频推测，请结合原片复核。');
    if(options.actionSource==='fallback')warnings.push('模型未提供有效的操作时间轴，本次采用备用操作。');
    const observeTextures=require('./reference-usage.cjs').bindTextures(job,primary.textures);
    if(observeTextures&&!observeTextures.length)warnings.push('未在本次构建的源码快照中匹配到原始纹理摘要。');
    const actual=await require('./reference-capture.cjs').captureBuild(buildDir(job.id),
      {...play,signal,observeTextures,observeScene:!!primary.replica?.sceneCount});
    signal?.throwIfAborted();
    const reference=ref.frames.map((f,i)=>({atMs:f.atMs,bytes:store.binary(project,ref,'frame-'+i+'.png')}));
    assert(actual.frames.length===play.times.length&&actual.frames.every((f,i)=>f.atMs===play.times[i]),
      '试玩帧与时间轴未能一一对应，请重新采样。',409);
    const matched=actual.frames.map((f,i)=>({atMs:sourceTimes[i],bytes:f.bytes}));
    const metrics=await require('./reference-compare.cjs').compareFrames(reference,matched,{signal});
    metrics.reviewReasons=review(ref,actual,metrics,normalized.target);
    if(metrics.reviewReasons.length)warnings.unshift('请复核 · '+metrics.reviewReasons.join('；'));
    signal?.throwIfAborted();
    return store.publicRecord(store.saveComparison(project,ref,job,actual,metrics,sourceTimes,play.times,warnings));
  });
}
// A second pass over exactly the same source, independent of build scores.
// Never accept a fresh action list, a URL or executable data at this endpoint.
async function repeat(project,id,signal){
  return limited(signal,async()=>{
    const ref=store.readMetadata(project,id,'reference');
    assert(ref.kind==='html'&&ref.frames?.length,'仅可复测已采样的 HTML 参考。',409);
    const source=store.source(project,ref);
    const times=ref.frames.map(frame=>frame.atMs);
    const options={width:ref.width,height:ref.height,times,actions:ref.actions,readyMs:ref.readyMs,signal};
    const engine=require('./reference-capture.cjs');
    const second=ref.mime==='application/zip'?await engine.captureBundle(require('./reference-package.cjs').unpackPackage(source),options):
      await engine.captureHtml(source,options);
    signal?.throwIfAborted();
    assert(second.frames.length===times.length&&second.frames.every((f,i)=>f.atMs===times[i]),'原件复测采样不完整。',409);
    const first=times.map((atMs,i)=>({atMs,bytes:store.binary(project,ref,'frame-'+i+'.png')}));
    const metrics=await require('./reference-compare.cjs').compareFrames(first,second.frames,{signal});
    signal?.throwIfAborted();
    return store.publicRecord(store.saveComparison(project,ref,null,second,metrics,times,times));
  });
}
function review(ref,actual,metrics,target){
  const reasons=[];
  const observed=events=>(events||[]).map(e=>e.name).filter(name=>
    /^(?:CHALLENGE_(?:STARTED|SOLVED|FAILED|RETRY)|ENDCARD_SHOWN|CTA_CLICKED)$/.test(name));
  const source=observed(ref.events),candidate=observed(actual.events);
  if(source.length&&source.join('/')!==candidate.join('/'))reasons.push('参考与作品的开局、胜负或结算事件不一致');
  if(metrics.pairs.some(p=>p.local))reasons.push('部分区域存在集中差异');
  if(metrics.usable&&metrics.requiresReview&&!reasons.length)reasons.push('部分采样的动作或画面存在明显差异');
  if(metrics.motion?.score!=null&&metrics.motion.score<target)reasons.push('动作前后的变化仍有差异');
  if(metrics.pairs.some(p=>p.score<target))reasons.push('个别采样画面低于目标');
  if(actual.actions?.length&&!actual.events?.some(e=>e.name==='pointerdown'))reasons.push('未确认作品收到触摸操作');
  if(actual.timing&&actual.actions?.length&&(actual.timing.pressed!==actual.actions.length||
    actual.timing.released!==actual.actions.length))reasons.push('实际按下和松手记录未覆盖全部动作');
  return reasons;
}
function readSource(project,id,start){
  const meta=store.readMetadata(project,id,'reference');
  assert(meta.kind==='html','只有 HTML 可以预览源代码。',415);
  const raw=store.entry(project,meta).toString('utf8');
  const offset=Number(start||0);
  assert(Number.isSafeInteger(offset)&&offset>=0&&offset<=raw.length,'源代码页码无效。');
  let end=Math.min(raw.length,offset+18000);
  if(end<raw.length&&/[\uD800-\uDBFF]/.test(raw[end-1]))end--;
  return {text:raw.slice(offset,end),offset,total:raw.length,next:end<raw.length?end:null};
}
async function handle(ctx){
  const {op,url,req,res}=ctx,project=ctx.project.id;
  if(req.method==='GET'){
    const id=url.searchParams.get('id');
    if(op==='list')return ctx.json({items:store.list(project)});
    if(op==='history')return ctx.json({items:store.list(project,id).slice(0,40)});
    if(op==='routes')return ctx.json({items:routes.list(project,id)});
    if(op==='running'){
      store.checkId(id);
      const jobId=store.checkId(url.searchParams.get('jobId'));
      return ctx.json({active:routeProgress.get([project,id,jobId].join('/'))||null});
    }
    if(op==='receipt'){
      const bytes=require('./replica-receipt.cjs').download(ctx.project,id,url.searchParams.get('sha256'));
      return ctx.download('PlayCraft-HTML-'+id+'.zip',bytes);
    }
    if(op==='detail')return ctx.json(store.publicRecord(store.readMetadata(project,id)));
    if(op==='source')return ctx.json(readSource(project,id,url.searchParams.get('offset')));
    if(op==='texture'||op==='section'){
      const key=url.searchParams.get('index');
      assert(typeof key==='string'&&/^(?:0|[1-9]\d{0,3})$/.test(key),'参考索引无效。',400);
      const ref=store.readMetadata(project,id,'reference'),index=Number(key);
      if(op==='texture'){
        const {bytes,mime}=store.texture(project,ref,index);
        return ctx.send(mime,bytes,200,{'Content-Security-Policy':"default-src 'none'; sandbox",
          'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Cache-Control':'private, max-age=300'});
      }
      const part=require('./reference-agent.cjs').readReference(project,[{id}],{
        id,section:index,offset:Number(url.searchParams.get('offset')||0)});
      return ctx.json({name:part.title,text:part.text,total:part.total,offset:part.offset,next:part.next});
    }
    if(op==='file')return ctx.send('image/png',store.image(project,id,url.searchParams.get('file')),200,
      {'Content-Security-Policy':"default-src 'none'; sandbox",'Cross-Origin-Resource-Policy':'same-origin'});
  }else if(req.method==='POST'){
    const b=await ctx.body(['upload','video','part'].includes(op)?12*1024*1024:['routes','validate'].includes(op)?65536:40000);
    if(op==='init')return ctx.json(uploads.start(project,b),201);
    if(op==='part')return ctx.json(uploads.append(project,b));
    if(op==='cancel')return ctx.json(uploads.cancel(project,b));
    const controller=new AbortController(),{signal}=controller;
    const stop=()=>{if(!res.writableEnded)controller.abort(new AppError('已停止参考素材处理。',499))};
    res.once('close',stop);
    try{
      if(op==='validate'||op==='routes'){
        assert(b&&Object.keys(b).every(k=>['id','routes','jobId'].includes(k)),'整局验收参数无效。',400);
        if(op==='validate'){
          routes.reference(project,b.id);
          return ctx.json({routes:routes.normalize(b.routes)});
        }
        const job=ctx.queue.find(store.checkId(b.jobId));
        const key=[project,store.checkId(b.id),b.jobId].join('/');
        assert(job?.projectId===project,'当前项目没有这个构建。',404);
        assert(!routeProgress.has(key),'正在验收这组参考和构建，请稍后查看验收记录。',409);
        const active={createdAt:Date.now(),detail:'等待本机浏览器',index:0};
        routeProgress.set(key,active);
        try{
          return ctx.json(await limited(signal,()=>routes.run({project:ctx.project,job,
            referenceId:b.id,routes:b.routes,signal,progress:(i,info)=>{
              active.index=i;
              active.detail=info.status==='failed'?'正在核对本次失败记录':String(info.detail||'正在采集').slice(0,160);
            }})),201);
        }finally{routeProgress.delete(key)}
      }
      if(op==='repeat'){
        assert(b&&Object.keys(b).length===1&&typeof b.id==='string','复测只能使用已选参考的原时间轴。',400);
        return ctx.json(await repeat(project,b.id,signal),201);
      }
      const processFile=(info,bytes)=>analyze(project,info,bytes,{signal,staticOnly:b.staticOnly===true});
      if(op==='complete')return ctx.json(await limited(signal,()=>uploads.finish(project,b,processFile)),201);
      if(op==='upload'||op==='video'){
        const info=store.descriptor(b.name,b.size);
        assert((op==='video')===(info.kind==='video'),'附件类型与上传通道不一致。',415);
        assert(info.size<=store.CHUNK,'超过 8 MiB 的素材请使用分片上传。',413);
        return ctx.json(await limited(signal,()=>processFile(info,uploads.decode(b.data))),201);
      }
      if(op==='sample'){
        const ref=store.readMetadata(project,b.id,'reference');
        const options=plan.sampleOptions(ref,b);
        return ctx.json(await limited(signal,()=>analyze(project,ref,store.source(project,ref),
          {...options,signal,resample:true})),201);
      }
      if(op==='compare'){
        const job=ctx.queue.find(b.jobId);
        return ctx.json(await compare(project,job,b.options||{primaryId:b.id},signal),201);
      }
    }finally{res.off('close',stop)}
  }
  throw new AppError('未知的参考素材操作。',404);
}
module.exports={handle,analyze,compare,repeat,review,limited,hasTasks:()=>active.size>0};
