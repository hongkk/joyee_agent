
'use strict';
// Session and build records live outside Git. A turn can build several times,
// but only its final net change becomes a Git revision.
const {shortId}=require('./project.cjs');
const auto=()=>require('./git-automation.cjs');
function safe(fn){
  try{return fn()}catch{
    return {status:'failed',message:'本机 Git 操作未完成，请检查仓库状态。文件检查点仍可使用。',retryable:true};
  }
}
function initializeProject(project){
  const report=safe(()=>auto().ensureProject(project));
  // Don't persist a stale HEAD on project records. /git/status is authoritative.
  if(['failed','conflict','unavailable'].includes(report?.status)){
    project.gitIssue=report.message;
  }else delete project.gitIssue;
  return report;
}
function linkSource(project,job){
  const head=safe(()=>auto().headForSource(project,job.sourceHash));
  if(head?.id){
    job.gitCommit=head.id;
    job.gitBranch=head.branch;
  }
}
function prepare(project,session,turn,plan){
  const result=safe(()=>auto().beginTurn(project,session,turn,plan));
  turn.gitTracking=1;
  turn.preparedPaths=plan.changes.map(c=>c.path);
  if(['unavailable','conflict','failed'].includes(result?.status))turn.gitIssue=result.message;
  return result;
}
function applied(turn,plan){
  turn.aiPaths=[...new Set([...(turn.aiPaths||[]),...plan.changes.map(c=>c.path)])];
  delete turn.preparedPaths;
}
function associate(data,queue,project,session,turn,undo=false,result){
  const field=undo?'undoGit':'git';
  if(!turn.gitTracking)return;
  const report=turn[field]||safe(()=>undo?auto().undoTurn(project,session,turn,result):auto().finishTurn(project,session,turn));
  if(!report)return;
  turn[field]=report;
  const success=report.status==='committed'&&/^[a-f0-9]{40}$/.test(report.id);
  const problem=['unavailable','conflict','failed'].includes(report.status);
  if(success&&!undo&&report.checkpointId&&(!turn.checkpointId||turn.preparedPaths)){
    // A crash can occur after the file journal reaches disk but before the
    // conversation save. Only recover the paths verified by the Git ledger.
    const recovered=safe(()=>require('./workfiles.cjs').diff(project.id,report.checkpointId));
    const verified=new Set(report.paths||[]);
    const changes=recovered?.changes?.filter(c=>verified.has(c.path));
    if(changes&&recovered.sourceHash===report.sourceHash&&verified.size&&changes.length===verified.size){
      turn.checkpointId=report.checkpointId;
      turn.aiPaths=report.paths;
      turn.afterHash=recovered.sourceHash;
      turn.changes=changes;
      safe(()=>require('./reference-batch.cjs').compactChanges(project.id,changes,report.paths));
      delete turn.preparedPaths;
    }
  }
  if(success||problem){
    const detail=(success?report.id.slice(0,10)+' · ':'')+(report.message||report.title||'');
    if(!turn.activity.some(a=>a.gitRecord===field))turn.activity.push({
      id:shortId(),type:'git',title:success?(undo?'已提交撤销版本':'已自动提交 Git'):'Git 未自动提交',
      detail,status:problem?'failed':'completed',created:Date.now(),gitRecord:field,
    });
    if(problem)turn.gitIssue=report.message;
    else delete turn.gitIssue;
  }
  if(!success)return;
  const ids=new Set(undo?[turn.restoreJobId]:turn.jobIds||[]);
  const sourceHash=undo?(result?.sourceHash||turn.restoreHash):turn.afterHash;
  let changed=false,exact;
  for(const job of data.jobs||[]){
    if(job.projectId!==project.id||!ids.has(job.id))continue;
    // Reusing an old build on undo must preserve its original author/commit.
    if(job.turnId!==turn.id||job.sessionId!==session.id||undo&&turn.restoreReused)continue;
    if(job.gitTurnCommit!==report.id){job.gitTurnCommit=report.id;changed=true}
    if(job.sourceHash===sourceHash&&job.gitCommit!==report.id){
      // Manual files can be present in the worktree but outside the commit.
      exact??=safe(()=>auto().headForSource(project,sourceHash))||{};
      if(exact.id===report.id){job.gitCommit=report.id;job.gitBranch=report.branch;changed=true}
    }
  }
  if(changed)queue?.save();
}
module.exports={initializeProject,linkSource,prepare,applied,associate};
