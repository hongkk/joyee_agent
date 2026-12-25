'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {promisify}=require('node:util');
const execFile=promisify(require('node:child_process').execFile);

const root=path.resolve(__dirname,'../.local/git-automation');
fs.mkdirSync(root,{recursive:true});
const tmp=fs.mkdtempSync(path.join(root,'test-'));
process.env.PLAYCRAFT_HOME=tmp;
const P=require('../server/project.cjs');
const io=require('../server/workfiles-io.cjs');
const wf=require('../server/workfiles.cjs');
const git=require('../server/git-automation.cjs');
const {open,gitLocation}=require('../server/git-local-repo.cjs');
const {planEdits,applyEdits}=require('../server/agent-actions.cjs');
assert.equal(P.home,tmp);
P.initialize();
test.after(()=>{
  assert.equal(path.dirname(tmp),root);
  assert.match(path.basename(tmp),/^test-[a-zA-Z0-9_-]{6}$/);
  assert.equal(fs.lstatSync(tmp).isSymbolicLink(),false);
  assert.equal(fs.realpathSync(tmp),path.join(fs.realpathSync(root),path.basename(tmp)));
  fs.rmSync(tmp,{recursive:true,maxRetries:3});
});
const gitTest=(name,action)=>test(name,{skip:!gitLocation()&&'缺少本机 Git'},action);
const game='assets/scripts/game/主程序.ts';
const extra='src/theme/新增 [1].txt';
const version=n=>'export const N = '+n+';\r\n';
const error=code=>e=>e instanceof P.AppError&&e.status===code;
function fixture(project={id:P.shortId()}){
  const {id}=project,dir=P.dirOf(id);
  const session={id:P.shortId()};
  const turn={id:P.shortId(),message:'此消息不应被放入 Git 历史',status:'completed',changes:[],jobIds:[]};
  const data={projects:[project],jobs:[]};
  const hash=()=>P.snapshot(dir);
  const queue={save(){},enqueue(p,mode){
    const job={projectId:p.id,id:P.shortId(),sourceHash:hash(),mode,status:'queued'};
    data.jobs.unshift(job);
    return job;
  }};
  const api=(op,input,busy=false)=>wf.handle({project,dir,queue,data,busy:()=>busy,
    req:{method:input?'POST':'GET'},url:new URL('http://localhost/git/'+op),op:'git/'+op.split('?')[0],
    body:async()=>input,json:value=>value,download:(name,bytes)=>bytes});
  function put(name,value){
    const filename=path.join(dir,name);
    const old=fs.existsSync(filename)?io.getBytes(id,name).entry.etag:null;
    io.saveBytes(id,name,Buffer.from(value),old);
  }
  if(!fs.existsSync(dir)){
    fs.mkdirSync(dir);
    put(game,version(1));
  }
  function apply(changes){
    const plan=planEdits(id,changes,hash());
    const started=git.beginTurn(project,session,turn,plan);
    assert.ok(['unchanged','initialized'].includes(started.status),JSON.stringify(started));
    Object.assign(turn,applyEdits(id,plan,session.id,turn));
    turn.aiPaths=[...new Set([...(turn.aiPaths||[]),...plan.changes.map(row=>row.path)])];
  }
  const edit=(a,b,name=game)=>apply([{path:name,before:'N = '+a,after:'N = '+b}]);
  const finish=()=>git.finishTurn(project,session,turn);
  const init=()=>git.ensureProject(project);
  const repo=()=>open(id);
  const read=name=>io.getBytes(id,name).data.toString();
  const count=()=>Number(repo().run(['rev-list','--count','--branches']).text());
  const file=(name,ref='head')=>api('file?ref='+ref+'&path='+encodeURIComponent(name));
  return {project,id,dir,session,turn,data,queue,hash,api,put,read,apply,edit,finish,init,repo,count,file};
}
function assertCommitted(result){
  assert.equal(result.status,'committed',JSON.stringify(result));
  assert.match(result.id,/^[a-f0-9]{40}$/);
}
function baseline(p){
  const report=p.init();
  assert.equal(report.status,'initialized',JSON.stringify(report));
  return report;
}
function undo(p){
  const {id,project,session,turn}=p;
  const info=wf.restore(id,turn.checkpointId,{expectedHash:turn.afterHash,paths:turn.git?.paths});
  turn.undoId=info.undoId;
  turn.restoreJobId=P.shortId();
  return git.undoTurn(project,session,turn,info);
}

