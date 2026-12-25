'use strict';
// This module has no URL, remote name, credential or Git-option parameters.
// A second, bare repository belongs to one project. The default reference
// backup remains separate and works without it.
const fs=require('node:fs');
const path=require('node:path');
const {assert,AppError}=require('./project.cjs');
const {stat,relative,storeDir,scan}=require('./workfiles-io.cjs');
const {reconcile}=require('./git-local-repo.cjs');
const fields=['branch','head','remoteHead','trackingHead','sourceHash'];
const tracking=branch=>'refs/remotes/workspace/'+branch;
const maxBundle=128*1024*1024;

// Since the mirror is shared by all tabs, even status hydration needs to be
// serialized against a second local studio using the same data directory.
function acquire(file,waitUntil){
  for(;;){
    try{return fs.openSync(file,'wx',0o600)}catch(e){
      if(e.code!=='EEXIST')throw e;
    }
    const busy=new AppError('版本库正在使用，请稍后刷新。若服务意外退出，请检查本机 Git 操作锁。',409);
    if(!waitUntil)throw busy;
    // Only automatic recovery may reclaim a dead studio's PID lock. Never
    // remove an unknown, live, nested or inaccessible owner's file.
    const previous=stat(file);
    if(!previous)continue;
    if(!previous.isFile()||previous.size>32)throw busy;
    let raw;
    try{raw=fs.readFileSync(file,'utf8')}catch(e){if(e.code==='ENOENT')continue;throw e}
    const pid=/^[1-9]\d{0,9}\n$/.test(raw)?Number(raw):0;
    if(pid===process.pid||(!pid&&raw))throw busy;
    let dead=false;
    if(pid)try{process.kill(pid,0)}catch(e){dead=e.code==='ESRCH'}
    if(dead){
      // Serialize simultaneous reclaim attempts, then re-check the original
      // inode and PID so a second contender cannot unlink a new live lock.
      const recovery=file+'.recovery';
      let guard;
      try{guard=fs.openSync(recovery,'wx',0o600)}catch(e){if(e.code!=='EEXIST')throw e}
      if(guard!==undefined){
        try{
          const now=stat(file);
          if(now&&now.dev===previous.dev&&now.ino===previous.ino&&fs.readFileSync(file,'utf8')===raw)
            fs.unlinkSync(file);
        }finally{fs.closeSync(guard);fs.unlinkSync(recovery)}
        continue;
      }
    }
    if(Date.now()>=waitUntil)throw busy;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25);
  }
}
function gitLock(id,action,{recover=false}={}){
  let root;
  try{root=storeDir(id)}catch(err){
    if(!recover||err.code!=='EEXIST')throw err;
    root=storeDir(id);
  }
  const file=path.join(root,'git-operation.lock');
  const fd=acquire(file,recover?Date.now()+6000:0);
  try{
    fs.writeFileSync(fd,String(process.pid)+'\n');
    return action();
  }finally{
    const owner=fs.fstatSync(fd);
    fs.closeSync(fd);
    const current=stat(file);
    if(current&&current.dev===owner.dev&&current.ino===owner.ino)fs.unlinkSync(file);
  }
}

