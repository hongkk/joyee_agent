'use strict';
const path=require('node:path');
const {AppError,assert,sha}=require('./project.cjs');
const {stat,relative,location,classify,getBytes,TEXT_LIMIT}=require('./workfiles-io.cjs');
const {textDiff}=require('./workfiles-history.cjs');
const {open,hydrate,reconcile,updateMirrorFile,validBranch}=require('./git-local-repo.cjs');
const sync=require('./git-local-sync.cjs');
const automation=require('./git-automation.cjs');

const LIMIT=850000;
// Commit distances are immutable for a pair of local object IDs.
const distanceCache=new Map();
const isCommit=val=>typeof val==='string'&&/^[0-9a-f]{40}$/.test(val);
const localRef=branch=>'refs/remotes/local/'+branch;
const headRef=branch=>'refs/heads/'+branch;
const listChanges=s=>[...s.staged,...s.changes,...s.conflicts];
function baseline(g){
  return {
    available:g.available,initialized:g.initialized,head:null,branch:null,branches:[],
    staged:[],changes:[],conflicts:[],merging:false,remote:'本地备份',
    ahead:0,behind:0,canPull:false,backup:null,hasUpstream:false,files:[],
    ...(!g.available?{error:'找不到本机 Git。安装 Git 2.28 或更新版本后，重启工作台。'}:{}),
  };
}

function refs(g){
  const out=g.run(['for-each-ref','--format=%(refname)%00%(objectname)%00%(HEAD)','refs/heads','refs/remotes/local','refs/remotes/workspace']);
  const names=new Map();
  let branch=null;
  for(const line of out.text().split('\n').filter(Boolean)){
    const [ref,id,current]=line.split('\0');
    assert(isCommit(id),'分支记录不完整，请检查本地版本库',409);
    names.set(ref,id);
    if(current==='*'&&ref.startsWith('refs/heads/'))branch=validBranch(ref.slice('refs/heads/'.length));
  }
  assert(branch&&names.has(headRef(branch)),'找不到当前分支，请检查本地版本库',409);
  const branches=[...names.keys()].filter(s=>s.startsWith('refs/heads/')).map(s=>validBranch(s.slice('refs/heads/'.length)));
  return {branch,branches,head:names.get(headRef(branch)),backup:names.get(localRef(branch))||null,
    bareTracking:names.get('refs/remotes/workspace/'+branch)||null};
}

function changes(g){
  const staged=[],changes=[],conflicts=[];
  const entries=g.run(['status','--porcelain=v1','-z','--no-renames','--untracked-files=all']).text().split('\0');
  for(const raw of entries){
    if(!raw)continue;
    const [x,y]=raw,code=raw.slice(0,2),rel=relative(raw.slice(3),'file');
    if(code==='??')changes.push({path:rel,status:'?',staged:false});
    else if(['DD','AU','UD','UA','DU','AA','UU'].includes(code))
      conflicts.push({path:rel,status:'U',staged:false,code});
    else{
      if(x!==' ')staged.push({path:rel,status:x,staged:true});
      if(y!==' ')changes.push({path:rel,status:y,staged:false});
    }
  }
  return {staged,changes,conflicts};
}

function state(g){
  if(!g.initialized)return baseline(g);
  const result={...baseline(g),...refs(g),...changes(g),merging:!!stat(path.join(g.repo,'MERGE_HEAD'))};
  if(result.backup!==result.head){
    const key=[g.id,result.head,result.backup].join('/');
    if(!distanceCache.has(key)){
      const counts=result.backup?
        g.run(['rev-list','--left-right','--count',result.head+'...'+result.backup]).text().trim().split(/\s+/).map(Number):
        [Number(g.run(['rev-list','--count',result.head]).text().trim()),0];
      if(distanceCache.size>=64)distanceCache.delete(distanceCache.keys().next().value);
      distanceCache.set(key,counts);
    }
    [result.ahead,result.behind]=distanceCache.get(key);
  }
  result.canPull=!!result.backup&&!result.merging&&listChanges(result).length===0&&result.ahead===0&&result.behind>0;
  result.hasUpstream=!!result.backup;
  result.files=listChanges(result);
  return result;
}