test('GA01 缺失 Git 时保留源码修改和检查点，拒绝不在工程内的参数',()=>{
  const p=fixture();
  const old=process.env.PLAYCRAFT_GIT_BIN;
  process.env.PLAYCRAFT_GIT_BIN=path.join(tmp,'unavailable.exe');
  try{
    assert.equal(p.init().status,'unavailable');
    const plan=planEdits(p.id,[{path:game,before:'N = 1',after:'N = 2'}],p.hash());
    assert.equal(git.beginTurn(p.project,p.session,p.turn,plan).status,'unavailable');
    Object.assign(p.turn,applyEdits(p.id,plan,p.session.id,p.turn));
    assert.equal(p.finish().status,'unavailable');
    assert.equal(p.read(game),version(2));
    assert.equal(wf.listCheckpoints(p.id).length,1);
    assert.equal(git.ensureProject({id:'../outside'}).status,'failed');
    assert.equal(git.headForSource(p.project,p.hash()),null);
  }finally{
    if(old===undefined)delete process.env.PLAYCRAFT_GIT_BIN;
    else process.env.PLAYCRAFT_GIT_BIN=old;
  }
});

gitTest('GA02 建库和迁移幂等，保留 Remix、工程自带仓库、手动历史与独立裸仓',async()=>{
  const p=fixture();
  p.project.remix={branch:'remix/我的版本'};
  const real=path.join(p.dir,'.git');
  fs.mkdirSync(real);
  fs.writeFileSync(path.join(real,'config'),'do not change');
  const init=baseline(p);
  assert.equal(init.branch,p.project.remix.branch);
  assert.equal(p.init().id,init.id);
  const state=await p.api('init',{});
  assert.equal(state.head,init.id);
  assert.equal(p.count(),1);
  assert.equal((await p.api('log')).commits[0].playcraft.kind,'init');
  assert.equal(fs.readFileSync(path.join(real,'config'),'utf8'),'do not change');
  assert.equal((await p.api('bare')).initialized,false);
  const legacy=fixture();
  const first=await legacy.api('init',{});
  const g=legacy.repo();
  g.initBare('main');
  const bare=path.join(io.storeDir(legacy.id),'git-bare','config');
  const original=fs.readFileSync(bare);
  legacy.put('src/note.txt','已暂存');
  await legacy.api('stage',{paths:['src/note.txt']});
  const index=path.join(g.repo,'index');
  const staged=fs.readFileSync(index);
  assert.equal(legacy.init().id,first.head);
  assert.deepEqual(fs.readFileSync(index),staged);
  await assert.rejects(legacy.api('init',{}),error(409));
  legacy.edit(1,2);
  assertCommitted(legacy.finish());
  assert.deepEqual(fs.readFileSync(bare),original);
  assert.equal((await legacy.api('bare')).remoteHead,null);
  assert.equal((await legacy.file('src/note.txt','index')).content,'已暂存');
});

