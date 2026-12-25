import { $,esc,icon,storage,request,confirm,modal,toast,bus,failure,dismiss } from './ui.js';
import { navigation,routeOf,routeName } from './navigation.js';
import { inspector } from './panels.js';
import { dialogs } from './settings.js';

let data={projects:[],jobs:[],sessions:[]};
let agent,projectId,connected=false,source,chat,pageModule,mainPage='agent',freshLoad=0,incarnation=0;
let fetchId=0,stateFetch=0,streamEpoch=0,lastBuildSignature='',browserTimer;
let reconnectTimer,snapshotTimer;
const busHub=bus(),studio=$('#studio'),workspace=$('#workspace'),outlet=$('#subpage');
const xs=matchMedia('(max-width:875px)'),floatRail=matchMedia('(max-width:970px)');
const activeJob=j=>['queued','running'].includes(j.status);
const activeTurn=t=>['queued','running','building','approval'].includes(t.status);
const ctx={
  ...busHub,esc,icon,confirm,modal,toast,request,open,selectProject,newProject,refresh,build,agentAction,
  api(op=''){return '/api/projects/'+projectId+'/'+op.replace(/^\/+/,'')},
  get data(){return data},get agent(){return agent},get page(){return mainPage},
  get project(){return data.projects.find(p=>p.id===projectId)},
  get jobs(){return data.jobs.filter(j=>j.projectId===projectId)},
  get connected(){return connected},get allSessions(){return agent?.allSessions||data.sessions||[]},
  get sessionEl(){return $('#sessions')},get sessionCollapsed(){return studio.hasAttribute('data-nosessions')},
  get maximized(){return studio.hasAttribute('data-max')},get narrow(){return xs.matches},
  get busy(){return ctx.jobs.some(activeJob)||agent?.sessions?.some(s=>s.turns.some(activeTurn))},
  get dark(){return document.documentElement.classList.contains('dark')},
  get currentSession(){return agent?.sessions?.find(s=>s.id===agent?.currentId)},
  get panels(){return panels},
};
const panels=inspector(ctx), nav=navigation(ctx), settings=dialogs(ctx);

function context(view,detail){
  const sub=Object.create(ctx);
  sub.view=view;sub.detail=detail||{};
  return sub;
}
function syncLocation(push=false) {
  const url=new URL(location.href);
  const pathname=routeOf[mainPage]||'/agent';
  if(pathname!==url.pathname)url.hash='';
  url.pathname=pathname;
  url.search='';
  if(projectId)url.searchParams.set('workspace',projectId);
  if(mainPage==='agent'){
    url.searchParams.set('environment','local');
    if(agent?.currentId)url.searchParams.set('sessionId',agent.currentId);
    if(panels.current)url.searchParams.set('view',panels.current);
  }
  if(url.href!==location.href)history[push?'pushState':'replaceState']({},'',url);
  document.title=(nav.title(mainPage)||'Agent')+' · '+(ctx.project?.name||'PlayCraft')+' · PlayCraft';
}
function noticeBuilds() {
  const signature=ctx.jobs.slice(0,4).map(j=>j.id+j.status).join('/');
  if(lastBuildSignature&&signature!==lastBuildSignature){
    const last=ctx.jobs[0];
    if(last?.status==='failed')toast(last.stage+'，可查看日志和上次可用预览。','error');
    if(last?.status==='success'&&last.partial)toast('有渠道未完成，请查看失败清单。','error');
  }
  lastBuildSignature=signature;
}
function setData(next){
  const old=data;
  for(const p of next.projects){
    if(!p.sourceHash&&!p.issue)p.sourceHash=old.projects.find(x=>x.id===p.id)?.sourceHash;
  }
  data=next;
  noticeBuilds();
  nav.update();ctx.emit('state',data);
}
async function refresh({brief=false,recheck=false}={}){
  const key=++fetchId;
  const value=await request('/api/state'+(brief?'?brief':''));
  if(key<stateFetch)return data;
  stateFetch=key;
  setData(value);
  if(recheck&&agent?.cli?.error)await agentAction('retryCli',{});
  return data;
}