function log(g,params,jobs){
  const target=params.has('commit')?commitId(g,params.get('commit')):null;
  const limit=target?1:Math.max(1,Math.min(250,parseInt(params.get('limit'),10)||50));
  const offset=target?0:Math.max(0,Math.min(1e6,parseInt(params.get('offset'),10)||0));
  const branch=params.get('branch');
  assert(!target||!branch,'请指定单个提交或分支');
  if(branch)assert(refs(g).branches.includes(validBranch(branch)),'未找到所选分支',404);
  const args=['log','--no-color','--topo-order','--format=%H%x00%h%x00%an%x00%ct%x00%P%x00%D%x00%B',
    '-z','-n',target?'1':String(limit+1),'--skip='+offset,target||(branch?headRef(branch):params.get('all')==='1'?'--branches':'HEAD'),'--'];
  const values=g.run(args).text().split('\0'),commits=[];
  for(let i=0;i+6<values.length&&commits.length<limit;i+=7){
    const [id,shortId,author,created,parents,refs,message]=values.slice(i,i+7);
    commits.push({id,sha:id,shortId,author,message:message.trimEnd(),created:Number(created)*1000,
      parents:parents?parents.split(' '):[],refs});
  }
  const truncated=values.length>limit*7+1;
  automation.annotate(g,commits,jobs);
  return {commits,truncated,nextOffset:truncated?offset+commits.length:null};
}

function commitId(g,value){
  assert(isCommit(value),'请选择有效的历史提交');
  const info=g.run(['cat-file','-t',value],{allow:[1,128]});
  assert(!info.code&&info.text().trim()==='commit','未找到该历史提交',404);
  // A failed import may leave unreachable objects. They cannot be selected
  // for comparisons, file reads or restores until a checked ref points here.
  const reachable=g.run(['for-each-ref','--contains='+value,'--count=1','--format=%(refname)',
    'refs/heads','refs/remotes/local','refs/remotes/workspace']);
  assert(reachable.text().trim(),'该提交未纳入本工程可用的历史版本',404);
  return value;
}
function readBlob(g,name,ref){
  const rel=relative(name,'file');
  const known={head:'HEAD:',index:':0:',base:':1:',ours:':2:',theirs:':3:'};
  const prefix=Object.hasOwn(known,ref)?known[ref]:commitId(g,ref)+':';
  const result=g.run(['cat-file','blob',prefix+rel],{allow:[1,128]});
  return result.code?null:result.data;
}
function fileView(name,ref,data){
  if(!data)return {path:name,ref,content:null,etag:null,binary:false,missing:true,tooLarge:false,size:0};
  const {mime,binary}=classify(name,data),tooLarge=data.length>TEXT_LIMIT;
  return {path:name,ref,content:tooLarge||binary?null:data.toString('utf8'),binary,mime,etag:sha(data),
    missing:false,size:data.length,tooLarge};
}
function historicalFile(g,params){
  const name=params.get('path'),ref=params.get('ref')||'head';
  return fileView(name,ref,readBlob(g,name,ref));
}
function workingBlob(g,name){
  try{
    if(!location(g.id,name).stat?.isFile())return null;
    return getBytes(g.id,name).data;
  }catch(err){
    if(err instanceof AppError&&err.status===404)return null;
    throw err;
  }
}