gitTest('GA03 果冻多次修复和失败只提交净改动一次，重放、撤销和历史包都可核验',async t=>{
  const p=fixture(P.makeProject('临时果冻','jelly'));
  const {project,id,session,turn}=p;
  const file='assets/scripts/game/JellyBoard.ts';
  const original=p.hash(),first=baseline(p);
  p.apply([{path:file,before:'GOAL = 28,',after:'GOAL = 35,'},
    {path:file,before:'TURNS = 12;',after:'TURNS = 15;'},
    {path:extra,before:'',after:'只记录本轮写入的内容\n'}]);
  p.apply([{path:file,before:'TURNS = 15;',after:'TURNS = 18;'}]);
  turn.status='failed';
  turn.jobIds=[P.shortId(),P.shortId()];
  turn.jobId=turn.jobIds.at(-1);
  const commit=turn.git=p.finish();
  assertCommitted(commit);
  assert.equal(p.finish().id,commit.id);
  assert.equal(p.count(),2);
  assert.deepEqual(git.headForSource(project,p.hash()),{id:commit.id,branch:'main'});
  assert.equal(git.headForSource(project,original),null);
  const log=await p.api('log?commit='+commit.id);
  assert.equal(log.commits.length,1);
  assert.equal(log.truncated,false);
  const [entry]=log.commits;
  assert.deepEqual(entry.parents,[first.id]);
  assert(!entry.message.includes(turn.message));
  assert.deepEqual(entry.playcraft,{kind:'turn',projectId:id,branch:'main',sessionId:session.id,
    turnId:turn.id,jobIds:turn.jobIds,checkpointId:turn.checkpointId,status:'failed',target:undefined});
  const patch=await p.api('diff?from='+first.id+'&to='+commit.id);
  assert.match(patch.diff,/GOAL = 35,/);
  assert.match(patch.diff,/TURNS = 18;/);
  assert.doesNotMatch(patch.diff,/TURNS = 15;/);
  assert.equal((await p.api('diff?from='+commit.id+'&to='+commit.id)).diff,'');
  await assert.rejects(p.api('log?commit=HEAD'),error(400));
  await assert.rejects(p.api('diff?from='+first.id+'&to='+'a'.repeat(40)),error(404));
  const back=undo(p);
  assertCommitted(back);
  assert.equal(git.undoTurn(project,session,turn).id,back.id);
  assert.notEqual(back.id,first.id);
  assert.equal(p.hash(),original);
  assert.equal(p.count(),3);
  const latest=(await p.api('graph')).commits[0];
  assert.deepEqual(latest.parents,[commit.id]);
  assert.equal(latest.playcraft.kind,'undo');
  assert.equal(latest.playcraft.target,commit.id);
  assert.deepEqual(latest.playcraft.jobIds,[turn.restoreJobId]);
  const bundle=require('../server/git-local-bundle.cjs');
  const review=bundle.inspect(id,await p.api('bundle'));
  const copy={id:P.shortId()};
  const info=bundle.restore(id,{token:review.token,branch:'main',head:back.id},({entries,attach})=>{
    fs.mkdirSync(P.dirOf(copy.id));
    for(const [name,bytes] of entries)io.saveBytes(copy.id,name,bytes,null);
    return attach(copy.id);
  });
  assert.equal(info.commits,3);
  assert.equal(git.ensureProject(copy).id,back.id);
  const imported=fixture(copy);
  assert.equal(imported.hash(),original);
  assert.equal((await imported.api('log')).commits[0].playcraft,undefined);
  assert.equal(p.finish().id,commit.id);
  assert.equal(p.count(),3);
  t.diagnostic('果冻 '+first.id.slice(0,12)+' → '+commit.id.slice(0,12)+' → '+back.id.slice(0,12)+'，备份恢复 3 个提交');
});

gitTest('GA04 保留无关的暂存、未暂存、删除、新增、未跟踪和两次修复之间的外部编辑',async()=>{
  const p=fixture(),a='src/暂存.txt',b='src/删除.txt',c='src/新增.txt',d='src/草稿.txt',e='src/并发.txt';
  p.put(a,'基线');p.put(b,'保留历史');p.put(e,'外部初值');
  baseline(p);
  p.put(a,'暂存');p.put(c,'新建暂存');
  fs.unlinkSync(path.join(p.dir,b));
  await p.api('stage',{paths:[a,b,c]});
  p.put(a,'未暂存');p.put(d,'未跟踪');
  const dirty=await p.api('status');
  p.edit(1,2);
  p.put(e,'外部编辑');
  p.edit(2,3);
  assert(p.turn.changes.some(row=>row.path===e));
  const committed=p.turn.git=p.finish();
  assertCommitted(committed);
  assert.deepEqual(committed.paths,[game]);
  const state=await p.api('status');
  assert.deepEqual(state.staged,dirty.staged);
  assert.deepEqual(state.changes.filter(item=>item.path!==e),dirty.changes);
  assert.equal((await p.file(a,'index')).content,'暂存');
  assert.equal((await p.file(a)).content,'基线');
  assert.equal((await p.file(b)).content,'保留历史');
  assert.equal((await p.file(c)).missing,true);
  assert.equal((await p.file(d)).missing,true);
  assert.equal((await p.file(e)).content,'外部初值');
  assert.equal(p.read(a),'未暂存');
  assert.equal(p.read(d),'未跟踪');
  assert.equal(git.headForSource(p.project,p.hash()),null);
  assertCommitted(undo(p));
  assert.equal(p.read(game),version(1));
  assert.equal(p.read(e),'外部编辑');
  assert.deepEqual((await p.api('status')).staged,dirty.staged);
});

