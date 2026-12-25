'use strict';
// All mutations share the editor's per-project lock and isolated Git runtime.
// Source files, user Git checkouts and the independent bare backup are never
// staging areas. Only the explicitly requested history rollback writes source.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {AppError,assert,sha,buildDir,out}=require('./project.cjs');
const {atomicWrite,folder,relative,stat,storeDir,scan}=require('./workfiles-io.cjs');
const {manifest,listCheckpoints,digest,restore}=require('./workfiles-history.cjs');
const {open,hydrate,reconcile,validBranch,withValidationRepo}=require('./git-local-repo.cjs');
const {gitLock}=require('./git-local-sync.cjs');

const hex40=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
const tag=value=>typeof value==='string'&&/^[a-zA-Z0-9_.:-]{1,160}$/.test(value);
const autoRef='refs/playcraft/';
const prefix='refs/heads/';
const markerName=/^refs\/playcraft\/(?:init|(?:turn|undo|rollback)\/[0-9a-f]{64})$/;
const keyFor=(projectId,sessionId,turnId)=>sha(JSON.stringify([projectId,sessionId,turnId]));
const token=(id,session,turn)=>{
  assert(tag(session?.id)&&tag(turn?.id),'缺少有效的会话或回合编号，无法关联提交。',409);
  return keyFor(id,session.id,turn.id);
};
const report=(status,message,extra={})=>({status,id:'',branch:'',message,...extra});
const ordinaryError='自动提交未完成。请检查本地版本库和文件写入权限后重试。';
const changed='分支或提交已变化，请核对版本和检查点后重试。';
const manual='AI 修改的文件含有手动改动或暂存内容。已保留文件、暂存区和检查点，请先核对差异。';

function run(project,action){
  let branch='';
  try{
    const id=project.id;
    return gitLock(id,()=>{
      const g=open(id);
      if(!g.available)return report('unavailable','找不到本机 Git，请安装 Git 2.28 或更新版本后重试。',{retryable:true});
      if(g.initialized)recover(g);
      return action(g,value=>{branch=value});
    },{recover:true});
  }catch(err){
    const safe=err instanceof AppError;
    const status=safe&&err.status===503?'unavailable':safe&&err.status===409?'conflict':'failed';
    return report(status,safe?err.message:ordinaryError,{branch,retryable:true});
  }
}

function current(g){
  const rows=g.run(['for-each-ref','--format=%(HEAD)%00%(refname)%00%(objectname)','refs/heads']).text();
  const [,name,id]=rows.split('\n').find(row=>row.startsWith('*\0'))?.split('\0')||[];
  assert(name?.startsWith(prefix)&&hex40(id),'本地版本库没有有效的当前提交，请先核对分支。',409);
  return {id,branch:validBranch(name.slice(prefix.length))};
}
function lookup(g,ref){
  assert(markerName.test(ref),'自动提交引用无效。',409);
  const found=g.run(['rev-parse','--verify','--quiet',ref],{allow:[1]});
  if(found.code)return null;
  const id=found.text().trim();
  assert(hex40(id),'自动提交引用损坏，请检查本地版本库。',409);
  return id;
}
function initialBranch(project){
  const name=project.remix?.branch;
  if(typeof name==='string'&&name.startsWith('remix/')){
    try{return validBranch(name)}catch{/* Preserve main for unusable imported labels. */}
  }
  return 'main';
}
function message(title,meta){
  const fields=[['Kind',meta.kind],['Project',meta.projectId],['Branch',meta.branch],
    ['Session',meta.sessionId],['Turn',meta.turnId],['Builds',meta.jobIds?.join(' ')],
    ['Checkpoint',meta.checkpointId],['Target',meta.target],['Status',meta.status]];
  return Buffer.from(title+'\n\n'+fields.filter(([,v])=>v).map(([k,v])=>'PlayCraft-'+k+': '+v).join('\n')+'\n');
}
// Only internal references, never arbitrary trailers in a manual commit or an
// imported bundle, authorize session links in the history API.
function annotate(g,commits,jobs=[]){
  if(!commits.some(c=>c.message.includes('\nPlayCraft-Kind: ')))return;
  const refs=new Map();
  const rows=g.run(['for-each-ref','--format=%(objectname)%00%(refname)','refs/playcraft']).text();
  for(const row of rows.split('\n')){
    const [id,ref]=row.split('\0');
    if(hex40(id)&&markerName.test(ref))refs.set(id,ref);
  }
  for(const c of commits){
    const ref=refs.get(c.id);
    if(!ref)continue;
    const fields=Object.fromEntries([...c.message.matchAll(/^PlayCraft-(\w+): (.+)$/gm)].map(m=>[m[1],m[2]]));
    const {Kind:kind,Project:projectId,Branch:branch,Session:sessionId,Turn:turnId,Checkpoint:checkpointId,
      Target:target,Status:status}=fields;
    if(projectId!==g.id||kind!==ref.split('/')[2])continue;
    if((kind==='turn'||kind==='undo')&&ref!==autoRef+kind+'/'+keyFor(projectId,sessionId,turnId))continue;
    const jobIds=new Set((fields.Builds||'').split(' ').filter(tag));
    for(const job of jobs){
      if(job.projectId===g.id&&tag(job.id)&&(job.gitCommit===c.id||job.gitTurnCommit===c.id))jobIds.add(job.id);
    }
    c.playcraft={kind,projectId,branch,sessionId,turnId,checkpointId,target,status,jobIds:[...jobIds]};
  }
}