async function poll(){
  clearTimeout(browserTimer);
  const live=data.jobs.some(activeJob);
  try{
    if(live||!document.hidden){
      const previous=data.jobs.filter(activeJob).map(j=>j.id);
      await refresh({brief:live});
      if(previous.some(id=>!data.jobs.some(j=>j.id===id&&activeJob(j))))await refresh();
    }
  }catch{}
  browserTimer=setTimeout(poll,data.jobs.some(activeJob)?850:document.hidden?15000:7200);
}
async function build(mode='preview',settings){
  const job=await request(ctx.api('build'),{mode,settings});
  await refresh();clearTimeout(browserTimer);browserTimer=setTimeout(poll,450);
  return job;
}
function accept(value,reset=false,select=false) {
  if(!value||value.projectId!==projectId)return;
  if(!reset&&agent&&value.version<agent.version) {
    if(!select)return;
    value={...agent,currentId:value.currentId};
  }
  if(!select&&agent?.currentId&&value.sessions.some(s=>s.id===agent.currentId))value={...value,currentId:agent.currentId};
  const prior=agent,previousId=agent?.currentId;
  agent=value;
  ctx.emit('agent',agent);
  nav.update();
  if(previousId!==agent.currentId)syncLocation();
  const latest=ctx.currentSession?.turns?.at(-1);
  const before=prior?.sessions?.find(s=>s.id===agent.currentId)?.turns?.at(-1);
  if(!prior||!latest)return;
  if(latest.jobId&&before?.jobId!==latest.jobId){
    if(mainPage==='agent'&&!xs.matches&&(panels.current==='dist'||!panels.current))
      panels.reveal('dist',{runtime:true});
    clearTimeout(browserTimer);browserTimer=setTimeout(poll,100);
  }
  if(latest.status!==before?.status||latest.afterHash!==before?.afterHash||latest.undone!==before?.undone){
    if(latest.changes?.length&&latest.afterHash!==before?.afterHash)ctx.emit('fileChanged',{paths:latest.changes.map(c=>c.path),agent:true});
    if(!activeTurn(latest)||latest.jobId)refresh().catch(()=>{});
  }
}
async function agentAction(op,body={}){
  const result=await request(ctx.api('agent/'+op),{...(!['new','retryCli'].includes(op)&&agent?.currentId?{sessionId:agent.currentId}:{}),...body});
  accept(result,false,['new','select','turn','fork','restoreSession','archive'].includes(op));
  if(op==='undo')await refresh();
  return result;
}
function closeStream() {
  streamEpoch++;clearTimeout(reconnectTimer);clearTimeout(snapshotTimer);source?.close();
  if(connected){connected=false;ctx.emit('connection',false);nav.update()}
}
function stream(attempt=0) {
  closeStream();
  if(!projectId)return;
  const out=streamEpoch,events=source=new EventSource(ctx.api('agent/events'));
  let reset=true;
  const retry=()=>{
    if(out!==streamEpoch)return;
    clearTimeout(snapshotTimer);clearTimeout(reconnectTimer);events.close();
    if(connected){connected=false;ctx.emit('connection',false);nav.update()}
    reconnectTimer=setTimeout(()=>{
      if(out===streamEpoch)stream(Math.min(attempt+1,4));
    },Math.min(15000,1300*(2**attempt)));
  };
  // An open socket or heartbeat alone does not establish the project/session
  // revision after reconnecting. Wait for a complete project snapshot.
  events.onopen=()=>{
    if(out!==streamEpoch)return;
    reset=true;clearTimeout(snapshotTimer);snapshotTimer=setTimeout(retry,20000);
  };
  events.onmessage=e=>{
    if(out!==streamEpoch)return;
    try{
      const state=JSON.parse(e.data);
      if(state?.projectId!==projectId||!Array.isArray(state.sessions)||!Number.isSafeInteger(state.version))return;
      accept(state,reset);
      clearTimeout(snapshotTimer);reset=false;attempt=0;
      if(!connected){connected=true;ctx.emit('connection',true);nav.update()}
    }catch(e){console.error(e)}
  };
  events.onerror=()=>{
    if(out!==streamEpoch)return;
    clearTimeout(snapshotTimer);
    connected=false;ctx.emit('connection',false);nav.update();
    // Network interruptions usually trigger native retry. HTTP failures
    // (e.g. a 503 during restart) can permanently close this EventSource.
    if(events.readyState===EventSource.CLOSED)retry();
  };
}
function clean(m){
  try{if(typeof m==='function')m();else m?.destroy?.()}catch(e){console.error(e)}
}

