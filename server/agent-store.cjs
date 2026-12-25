'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {shortId,readJSON,jsonWrite,assert,AppError}=require('./project.cjs');
const {storeDir}=require('./agent-context.cjs');
const active=t=>['running','building','approval','queued'].includes(t?.status);
const createSession=title=>{
  const created=Date.now();
  return {id:shortId(),title:title||'新会话',created,updated:created,turns:[]};
};

function createStore(data,getStatus,queue){
  const rows=new Map();
  const listeners=new Map();
  const timers=new Map();
  function file(id){return path.join(storeDir(id),'sessions.json')}
  function save(id){
    const db=rows.get(id);
    if(!db)return;
    fs.mkdirSync(storeDir(id),{recursive:true});
    jsonWrite(file(id),db);
  }
  function load(id){
    if(rows.has(id))return rows.get(id);
    const src=file(id);
    let db;
    if(!fs.existsSync(src))db={schema:1,version:0,sessions:[],currentId:null,receipts:[]};
    else{
      try {db=readJSON(src);assert(db.schema===1&&Array.isArray(db.sessions),'无效会话库')}
      catch{throw new AppError('本工程的会话记录无法读取，已保留原文件，请恢复备份。',409)}
    }
    rows.set(id,db);
    let stale=false;
    for(const s of db.sessions){
      for(const t of s.turns){
        if(!active(t)&&!t.inherited&&t.undone&&t.gitTracking&&!t.undoGit){
          require('./agent-git.cjs').associate(data,queue,data.projects.find(p=>p.id===id)||{id},s,t,true,
            {undoId:t.undoId,sourceHash:t.restoreHash});
          stale=true;
        }
        if(!active(t))continue;
        const job=data.jobs.find(j=>j.projectId===id&&j.id===t.jobId);
        if(t.status==='building'&&job?.status==='success'){
          t.status='completed';
          t.activity.push({id:shortId(),type:'build',title:'已找回成功构建',detail:job.id,status:'completed'});
          const audit=require('./agent-audit.cjs').verifyTurn({id},t);
          if(audit)t.audit=audit;
        }else{
          t.status='failed';
          t.error='服务在执行过程中关闭。为避免重复修改，未自动重发。请检查已有差异和构建记录后重试。';
        }
        if(t.comparisonState==='iterating')t.comparisonState='review';
        if(t.referenceOptions?.compare&&t.status==='completed'&&!t.comparisons?.some(c=>c.jobId===job.id)){
          t.comparisonState='unavailable';
          t.warning='已找回构建。服务重启前未完成该版本的参考试玩对比。';
        }
        t.ended=Date.now();delete t.approval;delete t.proposedChanges;
        for(const e of t.activity)if(e.status==='running')e.status=t.status==='completed'?'completed':'failed';
        if(t.gitTracking)require('./agent-git.cjs').associate(data,queue,data.projects.find(p=>p.id===id)||{id},s,t);
        stale=true;
      }
    }
    if(stale){db.version++;save(id)}
    return db;
  }
  function list() {
    return data.projects.flatMap(p=>{
      try{
        if(!rows.has(p.id)&&!fs.existsSync(file(p.id)))return [];
        return load(p.id).sessions.filter(s=>!s.archived).map(s=>({
          projectId:p.id,id:s.id,title:s.title,created:s.created,updated:s.updated,
          active:s.turns.some(active),turnCount:s.turns.length
        }));
      }catch{return []}
    }).sort((a,b)=>b.updated-a.updated);
  }
  function view(id){
    const db=load(id);
    const sessions=db.sessions.filter(s=>!s.archived).sort((a,b)=>b.updated-a.updated);
    const archivedSessions=db.sessions.filter(s=>s.archived).map(({id,title,updated,archived})=>({id,title,updated,archived}));
    return {projectId:id,version:db.version,currentId:db.currentId,sessions,archivedSessions,cli:getStatus(id),allSessions:list()};
  }
  function broadcast(id) {
    const group=listeners.get(id);
    if(!group?.size)return;
    const payload='data: '+JSON.stringify(view(id))+'\n\n';
    for(const res of group){
      if(res.destroyed||res.writableEnded){group.delete(res);continue}
      if(res.writableLength>4200000){res.end();group.delete(res);continue}
      res.write(payload);
    }
  }
  function push(id,defer=false){
    const db=load(id);db.version++;
    if(defer&&timers.has(id))return;
    const flush=()=>{
      clearTimeout(timers.get(id));timers.delete(id);
      save(id);broadcast(id);
    };
    if(defer){
      timers.set(id,setTimeout(()=>{try{flush()}catch(e){console.error('保存会话失败',e.code||e.name)}},150));
    }else flush();
  }
  function status(){
    for(const id of listeners.keys()){
      load(id).version++;broadcast(id);
    }
  }
  function subscribe(id,res){
    load(id);
    let group=listeners.get(id);
    if(!group){group=new Set();listeners.set(id,group)}
    assert(group.size<18,'此工程连接数过多，请关闭重复标签页。',429);
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','Connection':'keep-alive','X-Content-Type-Options':'nosniff'});
    group.add(res);
    res.write('retry: 2000\n'+'data: '+JSON.stringify(view(id))+'\n\n');
    const beat=setInterval(()=>{if(!res.destroyed)res.write(': keepalive\n\n')},15000);
    beat.unref();
    res.once('close',()=>{group.delete(res);clearInterval(beat);if(!group.size)listeners.delete(id)});
  }
  function stop(){
    for(const [id,timer] of timers){clearTimeout(timer);save(id)}
    timers.clear();
    for(const group of listeners.values())for(const res of group)res.end();
    listeners.clear();
  }
  return {view,push,load,subscribe,list,status,stop};
}
module.exports={active,createSession,createStore};