function initialize(g,project){
  if(g.initialized)return report('unchanged','已保留当前版本库。',current(g));
  const branch=initialBranch(project),title='初始化 PlayCraft 工程';
  // Install a complete repository by rename. A failed or interrupted first
  // commit cannot leave a half-initialized Git directory at the live path.
  return withValidationRepo(g.id,draft=>{
    const before=hydrate(draft);
    draft.run(['add','-A']);
    draft.run(['commit','--quiet','--no-verify','--no-gpg-sign','--allow-empty','-F','-'],
      {input:message(title,{kind:'init',projectId:g.id,branch})});
    if(branch!=='main')draft.run(['switch','--quiet','-c',branch]);
    const head=current(draft);
    draft.run(['update-ref',autoRef+'init',head.id,'0'.repeat(40)]);
    assert(hydrate(g).sourceHash===before.sourceHash,'初始化期间源码已变化，请重试。',409);
    assert(g.repo===path.join(storeDir(g.id),'git')&&stat(g.repo)?.isDirectory()&&!fs.readdirSync(g.repo).length,
      '版本目录已有内容，请核对后重试。',409);
    fs.rmdirSync(g.repo);
    fs.renameSync(draft.repo,g.repo);
    g.initialized=true;
    return report('initialized','已建立本机 Git 初始版本。',{...head,title});
  });
}
function ensureProject(project){return run(project,g=>initialize(g,project))}
function initializedAutomatically(g){return !!lookup(g,autoRef+'init')}

// Git object IDs identify exact bytes. The source snapshot uses SHA-256 and
// includes file names, even for files hidden by the project's .gitignore.
const blobId=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
function tree(g,id){
  assert(hex40(id),'提交编号无效。',409);
  const files=new Map();
  for(const row of g.run(['ls-tree','-r','-z',id,'--']).text().split('\0')){
    if(!row)continue;
    const m=/^(100644|100755) blob ([0-9a-f]{40})\t(.+)$/.exec(row);
    assert(m,'版本树包含不支持的文件类型。',409);
    files.set(relative(m[3],'file'),{mode:m[1],id:m[2]});
  }
  return files;
}
function source(id){
  const files=new Map();
  const {sourceHash}=scan(id,(item,bytes)=>files.set(item.path,{etag:item.etag,id:blobId(bytes)}));
  return {files,sourceHash};
}
function matches(files,snapshot){
  return files.size===snapshot.files.size&&[...files].every(([name,item])=>item.id===snapshot.files.get(name)?.id);
}
function headForSource(project,sourceHash){
  if(!digest(sourceHash))return null;
  const result=run(project,g=>{
    if(!g.initialized)return null;
    const snapshot=source(g.id);
    if(snapshot.sourceHash!==sourceHash)return null;
    const head=current(g);
    return matches(tree(g,head.id),snapshot)?head:null;
  });
  return hex40(result?.id)?result:null;
}

