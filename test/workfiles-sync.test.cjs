'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../.local/workfiles');
fs.mkdirSync(root,{recursive:true});
const tmp=fs.mkdtempSync(path.join(root,'sync-'));
process.env.PLAYCRAFT_HOME=tmp;
const P=require('../server/project.cjs');
const {handle}=require('../server/workfiles.cjs');
const {open}=require('../server/git-local-repo.cjs');
const {gitLock}=require('../server/git-local-sync.cjs');
assert.equal(P.home,tmp);
P.initialize();
const script='src/源文件.txt';
const snapshot=({branch,head,remoteHead,trackingHead,sourceHash})=>({branch,head,remoteHead,trackingHead,sourceHash});
const error=status=>e=>e instanceof P.AppError&&e.status===status;

function fixture(){
  const id=P.shortId(),dir=P.dirOf(id);
  fs.mkdirSync(dir);
  const api=(route,data,busy=false)=>handle({
    req:{method:data===undefined?'GET':'POST',headers:{}},res:{},project:{id},dir,
    url:new URL('http://localhost/api/projects/'+id+'/workfiles/'+route),
    op:route.split('?')[0],body:async()=>data,json:value=>value,download:(name,bytes)=>({name,bytes}),
    busy:()=>busy,
  });
  const git=(op,data,busy)=>api('git/'+op,data,busy);
  const status=()=>git('bare');
  const action=(op,reviewed)=>git('bare/'+op,snapshot(reviewed));
  const read=async()=>(await api('file?path='+encodeURIComponent(script))).content;
  async function change(content){
    const old=fs.existsSync(path.join(dir,script))?await api('file?path='+encodeURIComponent(script)):null;
    return api('write',{path:script,content,etag:old?.etag||null});
  }
  async function commit(content){
    await change(content);
    return git('commit',{message:'修改 '+content.trim()});
  }
  async function init(){
    await change('初始\n');
    const s=await git('init',{});
    const bare=await status();
    assert.equal(bare.initialized,false);
    assert.equal(bare.head,s.head);
    assert.equal(bare.external,false);
    const enabled=await action('init',bare);
    assert.equal(enabled.canPush,true);
    assert.equal(enabled.remoteHead,null);
    const pushed=await action('push',enabled);
    assert.equal(pushed.head,s.head);
    assert.equal(pushed.remoteHead,s.head);
    assert.equal(pushed.trackingHead,s.head);
    return pushed;
  }
  return {id,dir,api,git,status,action,read,change,commit,init};
}
// Independent producer for the disposable bare repo. Create actual objects in
// that database only. No network and no other project or user repository.
function offlineCommit(p,parent,content,mode='100644'){
  const git=open(p.id);
  const target=path.join(tmp,'workfiles',p.id,'git-bare');
  assert.equal(path.dirname(path.dirname(path.dirname(target))),tmp);
  const bare=(args,input)=>git.run(['--git-dir='+target,...args],{input}).text().trim();
  const blob=bare(['hash-object','-w','--stdin'],Buffer.from(content));
  const folder=bare(['mktree','-z'],Buffer.from(mode+' blob '+blob+'\t'+path.basename(script)+'\0'));
  const root=bare(['mktree','-z'],Buffer.from('040000 tree '+folder+'\tsrc\0'));
  const newId=bare(['commit-tree',root,'-p',parent,'-m','独立测试端提交']);
  bare(['update-ref','refs/heads/main',newId,parent]);
  assert.equal(git.run(['cat-file','-t',newId],{allow:[128]}).code,128);
  return newId;
}
const hasGit=open(fixture().id).available;
const gitTest=(name,fn)=>test(name,{skip:!hasGit&&'需要本机 Git'},async t=>{
  try{await fn(t)}catch(err){
    if(err.localGitTransportBlocked===true){
      t.skip('Windows 沙盒禁止 Git for Windows 的本地传输，请在正常用户会话重测');
      return;
    }
    throw err;
  }
});

test.after(()=>{
  assert.equal(path.dirname(tmp),root);
  assert.match(path.basename(tmp),/^sync-[A-Za-z0-9_-]{6}$/);
  assert.equal(fs.lstatSync(tmp).isSymbolicLink(),false);
  fs.rmSync(tmp,{recursive:true,maxRetries:3});
});