gitTest('GA05 同文件未跟踪、暂存、未暂存、提交前外部改写均拒绝夹带',async()=>{
  for(const kind of ['untracked','staged','unstaged','concurrent']){
    const p=fixture(),file=kind==='untracked'?extra:game;
    const first=baseline(p);
    if(kind!=='concurrent')p.put(file,version(8));
    if(kind==='staged'){
      await p.api('stage',{paths:[file]});
      // The working bytes match HEAD but the user's staged version differs.
      p.put(file,version(1));
    }
    const before=p.read(file),index=path.join(p.repo().repo,'index'),staged=fs.readFileSync(index);
    p.edit(['unstaged','untracked'].includes(kind)?8:1,2,file);
    if(kind==='concurrent')p.put(file,version(9));
    const result=p.finish();
    assert.equal(result.status,'conflict',kind+' '+JSON.stringify(result));
    assert(result.retryable);
    assert.match(result.message,/手动改动|暂存/);
    assert.deepEqual(fs.readFileSync(index),staged);
    assert.equal((await p.api('status')).head,first.id);
    assert.equal(p.count(),1);
    if(kind==='concurrent'){
      assert.throws(()=>undo(p),error(409));
      assert.equal(p.read(file),version(9));
    }else{
      assert.equal(undo(p).status,'skipped');
      assert.equal(p.read(file),before);
    }
  }
  // A service interruption before the approved path list is saved must not
  // let the ordinary whole-project checkpoint diff claim a hand-written file.
  const p=fixture();
  baseline(p);
  git.beginTurn(p.project,p.session,p.turn);
  p.turn.checkpointId=wf.checkpoint(p.id,{sessionId:p.session.id,turnId:p.turn.id,kind:'agent'}).id;
  p.put('src/手改.txt','手工写入');
  p.turn.changes=wf.diff(p.id,p.turn.checkpointId).changes;
  assert.equal(p.finish().status,'conflict');
  assert.equal(p.count(),1);
  assert.equal((await p.file('src/手改.txt')).missing,true);
  assert.equal(p.read('src/手改.txt'),'手工写入');
  const partial=fixture();
  partial.edit(1,2);
  partial.turn.preparedPaths=[extra];
  partial.put(extra,'第二轮计划尚未保存');
  assert.equal(partial.finish().status,'conflict');
  assert.equal(partial.count(),1);
});

gitTest('GA06 讨论、净零变化、失败修复回退与取消回合的边界',async()=>{
  const p=fixture();
  const first=baseline(p);
  assert.equal(p.finish().status,'skipped');
  p.edit(1,2);p.edit(2,1);
  assert.equal(p.finish().status,'unchanged');
  assert.equal(p.count(),1);
  assert.equal((await p.api('status')).head,first.id);
  const q=fixture();
  q.edit(1,2); // Migrates an existing project on its first real edit.
  const pending=planEdits(q.id,[{path:game,before:'N = 2',after:'N = 3'}],q.hash());
  git.beginTurn(q.project,q.session,q.turn,pending);
  // Simulate a failed second apply pass, whose own file journal rolled back.
  q.turn.status='cancelled';
  const stopped=q.finish();
  assertCommitted(stopped);
  assert.equal((await q.file(game)).content,version(2));
  assert.equal((await q.api('log')).commits[0].playcraft.status,'cancelled');
  assert.equal(q.count(),2);
});