function pendingFile(g){return path.join(path.dirname(g.repo),'git-pending.json')}
function indexDigest(g){
  const file=path.join(g.repo,'index');
  assert(stat(file)?.isFile(),'Git 暂存区不可用，请检查版本库。',409);
  return sha(fs.readFileSync(file));
}
function pathsInput(paths){
  assert(Array.isArray(paths)&&paths.length>0&&paths.length<=5000,'文件数量超出本次提交限制。',409);
  return Buffer.from(paths.map(p=>relative(p,'file')).join('\0')+'\0');
}
function deltaPaths(g,base,id){
  assert(hex40(base)&&hex40(id),'提交编号无效。',409);
  return g.run(['diff-tree','-r','--no-renames','--name-only','-z',base,id,'--']).text().split('\0').filter(Boolean);
}
function staged(g,id){
  return g.run(['diff','--cached','--no-ext-diff','--no-renames','--name-only','-z',id,'--']).text().split('\0').filter(Boolean);
}
function alignIndex(g,item,paths){
  const input=pathsInput(paths);
  // A crash may occur after the Git ref transaction but before the index
  // update. Never replay an index update over new user staging.
  if(indexDigest(g)===item.indexHash){
    g.run(['restore','--source='+item.id,'--staged','--pathspec-from-file=-','--pathspec-file-nul'],{input});
  }else{
    const dirty=new Set(staged(g,item.id));
    assert(!paths.some(name=>dirty.has(name)),'提交后暂存区发生变化，已保留原状。请检查暂存区和检查点。',409);
  }
  fs.unlinkSync(pendingFile(g));
}
function recover(g){
  const file=pendingFile(g);
  if(!stat(file))return;
  let item;
  try{item=JSON.parse(fs.readFileSync(file,'utf8'))}catch{}
  assert(item?.projectId===g.id&&hex40(item.id)&&hex40(item.base)&&digest(item.indexHash)&&
    markerName.test(item.ref),'自动提交恢复记录无效，请检查本机版本目录。',409);
  const old=current(g),published=lookup(g,item.ref);
  assert(old.branch===item.branch&&old.id===(published||item.base),changed,409);
  if(!published){fs.unlinkSync(file);return}
  assert(published===item.id,changed,409);
  alignIndex(g,item,deltaPaths(g,item.base,item.id));
}
function writable(g){
  for(const name of ['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-apply','rebase-merge','index.lock'])
    assert(!stat(path.join(g.repo,name)),'Git 操作或合并尚未完成，请先处理后重试。',409);
}
function publish(g,base,newTree,paths,title,meta,ref,indexHash){
  assert(hex40(newTree)&&hex40(base.id)&&markerName.test(ref),'自动提交引用无效。',409);
  pathsInput(paths);
  writable(g);
  const id=g.run(['commit-tree',newTree,'-p',base.id,'-F','-'],{input:message(title,meta)}).text().trim();
  const checked=current(g);
  assert(hex40(id)&&base.id===checked.id&&base.branch===checked.branch&&indexDigest(g)===indexHash,changed,409);
  const item={projectId:g.id,id,branch:base.branch,base:base.id,indexHash,ref};
  atomicWrite(pendingFile(g),Buffer.from(JSON.stringify(item)),null);
  // Compare-and-swap the branch and create one immutable idempotency marker
  // together. No history reset, checkout, hook, network or shell command.
  const transaction='update '+prefix+validBranch(base.branch)+' '+id+' '+base.id+'\ncreate '+ref+' '+id+'\n';
  g.run(['update-ref','-m',title,'--stdin'],{input:Buffer.from(transaction)});
  alignIndex(g,item,paths);
  return report('committed','已保存 Git 提交 '+id.slice(0,8)+'。',{
    id,branch:base.branch,title,paths,checkpointId:meta.checkpointId});
}

function planFile(g,key){return path.join(storeDir(g.id,'git-automation'),key+'.json')}
function loadPlan(g,key){
  const file=planFile(g,key);
  if(!stat(file))return {file,revision:null,data:null};
  const bytes=fs.readFileSync(file);
  let data;
  try{data=JSON.parse(bytes)}catch{}
  assert(data?.projectId===g.id&&data.key===key&&hex40(data.base)&&digest(data.sourceHash)&&
    Array.isArray(data.files),'回合的 Git 记录损坏，请先核对检查点。',409);
  return {file,revision:sha(bytes),data};
}
function existing(g,id){
  const [title,base,...lines]=g.run(['show','-s','--format=%s%n%P%n%b',id,'--']).text().split('\n');
  const field=name=>lines.find(line=>line.startsWith('PlayCraft-'+name+': '))?.split(': ')[1];
  const paths=deltaPaths(g,base,id);
  // Session recovery must not authorize undoing a manual edit made between
  // publication and restart. Only attest the current snapshot if every
  // affected path is still byte-for-byte identical to this commit.
  const now=source(g.id),expected=tree(g,id);
  const valid=paths.every(name=>now.files.get(name)?.id===expected.get(name)?.id);
  return report('committed','已保存 Git 提交 '+id.slice(0,8)+'。',{
    id,branch:field('Branch'),title,paths,checkpointId:field('Checkpoint'),sourceHash:valid?now.sourceHash:null});
}

