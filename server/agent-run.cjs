'use strict';
const {setTimeout:wait}=require('node:timers/promises');
const {shortId,assert,AppError,dirOf,snapshot}=require('./project.cjs');
const {active}=require('./jobs.cjs');
const {projectTools,schema,readLog}=require('./agent-tools.cjs');
const {buildInputs}=require('./agent-context.cjs');
const {parseOutput,streamAnswer,planEdits,applyEdits}=require('./agent-actions.cjs');
const {cleanError,aborted}=require('./codex.cjs');
const {verifyTurn,labels}=require('./agent-audit.cjs');
const git=require('./agent-git.cjs');
const replica=require('./replica-workflow.cjs');
const survey=require('./replica-survey.cjs');
const routes=require('./replica-routes.cjs');

async function runTurn({queue,runtime,store,data,project,session,turn,live,play,compare}) {
  const id=project.id,key=id+'/'+session.id,signal=live.controller.signal;
  const changed=defer=>{session.updated=Date.now();store.push(id,defer)};
  function ensure(){
    if(signal.aborted)throw aborted();
  }
  const record=(type,title,detail='',status='completed',extra={})=>{
    const item={id:shortId(),type,title,detail,status,created:Date.now(),...extra};
    turn.activity.push(item);changed(true);return item;
  };
  const approve=(title,detail,questions)=>{
    ensure();
    turn.status='approval';
    turn.approval={id:shortId(),title,detail,questions};
    const answer=new Promise((resolve,reject)=>{
      const abort=()=>reject(aborted());
      signal.addEventListener('abort',abort,{once:true});
      live.respond=body=>{
        signal.removeEventListener('abort',abort);
        live.respond=null;
        if(!body.approved){
          live.rejected=true;reject(new AppError('已拒绝，本次提议没有执行。',409));
        }else resolve(body);
      };
    });
    changed();
    return answer.finally(()=>{delete turn.approval;turn.status='running';live.respond=null});
  };
  const build=async()=>{
    ensure();
    const job=queue.enqueue(project,'preview');
    job.sessionId=session.id;job.turnId=turn.id;queue.save();
    turn.jobId=job.id;turn.jobIds.push(job.id);turn.status='building';
    const row=record('build','编译可玩预览',job.stage,'running',{jobId:job.id});
    changed();
    while(active(job)){
      if(signal.aborted){
        if(!live.cancelling){live.cancelling=true;queue.cancel(job)}
        throw aborted();
      }
      const detail=job.id+' · '+job.stage;
      if(row.detail!==detail){row.detail=detail;changed(true)}
      await wait(280);
    }
    row.status=job.status==='success'?'completed':'failed';
    row.detail=job.id+' · '+(job.error||job.stage);
    turn.status='running';changed();
    if(job.status==='cancelled'){live.controller.abort();throw aborted()}
    return job;
  };
  async function tryPlay(job,steps,replay){
    ensure();
    const item=record('playtest',replay?'按原件手势录制最终作品':'自动试玩与录制','正在启动本机浏览器','running');
    try{
      assert(job&&job.projectId===id&&job.status==='success'&&job.sourceHash===snapshot(dirOf(id)),
        '当前源码还没有可用的试玩版本。',409);
      const result=await (play||require('./playtest.cjs').run)({project,job,plan:replay||{steps},record:true,signal,savePlan:!replay,
        onUpdate:event=>{item.detail=event.detail+' · '+event.passed+'/'+event.total;changed(true)}});
      turn.playtest=result;
      item.status=result.ok?'completed':'failed';
      item.detail=result.ok?'已执行 '+result.steps.passed+'/'+result.steps.total+' 步，'+(result.endingReached?'已到达结算':'未到达结算'):result.error||'试玩失败';
      if(!result.ok)turn.warning=[turn.warning,'编译成功。自动试玩未通过，请检查录像和步骤。'].filter(Boolean).join(' ');
    }catch(e){
      ensure();item.status='failed';item.detail=cleanError(e);
      turn.warning=[turn.warning,'已生成预览，自动试玩未完成。'+item.detail].filter(Boolean).join(' ');
    }
    changed();
  }
  const compareBuild=async(job,canIterate)=>{
    const opts=turn.referenceOptions;
    if(!opts?.compare)return false;
    ensure();
    const extra=survey.forComparison(turn);
    const main=turn.references?.find(r=>r.id===opts.primaryId);
    const basis=extra.find(s=>s.orientation===survey.role(main?.width,main?.height))||opts;
    const row=record('check','按参考时间轴试玩并对比',basis.times.length+' 帧 · '+basis.actions.length+' 次操作','running',{jobId:job.id});
    changed();
    try{
      assert(job?.status==='success'&&job.sourceHash===snapshot(dirOf(id)),
        '当前作品与磁盘不同，请重新编译后对比。',409);
      const result=await survey.compareViews(compare||require('./references.cjs').compare,id,job,turn,signal,record);
      ensure();
      const set=turn.replica?.routes||opts.routes;
      if(set?.length&&!pipeline?.importOnly&&main?.kind==='html'){
        const test=record('check','整局验收 · '+set.map(r=>routes.goals[r.goal]).join('、'),'等待本机试玩','running',{jobId:job.id});
        try{
          const origin=turn.replica?.routeOrigin||'user';
          const progress=(index,info)=>{
            if(info.status==='running'||info.status==='preparing'){
              test.detail='路线 '+(index+1)+' / '+set.length+' · '+info.detail;
              changed(true);
            }
          };
          const full=await require('./references.cjs').limited(signal,()=>routes.run({project,job,
            referenceId:opts.primaryId,routes:set,origin,signal,progress,prepared:pipeline?.baselines}));
          ensure();
          result.routeReport=full;
          test.status=full.ok?'completed':'failed';
          test.detail=full.results.map(r=>routes.goals[r.goal]+' · '+(r.ok?'通过':r.error)).join('，');
          if(!full.ok)(result.reviewReasons||=[]).unshift('整局验收未通过，'+test.detail);
          for(const [i,r] of full.results.entries())if(set[i].snapshots.length){
            if(r.score==null)(result.reviewReasons||=[]).push(routes.goals[r.goal]+'路线缺少完整的原件画面对照');
            else if(r.snapshots.some(s=>s.score<opts.target))
              (result.reviewReasons||=[]).push(routes.goals[r.goal]+'路线有画面低于目标（综合 '+r.score+'）');
          }
        }catch(e){
          ensure();
          test.status='failed';test.detail=cleanError(e);
          (result.reviewReasons||=[]).unshift('整局验收未完成，'+test.detail);
        }
      }
      (turn.comparisons||=[]).push(result);
      if(job.turnId===turn.id&&result.id){
        job.referenceComparison={id:result.id,referenceId:opts.primaryId,score:result.score,usable:result.usable};
        queue.save();
      }
      const reasons=result.reviewReasons||[];
      const retry=result.usable&&(result.score<opts.target||reasons.length>0||turn.playtest?.ok===false);
      const next=canIterate&&retry&&turn.comparisons.length<=opts.iterations;
      row.status=result.usable?'completed':'failed';
      row.detail=(result.usable?'画面评分 '+result.score+' / 100 · 目标 '+opts.target:'采样不完整')+
        (reasons.length?' · '+reasons.join('，'):'')+(next?' · 将根据差异调整':'');
      if(!result.usable)turn.warning=[turn.warning,'对照证据不足，已停止自动迭代。'+result.warnings.join(' ')].filter(Boolean).join(' ');
      turn.comparisonState=!result.usable?'insufficient':next?'iterating':retry?'review':'matched';
      changed();
      if(next)assert(job.sourceHash===snapshot(dirOf(id)),'对比期间源码发生变化，自动迭代已停止。',409);
      return next;
    }catch(e){
      ensure();
      row.status='failed';row.detail=cleanError(e);
      turn.comparisonState='unavailable';
      turn.warning=[turn.warning,'已有构建，参考试玩对比未完成。'+row.detail].filter(Boolean).join(' ');
      changed();
      return false;
    }
  };
  const onEvent=event=>{
    if(signal.aborted)return;
    switch(event.type) {
      case 'thread':session.threadId=turn.threadId=event.threadId;turn.model=event.model;break;
      case 'turn':
        turn.codexTurnId=event.turnId;
        if(!turn.codexTurnIds.includes(event.turnId))turn.codexTurnIds.push(event.turnId);
        break;
      case 'delta': {
        const model=turn.activity.findLast(a=>a.type==='model'&&a.status==='running');
        const n=event.text.length;
        if(model&&n>=512&&n-(model.characters||0)>=256){
          model.characters=n;
          model.detail=[turn.model,'已接收 '+n.toLocaleString('zh-CN')+' 个字符'].filter(Boolean).join(' · ');
          changed(true);
        }
        const value=streamAnswer(event.text);
        if(!value||value===turn.answer)return;
        turn.answer=value;break;
      }
      case 'tokens': {
        const tokens=event.total||event.last;
        if(tokens)turn.tokenUsage={totalTokens:tokens.totalTokens,inputTokens:tokens.inputTokens,outputTokens:tokens.outputTokens};
        turn.contextWindow=event.modelContextWindow||undefined;
        turn.contextTokens=event.last?.totalTokens||undefined;
        break;
      }
      case 'retry': {
        const last=turn.activity.at(-1);
        if(last?.type==='retry')last.detail=event.detail;
        else record('retry','Codex 正在重连',event.detail,'running');
        break;
      }
    }
    changed(true);
  };
  let repair='',followup='',attempts=0,questions=0,steps=[],comparison=false,pipeline;
  try {
    ensure();
    turn.status='running';turn.started=Date.now();
    turn.beforeHash=snapshot(dirOf(id));turn.afterHash=turn.beforeHash;
    const readOnly=turn.mode==='read'||turn.workMode!=='execute';
    pipeline=await replica.begin(project,turn,record,signal);
    const tools=projectTools(project,data,turn.message,(name,title,detail,status)=>{
      for(const a of turn.activity)if(a.type==='retry'&&a.status==='running')a.status='completed';
      record('tool',title,detail,status,{tool:name});
    },{writable:!readOnly,signal,references:turn.references,pipeline,turn});
    if(turn.references?.length){
      record('tool','载入参考素材',turn.references.map(r=>r.name+' · '+r.frames.length+' 帧').join('\n'));
    }
    while(true) {
      ensure();
      const inputHash=snapshot(dirOf(id));
      const call=record('model',repair?'根据错误修复':followup?'继续处理补充信息':comparison?'根据试玩差异调整 · 第 '+turn.comparisons.length+' 轮':'调用本机 Codex',
        [turn.model,turn.effort].filter(Boolean).join(' · '),'running');
      changed();
      const response=await runtime.run({key,signal,tools:tools.tools,callTool:tools.call,onEvent,schema:schema(readOnly,turn.referenceOptions?.inferActions),
        model:turn.model,effort:turn.effort,
        input:fresh=>buildInputs({project,session,turn,db:store.load(id),tools,fresh,followup,repair,inputHash,comparison})});
      ensure();call.status='completed';call.detail=turn.model;
      for(const a of turn.activity)if(a.type==='retry'&&a.status==='running')a.status='completed';
      const out=parseOutput(response.text);
      turn.answer=out.answer;
      changed();
      if(out.question&&questions++<3) {
        const answer=await approve('需要补充信息',out.question,[{id:'reply',header:'补充要求',question:out.question,options:[]}]);
        followup=String(answer.answers?.reply?.[0]||'').trim().slice(0,8000);
        assert(followup,'没有收到补充信息。');
        turn.supplements.push(followup);
        turn.supplementRequestIds.push(null);
        continue;
      }
      if(readOnly) {
        assert(!out.changes.length&&!out.build&&!out.playtest.length,'当前是只读对话，已拦截修改和执行。',403);
        break;
      }
      let wrote=false;
      if(out.playtest.length)steps=out.playtest;
      if(out.changes.length||tools.pending.size||pipeline?.copy&&!turn.checkpointId){
        let plan,first=false;
        try{
          const inputs=replica.planInputs(id,pipeline,turn,out,tools);
          first=inputs.first;
          if(inputs.changes.length||inputs.pending.length){
            plan=planEdits(id,inputs.changes,inputHash,inputs.pending);
            replica.checkPlan(plan,pipeline,first);
          }else plan={rows:[],media:[]};
        }catch(e) {
          if(e instanceof AppError&&e.status===409&&attempts<2&&inputHash===snapshot(dirOf(id))){
            repair=e.message;attempts++;turn.repairAttempts=attempts;
            record('check','补丁检查未通过',e.message,'failed');continue;
          }
          throw e;
        }
        if(plan.rows.length||plan.media.length){
          if(turn.mode==='edit'){
            turn.proposedChanges=plan.changes;
            const summary=plan.changes.map(c=>c.path+'  +'+c.added+' / −'+c.removed).join('\n');
            await approve('是否允许修改 '+plan.changes.length+' 个文件？',summary);
            delete turn.proposedChanges;
          }
          ensure();
          git.prepare(project,session,turn,plan);
          changed();
          const changes=applyEdits(id,plan,session.id,turn);
          git.applied(turn,plan);
          tools.pending.clear();
          Object.assign(turn,changes);
          replica.imported(id,pipeline,first,record);
          wrote=turn.afterHash!==inputHash;
          record('files','已写入工程，修改前版本可恢复',changes.changes.map(c=>c.path).join('\n'));
          changed();
        }else if(first&&pipeline.importOnly)replica.imported(id,pipeline,true,record);
      }
      if(repair&&!out.changes.length&&!out.build)throw new AppError('自动修复未生成可用补丁。'+repair.slice(0,400),409);
      if(comparison&&!wrote&&!repair){
        turn.comparisonState='review';
        record('check','停止自动迭代','本轮没有新的可应用改动，保留上一次对照和构建。');
        break;
      }
      if(!turn.changes.length&&!out.build&&!steps.length)break;
      const inferred=require('./reference-plan.cjs').infer(turn,out.referenceActions);
      if(inferred)record('check','确定视频试玩操作',inferred);
      let job=queue.find(project.previewId);
      if(turn.changes.length||out.build||!job||job.sourceHash!==snapshot(dirOf(id))){
        job=await build();
        if(job.status!=='success'){
          if(attempts<2 && !/(?:未安装|不存在.*引擎|拒绝访问|ENOENT|EACCES|磁盘空间|无法启动|EPERM)/i.test(job.error||'')){
            repair=(job.error||'构建失败')+'\n'+readLog(job,5000);
            attempts++;turn.repairAttempts=attempts;continue;
          }
          throw new AppError('编译失败。当前源码尚未生效，保留上次可用预览。'+(job.error||''),409);
        }
      }
      if(steps.length)await tryPlay(job,steps);
      if(await compareBuild(job,!!turn.changes.length)){
        if(!turn.initialAnswer)turn.initialAnswer=turn.answer;
        turn.comparisonIterations=turn.comparisons.length;
        followup='';repair='';comparison=true;
        continue;
      }
      break;
    }
    ensure();
    if(pipeline?.copy&&!pipeline.importOnly&&turn.jobId&&turn.comparisons?.at(-1)?.jobId===turn.jobId){
      const replay=survey.recordingPlan(turn,pipeline.ref);
      if(replay){
        pipeline.recordingPlan=replay;
        await tryPlay(queue.find(turn.jobId),replay.steps,replay);
        ensure();
      }
    }
    const audit=verifyTurn(project,turn);
    if(audit){
      turn.audit=audit;
      record('check','本机'+labels[audit.kind]+'校验',audit.summary,audit.status==='passed'?'completed':'failed');
    }
    turn.status='completed';
  }catch(e){
    turn.status=signal.aborted||live.rejected?'cancelled':'failed';
    turn.error=signal.aborted?'任务已停止。'+(turn.checkpointId?'已写入的文件仍保留，可从检查点恢复。':''):cleanError(e);
    if(live.rejected)turn.rejected=true;
    if(turn.status!=='completed')runtime.release(key);
    for(const item of turn.activity)if(item.status==='running')item.status='failed';
  }finally{
    if(turn.comparisonState==='iterating')turn.comparisonState='review';
    replica.finalize(turn);
    delete turn.approval;delete turn.proposedChanges;
    turn.ended=Date.now();
    git.associate(data,queue,project,session,turn);
    try{require('./replica-receipt.cjs').persist(project,turn,pipeline)}
    catch(e){record('check','复刻记录未导出',cleanError(e),'failed')}
    changed();
  }
}
module.exports={runTurn};