function delta(g,params){
  const name=params.get('path');
  if(name!==null)relative(name,'file');
  const staged=params.get('staged')==='1',commit=params.get('commit');
  const contents={},base=params.get('base');
  if(params.has('from')||params.has('to')){
    assert(!commit&&!staged&&base===null,'请选择单一差异基准');
    contents.from=commitId(g,params.get('from'));
    contents.to=commitId(g,params.get('to'));
  }
  let baseTarget;
  if(base!==null){
    assert(!commit&&!staged,'请选择单一差异基准');
    baseTarget='HEAD';
    if(base!=='HEAD'){
      assert(refs(g).branches.includes(validBranch(base)),'基准分支不存在',404);
      baseTarget=headRef(base);
    }
  }
  if(name&&!base&&!commit&&!contents.from&&params.get('contents')==='1'){
    // Use the same pair of blobs for both editor panes and the inline patch.
    const from=staged?'head':'index',to=staged?'index':'working';
    const before=readBlob(g,name,from);
    const after=staged?readBlob(g,name,to):workingBlob(g,name);
    contents.original=fileView(name,from,before);
    contents.modified=fileView(name,to,after);
    const binary=contents.original.binary||contents.modified.binary;
    if(contents.original.etag===contents.modified.etag)
      return {path:name,staged,commit,diff:'',binary,truncated:false,...contents};
    const preview=textDiff(name,before,after,binary,LIMIT);
    if(!preview.truncated)return {path:name,staged,commit,...preview,...contents};
  }
  if(!commit&&!contents.from)hydrate(g);
  const opts=['--no-color','--no-ext-diff','--no-textconv','--no-renames','--ignore-submodules=all','--no-relative'];
  const args=commit?['show','--format=','--root','--first-parent',...opts,commitId(g,commit)]:
    ['diff',...opts,...(contents.from?[contents.from,contents.to]:staged?['--cached']:baseTarget?[baseTarget]:[])];
  args.push('--');
  if(name)args.push(name);
  const output=g.run(args);
  let diff=output.text(),binary=/^Binary files .+ differ$/m.test(diff);
  let truncated=diff.length>LIMIT;
  if(!commit&&!contents.from&&!staged&&(!name||!diff)){
    const untracked=changes(g).changes.filter(e=>e.status==='?'&&(!name||e.path===name));
    for(const entry of untracked){
      if(diff.length>=LIMIT){truncated=true;break}
      const {entry:item,data}=getBytes(g.id,entry.path);
      const info=textDiff(entry.path,null,data,item.binary,LIMIT-diff.length);
      diff+=(item.binary?'Binary file '+entry.path+' added':info.diff)+'\n';
      binary ||= info.binary;
      truncated ||= info.truncated||diff.length>LIMIT;
    }
  }
  return {path:name,staged,commit,base,diff:diff.slice(0,LIMIT),binary,truncated,...contents};
}

function selectPaths(paths,allowed){
  assert(Array.isArray(paths)&&paths.length>0&&paths.length<=5000,'请选择要操作的文件');
  const names=[...new Set(paths)];
  const choices=allowed&&new Set(allowed.map(e=>e.path));
  for(const name of names) {
    relative(name,'file');
    if(choices)assert(choices.has(name),'文件状态已改变，请刷新后重试',409);
  }
  return names;
}
function onPaths(g,args,paths){
  g.run([...args,'--pathspec-from-file=-','--pathspec-file-nul'],{
    input:Buffer.from(paths.join('\0')+'\0','utf8'),
  });
}
function clean(s){
  assert(!s.merging&&!listChanges(s).length,'请先提交、还原当前变更或完成合并',409);
}
function stage(g,paths){onPaths(g,['add','-A','-f'],paths)}

