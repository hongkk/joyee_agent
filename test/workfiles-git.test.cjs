'use strict';
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const assert=require('node:assert/strict');

const tmp=path.resolve(__dirname,'../.local/workfiles');
fs.mkdirSync(tmp,{recursive:true});
const fresh=fs.mkdtempSync(path.join(tmp,'test-'));
process.env.PLAYCRAFT_HOME=fresh;
const P=require('../server/project.cjs');
const wf=require('../server/workfiles.cjs');
const io=require('../server/workfiles-io.cjs');
assert.equal(P.home,fresh);
P.initialize();

function fixture() {
  const id=P.shortId(),dir=P.dirOf(id);
  fs.mkdirSync(dir);
  function call(method,op,input,options={}){
    const url=new URL('http://localhost/api/projects/'+id+'/workfiles/'+op);
    const ctx={
      req:{method,headers:options.headers||{}},res:{setHeader(){}},op:op.split('?')[0],
      url,project:{id,remix:options.remix},dir,busy:()=>!!options.busy,
      json:x=>x,body:async limit=>{assert.ok(Buffer.byteLength(JSON.stringify(input))<=limit);return input},
      send:(mime,bytes,status=200,headers={})=>({mime,bytes,status,headers}),
    };
    return wf.handle(ctx);
  }
  return {id,dir,
    post:(op,input={},options)=>call('POST',op,input,options),
    get:(op,options)=>call('GET',op,null,options),
    write:(path,content,etag=null)=>call('POST','write',{path,content,etag}),
    upload:(path,bytes,etag=null)=>call('POST','upload',{path,base64:Buffer.from(bytes).toString('base64'),etag}),
    read:file=>wf.readProjectFile(id,file).content,
  };
}
const error=status=>e=>e instanceof P.AppError && e.status===status;

test.after(()=>{
  assert.equal(path.dirname(fresh),tmp);
  assert.match(path.basename(fresh),/^test-[A-Za-z0-9_-]{6}$/);
  assert.equal(fs.lstatSync(fresh).isSymbolicLink(),false);
  fs.rmSync(fresh,{recursive:true,maxRetries:3});
});

const {open}=require('../server/git-local-repo.cjs');
const gitPresent=open(fixture().id).available;
function gitTest(name,fn){test(name,{skip:!gitPresent&&'未安装本机 Git'},fn)}
async function occupied(t,destination,run){
  const rename=fs.renameSync;
  const mock=t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===destination)throw Object.assign(new Error('occupied test file'),{code:'EPERM'});
    return rename(from,to);
  });
  try{await assert.rejects(run(),error(409))}finally{mock.mock.restore()}
}

test('Git 不可用时清晰降级，普通文件操作保持可用',async()=>{
  const {id,get,post,write,read}=fixture(),prior=process.env.PLAYCRAFT_GIT_BIN;
  process.env.PLAYCRAFT_GIT_BIN=path.join(fresh,'unavailable.exe');
  try{
    const status=await get('git/status');
    assert.equal(status.available,false);
    assert.equal(status.initialized,false);
    assert.ok(status.error);
    await assert.rejects(post('git/init'),error(503));
    await write('src/ok.txt','usable');
    assert.equal(read('src/ok.txt'),'usable');
    assert.equal(fs.existsSync(path.join(P.dirOf(id),'.git')),false);
  }finally{
    if(prior===undefined)delete process.env.PLAYCRAFT_GIT_BIN;
    else process.env.PLAYCRAFT_GIT_BIN=prior;
  }
});