gitTest('GA07 两个独立进程并发初始化和完成同一回合，重启可找回未保存的检查点',async()=>{
  const p=fixture();
  const child=async operation=>{
    const script=[
      "const git=require('./server/git-automation.cjs');",
      "const [op,project,session,turn]=JSON.parse(process.argv[1]);",
      "const info=op==='init'?git.ensureProject(project):git.finishTurn(project,session,turn);",
      "process.stdout.write(JSON.stringify({info,pid:process.pid}));",
    ].join('\n');
    const args=JSON.stringify([operation,p.project,p.session,p.turn]);
    const {stdout}=await execFile(process.execPath,['-e',script,args],{
      cwd:path.resolve(__dirname,'..'),env:{...process.env,PLAYCRAFT_HOME:tmp},windowsHide:true,timeout:45000});
    return JSON.parse(stdout);
  };
  const [a,b]=await Promise.all([child('init'),child('init')]);
  assert.deepEqual([a.info.status,b.info.status].sort(),['initialized','unchanged'],JSON.stringify([a,b]));
  assert.equal(a.info.id,b.info.id);
  p.edit(1,2);
  const point=p.turn.checkpointId;
  delete p.turn.checkpointId;
  p.turn.preparedPaths=p.turn.aiPaths;
  delete p.turn.aiPaths;
  p.turn.changes=[];
  p.turn.status='failed';
  const lock=path.join(io.storeDir(p.id),'git-operation.lock');
  fs.writeFileSync(lock,a.pid+'\n',{flag:'wx'});
  const [c,d]=await Promise.all([child('finish'),child('finish')]);
  assertCommitted(c.info);assertCommitted(d.info);
  assert.equal(c.info.id,d.info.id);
  assert.equal(c.info.checkpointId,point);
  assert.equal(c.info.sourceHash,p.hash());
  assert.equal(d.info.sourceHash,p.hash());
  p.put(game,version(3));
  const published=p.finish();
  assert.equal(published.id,c.info.id);
  assert.equal(published.sourceHash,null);
  assert.equal(p.read(game),version(3));
  assert.equal(p.count(),2);
  assert.equal(fs.existsSync(lock),false);
  fs.writeFileSync(lock,'其他客户端',{flag:'wx'});
  assert.equal(p.init().status,'conflict');
  assert.equal(fs.readFileSync(lock,'utf8'),'其他客户端');
});

gitTest('GA08 分支改变和合并期间不提交，引用更新后中断可幂等修补暂存区',async t=>{
  const p=fixture();
  baseline(p);
  p.put('src/等待提交.txt','保留暂存');
  await p.api('stage',{paths:['src/等待提交.txt']});
  p.edit(1,2);
  const g=p.repo(),root=io.storeDir(p.id);
  g.run(['switch','--quiet','-c','other']);
  assert.equal(p.finish().status,'conflict');
  g.run(['switch','--quiet','main']);
  const merge=path.join(g.repo,'MERGE_HEAD');
  fs.writeFileSync(merge,g.run(['rev-parse','HEAD']).data,{flag:'wx'});
  assert.equal(p.finish().status,'conflict');
  fs.unlinkSync(merge);
  const pending=path.join(root,'git-pending.json');
  const index=path.join(g.repo,'index');
  const read=fs.readFileSync;
  const interrupted=t.mock.method(fs,'readFileSync',(file,...args)=>{
    if(file===index&&fs.existsSync(pending))throw Object.assign(new Error('test interruption'),{code:'EBUSY'});
    return read(file,...args);
  });
  let partial;
  try{partial=p.finish()}finally{interrupted.mock.restore()}
  assert.equal(partial.status,'failed');
  assert.equal(fs.existsSync(pending),true);
  assert.equal(p.count(),2);
  const restored=p.finish();
  assertCommitted(restored);
  assert.equal(p.count(),2);
  assert.equal(fs.existsSync(pending),false);
  assert.equal((await p.file(game,'index')).content,version(2));
  assert.equal((await p.file('src/等待提交.txt','index')).content,'保留暂存');
  assert.deepEqual((await p.api('status')).staged.map(e=>e.path),['src/等待提交.txt']);
});