// Each accepted pass records only the authorized paths and before/after
// digests. Neither a whole-workspace diff nor a prompt is proof of ownership.
function beginTurn(project,session,turn,plan){
  return run(project,(g,setBranch)=>{
    const key=token(g.id,session,turn);
    const head=initialize(g,project);
    setBranch(head.branch);
    const found=lookup(g,autoRef+'turn/'+key);
    if(found)return existing(g,found);
    const saved=loadPlan(g,key);
    const now=source(g.id);
    assert(!plan?.sourceHash||plan.sourceHash===now.sourceHash,'批准后的源码已变化，请重新核对差异。',409);
    const data=saved.data||{projectId:g.id,key,branch:head.branch,base:head.id,sourceHash:now.sourceHash,files:[]};
    assert(data.branch===head.branch&&data.base===head.id,changed,409);
    if(plan){
      assert(Array.isArray(plan.changes),'缺少已批准的补丁，请重试。',409);
      const files=new Map(data.files.map(f=>[f.path,f]));
      for(const row of plan.changes){
        const name=relative(row.path,'file');
        const before=now.files.get(name)?.etag||null,after=row.afterHash;
        assert((after===null||digest(after))&&
          (row.beforeHash===undefined||row.beforeHash===before),'批准的文件与磁盘内容不一致，请核对检查点。',409);
        const prior=files.get(name);
        if(prior&&prior.previous===before&&prior.afterHash===after)continue;
        assert(!prior||prior.afterHash===before,manual,409);
        files.set(name,{path:name,beforeHash:prior?prior.beforeHash:before,previous:before,afterHash:after});
      }
      data.files=[...files.values()];
      data.planned=true;
    }
    atomicWrite(saved.file,Buffer.from(JSON.stringify(data)),saved.revision);
    return head;
  });
}
function pointFor(g,session,turn,plan){
  // Recovery may run between applyEdits writing the files and saving the
  // session. Only a unique matching first checkpoint can fill in a missing ID.
  let code=turn.checkpointId;
  if(!code){
    const candidates=listCheckpoints(g.id).filter(c=>c.sessionId===session.id&&c.turnId===turn.id&&
      c.sourceHash===plan.sourceHash&&c.kind==='agent');
    if(!candidates.length)return null;
    assert(candidates.length===1,'检测到多个同回合检查点，请手动核对。',409);
    code=candidates[0].id;
  }
  const saved=manifest(g.id,code);
  assert(saved.turnId===turn.id&&saved.sessionId===session.id&&saved.sourceHash===plan.sourceHash,
    '检查点与当前项目、会话或回合不匹配，已保留现状。',409);
  return saved;
}
function checkpointFiles(point){
  return new Map(point.entries.filter(e=>e.type==='file').map(e=>[e.path,e.etag]));
}
function checkpointBlob(g,hash){
  if(hash===null)return null;
  assert(digest(hash),'检查点摘要无效。',409);
  const file=path.join(storeDir(g.id,'objects'),hash);
  assert(stat(file)?.isFile(),'检查点内容缺失，未提交。',409);
  const data=fs.readFileSync(file);
  assert(sha(data)===hash,'检查点内容已损坏，未提交。',409);
  return blobId(data);
}
function plannedChanges(plan,turn,point,snapshot){
  const initial=checkpointFiles(point);
  const written=new Map((turn.changes||[]).map(row=>[row.path,row.afterHash]));
  const selected=new Map();
  // An interrupted preparation can leave no plan, or just the previous pass.
  // The checkpoint diff includes external writes. Never promote it to a plan.
  const missing='缺少完整的已批准补丁记录，请对照检查点核对文件后手动提交。';
  assert(plan.planned||point.sourceHash===snapshot.sourceHash,missing,409);
  const approved=new Set(plan.files.map(f=>f.path));
  for(const name of [...(turn.aiPaths||[]),...(turn.preparedPaths||[])]){
    if(initial.get(name)!==snapshot.files.get(name)?.etag)assert(approved.has(name),missing,409);
  }
  for(const row of plan.files){
    const name=relative(row.path,'file');
    const before=initial.get(name)||null,after=snapshot.files.get(name)?.etag||null;
    if(before===after)continue;
    // A failed repair rolls just that pass back, leaving an earlier successful
    // edit to commit. A different hand-edit at the same path is never eligible.
    const rolledBack=plan.planned&&row.previous===after&&written.get(name)===after;
    assert(before===row.beforeHash&&(after===row.afterHash||rolledBack),manual,409);
    selected.set(name,before);
  }
  return selected;
}
function buildTree(g,base,snapshot,selected){
  const paths=[...selected.keys()],input=pathsInput(paths);
  const old=tree(g,base.id);
  const overlap=(a,b)=>a===b||a.startsWith(b+'/')||b.startsWith(a+'/');
  const folded=paths.map(name=>name.toLowerCase());
  assert(!staged(g,base.id).some(name=>folded.some(p=>overlap(p,name.toLowerCase()))),manual,409);
  for(const [name,beforeHash] of selected)
    assert((old.get(name)?.id||null)===checkpointBlob(g,beforeHash),manual,409);
  assert(hydrate(g).sourceHash===snapshot.sourceHash,'源码在准备提交时发生变化，请核对后重试。',409);
  const newTree=g.withIndex(run=>{
    run(['read-tree',base.id]);
    run(['add','-A','--pathspec-from-file=-','--pathspec-file-nul'],{input,
      message:'Git 未能记录已批准的文件，请检查忽略规则和文件状态。已保留检查点。'});
    return run(['write-tree']).text().trim();
  });
  // Verify the whole tree delta, including aliases and directory/file
  // collisions. A pathspec can never silently broaden this commit.
  const next=tree(g,newTree);
  for(const name of new Set([...old.keys(),...next.keys()])){
    const a=old.get(name),b=next.get(name);
    if(!selected.has(name))assert(a?.id===b?.id&&a?.mode===b?.mode,manual,409);
  }
  for(const name of paths){
    const actual=next.get(name)?.id;
    assert(actual===snapshot.files.get(name)?.id&&actual!==old.get(name)?.id,manual,409);
  }
  return newTree;
}
function turnCommit(project,session,turn,info){
  const undo=!!info,kind=undo?'undo':'turn';
  return run(project,(g,setBranch)=>{
    const key=token(g.id,session,turn);
    const ref=autoRef+kind+'/'+key;
    if(!g.initialized){
      if(!turn.checkpointId)return report('skipped','本回合没有工程修改。');
      throw new AppError('回合开始时没有可用的 Git 基线，已保留检查点。',409);
    }
    const found=lookup(g,ref);
    if(found)return existing(g,found);
    const plan=loadPlan(g,key).data;
    if(!plan){
      if(!turn.checkpointId)return report('skipped','本回合没有工程修改。');
      throw new AppError('没有找到修改前的 Git 记录，请核对检查点后手动提交。',409);
    }
    const base=current(g);
    setBranch(base.branch);
    const point=pointFor(g,session,turn,plan);
    if(!point)return report('skipped','没有已写入的补丁。',{branch:base.branch});
    const snapshot=source(g.id);
    let selected,target,checkpointId=point.id;
    if(undo){
      target=lookup(g,autoRef+'turn/'+key);
      if(!target)return report('skipped','原回合没有 Git 提交，已保留检查点恢复结果。',{branch:base.branch});
      const saved=manifest(g.id,info.undoId||turn.undoId);
      const before=checkpointFiles(saved),after=checkpointFiles(point);
      checkpointId=saved.id;
      selected=new Map();
      for(const name of deltaPaths(g,plan.base,target)){
        assert(after.get(name)===snapshot.files.get(name)?.etag,'撤销后的文件与检查点不符，请核对差异。',409);
        selected.set(name,before.get(name)||null);
      }
    }else selected=plannedChanges(plan,turn,point,snapshot);
    const paths=[...selected.keys()];
    if(!paths.length)return report('unchanged','文件没有净变化，无需提交。',{branch:base.branch,checkpointId,paths});
    assert(plan.branch===base.branch&&(undo||plan.base===base.id),changed,409);
    writable(g);
    const indexHash=indexDigest(g),newTree=buildTree(g,base,snapshot,selected);
    const title=undo?'撤销 AI 回合 '+turn.id:'AI 修改 '+paths.length+' 个文件 · '+turn.id;
    const jobs=undo?[turn.restoreJobId]:[...(turn.jobIds||[]),turn.jobId];
    const meta={kind,projectId:g.id,branch:base.branch,sessionId:session.id,turnId:turn.id,
      checkpointId,target,jobIds:[...new Set(jobs.filter(tag))],status:tag(turn.status)?turn.status:undefined};
    return {...publish(g,base,newTree,paths,title,meta,ref,indexHash),sourceHash:snapshot.sourceHash};
  });
}
function finishTurn(project,session,turn){return turnCommit(project,session,turn,null)}
function undoTurn(project,session,turn,info={}){return turnCommit(project,session,turn,info)}