function mutate(g,op,body,s){
  let undoId=null;
  function apply(label,change){
    undoId=reconcile(g,label,s.branch,change);
  }
  switch(op){
    case 'stage':
      stage(g,selectPaths(body.paths,[...s.changes,...s.conflicts]));
      break;
    case 'unstage':
      onPaths(g,['restore','--staged'],selectPaths(body.paths,s.staged));
      break;
    case 'discard': {
      const names=selectPaths(body.paths,s.changes);
      const untracked=new Set(s.changes.filter(e=>e.status==='?').map(e=>e.path));
      apply('放弃变更前',()=>{
        const tracked=names.filter(name=>!untracked.has(name));
        if(tracked.length)onPaths(g,['restore','--worktree'],tracked);
        for(const name of names)if(untracked.has(name))updateMirrorFile(g,name,null);
      });
      break;
    }
    case 'commit': {
      assert(!s.conflicts.length,'请先解决合并冲突',409);
      assert(typeof body.message==='string'&&body.message.trim().length>0&&body.message.length<=4096&&
        !body.message.includes('\0')&&body.message.isWellFormed(),'请填写不超过 4096 字的提交说明');
      if(!s.staged.length&&!s.merging){
        assert(!body.stagedOnly&&s.changes.length,'没有可提交的暂存变更',409);
        stage(g,selectPaths(s.changes.map(e=>e.path),s.changes));
      }
      g.run(['commit','--no-gpg-sign','--no-verify','--quiet','--cleanup=verbatim','-F','-'],{
        input:Buffer.from(body.message.trim()+'\n'),message:'提交未完成，请先检查暂存区和冲突',
      });
      break;
    }
    case 'branch':{
      const name=validBranch(body.name);
      assert(!s.merging,'请先完成或中止合并',409);
      assert(!s.branches.some(n=>n.toLowerCase()===name.toLowerCase()),'该分支已存在',409);
      g.run(['switch','--quiet','-c',name],{message:'无法创建此分支，请检查分支名是否与其他分支冲突'});
      break;
    }
    case 'switch':case 'merge':{
      const name=validBranch(body.name);
      assert(s.branches.includes(name),'分支不存在',404);
      assert(name!==s.branch,'当前已经在该分支',409);
      clean(s);
      if(op==='switch'){
        apply('切换到 '+name+' 前',()=>g.run(['switch','--quiet','--no-guess',name]));
      }else{
        apply('合并 '+name+' 前',()=>{
          const result=g.run(['merge','--no-edit','--no-verify','--no-gpg-sign',headRef(name)],{allow:[1]});
          if(result.code)assert(changes(g).conflicts.length,'合并未完成，请检查本地分支状态',409);
        });
      }
      break;
    }
    case 'merge-abort':
      assert(s.merging,'没有正在进行的合并',409);
      apply('中止合并前',()=>g.run(['merge','--abort']));
      break;
    case 'resolve':{
      const [name]=selectPaths([body.path],s.conflicts);
      assert(s.merging&&['ours','theirs'].includes(body.side),'请选择保留本地版本或合入版本');
      const bytes=readBlob(g,name,body.side);
      assert(bytes!==null||readBlob(g,name,body.side==='ours'?'theirs':'ours')!==null,
        '冲突版本不可用，请刷新后重试',409);
      apply('解决冲突前 · '+name,()=>{
        updateMirrorFile(g,name,bytes);
        stage(g,[name]);
      });
      break;
    }
    case 'restore':{
      clean(s);
      if(Object.hasOwn(body,'expectedHead')||Object.hasOwn(body,'expectedBranch')){
        assert(Object.hasOwn(body,'expectedHead')&&Object.hasOwn(body,'expectedBranch'),'请核对当前提交和分支',428);
        assert(s.head===body.expectedHead&&s.branch===body.expectedBranch,'分支或提交已变化，请重新确认还原',409);
      }
      const commit=commitId(g,body.commit);
      const paths=body.paths===undefined?null:selectPaths(body.paths);
      const ignored=g.run(['ls-files','--others','--ignored','--exclude-standard','-z','--']).text().split('\0').filter(Boolean);
      if(ignored.length){
        const target=g.run(['ls-tree','-r','--name-only','-z',commit,'--']).text().split('\0')
          .filter(name=>name&&(!paths||paths.some(p=>name===p||name.startsWith(p+'/')))).map(name=>name.toLowerCase());
        for(const file of ignored){
          const lower=file.toLowerCase();
          assert(!target.some(name=>name===lower||name.startsWith(lower+'/')||lower.startsWith(name+'/')),
            '还原范围含有被 Git 忽略的同名文件，请先核对本地改动',409);
        }
      }
      apply('还原历史提交前 · '+commit.slice(0,8),()=>{
        const args=['restore','--source='+commit,'--worktree'];
        if(paths)onPaths(g,args,paths);
        else g.run([...args,'--','.']);
      });
      break;
    }
    case 'push':
      assert(!s.merging,'请先完成或中止合并',409);
      assert(s.behind===0,'备份中有未合入的版本，不会覆盖，请先合入备份',409);
      g.run(['update-ref',localRef(s.branch),s.head,s.backup||'0'.repeat(40)]);
      break;
    case 'pull':
      clean(s);
      assert(s.backup,'当前分支还没有本地备份',404);
      assert(!s.behind||!s.ahead,'分支已分叉，不能直接拉取本地备份',409);
      if(s.behind)apply('拉取本地备份前',()=>g.run(['merge','--ff-only','--no-edit',s.backup]));
      break;
    default:throw new AppError('没有该版本操作',404);
  }
  return {...state(g),undoId};
}

