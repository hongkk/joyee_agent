'use strict';
const {assert,AppError,dirOf,snapshot,shortId}=require('./project.cjs');
const {active:building}=require('./jobs.cjs');
const {restore}=require('./workfiles.cjs');
const {createStore,active,createSession}=require('./agent-store.cjs');
const {readBlob,acceptAttachments,compact}=require('./agent-context.cjs');
const {createRuntime}=require('./codex-runtime.cjs');
const {runTurn}=require('./agent-run.cjs');

function limited(v,max,empty=false){
  assert(typeof v==='string'&&v.trim().length<=max&&(empty||v.trim()),'请输入有效的文字，最多 '+max+' 个字符。');
  return v.trim();
}
function makeTurn(id,body){
  const mode=body.mode||'auto',workMode=body.workMode||'execute';
  assert(['read','edit','auto'].includes(mode)&&['execute','review','plan'].includes(workMode),'无效的任务权限或模式。');
  const model=body.model||'',effort=body.effort||'';
  assert(typeof model==='string'&&model.length<=128&&!/[\s\x00-\x1f]/.test(model)&&typeof effort==='string'&&/^[a-z]{0,32}$/.test(effort),'模型或推理强度无效。');
  const message=limited(body.message||'',30000,true);
  const files=body.files||[],skills=body.skills||[],conversationIds=body.conversationIds||[];
  assert(Array.isArray(files)&&files.length<=24&&files.every(f=>f&&typeof f.path==='string'&&f.path.length<=230),'无效的文件引用。');
  assert(Array.isArray(skills)&&skills.length<=8&&skills.every(s=>typeof (s?.id||s)==='string'),'每次最多选择 8 个技能。');
  assert(Array.isArray(conversationIds)&&conversationIds.length<=5&&conversationIds.every(s=>/^[0-9a-f]{12}$/.test(s)),'最多引用 5 个本项目会话。');
  const attachments=acceptAttachments(id,body.attachments);
  const selected=require('./reference-plan.cjs').forTurn(id,body,attachments.length);
  assert(message||attachments.length||files.length||skills.length||conversationIds.length||selected.references?.length,'请输入消息。');
  return {id:shortId(),requestId:body.requestId||shortId(),mode:workMode==='execute'?mode:'read',workMode,
    message,model,effort,files,skills,attachments,...selected,conversationIds,created:Date.now(),status:'queued',
    answer:'',activity:[],changes:[],supplements:[],supplementRequestIds:[],jobIds:[],codexTurnIds:[]};
}
function createAgent(data,queue,options={}) {
  const running=new Map();
  let store,closed=false;
  const runtime=options.runtime||createRuntime({onStatus:()=>store?.status(),...options});
  store=createStore(data,id=>runtime.status(id),queue);
  const design=require('./media-design.cjs').createDesign(runtime);
  const busy=id=>running.has(id)||design.busy(id);
  function idle(id){
    assert(!closed,'服务正在关闭。',503);
    assert(!busy(id),'当前工程已有对话任务，可追加说明或先停止任务。',409);
    assert(!data.jobs.some(j=>j.projectId===id&&building(j)),'当前工程正在构建，请等待完成。',409);
  }
  const key=(id,s)=>id+'/'+s.id;
  function launch(project,session,turn){
    const live={project,session,turn,controller:new AbortController()};
    running.set(project.id,live);
    setImmediate(()=>{
      runTurn({data,queue,runtime,store,project,session,turn,live,play:options.play,compare:options.compare})
        .catch(e=>{console.error('保存会话状态失败',e.code||e.name)})
        .finally(()=>{
          if(running.get(project.id)===live)running.delete(project.id);
          if(!closed)store.push(project.id);
        });
    });
  }
  async function action(project,op,body) {
    const id=project.id,db=store.load(id);
    const requestId=body.requestId;
    if(requestId!==undefined){
      assert(typeof requestId==='string'&&/^[0-9a-z_.:-]{1,120}$/i.test(requestId),'请求编号无效。');
      if(db.receipts.includes(requestId))return store.view(id);
    }
    const receipt=()=>{
      if(requestId&&!db.receipts.includes(requestId)){
        db.receipts.push(requestId);db.receipts=db.receipts.slice(-4000);
      }
    };
    let session=db.sessions.find(s=>s.id===(body.sessionId||db.currentId)&&!s.archived);
    if(op==='restoreSession'){
      const old=db.sessions.find(s=>s.id===body.sessionId&&s.archived);
      assert(old,'未找到该归档会话。',404);
      delete old.archived;old.updated=Date.now();db.currentId=old.id;
      receipt();store.push(id);return store.view(id);
    }
    const target=session?.turns.find(t=>t.id===body.turnId);
    if(body.sessionId)assert(session,'当前工程中找不到该会话。',404);
    const live=running.get(id);
    const add=s=>{db.sessions.unshift(s);db.currentId=s.id;return s};
    if(op==='retryCli') {
      await runtime.inspect(true);
      store.push(id);return store.view(id);
    }
    if(op==='releaseRuntime'){
      idle(id);
      if(runtime.releaseProject)runtime.releaseProject(id);
      else for(const s of db.sessions)runtime.release(key(id,s));
    }else if(op==='new'){
      add(createSession(body.title?limited(body.title,90):''));
    }else if(op==='turn'||op==='review'){
      if(requestId&&db.sessions.some(s=>s.turns.some(t=>t.requestId===requestId)))return store.view(id);
      idle(id);
      const t=makeTurn(id,op==='review'?{...body,mode:'read',workMode:'review'}:body);
      assert(t.conversationIds.every(c=>db.sessions.some(s=>s.id===c&&!s.archived)),'无效的会话引用。');
      const cli=runtime.status();
      assert(cli.installed!==false,cli.error||'本机 Codex 不可用。',503);
      assert(cli.authenticated!==false,cli.error||'请先在本机 Codex 登录。',403);
      if(t.model&&cli.models?.length)assert(cli.models.some(m=>m.id===t.model),'请重新选择本机 Codex 提供的模型。');
      if(!session)session=add(createSession());
      if(!session.turns.length&&session.title==='新会话'){
        session.title=(t.message||t.references?.[0]?.name||t.attachments[0]?.name||t.files[0]?.path||'新任务').replace(/\s+/g,' ').slice(0,62);
      }
      db.currentId=session.id;session.updated=t.created;session.turns.push(t);
      receipt();store.push(id);launch(project,session,t);
      return store.view(id);
    }else{
      assert(session,'当前工程没有这个会话。',404);
      if(op==='select'){
        db.currentId=session.id;
      }else if(op==='rename'){
        session.title=limited(body.title,100);session.updated=Date.now();
      }else if(op==='archive'){
        assert(!session.turns.some(active),'请先停止该会话的任务。',409);
        session.archived=Date.now();runtime.release(key(id,session));
        if(session.id===db.currentId)db.currentId=db.sessions.find(s=>!s.archived)?.id||null;
      }else if(op==='fork'){
        assert(target&&!active(target),'请选择一个已完成的回合。',409);
        const fork=createSession(session.title.slice(0,65)+' · 分支');
        fork.originId=session.id;
        fork.turns=structuredClone(session.turns.slice(0,session.turns.indexOf(target)+1));
        for(const t of fork.turns){t.id=shortId();delete t.requestId;delete t.checkpointId;t.inherited=true}
        add(fork);
      }else if(op==='compact'||op==='uncompact'){
        assert(!session.turns.some(active),'请等待会话完成。',409);
        if(op==='compact')compact(session);
        else {
          delete session.summary;delete session.compacted;delete session.compressedUntil;
        }
        runtime.release(key(id,session));
      }else if(op==='undo'){
        idle(id);
        assert(target?.checkpointId&&!target.undone,'没有可撤销的改动。',409);
        const paths=target.git?.paths?.length?target.git.paths:target.aiPaths?.length?target.aiPaths:undefined;
        const result=restore(id,target.checkpointId,{paths,expectedHash:target.afterHash,label:'撤销对话前 · '+session.title});
        target.undone=Date.now();target.undoId=result.undoId;target.restoreHash=result.sourceHash;
        target.gitTracking=1;
        target.activity.push({id:shortId(),type:'restore',title:'已恢复修改前的源码',detail:result.sourceHash,status:'completed'});
        const existing=require('./git-automation.cjs').findPreview(data,project,result.sourceHash);
        target.restoreReused=!!existing;
        if(existing){
          project.previewId=existing.id;target.restoreJobId=existing.id;queue.save();
        }else{
          try{
            const job=queue.enqueue(project,'preview');
            job.sessionId=session.id;job.turnId=target.id;target.restoreJobId=job.id;queue.save();
          }catch(e){
            target.warning='已恢复源码，预览未能排队。'+(e instanceof AppError?e.message:'请重新编译。');
          }
        }
        store.push(id);
        require('./agent-git.cjs').associate(data,queue,project,session,target,true,result);
        if(session.compressedUntil&&session.turns.findIndex(t=>t.id===session.compressedUntil)>=session.turns.indexOf(target)){
          compact(session,session.compressedUntil);
        }
        runtime.release(key(id,session));
      }else {
        assert(['respond','steer','interrupt'].includes(op),'找不到这个会话操作。',404);
        assert(live&&live.session===session&&(!body.turnId||target===live.turn)&&active(live.turn),'这项任务已经结束或切换。',409);
        if(op==='respond'){
          assert(live.turn.approval&&live.respond&&live.turn.approval.id===body.approvalId,'请求已过期。',409);
          assert(typeof body.approved==='boolean','请明确选择同意或拒绝。');
          live.respond(body);
        }else if(op==='interrupt'){
          live.controller.abort();
        }else if(op==='steer'){
          const message=limited(body.message,8000);
          assert(live.turn.status==='running'&&!live.controller.signal.aborted,'当前阶段暂时不能追加。',409);
          receipt();
          try{await runtime.steer(key(id,session),message)}
          catch(e){if(requestId)db.receipts=db.receipts.filter(v=>v!==requestId);throw e}
          live.turn.supplements.push(message);
          live.turn.supplementRequestIds.push(requestId||null);
        }
      }
    }
    receipt();store.push(id);return store.view(id);
  }
  async function handle(ctx){
    const {req,res,project,op}=ctx;
    const id=project.id;
    if(req.method==='GET') {
      if(op==='state'||op==='events'){
        runtime.inspect().catch(()=>{});
        if(op==='events')return store.subscribe(id,res);
        return ctx.json(store.view(id));
      }
      const m=/^attachment\/([0-9a-f]{64})$/.exec(op);
      if(m){
        const meta=store.load(id).sessions.flatMap(s=>s.turns).flatMap(t=>t.attachments||[]).find(a=>a.key===m[1]);
        assert(meta,'找不到这个附件。',404);
        return ctx.send(meta.mime,readBlob(id,meta),200,{'Content-Security-Policy':"default-src 'none'; sandbox"});
      }
    }
    if(req.method==='POST'){
      const b=await ctx.body(op==='turn'||op==='review'?19*1024*1024:100000);
      const value=await action(project,op,b);
      return ctx.json(value,op==='turn'?202:200);
    }
    throw new AppError('会话操作不存在。',404);
  }
  function stop(){
    if(closed)return;
    closed=true;
    for(const live of running.values())live.controller.abort();
    design.stop();runtime.stop();store.stop();
  }
  return {handle,busy,stop,action,list:store.list,view:store.view,runtime,design};
}
module.exports={createAgent};