function findPreview(data,project,sourceHash){
  if(!digest(sourceHash))return null;
  for(const job of data?.jobs||[]){
    if(job.projectId!==project.id||job.status!=='success'||job.sourceHash!==sourceHash)continue;
    const channels=[...(job.previews||[]),...(job.artifacts||[])];
    for(const channel of channels){
      if(typeof channel?.id!=='string'||!/^[a-z]+(?:-[A-Z0-9]{1,16})?$/.test(channel.id))continue;
      try{
        folder(out);folder(buildDir(job.id));
        require('./pack.cjs').getFile(job,channel.id,true);
        return job;
      }catch{/* A stale or damaged artifact cannot serve as a preview. */}
    }
  }
  return null;
}
function preview(ctx,sourceHash,git,found=findPreview(ctx.data,ctx.project,sourceHash)){
  const {project,queue}=ctx;
  let job;
  const prior=project.previewId;
  try{
    if(found){
      project.previewId=found.id;
      queue.save();
      return {job:found,reused:true};
    }
    job=queue.enqueue(project,'preview');
    if(job.sourceHash!==sourceHash)
      return {job,reused:false,warning:'排队前源码已发生变化，这次编译没有关联回滚提交。请重新核对差异。'};
    job.gitCommit=git.id;job.gitBranch=git.branch;
    queue.save();
    return {job,reused:false};
  }catch(err){
    if(found)project.previewId=prior;
    if(job)return {job,reused:false,warning:'预览已排队，构建与 Git 的关联未能保存。请检查工作区写入权限。'};
    return {job:null,reused:false,warning:'源码和 Git 版本已恢复，预览未能更新。'+
      (err instanceof AppError?err.message:'请检查构建队列并重新编译。')};
  }
}