gitTest('独立裸仓真实推送、离线获取和快进，原有备份引用独立保留',async t=>{
  const p=fixture(),s=await p.init(),remote=path.join(tmp,'workfiles',p.id,'git-bare');
  assert.match(fs.readFileSync(path.join(remote,'config'),'utf8'),/bare = true/);
  assert.equal(fs.existsSync(path.join(remote,'.git')),false);
  assert.equal(fs.existsSync(path.join(p.dir,'.git')),false);
  const backup=await p.git('push',{});
  assert.equal(backup.backup,s.head);
  const next={head:offlineCommit(p,s.head,'来自另一个分支\n')};
  const changed=await p.status();
  assert.equal(changed.remoteHead,next.head);
  assert.equal(changed.trackingHead,s.head);
  assert.equal(changed.needsFetch,true);
  assert.equal(changed.canPull,false);
  await assert.rejects(p.action('push',s),error(409));
  await assert.rejects(p.action('pull',changed),error(409));
  const fetched=await p.action('fetch',changed);
  assert.equal(open(p.id).run(['cat-file','-t',next.head]).text().trim(),'commit');
  assert.equal(fetched.head,s.head);
  assert.equal(fetched.trackingHead,next.head);
  assert.equal(fetched.canPull,true);
  assert.equal(fetched.behind,1);
  assert.equal(await p.read(),'初始\n');
  const patch=await p.git('bare/diff?head='+fetched.head+'&trackingHead='+fetched.trackingHead);
  assert.match(patch.diff,/\+来自另一个分支/);
  await p.change('未提交的改动\n');
  await assert.rejects(p.action('pull',fetched),error(409));
  const dirty=await p.status();
  assert.equal(dirty.canPull,false);
  await assert.rejects(p.action('pull',dirty),error(409));
  await p.change('初始\n');
  const rename=fs.renameSync;
  const lock=t.mock.method(fs,'renameSync',(source,dest)=>{
    if(dest===path.join(p.dir,script))throw Object.assign(new Error('测试文件占用'),{code:'EBUSY'});
    return rename(source,dest);
  });
  try{await assert.rejects(p.action('pull',fetched),error(409))}finally{lock.mock.restore()}
  assert.equal((await p.status()).head,s.head);
  assert.equal(await p.read(),'初始\n');
  const fresh=await p.action('pull',fetched);
  assert.equal(fresh.head,next.head);
  assert.equal(fresh.sourceHash,P.snapshot(p.dir));
  assert.ok(fresh.undoId);
  assert.equal(await p.read(),'来自另一个分支\n');
  const local=await p.git('status');
  assert.equal(local.backup,s.head);
  assert.equal(local.ahead,1);
  assert.equal(fresh.behind,0);
  assert.equal(fresh.canPush,false);
  assert.equal(fresh.canPull,false);
  t.diagnostic('原始提交 '+s.head.slice(0,12)+'，独立仓库快进至 '+next.head.slice(0,12)+'，原备份未被修改');
});

gitTest('分叉不覆盖，接收分支可人工解决冲突，合并提交可正常推送',async t=>{
  const p=fixture(),s=await p.init();
  const local=await p.commit('本地版本\n');
  const before=await p.status();
  assert.equal(before.canPush,true);
  const peer=offlineCommit(p,s.head,'独立仓库版本\n');
  await assert.rejects(p.action('push',before),error(409));
  const fetched=await p.action('fetch',await p.status());
  assert.equal(fetched.diverged,true);
  assert.equal(fetched.ahead,1);
  assert.equal(fetched.behind,1);
  assert.equal(fetched.canBranch,true);
  assert.equal(fetched.canPush,false);
  assert.equal(fetched.canPull,false);
  await assert.rejects(p.action('push',fetched),error(409));
  await assert.rejects(p.action('pull',fetched),error(409));
  const branch=await p.action('branch',fetched);
  assert.equal(branch.head,local.head);
  assert.equal(branch.remoteHead,peer);
  assert.equal(branch.mergeBranch,'incoming/'+peer.slice(0,12));
  assert.equal(branch.canBranch,false);
  assert.equal(await p.read(),'本地版本\n');
  const conflict=await p.git('merge',{name:branch.mergeBranch});
  assert.equal(conflict.merging,true);
  assert.equal(conflict.conflicts.length,1);
  assert.equal((await p.status()).canPush,false);
  await p.git('resolve',{path:script,side:'theirs'});
  const merged=await p.git('commit',{message:'人工确认两端合并'});
  assert.equal(await p.read(),'独立仓库版本\n');
  const ready=await p.status();
  assert.equal(ready.canPush,true);
  const pushed=await p.action('push',ready);
  assert.equal(pushed.head,merged.head);
  assert.equal(pushed.remoteHead,merged.head);
  assert.equal(pushed.trackingHead,merged.head);
  const parents=(await p.git('log')).commits[0].parents;
  assert.deepEqual(parents,[local.head,peer]);
  t.diagnostic('接收分支 '+branch.mergeBranch+'，合并后两端一致 '+merged.head.slice(0,12));
});