gitTest('真实 Git 初始化、暂存/撤销、文件和历史差异、部分提交与全量提交',async()=>{
  const {id,dir,get,post,write,read}=fixture();
  const a='assets/scripts/测试 game.ts',b='src/Text.txt',c='src/[A+B].new';
  let first=await write(a,'first\n');
  await write(b,'base\n');
  assert.equal((await get('git/status')).initialized,false);
  await assert.rejects(post('git/init',{}, {busy:true}),error(409));
  const init=await post('git/init');
  assert.equal(init.initialized,true);
  assert.equal(init.branch,'main');
  assert.equal(init.head.length,40);assert.equal(init.staged.length+init.changes.length,0);
  assert.equal(fs.existsSync(path.join(dir,'.git')),false);
  await assert.rejects(post('git/init'),error(409));
  const second=await write(a,'second\n',first.etag);
  const added=await write(c,'untracked\n');
  const dirty=await get('git/status');
  assert.equal(dirty.changes.find(e=>e.path===a).status,'M');
  assert.equal(dirty.changes.find(e=>e.path===c).status,'?');
  const fileQuery='?path='+encodeURIComponent(a);
  assert.equal((await get('git/file'+fileQuery+'&ref=head')).content,'first\n');
  assert.equal((await get('git/file?path='+encodeURIComponent(c)+'&ref=index')).missing,true);
  assert.match((await get('git/diff'+fileQuery)).diff,/\+second/);
  const working=await get('git/diff'+fileQuery+'&contents=1');
  assert.equal(working.original.content,'first\n');
  assert.equal(working.modified.content,'second\n');
  const untracked=await get('git/diff?path='+encodeURIComponent(c)+'&contents=1');
  assert.equal(untracked.original.missing,true);
  assert.equal(untracked.modified.content,'untracked\n');
  assert.match((await get('git/diff?path='+encodeURIComponent(c))).diff,/\+untracked/);
  const staged=await post('git/stage',{paths:[a]});
  assert.equal(staged.staged.length,1);
  const stagedDelta=await get('git/diff'+fileQuery+'&staged=1&contents=1');
  assert.match(stagedDelta.diff,/\+second/);
  assert.equal(stagedDelta.original.content,'first\n');
  assert.equal(stagedDelta.modified.content,'second\n');
  assert.equal((await get('git/file'+fileQuery+'&ref=index')).content,'second\n');
  const unstaged=await post('git/unstage',{paths:[a]});
  assert.equal(unstaged.staged.length,0);
  await assert.rejects(post('git/commit',{message:'empty',stagedOnly:true}),error(409));
  await post('git/stage',{paths:[a]});
  await write(a,'third\n',second.etag);
  const review=await get('git/diff?base=HEAD');
  assert.match(review.diff,/-first/);
  assert.match(review.diff,/\+third/);
  assert.match(review.diff,/\+untracked/);
  assert.equal(review.base,'HEAD');
  await assert.rejects(get('git/diff?base=unavailable'),error(404));
  await assert.rejects(get('git/diff?base=HEAD&staged=1'),error(400));
  const commit=await post('git/commit',{message:'已暂存内容\n\n详情',stagedOnly:false});
  assert.equal(commit.staged.length,0);
  assert.equal(commit.changes.length,2);
  assert.equal((await get('git/file'+fileQuery+'&ref=head')).content,'second\n');
  assert.equal(read(a),'third\n');
  const log=await get('git/log?branch=main&limit=1');
  assert.equal(log.commits.length,1);
  assert.equal(log.commits[0].id,commit.head);
  assert.equal(log.commits[0].message,'已暂存内容\n\n详情');
  assert.equal(log.truncated,true);
  assert.deepEqual(log.commits[0].parents,[init.head]);
  assert.equal((await get('git/log?offset=1')).commits[0].id,init.head);
  assert.match((await get('git/diff?commit='+commit.head)).diff,/\+second/);
  assert.equal((await get('git/file'+fileQuery+'&ref='+init.head)).content,'first\n');
  const undo=await post('git/discard',{paths:[a,c]});
  assert.equal(undo.changes.length,0);
  assert.equal(read(a),'second\n');
  await assert.rejects(get('file?path='+encodeURIComponent(c)),error(404));
  wf.restore(id,undo.undoId);
  assert.equal(read(a),'third\n');
  assert.equal(read(c),'untracked\n');
  const all=await post('git/commit',{message:'全部提交',stagedOnly:false});
  assert.equal(all.changes.length,0);
  assert.equal((await get('git/file?path='+encodeURIComponent(c)+'&ref=head')).etag,added.etag);
  const restored=await post('git/restore',{commit:init.head});
  assert.equal(restored.changes.length,2);
  assert.equal(read(a),'first\n');
  assert.equal(restored.changes.find(e=>e.path===c).status,'D');
  await post('git/discard',{paths:[a,c]});
  assert.equal(read(c),'untracked\n');
  const backup=await post('git/push');
  assert.equal(backup.head,backup.backup);
  assert.equal(backup.remote,'本地备份');
  assert.equal(backup.ahead+backup.behind,0);
  const pull=await post('git/pull');
  assert.equal(pull.head,backup.head);
  assert.equal(pull.canPull,false);
});