function status(g,s){
  const {head,branch,merging}=s;
  const dirty=!!s.files.length;
  const {initialized,remoteHead}=g.bareInfo(branch);
  const trackingHead=s.bareTracking||null;
  const needsFetch=initialized&&remoteHead!==trackingHead;
  let ahead=null,behind=null;
  if(initialized&&!needsFetch&&trackingHead===head)ahead=behind=0;
  else if(initialized&&!needsFetch&&trackingHead){
    [ahead,behind]=g.run(['rev-list','--left-right','--count',head+'...'+trackingHead])
      .text().trim().split(/\s+/).map(Number);
  }
  const diverged=ahead>0&&behind>0;
  const clean=initialized&&!dirty&&!merging&&!needsFetch;
  const canPush=clean&&(!remoteHead||ahead>0&&behind===0);
  const canPull=clean&&behind>0&&ahead===0;
  const canFetch=!!remoteHead;
  const candidate=diverged?'incoming/'+trackingHead.slice(0,12):null;
  const existing=candidate&&s.branches.find(b=>b.toLowerCase()===candidate.toLowerCase());
  const mergeBranch=existing&&g.run(['rev-parse','--verify','refs/heads/'+existing]).text().trim()===trackingHead?existing:null;
  const canBranch=clean&&diverged&&!existing;
  const reason=!initialized?'请先启用当前工程的本机独立仓库。':
    !remoteHead&&trackingHead?'独立仓库分支已移除。为保护历史，已停止同步，请检查本机仓库。':
    needsFetch?'独立仓库已更新，请先获取提交并复核差异。':
    merging?'请先完成或中止合并。':
    dirty?'请先提交或还原当前工程的更改。':
    !remoteHead?'独立仓库尚无此分支，可首次推送已提交的历史。':
    mergeBranch?'请合并 '+mergeBranch+' 分支，确认改动后再推送。':
    diverged&&existing?'同名接收分支已有其他提交，未覆盖。请先核对本机分支。':
    diverged?'两个分支已经分叉，可创建接收分支后手动合并。':
    canPull?'可将当前分支快进到已获取的提交。':
    canPush?'可将已提交的本机版本推送到独立仓库。':'两端版本一致。';
  return {initialized,branch,head,remoteHead,trackingHead,sourceHash:g.source.sourceHash,
    dirty,merging,needsFetch,ahead,behind,diverged,canPush,canFetch,canPull,canBranch,mergeBranch,
    remoteName:'本机独立裸仓库',external:false,reason};
}

function checkReview(body,actual){
  assert(body&&Object.keys(body).every(key=>fields.includes(key)),'本机同步不接受地址、凭据、其他工程或自定义参数');
  assert(fields.every(k=>Object.hasOwn(body,k)),'请先获取并核对本机和独立仓库的版本',428);
  assert(fields.every(k=>body[k]===actual[k]),'工程、分支或独立仓库已有变化，请刷新后重新核对',409);
}
function checkTarget(g,s){
  assert(g.bareInfo(s.branch).remoteHead===s.remoteHead,'独立仓库已变化，请重新获取并检查',409);
}
function setTracking(g,s,commit){
  if(s.trackingHead===commit)return;
  g.run(['update-ref',tracking(s.branch),commit,s.trackingHead||'0'.repeat(40)]);
}
function validateIncoming(g,s){
  const commit=s.remoteHead;
  assert(g.run(['cat-file','-t',commit]).text().trim()==='commit','独立仓库缺少完整提交',409);
  const parent=g.run(['merge-base',s.head,commit],{allow:[1]});
  assert(parent.code===0,'两个版本不属于同一段工程历史，已停止同步',409);
  if(s.trackingHead){
    const test=g.run(['merge-base','--is-ancestor',s.trackingHead,commit],{allow:[1]});
    assert(!test.code,'独立仓库历史已重写，保留上次取得的记录，请检查仓库',409);
  }
  const entries=g.run(['ls-tree','-rz',commit]).text().split('\0');
  const seen=new Set();
  for(const row of entries){
    if(!row)continue;
    const parts=/^100(?:644|755) blob [a-f0-9]{40}\t(.+)$/.exec(row);
    assert(parts,'独立仓库中含有链接、子模块或无法应用的文件',409);
    const name=relative(parts[1],'file');
    const key=process.platform==='win32'?name.toLowerCase():name;
    assert(!seen.has(key),'独立仓库存在同名文件冲突',409);
    seen.add(key);
  }
  const changed=g.run(['diff','--no-ext-diff','--no-renames','--name-only','--diff-filter=AMT','-z',s.head,commit,'--']);
  for(const name of changed.text().split('\0')){
    if(name)assert(!/\.(?:com|bat|cmd|exe|lnk|dll|scr|pif|vbs|ps1|reg|url|msi|hta|msix|appx)$/i.test(name),
      '独立仓库包含不允许导入的可执行程序或快捷方式',409);
  }
}
function diff(g,s,params){
  assert([...params].length===2&&params.has('head')&&params.has('trackingHead'),'请选择要比较的两个版本');
  assert(s.trackingHead&&params.get('head')===s.head&&params.get('trackingHead')===s.trackingHead,
    '对比版本已变化或尚未获取，请刷新后重试',409);
  const patch=g.run(['diff','--no-color','--no-ext-diff','--no-textconv','--no-renames',
    '--ignore-submodules=all',s.head,s.trackingHead,'--']).text();
  return {head:s.head,trackingHead:s.trackingHead,diff:patch.slice(0,850000),truncated:patch.length>850000,
    binary:/^Binary files .+ differ$/m.test(patch)};
}
function bundle(ctx,g){
  assert(ctx.req.method==='GET'&&!ctx.url.search,'下载历史备份不接受自定义参数');
  const head=g.run(['rev-parse','--verify','HEAD']).text().trim();
  assert(/^[a-f0-9]{40}$/.test(head),'没有可导出的提交',409);
  let data;
  try{
    data=g.run(['bundle','create','-','HEAD','--branches'],{maxBuffer:maxBundle,
      message:'无法导出本机提交历史，请检查 Git 版本和仓库完整性'}).data;
  }catch(e){
    if(e.status===413)throw new AppError('工程提交历史超过 128 MiB，请改为备份整个工作台数据目录',413);
    throw e;
  }
  assert(data.length<=maxBundle,'提交历史备份超过 128 MiB',413);
  assert(data.subarray(0,16).toString('ascii').startsWith('# v2 git bundle'),'提交历史导出异常',409);
  return ctx.download('playcraft-'+g.id+'-'+head.slice(0,12)+'.bundle',data);
}

