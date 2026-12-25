'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const routes=require('../server/replica-routes.cjs');
const table=require('../server/reference-plan.cjs');
const probe=require('../server/replica-tools.cjs');
const flow=require('../server/replica-workflow.cjs');
const valid=()=>({goal:'win',width:360,height:640,readyMs:3100,untilMs:62000,snapshots:[3700,57000],
  actions:[{type:'drag',atMs:500,x:.8,y:.6,toX:.6,toY:.6,durationMs:400},{type:'tap',atMs:2000,x:.4,y:.7}]});
test('路线只接受规范动作，固定时轴涵盖就绪、操作、关键帧和末段等待',()=>{
  const r=valid(),rows=routes.normalize([r]);
  assert.deepEqual(rows,[r]);
  r.actions[0].x=9;assert.equal(rows[0].actions[0].x,.8);
  const play=routes.plan(rows[0]);
  assert.equal(play.steps.reduce((n,s)=>n+(s.ms||0),0),65100);
  assert.equal(play.steps[0].ms,3600);
  assert.equal(play.steps[1].x2,.6);
  assert.equal(play.steps.filter(t=>t.action==='snapshot').length,2);
  assert(play.steps.every(t=>!(t.ms>30000)));
});
test('动作、视口、时间与总预算拒绝越权、非数字及重叠',()=>{
  for(const props of [{url:'https://invalid/'},{entry:'file:x'},{width:Infinity},{width:2160,height:2160},
    {goal:'__proto__'},{goal:'constructor'},{readyMs:-1},{untilMs:95001},{untilMs:1999},{timeoutMs:3000},
    {snapshots:[500]},{snapshots:[700]},{snapshots:[62001]},{snapshots:Array(13).fill(0)},
    {actions:[]},{actions:Array(61).fill(valid().actions[0])},
    ...[{type:'code'},{script:'ui'},{x:null},{x:NaN},{atMs:-1},{durationMs:30},{toY:2}].map(change=>(
      {actions:[{...valid().actions[0],...change}]})),
    {actions:[valid().actions[0],{...valid().actions[1],atMs:810}]}])
    assert.throws(()=>routes.normalize([{...valid(),...props}]));
  assert.throws(()=>routes.normalize(Array(3).fill({...valid(),untilMs:72000})));
  assert.throws(()=>routes.normalize(Array(4).fill({...valid(),untilMs:39000})));
  assert.throws(()=>routes.normalize(null));
  assert.throws(()=>routes.normalize([]));
  const row=valid();
  assert.deepEqual(routes.normalize([{...row,snapshots:[2110,900,900]}])[0].snapshots,[900,2110]);
});
function judge(goal,events,src,channel,override={}){
  const row={...valid(),goal,...(goal==='timeout'?{timeoutMs:60000}:{})};
  const t=n=>n+row.readyMs;
  const trace=row.actions.map(a=>({action:a.type,at:t(a.atMs),end:t(a.atMs+(a.durationMs||110)),passed:true}))
    .concat(row.snapshots.map((at,i)=>({at:t(at),action:'snapshot',snapshot:{},step:10+i,passed:true})));
  const source=src||'trackingEvent';
  return routes.evaluate(row,{ok:true,trace,durationMs:t(row.untilMs),events:events.map(([name,at])=>({
    source,channel:channel||'applovin',at:t(at),name:'CHALLENGE_'+name})),...override});
}
const start=['STARTED',541],win=['SOLVED',53000],fail=['FAILED',60510],progress=['PASS_25',3800];
test('整局必须在操作后开局，结算冲突、错误来源、错误渠道均不能冒充通关',()=>{
  const ok=judge('win',[start,progress,win]);
  assert(ok.ok);assert.equal(ok.events[1].atMs,3800);assert.equal(ok.snapshots[0].atMs,3700);
  for(const seq of [[win],[['STARTED',0],win],[start,fail],[start,progress],[start,win,fail],[start,win,win],
    [start,win,['RETRY',54000]],[['SOLVED',150],start]])assert(!judge('win',seq).ok);
  assert(!judge('win',[start,win],'studioHost').ok);
  assert(!judge('win',[start,win],'trackingEvent','mintegral').ok);
  assert(!judge('win',[start,win],null,null,{trace:[]}).ok);
  assert(!judge('win',[start,win],null,null,{ok:false,error:'cancelled'}).ok);
});
test('计时路线排除提前失败与胜利误报，重试要求结算后有玩家新操作',()=>{
  assert(judge('timeout',[start,fail]).ok);
  assert(!judge('timeout',[start,['FAILED',4100]]).ok);
  assert(!judge('timeout',[start,win]).ok);
  assert(judge('progress',[start,progress]).ok);
  assert(!judge('progress',[start]).ok);
  assert(judge('retry',[start,['FAILED',1800],['RETRY',2020]]).ok);
  assert(!judge('retry',[start,fail,['RETRY',61000]]).ok);
});
test('手动路线优先、禁止模型换题，关闭比对或切换视频不携带路线',()=>{
  const ref={kind:'html',id:'a'.repeat(12),frames:[{atMs:200}],actions:[],replica:{}};
  const input={routes:[valid()],useRoutes:false};
  const opts=table.normalized(ref,input);
  assert.deepEqual(opts.routes,input.routes);assert.equal(opts.useRoutes,false);
  assert(!table.normalized(ref,{...input,compare:false}).routes);
  assert(!table.normalized({...ref,kind:'video',durationMs:1200},input).routes);
  const pipeline={copy:true,report:{},ref},args={id:ref.id,routes:[valid()]};
  const register=(o={})=>probe.call('prepare_reference_routes','x',{referenceOptions:{...opts,...o}},pipeline,args);
  assert.throws(()=>register());
  assert.throws(()=>register({useRoutes:true}));
  assert.throws(()=>register({routes:undefined}));
  assert.throws(()=>register({routes:undefined,useRoutes:true,compare:false}));
  assert(!probe.allowed('prepare_reference_routes',pipeline,{referenceOptions:opts},false));
  const result=register({useRoutes:true,routes:undefined});
  assert.deepEqual(result.goals,['通关']);assert.equal(pipeline.report.routeOrigin,'model');
  assert.throws(()=>register({useRoutes:true,routes:undefined}));
  assert.throws(()=>probe.call('read_reference_route','x',{comparisons:[]},pipeline,args));
});
test('画面达到目标不能替代通关路线，只有实测成功才标记完整验收',()=>{
  for(const [goal,ok,want] of [[null,false,'review'],['win',false,'review'],['progress',true,'review'],['win',true,'verified']]){
    const turn={status:'completed',comparisonState:'matched',replica:{importRequested:true,warnings:[],usedCount:9},
      comparisons:[{routeReport:goal?{ok,results:[{goal}]}:undefined}]};
    flow.finalize(turn);assert.equal(turn.replica.state,want);
  }
});
