
'use strict';
const {isDeepStrictEqual}=require('node:util');
const {assert}=require('./project.cjs');
const store=require('./reference-store.cjs');
function rounded(value,lo,hi,label){
  assert(typeof value==='number'&&Number.isInteger(value)&&value>=lo&&value<=hi,label+'超出范围（'+lo+'–'+hi+'）。');
  return value;
}
function coord(value){
  assert(typeof value==='number'&&value>=0&&value<=1,'操作坐标必须在 0 到 1 之间。');
  return value;
}
function actions(input=[],limit=30000){
  assert(Array.isArray(input)&&input.length<=12,'最多添加 12 个点击或拖动操作。');
  const out=input.map(a=>{
    assert(a&&['tap','drag'].includes(a.type),'暂只支持点击和拖动。');
    const row={type:a.type,x:coord(a.x),y:coord(a.y),atMs:rounded(a.atMs,0,limit,'操作时间')};
    if(a.type==='drag')Object.assign(row,{toX:coord(a.toX),toY:coord(a.toY),
      durationMs:rounded(a.durationMs??450,80,2000,'拖动时长')});
    return row;
  }).sort((a,b)=>a.atMs-b.atMs);
  let end=0;
  for(const a of out){
    assert(a.atMs>=end,'点击或拖动时间不能互相重叠。');
    end=a.atMs+(a.durationMs||110);
    assert(end<=limit,'操作结束时间超出参考时间轴。');
  }
  return out;
}
function times(input=[],limit=30000){
  assert(Array.isArray(input)&&input.length<=12,'最多选择 12 个画面。');
  return [...new Set(input.map(t=>rounded(t,0,limit,'画面时间')))].sort((a,b)=>a-b);
}
function normalized(ref,input={}){
  assert(input&&typeof input==='object'&&!Array.isArray(input),'参考素材设置无效。');
  const limit=ref.kind==='video'?Math.max(Math.ceil(ref.durationMs),1):30000;
  const points=times(ref.frames.map(f=>f.atMs),limit);
  const selected=times(input.times??points,limit);
  const script=actions(input.actions??ref.actions,limit);
  if(input.compare!==false&&ref.frames.length){
    assert(!selected.length||isDeepStrictEqual(selected,points),'采样时间已更改，请先在参考素材中重新采样。',409);
    if(ref.kind==='html')assert(isDeepStrictEqual(actions(ref.actions),script),'HTML 试玩动作已更改，请先重新采样。',409);
  }
  const compare=input.compare!==false&&!!points.length;
  const copy=input.importTextures;
  assert(copy===undefined||typeof copy==='boolean','原图复用选项无效。');
  assert(input.importSounds===undefined||typeof input.importSounds==='boolean','原音频复用选项无效。');
  assert(input.recordReplica===undefined||typeof input.recordReplica==='boolean','录像选项无效。');
  assert(input.useRoutes===undefined||typeof input.useRoutes==='boolean','整局验收选项无效。');
  const withRoutes=compare&&ref.kind==='html';
  const infer=compare&&ref.kind==='video'&&input.inferActions===true&&isDeepStrictEqual(script,actions(ref.actions,limit));
  return {primaryId:ref.id,compare,...(infer?{inferActions:true}:{}),iterations:compare?rounded(input.iterations??1,0,2,'额外迭代次数'):0,
    target:rounded(input.target??85,0,100,'目标分数'),actions:script,times:points,
    ...(ref.kind==='html'&&input.importSounds!==undefined?{importSounds:input.importSounds}:{}),
    ...(ref.kind==='html'&&input.recordReplica!==undefined?{recordReplica:input.recordReplica}:{}),
    ...(withRoutes&&input.useRoutes!==undefined?{useRoutes:input.useRoutes}:{}),
    ...(withRoutes&&input.routes!==undefined?{routes:require('./replica-routes.cjs').normalize(input.routes)}:{}),
    ...(ref.kind==='html'&&copy!==undefined?{importTextures:copy}:{})};
}
function forTurn(project,body,count=0){
  const ids=body.referenceIds??[];
  assert(Array.isArray(ids)&&ids.length+count<=8&&new Set(ids).size===ids.length,'最多选择 8 个不重复的附件。');
  if(!ids.length)return {};
  const list=ids.map(id=>store.readMetadata(project,id,'reference'));
  const key=body.referenceOptions?.primaryId||ids[0];
  const primary=list.find(x=>x.id===key);
  assert(primary,'请选择本次上传的主参考。',409);
  const referenceOptions=normalized(primary,body.referenceOptions);
  if(body.mode==='read'||(body.workMode&&body.workMode!=='execute')){
    referenceOptions.compare=false;referenceOptions.iterations=0;
    delete referenceOptions.inferActions;
    delete referenceOptions.importTextures;
    delete referenceOptions.importSounds;
    delete referenceOptions.recordReplica;
    delete referenceOptions.useRoutes;
    delete referenceOptions.routes;
  }
  return {references:list.map(r=>store.publicRecord(r,true)),referenceOptions};
}
function sampleOptions(ref,body){
  assert(['html','video'].includes(ref.kind),'只能重新采样 HTML 和视频。');
  const limit=ref.kind==='video'?Math.ceil(ref.durationMs):30000;
  const selected=times(body.times,limit);
  if(ref.kind==='video')return {times:selected.length?selected:undefined};
  return {actions:actions(body.actions??ref.actions),times:selected.length?selected:undefined,
    width:rounded(body.width||ref.width||390,100,2160,'宽度'),height:rounded(body.height||ref.height||844,100,2160,'高度')};
}
function playback(ref,options){
  const width=ref.width||390,height=ref.height||844,scale=Math.min(1,1120/Math.max(width,height));
  const sourceTimes=options.times;
  const limit=Math.max(1,...sourceTimes,...options.actions.map(x=>x.atMs+(x.durationMs||110)));
  const speed=Math.min(1,30000/limit),warnings=[];
  if(speed<1)warnings.push('原时间轴超过 30 秒，试玩操作已按比例压缩。节奏和动态差异需结合原片复核。');
  const times=sourceTimes.map((v,i)=>Math.max(i,Math.round(v*speed)));
  for(let i=times.length-2;i>=0;--i)times[i]=Math.min(times[i],times[i+1]-1);
  const script=options.actions.map(x=>({...x,atMs:Math.round(x.atMs*speed),
    durationMs:Math.max(x.type==='drag'?80:1,Math.floor((x.durationMs||110)*speed))}));
  let end=30000;
  for(let i=script.length-1;i>=0;--i){
    const a=script[i];
    a.atMs=Math.min(end-a.durationMs,a.atMs);
    end=a.atMs;
  }
  assert(end>=0,'动作过密，请减少操作后重试。');
  if(ref.kind==='image')warnings.push('单图只比较首屏，无法单凭一帧判断玩法是否一致。');
  return {width:Math.max(100,Math.round(width*scale)),height:Math.max(100,Math.round(height*scale)),
    times,actions:script,sourceTimes,warnings,...(ref.readyMs===undefined?{}:{readyMs:ref.readyMs})};
}
// Lock the same timeline for all iterations. Model suggestions are inert until
// captureBuild drives an isolated, trusted project preview. Never amend manual gestures.
function infer(turn,proposed){
  const opts=turn.referenceOptions;
  if(!opts?.inferActions||turn.comparisons?.length)return;
  const ref=turn.references?.find(r=>r.id===opts.primaryId);
  if(ref?.kind!=='video'||!normalized(ref,opts).inferActions)return;
  delete opts.inferActions;
  try{
    assert(Array.isArray(proposed),'缺少操作建议。');
    const last=opts.times.at(-1);
    const script=actions(proposed,Math.min(last,Math.ceil(ref.durationMs)));
    opts.actions=script;
    opts.actionSource='model';
    return script.length?'按视频画面推测 '+script.length+' 次操作，全部版本沿用这套操作。':'未推测出必要操作，本轮只对照画面。';
  }catch{
    opts.actionSource='fallback';
    return '视频操作建议无效，沿用上传时显示的备用操作。';
  }
}
module.exports={forTurn,normalized,sampleOptions,playback,actions,times,infer};