async function handleGit(ctx){
  const {req,project:{id}}=ctx;
  const op=ctx.op.slice('git/'.length);
  const write=req.method==='POST';
  assert(req.method==='GET'||write,'不支持该请求方式',405);
  let body;
  if(write){
    body=await ctx.body(1024*1024);
    assert(body&&typeof body==='object'&&!Array.isArray(body),'请求参数格式错误');
    assert(!ctx.busy(),'项目正在执行任务，请稍后重试',409);
    if(op==='push'||op==='pull')assert(!ctx.url.search&&!Object.keys(body).length,'本地备份不接受自定义地址或参数');
  }
  return sync.gitLock(id,()=>locked(ctx,op,body));
}
function locked(ctx,op,body){
  const {req,json,project:{id},url}=ctx;
  const write=req.method==='POST';
  const g=open(id);
  if(g.initialized)automation.recover(g);
  if(!write&&op==='status'&&!g.initialized)return json(baseline(g));
  assert(g.available,'本机没有可用的 Git，请安装后重启工作台',503);
  if(write&&op==='init'){
    if(g.initialized&&automation.initializedAutomatically(g)){
      hydrate(g);
      return json(state(g));
    }
    assert(!g.initialized,'版本库已经初始化',409);
    const initialBranch=automation.initialBranch(ctx.project);
    hydrate(g);g.initialize();
    g.run(['add','-A']);
    g.run(['commit','--quiet','--no-verify','--no-gpg-sign','--allow-empty','-m','初始化 PlayCraft 工程']);
    if(initialBranch!=='main')g.run(['switch','--quiet','-c',initialBranch]);
    g.initialized=true;
    return json(state(g));
  }
  assert(g.initialized,'请先初始化本地版本库',409);
  if(op==='bundle')return sync.bundle(ctx,g);
  if(op==='bare'||op.startsWith('bare/')){
    hydrate(g);
    return sync.bare(ctx,g,op,body,state);
  }
  if(write||op==='status')hydrate(g);
  if(write&&op==='rollback'){
    const required=['commit','expectedHead','expectedBranch'];
    assert(!url.search&&Object.keys(body).every(k=>required.includes(k)),'回滚只接受提交编号和复核的分支、当前提交');
    assert(required.every(k=>Object.hasOwn(body,k)),'请先核对分支和当前版本再回滚',428);
    const s=state(g);
    assert(s.branch===body.expectedBranch&&s.head===body.expectedHead,'分支或提交已变化，请重新确认回滚',409);
    clean(s);
    const result=automation.rollback(ctx,g,s,commitId(g,body.commit));
    return json({...state(g),...result});
  }
  if(write)return json(mutate(g,op,body,state(g)));
  switch(op){
    case 'status':return json(state(g));
    case 'graph':case 'log':return json(log(g,url.searchParams,ctx.data?.jobs));
    case 'file':return json(historicalFile(g,url.searchParams));
    case 'diff':return json(delta(g,url.searchParams));
    default:throw new AppError('没有该版本操作',404);
  }
}
module.exports={handleGit};