gitTest('仅接收已复核的组件版本，拒绝外部地址、并行锁、跨工程和已更改的裸仓配置',async()=>{
  const p=fixture(),second=fixture();
  await p.change('同名工程 A\n');
  await p.git('init',{});
  await second.change('同名工程 B\n');
  await second.git('init',{});
  const s=await p.status(), args=snapshot(s);
  await assert.rejects(second.git('bare/init',args),error(409));
  await assert.rejects(p.git('bare/init',{}),error(428));
  await assert.rejects(p.git('bare/init',args,true),error(409));
  await assert.rejects(p.git('bare?url=custom'),error(400));
  for(const extra of [{url:'custom'},{path:'outside'},{command:'other'},{credentials:'unsupported'},{projectId:second.id}]){
    await assert.rejects(p.git('bare/init',{...args,...extra}),error(400));
    await assert.rejects(p.git('push',extra),error(400));
  }
  assert.equal((await p.status()).initialized,false);
  await assert.rejects(p.git('bare/init',{...args,branch:'other'}),error(409));
  await assert.rejects(p.git('bare/init',{...args,remoteHead:'changed'}),error(409));
  await assert.rejects(p.git('bare/init',{...args,trackingHead:'changed'}),error(409));
  const lock=path.join(tmp,'workfiles',p.id,'git-operation.lock');
  fs.writeFileSync(lock,'另一个客户端',{flag:'wx'});
  try{
    await assert.rejects(p.action('init',s),error(409));
    assert.equal(fs.readFileSync(lock,'utf8'),'另一个客户端');
    assert.equal((await second.status()).initialized,false);
  }finally{fs.unlinkSync(lock)}
  assert.throws(()=>gitLock(p.id,()=>gitLock(p.id,()=>{})),error(409));
  const enabled=await p.action('init',s);
  assert.equal(enabled.initialized,true);
  assert.equal((await second.status()).initialized,false);
  const bare=path.join(tmp,'workfiles',p.id,'git-bare');
  const original=fs.readFileSync(path.join(bare,'config'));
  fs.appendFileSync(path.join(bare,'config'),'\n[core]\n\tfilemode = false\n');
  await assert.rejects(p.action('push',enabled),error(409));
  fs.writeFileSync(path.join(bare,'config'),original);
  fs.mkdirSync(path.join(bare,'hooks'));
  await assert.rejects(p.action('push',enabled),error(409));
  assert.equal((await p.git('status')).head,s.head);
  assert.equal(await p.read(),'同名工程 A\n');
});

gitTest('不导入链接，不为未验证的提交创建引用，原文件与历史可用',async()=>{
  const p=fixture(),s=await p.init();
  const peer=offlineCommit(p,s.head,'unavailable','120000');
  const changed=await p.status();
  assert.equal(changed.remoteHead,peer);
  await assert.rejects(p.action('fetch',changed),error(409));
  const state=await p.status();
  assert.equal(state.needsFetch,true);
  assert.equal(state.trackingHead,s.head);
  assert.equal(state.canPull,false);
  await assert.rejects(p.git('restore',{commit:peer}),error(404));
  await assert.rejects(p.git('file?path='+encodeURIComponent(script)+'&ref='+peer),error(404));
  assert.equal(await p.read(),'初始\n');
  assert.equal((await p.git('log')).commits.length,1);
});

gitTest('HTTP 导出可移植 Git bundle，可独立恢复多个已提交分支且不包含工作区草稿',async t=>{
  const {once}=require('node:events');
  const {createStudio}=require('../server/index.cjs');
  const server=createStudio({demo:false,agentOptions:{runtime:{status:()=>({}),release(){},stop(){},async inspect(){}}}});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    const post=async (url,data)=>{
      const r=await fetch(origin+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      const json=await r.json();
      assert.equal(r.ok,true,json.error);
      return json;
    };
    const {project}=await post('/api/projects',{name:'历史导出验证',kind:'starter',build:false});
    const route='/api/projects/'+project.id+'/workfiles/';
    const initial=await post(route+'git/init',{});
    const original=await post(route+'write',{path:script,content:'提交内容\n',etag:null});
    await post(route+'git/branch',{name:'feature/演示'});
    const feature=await post(route+'git/commit',{message:'本机分支提交'});
    await post(route+'write',{path:script,content:'临时草稿\n',etag:original.etag});
    const snapshot=P.snapshot(P.dirOf(project.id));
    const response=await fetch(origin+route+'git/bundle');
    assert.equal(response.status,200);
    assert.equal(response.headers.get('content-type'),'application/octet-stream');
    assert.ok(response.headers.get('content-disposition').includes('playcraft-'+project.id+'-'+feature.head.slice(0,12)+'.bundle'));
    const bundle=Buffer.from(await response.arrayBuffer());
    const file=path.join(tmp,'export.bundle');
    fs.writeFileSync(file,bundle,{flag:'wx'});
    const restored=fixture(), git=open(restored.id);
    git.initialize();
    git.run(['bundle','verify',file]);
    const header=git.run(['bundle','list-heads',file]).text();
    assert.ok(header.includes(feature.head+' HEAD'));
    assert.ok(header.includes(feature.head+' refs/heads/feature/演示'));
    assert.ok(header.includes(initial.head+' refs/heads/main'));
    assert.doesNotMatch(header,/refs\/remotes/);
    git.run(['bundle','unbundle',file]);
    assert.equal(git.run(['cat-file','blob',feature.head+':'+script]).text(),'提交内容\n');
    assert.equal(git.run(['cat-file','-t',initial.head]).text().trim(),'commit');
    assert.equal(P.snapshot(P.dirOf(project.id)),snapshot);
    const invalid=await fetch(origin+route+'git/bundle?path=other');
    assert.equal(invalid.status,400);
    t.diagnostic('bundle 共 '+bundle.length+' 字节，SHA-256 '+P.sha(bundle)+'，独立版本库验证并解包两个分支成功');
  }finally{
    const closing=once(server,'close');
    server.stop();await closing;
  }
});
