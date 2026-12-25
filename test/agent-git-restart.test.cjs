'use strict';
// Simulate distinct process lifetimes via a fresh session store over the same
// on-disk ledger. No network and no model calls.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../.local/git-lifecycle');
fs.mkdirSync(root,{recursive:true});
const home=process.env.PLAYCRAFT_HOME=fs.mkdtempSync(path.join(root,'run-'));
const P=require('../server/project.cjs');
const wf=require('../server/workfiles.cjs');
const io=require('../server/workfiles-io.cjs');
const {open,gitLocation}=require('../server/git-local-repo.cjs');
const git=require('../server/agent-git.cjs');
const {planEdits,applyEdits}=require('../server/agent-actions.cjs');
const {createStore,createSession}=require('../server/agent-store.cjs');
const run=(title,fn)=>test(title,{skip:!gitLocation()&&'未安装 Git'},fn);
const file='assets/scripts/game/Main.ts';
P.initialize();
test.after(()=>{
  assert.equal(fs.realpathSync.native(home),home);
  assert.equal(path.dirname(home),root);assert.match(path.basename(home),/^run-[a-zA-Z0-9_-]{6}$/);
  fs.rmSync(home,{recursive:true,maxRetries:3});
});
function setup(){
  const p={id:P.shortId()},id=p.id,dir=P.dirOf(id);
  fs.mkdirSync(dir);
  const hash=()=>P.snapshot(dir);
  const put=(text)=>io.saveBytes(id,file,Buffer.from(text),fs.existsSync(path.join(dir,file))?io.getBytes(id,file).entry.etag:null);
  put('export const score=1;\n');
  assert.equal(git.initializeProject(p).status,'initialized');
  const count=()=>Number(open(id).run(['rev-list','--count','--branches']).text());
  const data={projects:[p],jobs:[]},q={save(){}};
  const db=()=>createStore(data,()=>({}),q);
  const a=db(),s=createSession('会话'),t={id:P.shortId(),status:'running',activity:[],changes:[],jobIds:[],
    message:'请修改分数',beforeHash:hash(),afterHash:hash()};
  s.turns.push(t);a.load(id).sessions.push(s);a.load(id).currentId=s.id;
  const patch=planEdits(id,[{path:file,before:'score=1',after:'score=2'}],hash());
  git.prepare(p,s,t,patch);
  const save=()=>a.push(id);
  save();
  const apply=()=>{
    const result=applyEdits(id,patch,s.id,t);
    git.applied(t,patch);Object.assign(t,result);
  };
  const load=()=>db().load(id).sessions[0].turns[0];
  const build=()=>{
    const job={id:P.shortId(),projectId:id,sessionId:s.id,turnId:t.id,sourceHash:hash(),mode:'preview',status:'success'};
    t.jobIds.push(job.id);t.jobId=job.id;
    data.jobs.push(job);return job;
  };
  return {id,p,s,t,apply,load,save,build,data,q,count,hash,put};
}
run('Git 重启恢复 · 文件已写入但会话尚未保存检查点，不重复提交',()=>{
  const f=setup();f.apply();
  const saved=f.load();
  assert.equal(saved.status,'failed');assert.equal(saved.git.status,'committed');
  assert.equal(saved.checkpointId,f.t.checkpointId);
  assert.deepEqual(saved.aiPaths,[file]);assert.equal(saved.afterHash,f.hash());
  assert.equal(saved.changes[0].path,file);assert(!saved.preparedPaths);
  assert.deepEqual(f.load(),saved);assert.equal(f.count(),2);
});
run('Git 重启恢复 · 发布提交后服务中断，取回两次构建关系和缺失对比提示',()=>{
  const f=setup();
  const old=f.build();f.apply();const last=f.build();
  Object.assign(f.t,{status:'building',referenceOptions:{compare:true},comparisonState:'iterating',comparisons:[{jobId:old.id}]});
  f.save();
  const published=require('../server/git-automation.cjs').finishTurn(f.p,f.s,f.t);
  assert.equal(published.status,'committed');
  const saved=f.load();
  assert.equal(saved.git.id,published.id);assert.equal(saved.status,'completed');
  assert.equal(saved.comparisonState,'unavailable');assert.match(saved.warning,/未完成/);
  assert.equal(old.gitCommit,undefined);assert.equal(old.gitTurnCommit,published.id);
  assert.equal(last.gitCommit,published.id);assert.equal(last.gitTurnCommit,published.id);
  assert.equal(f.load().activity.filter(a=>a.gitRecord==='git').length,1);
  assert.equal(f.count(),2);
});
run('Git 重启恢复 · 发布后同一文件被外部编辑，不还原已过期的撤销依据',()=>{
  const f=setup();f.apply();
  const published=require('../server/git-automation.cjs').finishTurn(f.p,f.s,f.t);
  f.put('export const score=777;\n');
  const saved=f.load();
  assert.equal(saved.git.id,published.id);assert.equal(saved.git.sourceHash,null);
  assert.equal(saved.checkpointId,undefined);assert.deepEqual(saved.changes,[]);
  assert.equal(io.getBytes(f.id,file).data.toString(),'export const score=777;\n');
  assert.equal(f.count(),2);
});
run('Git 重启恢复 · 撤销已落盘但会话仍缺 Git 记录，保留原提交并新增一次恢复提交',()=>{
  const f=setup();f.apply();const job=f.build();
  f.t.status='completed';git.associate(f.data,f.q,f.p,f.s,f.t);f.save();
  const before=f.t.git.id;assert.equal(job.gitCommit,before);
  const restored=wf.restore(f.id,f.t.checkpointId,{expectedHash:f.t.afterHash,paths:f.t.git.paths});
  const original=f.build();f.t.jobIds.pop();
  Object.assign(f.t,{undone:true,restoreHash:restored.sourceHash,undoId:restored.undoId,restoreJobId:original.id,jobId:job.id});
  f.save();
  const saved=f.load();
  assert.equal(saved.undoGit.status,'committed');assert.notEqual(saved.undoGit.id,before);
  assert.equal(original.gitCommit,saved.undoGit.id);assert.equal(job.gitCommit,before);
  assert.equal(f.hash(),f.t.beforeHash);assert.equal(f.load().undoGit.id,saved.undoGit.id);
  assert.equal(f.count(),3);
});
