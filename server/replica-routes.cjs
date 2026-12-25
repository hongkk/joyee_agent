
'use strict';
// Routes are data, including when proposed by the model. Never accept a page,
// path, selector or executable code. Only the project-bound preview can run.
const fs=require('node:fs');
const path=require('node:path');
const {assert,AppError,shortId,sha}=require('./project.cjs');
const store=require('./reference-store.cjs');
const playtest=require('./playtest.cjs');
const frames=require('./replica-route-frames.cjs');
const goals={win:'通关',timeout:'超时',retry:'重试',progress:'进度'};
const idPattern=/^[a-f0-9]{12}$/;
function fields(v,allowed){
  assert(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>allowed.includes(k)),'路线字段无效。请使用整局验收导出的 JSON 格式。');
}
function int(n,low,high,label){
  assert(Number.isInteger(n)&&n>=low&&n<=high,label+' 应为 '+low+'–'+high+' 的整数。');
  return n;
}
function coord(v){
  assert(Number.isFinite(v)&&v>=0&&v<=1,'路线坐标必须在 0 和 1 之间。');
  return v;
}
function normalize(routes){
  assert(Array.isArray(routes)&&routes.length>=1&&routes.length<=3,'请选择 1–3 条验收路线。');
  let total=0;
  return routes.map(v=>{
    fields(v,['goal','width','height','readyMs','untilMs','actions','snapshots','timeoutMs']);
    const {goal}=v;
    assert(typeof goal==='string'&&Object.hasOwn(goals,goal),'路线目标须为 win、timeout、progress 或 retry。');
    const width=int(v.width,100,2160,'宽度'),height=int(v.height,100,2160,'高度');
    assert(width*height<=4200000,'路线的视口不能超过 420 万像素。');
    const readyMs=int(v.readyMs??3000,0,8000,'启动等待毫秒');
    const untilMs=int(v.untilMs,300,95000,'观察时长毫秒');
    assert((total+=readyMs+untilMs)<=210000,'整组路线最多 210 秒，含启动等待。');
    assert(Array.isArray(v.actions)&&v.actions.length>=1&&v.actions.length<=60,'每条路线需要 1–60 次操作。');
    let end=0;
    const actions=v.actions.map(a=>{
      fields(a,['type','x','y','toX','toY','atMs','durationMs']);
      const {type}=a;
      assert(type==='tap'||type==='drag','路线只允许点击和拖动。');
      const atMs=int(a.atMs,0,untilMs,'操作时间');
      assert(atMs>=end,'动作请按时间递增，结束前不能开始下一个动作。');
      const row={type,atMs,x:coord(a.x),y:coord(a.y)};
      if(type==='drag')Object.assign(row,{toX:coord(a.toX),toY:coord(a.toY),durationMs:int(a.durationMs??420,80,2000,'拖动毫秒')});
      else assert((a.durationMs==null||a.durationMs===110)&&a.toX==null&&a.toY==null,'点击固定 110 毫秒，无需填写终点。');
      end=atMs+(row.durationMs||110);
      assert(end<=untilMs,'操作不能超出本条路线的观察时长。');
      return row;
    });
    const points=v.snapshots??[];
    assert(Array.isArray(points)&&points.length<=12,'每条路线最多 12 张快照。');
    const snapshots=[...new Set(points.map(t=>{
      int(t,0,untilMs,'快照时间');
      assert(!actions.some(a=>t>=a.atMs&&t<a.atMs+(a.durationMs||110)),'请在动作之间或结束后取快照。');
      return t;
    }))].sort((a,b)=>a-b);
    const row={goal,width,height,readyMs,untilMs,actions,snapshots};
    if(v.timeoutMs!=null){
      assert(goal==='timeout','只有超时路线可以设置从首个操作开始的预期超时时长。');
      row.timeoutMs=int(v.timeoutMs,300,untilMs-actions[0].atMs,'预期超时时长');
    }
    return row;
  });
}
function plan(row){
  const {actions,readyMs,untilMs,width,height,snapshots}=row;
  const steps=[];
  let n=-readyMs;
  const delay=t=>{
    while(t>n){
      const ms=Math.min(t-n,30000);
      steps.push({action:'wait',ms});n+=ms;
    }
  };
  const sequence=[...actions,...snapshots.map(atMs=>({type:'snapshot',atMs}))].sort((a,b)=>a.atMs-b.atMs);
  for(const a of sequence){
    delay(a.atMs);
    if(a.type==='snapshot'){steps.push({action:'snapshot'});continue}
    const ms=a.durationMs||110;
    steps.push({action:a.type,ms,x:a.x,y:a.y,...(a.type==='drag'?{x2:a.toX,y2:a.toY}:{})});
    n+=ms;
  }
  delay(untilMs);
  return playtest.normalizePlan({steps,width,height,dpr:1});
}
function evaluate(row,r){
  const {goal,readyMs}=row;
  const trace=r.trace||[];
  const snapshots=trace.filter(t=>t.passed&&t.snapshot).map(t=>({step:t.step,atMs:t.at-readyMs}));
  const events=(r.events||[]).filter(e=>e.source==='trackingEvent'&&e.channel?.toLowerCase()==='applovin'&&
    /^(?:CHALLENGE_(?:STARTED|PASS_(?:25|50|75)|SOLVED|FAILED|RETRY)|ENDCARD_SHOWN|CTA_CLICKED)$/.test(e.name))
    .map(e=>({name:e.name,atMs:e.at-readyMs}));
  const actions=trace.filter(t=>['tap','drag'].includes(t.action)).map(t=>({step:t.step,atMs:t.at-readyMs,endMs:t.end-readyMs}));
  // The event must follow real input. An already finished page, a duplicate
  // terminal callback and a missing start event must all fail the check.
  const first=actions[0],started=events.find(e=>e.name==='CHALLENGE_STARTED');
  const outcomes=events.filter(e=>/^CHALLENGE_(SOLVED|FAILED)$/.test(e.name));
  const outcome=outcomes[0];
  const retried=events.find(e=>e.name==='CHALLENGE_RETRY');
  const progress=events.find(e=>e.name.startsWith('CHALLENGE_PASS_'));
  let error='';
  if(!r.ok)error=r.error||'试玩未完成。';
  else if(events.some(e=>e.name==='CTA_CLICKED')||r.events?.some(e=>e.name==='install'&&e.source==='studioHost'))error='普通操作触发了安装，请检查点击区域。';
  else if(!first||actions.length!==row.actions.length||snapshots.length!==row.snapshots.length)error='并未执行所有动作和快照。';
  else if(!started||started.atMs<first.atMs-100)error='首次操作后未确认挑战开始。';
  else if(outcome&&outcome.atMs<started.atMs)error='结算先于开局。';
  else if(goal!=='retry'&&(outcomes.length>1||retried))error='出现多次结算或意外重试。';
  else if(goal==='win'&&outcome?.name!=='CHALLENGE_SOLVED')error=outcome?'观察到失败，预期通关。':'观察时间内未通关。';
  else if(goal==='timeout'&&outcome?.name!=='CHALLENGE_FAILED')error=outcome?'观察到通关，预期超时。':'观察时间内未收到失败事件。';
  else if(goal==='timeout'&&row.timeoutMs!=null&&Math.abs(outcome.atMs-first.atMs-row.timeoutMs)>Math.max(700,row.timeoutMs*.035))error='失败时间与预期倒计时不符。';
  else if(goal==='retry'&&(!retried||!outcome||retried.atMs<outcome.atMs||
    !actions.some(a=>a.atMs>=outcome.atMs-100&&a.atMs<=retried.atMs+100)))error='未确认结算后由玩家发起的重试。';
  else if(goal==='progress'&&(!progress||progress.atMs<started.atMs||outcome?.atMs<progress.atMs))error='未确认开局后的 25%、50% 或 75% 进度。';
  return {goal,ok:!error,runId:r.id,elapsedMs:Math.max(0,(r.durationMs||0)-readyMs),error:String(error).slice(0,250),
    steps:r.steps,actions,events:events.slice(0,60),snapshots};
}
function reference(project,id){
  const ref=store.readMetadata(project,id,'reference');
  assert(ref.kind==='html'&&ref.frames?.length,'请先选择有采样画面的 HTML 主参考。',409);
  return ref;
}
function list(project,id){
  const ref=reference(project,id);
  const dir=store.root(project,'routes',id);
  const rows=[];
  for(const file of fs.readdirSync(dir).sort().reverse()){
    if(!/^\d{13}-[0-9a-f]{12}\.json$/.test(file))continue;
    try{
      const v=JSON.parse(store.read(path.join(dir,file),180000).toString('utf8'));
      if(v.projectId!==project||v.referenceId!==ref.id||v.source!==ref.source||!idPattern.test(v.jobId)||
        v.createdAt+'-'+v.id+'.json'!==file||v.schema!==1)continue;
      rows.push(v);if(rows.length===20)break;
    }catch(e){if(!(e instanceof SyntaxError||e instanceof AppError))throw e}
  }
  return rows;
}
async function run({project,job,referenceId,routes,origin='user',signal,progress,prepared}){
  const ref=reference(project.id,referenceId);
  assert(job?.projectId===project.id&&job.status==='success'&&idPattern.test(job.id),'请先选取当前工程构建成功的作品。',409);
  const item=[...(job.artifacts||[]),...(job.previews||[])].find(c=>c.id==='applovin');
  assert(item,'整局验收需要 AppLovin 预览。请先编译此渠道。',409);
  routes=normalize(routes);
  const report={schema:1,id:shortId(),createdAt:Date.now(),projectId:project.id,referenceId,source:ref.source,
    jobId:job.id,sourceHash:job.sourceHash,artifactHash:item.sha256,origin,channel:'applovin',
    routeHash:sha(Buffer.from(JSON.stringify(routes))),routes,results:[]};
  const history=list(project.id,referenceId);
  if(prepared?.routes&&prepared?.results)history.unshift(prepared);
  for(const [i,row] of routes.entries()){
    signal?.throwIfAborted();
    let baseline,issue='';
    try{
      if(row.snapshots.length)progress?.(i,{status:'preparing',detail:'正在核对原件同一时刻的快照'});
      baseline=await frames.source(project.id,ref,row,history,signal);
    }catch(e){
      signal?.throwIfAborted();
      issue='原件未能完整采样。'+(e instanceof AppError?e.message:'请重新核对原件。');
    }
    const summary=await playtest.run({project,job,plan:plan(row),syncActions:true,signal,savePlan:false,
      channel:'applovin',onUpdate:info=>progress?.(i,info)});
    signal?.throwIfAborted();
    const r=playtest.readReport(project.id,summary.id);
    assert(r.jobId===job.id&&r.artifactHash===item.sha256&&r.channel==='applovin','试玩报告和待核对构建不一致。',409);
    const result=evaluate(row,r);
    if(issue)result.note=issue;
    if(baseline&&r.status!=='cancelled')try{
      await frames.compare(project.id,job.id,result,baseline,signal);
    }catch(e){
      signal?.throwIfAborted();
      result.note='快照对照未完成。'+(e instanceof AppError?e.message:'请检查成品与原件。');
    }
    report.results.push(result);
    if(r.status==='cancelled')break;
  }
  report.ok=report.results.length===routes.length&&report.results.every(r=>r.ok);
  const dir=store.root(project.id,'routes',referenceId);
  const bytes=Buffer.from(JSON.stringify(report));
  assert(bytes.length<=180000,'路线记录过大。',413);
  signal?.throwIfAborted();
  fs.writeFileSync(path.join(dir,report.createdAt+'-'+report.id+'.json'),bytes,{flag:'wx'});
  return report;
}
module.exports={normalize,plan,reference,goals,run,list,evaluate};
