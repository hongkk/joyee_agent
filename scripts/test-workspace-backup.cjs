'use strict';
// Offline end-to-end test of scripts/workspace-backup.cjs. Create two tiny
// application roots below a random test directory. Never require the normal
// workspace, start a studio instance or call the installed application's backup.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const scratch=path.join(root,'.local');
const evidence=path.join(root,'docs','evidence','workfiles');
const sha=value=>createHash('sha256').update(value).digest('hex');
function physical(dir){
  const s=fs.lstatSync(dir);
  assert.ok(s.isDirectory()&&!s.isSymbolicLink());
  assert.equal(fs.realpathSync.native(dir).toLowerCase(),dir.toLowerCase());
}
fs.mkdirSync(scratch,{recursive:true});
physical(root);physical(scratch);
const trial=fs.mkdtempSync(path.join(scratch,'recovery-'));
const original=path.join(trial,'source');
const parked=path.join(trial,'retained');
const started=Date.now(),checks=[];
const report={date:new Date(started).toISOString(),node:process.version,checks};
const record=label=>{checks.push({name:label,result:'pass'});console.log('通过',label)};

const paths=[
  'package.json','scripts/workspace-backup.cjs',
  'server/project.cjs','server/delivery-channels.cjs','server/delivery-specs.cjs',
  'server/workfiles.cjs','server/workfiles-io.cjs','server/workfiles-routes.cjs',
  'server/workfiles-history.cjs','server/git-local.cjs','server/git-local-repo.cjs',
  'server/git-local-sync.cjs',
];
function localOnly(target){
  assert.ok(path.isAbsolute(target)&&target.startsWith(trial+path.sep));
  assert.equal(path.resolve(target),target);
}
function copyApp(name,workspace,templates=false){
  const app=path.join(trial,name);
  localOnly(app);localOnly(workspace);
  assert.ok(!fs.existsSync(app));
  const copy=relative=>{
    const source=path.join(root,relative),target=path.join(app,relative);
    localOnly(target);
    const info=fs.lstatSync(source);
    assert.ok(!info.isSymbolicLink());
    if(info.isDirectory()){
      for(const child of fs.readdirSync(source))copy(relative+'/'+child);
      return;
    }
    assert.ok(info.isFile());
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL);
  };
  for(const file of paths)copy(file);
  if(templates){copy('templates/cocos');copy('templates/jelly')}
  process.env.PLAYCRAFT_HOME=workspace;
  const P=require(path.join(app,'server/project.cjs'));
  assert.equal(P.root,app);
  assert.equal(P.home,workspace);
  assert.notEqual(P.root,root);
  const script=path.join(app,'scripts/workspace-backup.cjs');
  const metadata=sha(fs.readFileSync(script));
  assert.equal(metadata,sha(fs.readFileSync(path.join(root,'scripts/workspace-backup.cjs'))));
  const archive=path.join(P.root,'.local','backups');
  const restored=path.join(P.root,'.local','restored');
  localOnly(archive);localOnly(restored);
  assert.notEqual(archive,path.join(root,'.local','backups'));
  const backup=require(script);
  const wf=require(path.join(app,'server/workfiles.cjs'));
  const repo=require(path.join(app,'server/git-local-repo.cjs'));
  const data=P.initialize();
  return {P,app,data,backup,wf,repo,archive,restored,script,metadata};
}