gitTest('真实分支切换、冲突三方读取、选择本地或合入、合并中止和二进制解决',async t=>{
  const {id,dir,get,post,write,upload,read}=fixture();
  const script='assets/scripts/main.ts',texture='assets/图片.png';
  const first=await write(script,'base\n'),base=await upload(texture,[0,0,0]);
  await post('git/init');
  const feature=await post('git/branch',{name:'feature/演示'});
  assert.equal(feature.branch,'feature/演示');
  assert.deepEqual([...feature.branches].sort(),['feature/演示','main']);
  await write(script,'feature\n',first.etag);
  const featureImage=await upload(texture,[0,1,255],base.etag);
  await assert.rejects(post('git/switch',{name:'main'}),error(409));
  await assert.rejects(post('git/merge',{name:'main'}),error(409));
  const featureCommit=await post('git/commit',{message:'feature'});
  const branchDiff=await get('git/diff?base=main');
  assert.match(branchDiff.diff,/\+feature/);
  assert.equal(branchDiff.binary,true);
  assert.equal((await get('git/diff?base=HEAD')).diff,'');
  await occupied(t,path.join(dir,texture),()=>post('git/switch',{name:'main'}));
  const blocked=await get('git/status');
  assert.equal(blocked.branch,'feature/演示');
  assert.equal(blocked.head,featureCommit.head);
  assert.equal(blocked.files.length,0);
  assert.equal(read(script),'feature\n');
  assert.equal(io.getBytes(id,texture).entry.etag,featureImage.etag);
  const main=await post('git/switch',{name:'main'});
  assert.equal(main.branch,'main');
  assert.equal(read(script),'base\n');
  assert.equal(io.getBytes(id,texture).entry.etag,base.etag);
  await write(script,'main\n',first.etag);
  const mainImage=await upload(texture,[0,2,3],base.etag);
  const mainCommit=await post('git/commit',{message:'main'});
  const graph=await get('git/graph?all=1');
  assert.ok(graph.commits.some(c=>c.sha===featureCommit.head));
  assert.ok(graph.commits.some(c=>c.sha===mainCommit.head));
  assert.equal((await get('git/graph')).commits[0].sha,mainCommit.head);
  await occupied(t,path.join(dir,script),()=>post('git/merge',{name:'feature/演示'}));
  const stillMain=await get('git/status');
  assert.equal(stillMain.head,mainCommit.head);
  assert.equal(stillMain.merging,false);
  assert.equal(stillMain.files.length,0);
  const merged=await post('git/merge',{name:'feature/演示'});
  assert.equal(merged.merging,true);
  assert.equal(merged.conflicts.length,2);
  const file='git/file?path='+encodeURIComponent(script)+'&ref=';
  assert.equal((await get(file+'base')).content,'base\n');
  assert.equal((await get(file+'ours')).content,'main\n');
  assert.equal((await get(file+'theirs')).content,'feature\n');
  assert.match(read(script),/^<<<<<<< /);
  const binary=await get('git/file?path='+encodeURIComponent(texture)+'&ref=theirs');
  assert.equal(binary.etag,featureImage.etag);
  assert.equal(binary.content,null);
  assert.equal(binary.binary,true);
  await assert.rejects(post('git/commit',{message:'unresolved'}),error(409));
  const aborted=await post('git/merge-abort');
  assert.equal(aborted.merging,false);assert.equal(aborted.conflicts.length,0);
  assert.equal(io.getBytes(id,texture).entry.etag,mainImage.etag);
  assert.equal(read(script),'main\n');
  await post('git/merge',{name:'feature/演示'});
  const partial=await post('git/resolve',{path:texture,side:'theirs'});
  assert.equal(io.getBytes(id,texture).entry.etag,featureImage.etag);
  assert.equal(partial.conflicts.length,1);
  const resolved=await post('git/resolve',{path:script,side:'ours'});
  assert.equal(resolved.merging,true);
  assert.equal(resolved.conflicts.length,0);
  assert.equal(read(script),'main\n');
  assert.equal(resolved.staged.length,1);
  const committed=await post('git/commit',{message:'Merge feature',stagedOnly:true});
  assert.equal(committed.merging,false);
  assert.equal(committed.changes.length+committed.staged.length,0);
  assert.deepEqual((await get('git/log?limit=1')).commits[0].parents,[mainCommit.head,featureCommit.head]);
  assert.equal((await get('git/log?branch='+encodeURIComponent('feature/演示'))).commits[0].id,featureCommit.head);
});