async function selectProject(id,options={}){
  if(!data.projects.some(p=>p.id===id))await refresh();
  if(!data.projects.some(p=>p.id===id))throw new Error('找不到该项目。');
  if(id!==projectId||!chat){
    const seq=++incarnation;closeStream();
    clean(chat);chat=null;clean(pageModule);pageModule=null;panels.reset();
    $('#conversation').innerHTML='<div class="pc-loading">正在打开项目…</div>';
    $('#sessions').replaceChildren();
    projectId=id;agent=null;lastBuildSignature='';storage.set('project',id);nav.update();
    const [model,module]=await Promise.all([request(ctx.api('agent/state')),import('./chat.js')]);
    if(seq!==incarnation)return;
    agent=model;
    if(options.sessionId&&model.sessions.some(s=>s.id===options.sessionId)&&model.currentId!==options.sessionId)
      await agentAction('select',{sessionId:options.sessionId});
    if(seq!==incarnation)return;
    chat=module.mount($('#conversation'),context('agent'));
    stream();
    await panels.start(options.initialView);
    nav.layout();
  }
  if(options.newChat)await agentAction('new');
  else if(options.sessionId&&agent?.currentId!==options.sessionId&&agent?.sessions.some(s=>s.id===options.sessionId))
    await agentAction('select',{sessionId:options.sessionId});
  const target=options.stay?mainPage:'agent';
  await open(target,{replace:options.replace===true,fromProject:true});
  if(floatRail.matches)nav.sessions(false);
  return ctx.project;
}
async function newProject(args={}) {
  if(!args.name)return settings.newProject();
  const {project,job}=await request('/api/projects',{name:args.name,kind:args.kind||'starter',build:args.build!==false});
  await refresh();await selectProject(project.id);
  if(args.prompt){ctx.emit('compose',{text:args.prompt});$('#chat-input')?.focus()}
  if(job){clearTimeout(browserTimer);browserTimer=setTimeout(poll,300)}
  return project;
}
async function open(name,detail={}){
  if(!name)return;
  dismiss();nav.drawer(false);
  if(settings.handles(name))return settings.open(name,detail);
  const target=Object.hasOwn(routeOf,name)?name:'agent';
  const old=mainPage;
  const seq=++freshLoad;
  const switching=target!==old||detail.fromProject;
  if(switching||target!=='agent') {
    clean(pageModule);pageModule=null;outlet.replaceChildren();
  }
  mainPage=target;
  workspace.hidden=target!=='agent';outlet.hidden=target==='agent';
  nav.update();nav.layout();
  syncLocation(!detail.replace&&switching);
  if(target!=='agent'&&detail.hash?.startsWith('#'))history.replaceState(history.state,'',detail.hash);
  if(target!=='agent'){
    const mod=target==='assets'?'media':'pages';
    const el=document.createElement('div');el.className='pc-module pc-'+mod;
    outlet.append(el);el.innerHTML='<div class="pc-loading">正在打开…</div>';
    try {
      const module=await import('./'+mod+'.js');
      if(seq!==freshLoad)return;
      el.replaceChildren();pageModule=module.mount(el,context(target,detail));
    }catch(e){console.error(e);failure(el,e.message,()=>open(name,detail))}
    return;
  }
  if(detail.sessionId&&!detail.fromProject&&agent?.currentId!==detail.sessionId)await agentAction('select',{sessionId:detail.sessionId});
  if(detail.compose)ctx.emit('compose',detail.compose);
  if(name!=='agent')await panels.reveal(name,detail);
  else if(!detail.fromProject&&xs.matches)panels.fold();
  syncLocation();
}
ctx.on('newTab',()=>panels.menu($('#conversation [data-action="new-tab"]')));
ctx.on('projectNew',()=>settings.newProject());
ctx.on('sessionToggle',()=>nav.sessions(ctx.sessionCollapsed));
ctx.on('openFile',detail=>open('files',detail));
ctx.on('fileChanged',()=>refresh());
ctx.on('panel',()=>{nav.update();syncLocation()});
ctx.on('compose',async detail=>{
  if(mainPage!=='agent')await open('agent');
  if(xs.matches)panels.fold();
  requestAnimationFrame(()=>$('#chat-input')?.focus());
});
ctx.on('skillsChanged',()=>ctx.emit('layout'));
window.addEventListener('popstate',async()=>{
  const name=routeName(location.pathname),params=new URLSearchParams(location.search);
  const id=params.get('workspace');
  if(id!==projectId&&data.projects.some(p=>p.id===id))await selectProject(id,{replace:true});
  await open(name,{sessionId:params.get('sessionId')||undefined,replace:true});
});
window.addEventListener('resize',()=>nav.layout());
window.addEventListener('pagehide',()=>{closeStream();clearTimeout(browserTimer)});
window.addEventListener('pageshow',e=>{if(e.persisted){stream();poll()}});
async function boot(){
  const deepHash=location.hash;
  nav.layout();nav.render();
  const params=new URLSearchParams(location.search);
  const requested=routeName(location.pathname);
  try{
    await refresh();
    const last=storage.get('project');
    const id=[params.get('workspace'),data.projects.find(p=>p.id===last&&!p.archivedAt)?.id,
      data.projects.find(p=>!p.archivedAt)?.id,data.projects[0]?.id].find(v=>data.projects.some(p=>p.id===v));
    if(!id)return settings.newProject();
    await selectProject(id,{sessionId:params.get('sessionId'),initialView:params.get('view'),replace:true});
    if(requested!=='agent')await open(requested,{replace:true,hash:deepHash});
    browserTimer=setTimeout(poll,data.jobs.some(activeJob)?450:6400);
  }catch(e){
    console.error(e);
    failure($('#conversation'),e.message,()=>location.reload());
  }
}
boot();