const game='assets/scripts/game/JellyBoard.ts';
const draft='assets/resources/恢复说明.txt';
const asset='assets/resources/音效样本.wav';
const removed='assets/resources/已回收.txt';
const branch='feature/recovery';
const input=({branch,head,remoteHead,trackingHead,sourceHash})=>({branch,head,remoteHead,trackingHead,sourceHash});
function toolsFor(host,project){
  const {P,wf,repo}=host;
  const id=project.id,dir=P.dirOf(id);
  localOnly(dir);
  const call=(route,body)=>wf.handle({
    req:{method:body?'POST':'GET',headers:{}},res:{setHeader(){}},
    project,dir,url:new URL('http://localhost/'+route),op:route.split('?')[0],
    body:async()=>body,busy:()=>false,json:value=>value,
  });
  const git=(op,body)=>call('git/'+op,body);
  const bare=()=>git('bare');
  const sync=async op=>git('bare/'+op,input(await bare()));
  const file=name=>wf.readProjectFile(id,name);
  const write=(name,content)=>call('write',{path:name,content,etag:fs.existsSync(path.join(dir,name))?file(name).etag:null});
  const hash=()=>P.snapshot(dir);
  const restore=id=>call('restore',{id,expectedHash:hash()});
  const snap=label=>call('checkpoint',{label});
  const describe=async()=>{
    const status=await git('status');
    const history=await git('log?all=1');
    const syncInfo=await bare();
    const checkpoints=(await call('checkpoints')).items.map(c=>c.id).sort();
    const index=(await git('file?path='+encodeURIComponent(game)+'&ref=index')).content;
    const dirty=file(game).content;
    return {sourceHash:hash(),head:status.head,branch:status.branch,
      branches:status.branches.slice().sort(),backup:status.backup,remoteHead:syncInfo.remoteHead,
      trackingHead:syncInfo.trackingHead,staged:status.staged,changes:status.changes,
      commits:history.commits.map(c=>c.id).sort(),checkpoints,
      indexHash:sha(index),workingHash:sha(dirty),draftHash:file(draft).etag,
      assetHash:file(asset).etag,trash:(await call('trash')).items.map(row=>row.id).sort()};
  };
  return {call,git,bare,sync,file,write,hash,restore,snap,describe,open:()=>repo.open(id)};
}
function independent(base,expected){
  const dest=path.resolve(base);
  localOnly(dest);
  const result=[];
  const canonical=text=>text.toLowerCase().replaceAll('\\\\','\\').replaceAll('\\','/');
  const needle=canonical(original);
  for(const row of expected){
    const file=path.join(dest,row.path);
    assert.ok(file.startsWith(dest+path.sep));
    const attr=fs.lstatSync(file);
    assert.equal(attr.isSymbolicLink(),false);
    if(!row.sha256){assert.ok(attr.isDirectory());continue}
    assert.equal(attr.nlink,1);
    assert.equal(attr.size,row.size);
    const bytes=fs.readFileSync(file);
    assert.equal(sha(bytes),row.sha256,row.path);
    if(canonical(bytes.toString('utf8')).includes(needle)||
      canonical(bytes.toString('utf16le')).includes(needle))result.push(row.path);
  }
  return result;
}
function moveOwnSource(from,to){
  assert.equal(path.dirname(from),trial);
  assert.equal(path.dirname(to),trial);
  assert.ok((from===original&&to===parked)||(from===parked&&to===original));
  physical(trial);physical(from);
  assert.ok(!fs.existsSync(to));
  fs.renameSync(from,to);
  physical(to);assert.ok(!fs.existsSync(from));
}
function cliCheck(host,id){
  localOnly(host.script);localOnly(host.P.home);
  const result=execFileSync(process.execPath,[host.script,'--check',id],{
    cwd:host.app,env:{...process.env,PLAYCRAFT_HOME:host.P.home},windowsHide:true,
    timeout:60000,encoding:'utf8',
  });
  assert.ok(result.includes(id)&&result.includes('备份检查通过'));
}
async function verifyBusyRepository(host,id){
  // Hold the actual workfiles lock while a separate backup request runs.
  // A copied lock would leave a new workspace permanently unusable for Git.
  const {gitLock}=require(path.join(host.app,'server/git-local-sync.cjs'));
  const file=path.join(host.P.home,'workfiles',id,'git-operation.lock');
  localOnly(file);
  const prior=host.backup.latest();
  let refusal;
  const result=gitLock(id,()=>{
    assert.ok(fs.existsSync(file));
    assert.throws(()=>host.backup.status(host.P.home),/git|版本库/i);
    assert.throws(()=>host.backup.inventory(host.P.home),/git|版本库/i);
    try{return host.backup.backup()}catch(error){refusal=error.message}
  });
  assert.ok(!fs.existsSync(file));
  if(result){
    const clone=host.backup.restore(result.id);
    const stale=path.join(clone.to,'workfiles',id,'git-operation.lock');
    localOnly(stale);
    assert.ok(fs.existsSync(stale));
    const probe=copyApp('app-lockcheck',clone.to);
    const api=toolsFor(probe,probe.data.projects[0]);
    await assert.rejects(()=>api.git('status'),error=>error.status===409&&/操作锁/.test(error.message));
    throw new Error('在 Git 操作锁生效期间备份成功，恢复副本中残留 git-operation.lock 导致 git/status 返回 409。');
  }
  assert.match(refusal,/git|版本库/i);
  assert.equal(host.backup.latest(),prior);
  return {activeLockRejected:true,statusRejected:true,inventoryRejected:true,
    reason:refusal,previousBackupKept:true};
}
async function verify(){
  physical(trial);
  assert.equal(path.dirname(trial),scratch);
  assert.match(path.basename(trial),/^recovery-[a-zA-Z0-9_-]{6}$/);
  const source=copyApp('app-source',original,true);
  const {P,backup}=source;
  report.scriptSha256=source.metadata;
  const project=P.makeProject('离线恢复演练','jelly');
  source.data.projects.push(project);
  P.jsonWrite(P.stateFile,source.data);
  const p=toolsFor(source,project);
  const clean=p.hash(),initial=await p.git('init',{});
  assert.equal(initial.branch,'main');
  assert.equal((await p.git('push',{})).backup,initial.head);
  await p.sync('init');
  const first=await p.sync('push');
  assert.equal(first.remoteHead,initial.head);
  await p.git('branch',{name:branch});
  const originalScript=p.file(game).content;
  const committed=originalScript.replace('GOAL = 28,','GOAL = 35,').replace('TURNS = 12;','TURNS = 15;');
  assert.match(committed,/GOAL = 35,\s*TURNS = 15;/);
  await p.write(game,committed);
  const binary=Buffer.from([82,73,70,70,0,0,0,0,87,65,86,69,0,255,3,7]);
  await p.call('upload',{path:asset,base64:binary.toString('base64'),etag:null});
  const committedBranch=await p.git('commit',{message:'更新目标与步数'});
  await p.git('push',{});
  assert.equal((await p.sync('push')).remoteHead,committedBranch.head);
  assert.equal((await p.sync('fetch')).trackingHead,committedBranch.head);
  const committedPoint=await p.snap('已提交版本');
  report.gitVersion=p.open().run(['--version']).text().trim();
  record('R01 真实 Jelly 工程、两个分支、本地备份引用和独立裸仓');
  const staged=committed.replace('TURNS = 15;','TURNS = 18;');
  const dirty=staged.replace('TURNS = 18;','TURNS = 19;');
  await p.write(game,staged);
  await p.git('stage',{paths:[game]});
  await p.write(game,dirty);
  await p.write(draft,'仅保存在工作区的未跟踪草稿\n');
  const trashFile=await p.write(removed,'回收站中的文件\n');
  const trash=await p.call('delete',{path:removed,etag:trashFile.etag});
  const draftPoint=await p.snap('工作区草稿');
  const before=await p.describe();
  assert.equal(before.head,committedBranch.head);
  assert.equal(before.backup,before.head);
  assert.equal(before.remoteHead,before.head);
  assert.equal(before.indexHash,sha(staged));
  assert.equal(before.workingHash,sha(dirty));
  assert.ok(before.checkpoints.includes(draftPoint.id)&&before.checkpoints.includes(committedPoint.id));
  assert.ok(before.trash.includes(trash.id));
  assert.deepEqual(before.branches,[branch,'main']);
  assert.equal(before.staged.length,1);
  assert.equal(before.changes.length,2);
  assert.equal(before.assetHash,sha(binary));
  report.before=before;
  record('R02 15 步的提交、18 步的暂存、19 步的工作树、未跟踪文件和回收站');
  const files=backup.inventory(original);
  const copy=backup.backup();
  assert.equal(path.dirname(copy.dir),source.archive);
  assert.equal(backup.latest(),copy.id);
  const verified=backup.load(copy.id);
  assert.deepEqual(verified.meta.files,files);
  assert.equal(verified.meta.count,files.filter(f=>f.sha256).length);
  assert.equal(verified.meta.size,files.reduce((sum,f)=>sum+(f.size||0),0));
  assert.equal(copy.projects,1);assert.equal(copy.jobs,0);
  cliCheck(source,copy.id);
  report.lock=await verifyBusyRepository(source,project.id);
  assert.deepEqual(backup.inventory(original),files);
  report.archive={id:copy.id,files:copy.count,bytes:copy.size,projects:copy.projects,
    manifestSha256:sha(fs.readFileSync(path.join(copy.dir,'manifest.json'))),
    explicitCheck:true,applicationRootIsolated:true};
  record('R03 隔离应用完整备份、清单逐条核对和命令行检查');
  moveOwnSource(original,parked);
  try{
    const duplicate=backup.restore();
    assert.equal(path.dirname(duplicate.to),source.restored);
    assert.equal(duplicate.id,copy.id);
    assert.deepEqual(backup.inventory(duplicate.to),files);
    const mentions=independent(duplicate.to,files);
    report.copiedFilesContainingSourcePath=mentions;
    assert.deepEqual(mentions,[]);
    const recovered=copyApp('app-restored',duplicate.to);
    assert.equal(source.metadata,recovered.metadata);
    assert.equal(recovered.P.home,duplicate.to);
    assert.notEqual(recovered.P.root,source.P.root);
    assert.equal(recovered.data.projects.length,1);
    assert.equal(recovered.data.projects[0].id,project.id);
    assert.ok(!fs.existsSync(original));
    const q=toolsFor(recovered,recovered.data.projects[0]);
    const after=await q.describe();
    assert.deepEqual(after,before);
    const g=q.open();
    assert.equal(g.repo,path.join(duplicate.to,'workfiles',project.id,'git'));
    assert.equal(g.tree,path.join(duplicate.to,'workfiles',project.id,'git-tree'));
    assert.equal(g.bareInfo('main').remoteHead,initial.head);
    assert.equal(g.bareInfo(branch).remoteHead,committedBranch.head);
    assert.equal(g.run(['remote']).text().trim(),'');
    report.restored={allFilesAndHashesMatch:true,sourceOffline:true,projectId:project.id,
      historyMatches:true,indexMatches:true,dirtyWorktreeMatches:true,
      sameCheckpoints:after.checkpoints.length,noConfiguredRemote:true,independentRepositoryPaths:true};
    record('R04 临时源目录不可用时，从恢复副本读取完整提交、分支、暂存、草稿和裸仓');
    const firstCommit=await q.git('commit',{message:'单独提交恢复的暂存版本',stagedOnly:true});
    assert.equal((await q.git('file?path='+encodeURIComponent(game)+'&ref=head')).content,staged);
    assert.equal(q.file(game).content,dirty);
    assert.equal(firstCommit.changes.length,2);
    const secondCommit=await q.git('commit',{message:'提交恢复的草稿'});
    assert.equal(secondCommit.files.length,0);
    assert.equal((await q.git('push',{})).backup,secondCommit.head);
    assert.equal((await q.sync('push')).remoteHead,secondCommit.head);
    await q.git('switch',{name:'main'});
    assert.equal(q.hash(),clean);
    await q.git('switch',{name:branch});
    assert.equal(q.hash(),before.sourceHash);
    record('R05 暂存与草稿独立提交，恢复副本切换两个分支并更新本机独立裸仓');
    await q.git('branch',{name:'peer/next'});
    const nextScript=dirty.replace('TURNS = 19;','TURNS = 20;');
    await q.write(game,nextScript);
    const next=await q.git('commit',{message:'仅在恢复副本中前进'});
    await q.git('switch',{name:branch});
    q.open().pushBare(branch,next.head);
    assert.equal((await q.bare()).needsFetch,true);
    const fetched=await q.sync('fetch');
    assert.equal(fetched.canPull,true);
    assert.equal(q.file(game).content,dirty);
    const advanced=await q.sync('pull');
    assert.equal(advanced.head,next.head);
    assert.equal(q.file(game).content,nextScript);
    assert.ok(advanced.undoId);
    report.sync={initialHead:committedBranch.head,restoredPush:secondCommit.head,restoredFastForward:advanced.head};
    record('R06 只在恢复副本的本机裸仓生成新版本，实际获取、复核、快进拉取');
    const timeline=await q.call('diff?fromId='+committedPoint.id+'&toId='+draftPoint.id);
    assert.equal(timeline.changes.length,2);
    const firstRestore=await q.restore(committedPoint.id);
    assert.equal(firstRestore.sourceHash,committedPoint.sourceHash);
    assert.equal(q.file(game).content,committed);
    const secondRestore=await q.restore(draftPoint.id);
    assert.equal(secondRestore.sourceHash,before.sourceHash);
    assert.equal(q.file(game).content,dirty);
    assert.equal(q.file(draft).etag,before.draftHash);
    assert.equal(q.file(asset).etag,sha(binary));
    assert.ok((await q.call('asset-history')).items.some(row=>row.path===asset&&row.etag===sha(binary)));
    await q.call('recover',{id:trash.id});
    assert.equal(q.file(removed).etag,trashFile.etag);
    report.restoreActions={committedCheckpoint:committedPoint.id,draftCheckpoint:draftPoint.id,
      committedSourceHash:firstRestore.sourceHash,draftSourceHash:secondRestore.sourceHash,
      binaryRestored:true,trashRestored:true};
    record('R07 两个检查点、二进制素材、处理历史、回收站均能在新目录使用');
    assert.ok(!fs.existsSync(original));
    assert.deepEqual(backup.inventory(parked),files);
    assert.deepEqual(backup.load(copy.id).meta.files,files);
    assert.equal(sha(fs.readFileSync(path.join(copy.dir,'manifest.json'))),report.archive.manifestSha256);
    const again=backup.restore(copy.id);
    assert.notEqual(again.to,duplicate.to);
    assert.deepEqual(backup.inventory(again.to),files);
    assert.equal(q.file(removed).etag,trashFile.etag);
    report.isolation={sourceRecreated:false,sourceUnchanged:true,archiveUnchanged:true,
      secondRestoreIndependent:true,checkedManifestFiles:copy.count};
    record('R08 复查源数据及备份字节均未改变，指定编号再次恢复也写入不同新目录');
  }finally{moveOwnSource(parked,original)}
  assert.deepEqual(backup.inventory(original),files);
  record('R09 真实 Git 操作锁持有期间拒绝备份，先前备份可用且副本没有遗留锁');
  report.elapsedMs=Date.now()-started;
  report.total=checks.length;
  assert.equal(report.total,9);
  fs.mkdirSync(evidence,{recursive:true});
  fs.writeFileSync(path.join(evidence,'recovery.json'),JSON.stringify(report,null,2)+'\n');
  console.log('已核验',copy.count,'个文件，',copy.size,'字节，引用原目录的记录',report.copiedFilesContainingSourcePath);
}
verify().then(()=>{
  physical(scratch);physical(trial);
  assert.equal(path.dirname(trial),scratch);
  assert.match(path.basename(trial),/^recovery-[a-zA-Z0-9_-]{6}$/);
  fs.rmSync(trial,{recursive:true,maxRetries:3});
}).catch(error=>{
  console.error('仅保留本次隔离测试目录供排查',path.basename(trial));
  console.error(error);
  process.exitCode=1;
});