gitTest('删除/编辑冲突接受删除，选择性历史还原与快进到本地备份',async t=>{
  const {id,dir,get,post,write,read}=fixture();
  const file='src/main.txt',other='src/second.txt';
  const start=await write(file,'base');
  await post('git/init');
  await post('git/branch',{name:'delete-file'});
  await post('delete',{path:file,etag:start.etag});
  await post('git/commit',{message:'delete'});
  await post('git/switch',{name:'main'});
  await write(file,'edit',start.etag);
  const edited=await post('git/commit',{message:'edit'});
  const merge=await post('git/merge',{name:'delete-file'});
  assert.equal(merge.conflicts.length,1);
  assert.equal((await get('git/file?path='+file+'&ref=theirs')).missing,true);
  const resolved=await post('git/resolve',{path:file,side:'theirs'});
  assert.equal(resolved.staged[0].status,'D');
  assert.equal(fs.existsSync(path.join(dir,file)),false);
  await post('git/commit',{message:'keep deletion'});
  await write(other,'second');
  const current=await post('git/commit',{message:'second'});
  const restore=await post('git/restore',{commit:edited.head,paths:[file]});
  assert.equal(read(file),'edit');assert.equal(read(other),'second');
  assert.equal(restore.changes.length,1);
  await post('git/discard',{paths:[file]});
  await post('git/branch',{name:'ahead'});
  await write(file,'future');
  const ahead=await post('git/commit',{message:'future'});
  const switched=await post('git/switch',{name:'main'});
  assert.equal(switched.head,current.head);
  // Simulate a newer reference imported exclusively within this temporary project.
  open(id).run(['update-ref','refs/remotes/local/main',ahead.head]);
  const status=await get('git/status');
  assert.equal(status.canPull,true);
  assert.equal(status.behind,1);
  await assert.rejects(post('git/push'),error(409));
  await occupied(t,path.join(dir,file),()=>post('git/pull'));
  const blocked=await get('git/status');
  assert.equal(blocked.head,current.head);
  assert.equal(blocked.files.length,0);
  assert.equal(blocked.canPull,true);
  assert.equal(fs.existsSync(path.join(dir,file)),false);
  const pulled=await post('git/pull');
  assert.equal(pulled.head,ahead.head);
  assert.equal(read(file),'future');
  assert.equal(pulled.canPull,false);
});

gitTest('忽略工程自带 Git 设置，限制跨项目、路径和指令参数、隔离仓库配置',async()=>{
  const {id,dir,get,post,write}=fixture();
  const parent=path.join(dir,'.git');
  fs.mkdirSync(parent);
  const untrusted='[user]\n\tname = should-not-be-used\n';
  fs.writeFileSync(path.join(parent,'config'),untrusted);
  fs.mkdirSync(path.join(dir,'assets'));
  fs.writeFileSync(path.join(dir,'assets','.env'),'excluded');
  const script='assets/main.ts';
  const base=await write(script,'base');
  const init=await post('git/init');
  assert.equal(fs.readFileSync(path.join(parent,'config'),'utf8'),untrusted);
  assert.deepEqual(fs.readdirSync(parent),['config']);
  assert.equal((await get('git/log')).commits[0].author,'PlayCraft');
  assert.equal(fs.existsSync(path.join(open(id).tree,'assets/.env')),false);
  for(const name of ['-x','../bad','1.lock','bad\nname','con','branch;echo','HEAD']){
    await assert.rejects(post('git/branch',{name}),error(400));
  }
  await assert.rejects(get('git/file?path=assets/main.ts&ref=HEAD%3A..'),error(400));
  await assert.rejects(get('git/diff?path=../outside'),error(400));
  await assert.rejects(get('git/diff?commit=HEAD~1'),error(400));
  await assert.rejects(post('git/stage',{paths:['../']}),error(400));
  await assert.rejects(post('git/stage',{paths:[script]}),error(409));
  const other=fixture();
  await other.write(script,'other');
  const second=await other.post('git/init',{}, {remix:{branch:'remix/test-copy'}});
  assert.equal(second.branch,'remix/test-copy');
  assert.deepEqual(second.branches,['main','remix/test-copy']);
  assert.notEqual(second.head,init.head);
  await assert.rejects(get('git/file?path='+script+'&ref='+second.head),error(404));
  await write(script,'modified',base.etag);
  const isolated=open(id);
  const hooks=path.join(isolated.repo,'hooks');
  fs.mkdirSync(hooks,{recursive:true});
  fs.writeFileSync(path.join(hooks,'pre-commit'),'disabled hook marker',{mode:0o700});
  const committed=await post('git/commit',{message:'-m safe'});
  assert.notEqual(committed.head,init.head);
  fs.appendFileSync(path.join(isolated.repo,'config'),'\n[alias]\n  test = status\n');
  await assert.rejects(get('git/status'),error(409));
  assert.equal((await other.get('git/status')).head,second.head);
  assert.equal((await get('file?path='+script)).content,'modified');
});