function bare(ctx,g,op,body,state){
  const current=()=>status(g,state(g));
  const reviewed=current();
  if(op==='bare/diff'&&ctx.req.method==='GET')return ctx.json(diff(g,reviewed,ctx.url.searchParams));
  assert(!ctx.url.search,'本机同步不接受自定义地址与参数');
  if(op==='bare'&&ctx.req.method==='GET')return ctx.json(reviewed);
  assert(ctx.req.method==='POST'&&['bare/init','bare/push','bare/fetch','bare/pull','bare/branch'].includes(op),
    '未找到对应的本机仓库操作',404);
  checkReview(body,reviewed);
  let undoId=null;
  const {branch,head,remoteHead,trackingHead}=reviewed;
  if(op==='bare/init'){
    assert(!reviewed.initialized,'当前工程已启用独立仓库',409);
    g.initBare(branch);
  }else if(op==='bare/push'){
    assert(reviewed.canPush,reviewed.reason,409);
    checkTarget(g,reviewed);
    g.pushBare(branch,head);
    assert(g.bareInfo(branch).remoteHead===head,'推送后独立仓库已变化，请重新获取提交',409);
    setTracking(g,reviewed,head);
  }else if(op==='bare/fetch'){
    assert(reviewed.canFetch,reviewed.reason,409);
    g.fetchBare(branch);
    checkTarget(g,reviewed);
    validateIncoming(g,reviewed);
    setTracking(g,reviewed,remoteHead);
  }else if(op==='bare/branch'){
    assert(reviewed.canBranch,reviewed.reason,409);
    validateIncoming(g,reviewed);
    checkTarget(g,reviewed);
    g.run(['branch','--no-track','incoming/'+trackingHead.slice(0,12),trackingHead]);
  }else{
    assert(reviewed.canPull,reviewed.reason,409);
    validateIncoming(g,reviewed);
    checkTarget(g,reviewed);
    undoId=reconcile(g,'快进至本机独立仓库前',branch,()=>{
      g.run(['merge','--ff-only','--no-verify','--no-gpg-sign','--no-overwrite-ignore','--no-edit',trackingHead]);
    });
    g.source=scan(g.id);
  }
  return ctx.json({...current(),undoId});
}
module.exports={gitLock,bundle,bare};
