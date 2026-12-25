'use strict';
const {assert,dirOf,snapshot}=require('./project.cjs');
const {readEntry,load,appendEvent}=require('./skills-store.cjs');
const play=require('./playtest.cjs');
const {rendering}=require('./skills-inspect.cjs');
const presets={
  density:[[390,844,1],[390,844,2],[390,844,3],[844,390,2]],
  adaptation:[[320,568,2],[390,844,2],[844,390,2],[768,1024,2]]
};
async function measure(ctx,input) {
  const {project,data}=ctx;
  const entry=readEntry(load(project),input);
  const choices=presets[entry.row.action];
  assert(choices&&Number.isInteger(input.index)&&choices[input.index],'请选择一个支持的视口。');
  assert(!ctx.busy(),'当前工程有任务执行中，请完成后再检查。',409);
  const job=data.jobs.find(j=>j.status==='success'&&j.projectId===project.id&&j.id===project.previewId);
  assert(job&&job.id===input.jobId,'请选择当前已编译的预览。',409);
  assert(job.sourceHash===snapshot(dirOf(project.id)),'当前预览对应旧源码，请先重新编译。',409);
  const [width,height,dpr]=choices[input.index];
  const signal=new AbortController();
  const abort=()=>signal.abort();
  ctx.res?.once('close',abort);
  let run;
  try{
    run=await play.run({project,job,plan:{width,height,dpr,steps:[{action:'wait',ms:500}]},
      record:false,savePlan:false,signal:signal.signal});
  }finally{ctx.res?.off('close',abort)}
  const checks=[];
  const measurements=rendering([run],(level,label,message)=>checks.push({level,label,message}));
  if(!run.ok||!measurements.length)checks.push({level:'block',label:'运行失败',message:run.error||'未读取到画布。'});
  appendEvent(project,[{event:'measure',id:entry.row.id,revision:entry.artifactHash,runId:run.id,result:!run.ok||!measurements.length?'blocked':'complete'}]);
  return {checks,run,measurements,index:input.index,total:choices.length};
}
module.exports={measure,presets};