// Called inside gitLock after validating reachability, preconditions and
// project activity. The old git/restore operation remains worktree-only.
function rollback(ctx,g,s,target){
  writable(g);
  const base={id:s.head,branch:s.branch};
  const before=source(g.id);
  assert(before.sourceHash===g.source.sourceHash&&matches(tree(g,s.head),before),
    '工作区包含未提交或已忽略的文件，已停止回滚。请先核对本地改动。',409);
  const expected=tree(g,target);
  const paths=deltaPaths(g,s.head,target);
  if(!paths.length){
    const git=report('unchanged','当前源码已与所选版本一致。',{...base,title:'无需回滚'});
    return {git,undoId:null,...preview(ctx,before.sourceHash,git)};
  }
  const newTree=g.run(['rev-parse','--verify',target+'^{tree}']).text().trim();
  const ref=autoRef+'rollback/'+sha(JSON.stringify([s.branch,s.head,target]));
  const title='还原到 Git 版本 '+target.slice(0,10);
  const indexHash=indexDigest(g);
  const undoId=reconcile(g,'回滚前 · '+target.slice(0,10),s.branch,()=>{
    g.run(['restore','--source='+target,'--worktree','--','.']);
  });
  const after=source(g.id);
  assert(matches(expected,after),'恢复期间源码已发生变化，已保留现场和检查点 '+undoId+'。',409);
  let git;
  const reusable=findPreview(ctx.data,ctx.project,after.sourceHash);
  try{
    const meta={kind:'rollback',projectId:g.id,branch:s.branch,checkpointId:undoId,target,
      jobIds:reusable?[reusable.id]:[]};
    git=publish(g,base,newTree,paths,title,meta,ref,indexHash);
  }catch(error){
    // Never rewind a published ref. When publication itself failed, restore
    // only the exact source bytes from this operation, guarding later edits.
    if(!lookup(g,ref)){
      restore(g.id,undoId,{expectedHash:after.sourceHash,label:'回滚提交失败前'});
      hydrate(g);
      throw error;
    }
    throw new AppError('已创建回滚提交，暂存区更新未完成。请刷新版本并检查恢复点 '+undoId+'。',409);
  }
  return {git,undoId,...preview(ctx,after.sourceHash,git,reusable)};
}

module.exports={ensureProject,beginTurn,finishTurn,undoTurn,headForSource,findPreview,annotate,recover,
  initializedAutomatically,initialBranch,rollback};