gitTest('GA09 历史回滚需重新复核，匹配产物可复用，失效时重建，历史和构建关联保留',async t=>{
  const p=fixture();
  const first=baseline(p),sourceHash=p.hash();
  p.edit(1,2);
  const second=p.finish();
  assertCommitted(second);
  const review={commit:first.id,expectedHead:second.id,expectedBranch:'main'};
  await assert.rejects(p.api('rollback',review,true),error(409));
  await assert.rejects(p.api('rollback',{commit:first.id}),error(428));
  await assert.rejects(p.api('rollback',{...review,command:'not allowed'}),error(400));
  await assert.rejects(p.api('rollback',{...review,expectedHead:first.id}),error(409));
  await assert.rejects(p.api('rollback',{...review,expectedBranch:'other'}),error(409));
  await assert.rejects(p.api('rollback',{...review,commit:'HEAD'}),error(400));
  p.put(extra,'保留草稿');
  await assert.rejects(p.api('rollback',review),error(409));
  assert.equal(p.read(extra),'保留草稿');
  fs.unlinkSync(path.join(p.dir,extra));
  const bytes=Buffer.from('<html>fixture</html>');
  const existing={id:P.shortId(),projectId:p.id,sourceHash,status:'success',gitCommit:first.id,
    previews:[{id:'applovin',filename:'play.html',sha256:P.sha(bytes)}]};
  const preview=path.join(P.buildDir(existing.id),'preview');
  fs.mkdirSync(preview,{recursive:true});
  const artifact=path.join(preview,'play.html');
  fs.writeFileSync(artifact,bytes);
  p.data.jobs.push({...existing,projectId:P.shortId()},existing);
  const response=await p.api('rollback',review);
  assertCommitted(response.git);
  assert.equal(response.reused,true);
  assert.equal(response.job,existing);
  assert.equal(p.project.previewId,existing.id);
  assert.equal(existing.gitCommit,first.id);
  assert.equal(response.head,response.git.id);
  assert.notEqual(response.head,first.id);
  assert.equal(p.hash(),sourceHash);
  assert.deepEqual(response.files,[]);
  const [back]=(await p.api('log?commit='+response.head)).commits;
  assert.deepEqual(back.parents,[second.id]);
  assert.equal(back.playcraft.kind,'rollback');
  assert.equal(back.playcraft.target,first.id);
  assert.deepEqual(back.playcraft.jobIds,[existing.id]);
  assert.equal(back.playcraft.checkpointId,response.undoId);
  await assert.rejects(p.api('rollback',review),error(409));
  const repeated=await p.api('rollback',{...review,expectedHead:response.head});
  assert.equal(repeated.git.status,'unchanged');
  assert.equal(p.count(),3);
  fs.writeFileSync(artifact,'损坏');
  assert.equal(git.findPreview(p.data,p.project,sourceHash),null);
  const forward=await p.api('rollback',{...review,commit:second.id,expectedHead:response.head});
  assertCommitted(forward.git);
  assert.equal(forward.reused,false);
  assert.equal(forward.job.mode,'preview');
  assert.equal(forward.job.sourceHash,p.hash());
  assert.equal(forward.job.gitCommit,forward.head);
  assert.deepEqual((await p.api('log')).commits[0].playcraft.jobIds,[forward.job.id]);
  assert.equal(p.project.previewId,existing.id);
  p.queue.enqueue=()=>{throw new P.AppError('编译队列已关闭',503)};
  const warn=await p.api('rollback',{...review,expectedHead:forward.head});
  assertCommitted(warn.git);
  assert.equal(warn.job,null);
  assert.match(warn.warning,/编译队列已关闭/);
  assert.equal(p.hash(),sourceHash);
  assert.equal(p.count(),5);
  t.diagnostic('回滚 '+second.id.slice(0,12)+' → '+response.head.slice(0,12)+'，复用构建 '+existing.id);
});

