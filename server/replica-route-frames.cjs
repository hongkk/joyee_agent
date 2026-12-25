'use strict';
const {setImmediate}=require('node:timers/promises');
const {isDeepStrictEqual}=require('node:util');
const {assert,sha}=require('./project.cjs');
const store=require('./reference-store.cjs');
const play=require('./playtest.cjs');

// Keep the immutable source frames separate from the channel JPEG captures.
// A repeated build can reuse the exact same source observation, even for
// non-deterministic physics. Never reuse another attachment or project.
function key(row){
  return sha(Buffer.from('journey-v2\n'+JSON.stringify(row)));
}
async function source(project,ref,row,history,signal){
  const hash=key(row);
  if(!row.snapshots.length)return null;
  assert(row.width*row.height*row.snapshots.length<=32000000,'整局原件快照总计超过 3200 万像素，请减少快照或降低分辨率。',413);
  for(const prior of history){
    const index=prior.routes.findIndex(v=>isDeepStrictEqual(row,v));
    const id=prior.results[index]?.baselineId;
    if(!id)continue;
    try{
      const record=store.readMetadata(project,id,'route-baseline');
      if(record.referenceId!==ref.id||record.source!==ref.source||record.routeHash!==hash||
        !isDeepStrictEqual(row.snapshots,record.frames.map(f=>f.atMs)))continue;
      record.frames.forEach((_,i)=>store.binary(project,record,'frame-'+i+'.png'));
      return record;
    }catch{/* An absent or modified frame requires a new capture. */}
  }
  signal?.throwIfAborted();
  const capture=await require('./reference-capture.cjs').captureJourney(store.source(project,ref),
    ref.mime==='application/zip',row,signal);
  signal?.throwIfAborted();
  assert(isDeepStrictEqual(row.snapshots,capture.frames.map(f=>f.atMs)),'没有采到完整的原件路线。',409);
  return store.saveSurvey(project,ref,capture,row.readyMs,hash);
}
async function compare(project,jobId,result,base,signal){
  if(!base||!result.snapshots.length)return;
  result.baselineId=base.id;
  result.baselineTiming=base.timing;
  result.baselineObservation=base.observation;
  const {jpegjs,PNG}=require('playwright-core/lib/utilsBundle');
  const reference=[],actual=[];
  let late=false,bytes=0;
  for(const [i,shot] of result.snapshots.entries()){
    await setImmediate();signal?.throwIfAborted();
    const {atMs,actualAtMs}=base.frames[i];
    const bytesIn=store.binary(project,base,'frame-'+i+'.png');
    shot.referenceIndex=i;
    shot.sourceAtMs=actualAtMs??atMs;
    if(Math.max(Math.abs(shot.atMs-atMs),Math.abs(shot.sourceAtMs-atMs))>200)late=true;
    const jpeg=play.snapshotBytes(project,result.runId,shot.step,jobId);
    const decoded=jpegjs.decode(jpeg,{maxResolutionInMP:5,maxMemoryUsageInMB:192});
    assert(decoded.width===base.width&&decoded.height===base.height,'整局作品和原件快照尺寸不一致。',409);
    const png=PNG.sync.write(decoded,{deflateLevel:1});
    bytes+=bytesIn.length+png.length;
    assert(bytes<=64*1024*1024,'原件和作品快照合计超过 64 MiB，未评分。',413);
    reference.push({atMs,bytes:bytesIn});actual.push({atMs,bytes:png});
  }
  const metrics=await require('./reference-compare.cjs').compareFrames(reference,actual,{signal});
  const notes=[late?'快照时间误差超过 200 毫秒，请复核动作时机。':''];
  if(metrics.usable&&metrics.pairs.length===result.snapshots.length){
    result.score=metrics.score;
    metrics.pairs.forEach((p,i)=>{result.snapshots[i].score=p.score});
  }else notes.push('快照可供目视核对，画面证据不足，未评分。');
  if(base.warnings.some(s=>/拦截页面打开链接/.test(s)))notes.push('原件触发的外部链接已拦截。');
  result.note=notes.filter(Boolean).join(' ');
}
function pictures(project,report,index,offset){
  const target=report.results[index];
  const selected=target.snapshots.slice(offset,offset+(target.baselineId?2:4));
  const base=target.baselineId&&store.readMetadata(project,target.baselineId,'route-baseline');
  if(base)assert(base.referenceId===report.referenceId&&base.source===report.source&&
    base.routeHash===key(report.routes[index]),'原件快照与验收目标不符。',409);
  const out=[];
  for(const s of selected){
    if(base&&Number.isInteger(s.referenceIndex)){
      const f=base.frames[s.referenceIndex];
      assert(f&&report.routes[index].snapshots[s.referenceIndex]===f.atMs,'原件快照与时间点不符。',409);
      out.push({subject:'original',atMs:s.sourceAtMs,bytes:store.binary(project,base,'frame-'+s.referenceIndex+'.png')});
    }
    out.push({subject:'build',atMs:s.atMs,score:s.score,bytes:play.snapshotBytes(project,target.runId,s.step,report.jobId)});
  }
  return out;
}
module.exports={source,compare,pictures,key};