gitTest('GA10 回滚发布中断可还原原始文件，未提交及忽略文件受保护，人工提交不可伪造回合关联',async t=>{
  const p=fixture();
  p.put('src/hidden.txt','原记录');
  const base=baseline(p);
  fs.unlinkSync(path.join(p.dir,'src/hidden.txt'));
  p.put('.gitignore','src/hidden.txt\n');
  p.put(game,version(2));
  const manual=await p.api('commit',{message:'普通提交\n\nPlayCraft-Kind: turn\nPlayCraft-Project: '+p.id});
  assert.equal((await p.api('log')).commits[0].playcraft,undefined);
  const review={commit:base.id,expectedHead:manual.head,expectedBranch:'main'};
  p.put('src/hidden.txt','本地忽略');
  const ignored=(await p.api('status')).files;
  assert.deepEqual(ignored,[]);
  assert.equal(git.headForSource(p.project,p.hash()),null);
  await assert.rejects(p.api('rollback',review),error(409));
  await assert.rejects(p.api('restore',review),error(409));
  assert.equal(p.read('src/hidden.txt'),'本地忽略');
  fs.unlinkSync(path.join(p.dir,'src/hidden.txt'));
  await assert.rejects(p.api('restore',{commit:base.id,expectedHead:manual.head}),error(428));
  await assert.rejects(p.api('restore',{...review,expectedBranch:'previous'}),error(409));
  await assert.rejects(p.api('restore',{...review,expectedHead:base.id}),error(409));
  const hash=p.hash(),rename=fs.renameSync;
  const pending=path.join(io.storeDir(p.id),'git-pending.json');
  const occupied=t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===pending)throw Object.assign(new Error('test interruption'),{code:'EBUSY'});
    return rename(from,to);
  });
  try{await assert.rejects(p.api('rollback',review),error(409))}finally{occupied.mock.restore()}
  assert.equal(p.hash(),hash);
  assert.equal((await p.api('status')).head,manual.head);
  assert.equal(p.count(),2);
  assert.equal(p.data.jobs.length,0);
  const old=await p.api('restore',{commit:base.id});
  assert.equal(old.head,manual.head);
  assert.equal(p.read(game),version(1));
  assert.equal(p.count(),2);
  assert(old.changes.some(e=>e.path===game));
});

gitTest('GA11 二进制新增、删除与撤销可逐字节验证，拒绝跨项目检查点和路径',async()=>{
  const p=fixture(),other=fixture();
  const asset='assets/resources/demo.bin',drop='src/theme/remove.txt';
  const bytes=Buffer.from([0,5,7,255,0,1,200,230]);
  p.put(drop,'待删除');
  baseline(p);
  const plan={sourceHash:p.hash(),changes:[
    {path:asset,beforeHash:null,afterHash:P.sha(bytes)},
    {path:drop,beforeHash:P.sha('待删除'),afterHash:null},
  ]};
  const {project,session,turn}=p;
  const invalid=git.beginTurn(project,session,turn,{...plan,changes:[{...plan.changes[0],path:'src/../../escape'}]});
  assert.equal(invalid.status,'failed');
  assert.equal(git.beginTurn(project,session,turn,plan).status,'unchanged');
  const point=wf.checkpoint(p.id,{kind:'agent',sessionId:session.id,turnId:turn.id});
  io.saveBytes(p.id,asset,bytes,null);
  fs.unlinkSync(path.join(p.dir,drop));
  turn.afterHash=p.hash();
  turn.checkpointId=wf.checkpoint(other.id,{kind:'agent',sessionId:session.id,turnId:turn.id}).id;
  assert.notEqual(p.finish().status,'committed');
  turn.checkpointId=point.id;
  turn.changes=wf.diff(p.id,point.id).changes;
  const commit=turn.git=p.finish();
  assertCommitted(commit);
  const file=await p.file(asset);
  assert.equal(file.binary,true);
  assert.equal(file.etag,P.sha(bytes));
  assert.equal((await p.file(drop)).missing,true);
  assert.equal((await p.api('diff?commit='+commit.id)).binary,true);
  assertCommitted(undo(p));
  assert.equal((await p.file(asset)).missing,true);
  assert.equal(p.read(drop),'待删除');
  assert.equal(p.hash(),point.sourceHash);
});
