'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {once}=require('node:events');

const root=path.resolve(__dirname,'../.local/workfiles');
fs.mkdirSync(root,{recursive:true});
const tmp=fs.mkdtempSync(path.join(root,'bundle-'));
process.env.PLAYCRAFT_HOME=tmp;
const P=require('../server/project.cjs');
const io=require('../server/workfiles-io.cjs');
const {handle}=require('../server/workfiles.cjs');
const service=require('../server/git-local-bundle.cjs');
const {open}=require('../server/git-local-repo.cjs');
const {createStudio}=require('../server/index.cjs');
assert.equal(P.home,tmp);
P.initialize();

function local(kind='jelly'){
  const project=P.makeProject('本机临时工程 '+P.shortId(),kind);
  const id=project.id,dir=P.dirOf(id);
  const call=(route,body)=>handle({
    project,dir,req:{method:body?'POST':'GET'},url:new URL('http://localhost/'+route),op:route,
    body:async()=>body,busy:()=>false,json:value=>value,download:(name,bytes)=>bytes,
  });
  const write=async (path,content)=>call('write',{path,content,etag:io.location(id,path,{kind:'file'}).stat?io.getBytes(id,path).entry.etag:null});
  const git=(op,body)=>call('git/'+op,body);
  return {id,dir,project,git,write};
}
const example=local();
const hasGit=open(example.id).available;
const check=(name,fn)=>test(name,{skip:!hasGit&&'需要本机 Git'},fn);
const status=code=>e=>e instanceof P.AppError&&e.status===code;
const select=(info,branch=info.defaultBranch)=>({token:info.token,branch,head:info.branches.find(row=>row.name===branch).head});
test.after(()=>{
  assert.equal(path.dirname(tmp),root);
  assert.match(path.basename(tmp),/^bundle-[a-zA-Z0-9_-]{6}$/);
  assert.equal(fs.lstatSync(tmp).isSymbolicLink(),false);
  fs.rmSync(tmp,{recursive:true,maxRetries:3});
});

check('真实 Jelly 备份解析，多分支与单次票据，选择非 HEAD 分支原样恢复',async t=>{
  const start=await example.git('init',{});
  const main=P.snapshot(example.dir);
  await example.git('branch',{name:'feature/预览'});
  await example.write('assets/sync-note.txt','临时工程提交\n');
  const feature=await example.git('commit',{message:'修改预览'});
  const bytes=await example.git('bundle');
  const original=P.snapshot(example.dir);
  const info=service.inspect(example.id,bytes);
  assert.equal(info.head,feature.head);
  assert.equal(info.defaultBranch,'feature/预览');
  assert.equal(info.branches.length,2);
  assert.equal(info.commits,2);
  assert.equal(info.hash,P.sha(bytes));
  const chosen=select(info,'main');
  assert.equal(chosen.head,start.head);
  assert.throws(()=>service.restore(example.id,{...chosen,branch:'feature/预览'},()=>{}),status(409));
  const newId=P.shortId();
  const result=service.restore(example.id,chosen,({entries,attach})=>{
    fs.mkdirSync(P.dirOf(newId));
    for(const [name,data] of entries)io.saveBytes(newId,name,data,null);
    const receipt=attach(newId);
    assert.throws(()=>attach(newId),status(409));
    return receipt;
  });
  assert.equal(result.head,start.head);
  assert.equal(result.branches,2);
  assert.equal(result.commits,2);
  assert.equal(P.snapshot(P.dirOf(newId)),main);
  assert.equal(P.snapshot(example.dir),original);
  assert.equal((await example.git('status')).head,feature.head);
  assert.throws(()=>service.restore(example.id,chosen,()=>{}),status(410));
  assert.deepEqual(fs.readdirSync(P.cache),[]);
  t.diagnostic('恢复 main '+start.head.slice(0,12)+'，保留 feature/预览 '+feature.head.slice(0,12)+'，源工程摘要不变');
});

check('仅完整 v2 历史可审阅，拒绝无关引用、缺损包和越限声明，不留项目数据',async()=>{
  const p=local('starter');
  await p.git('init',{});
  const bytes=await p.git('bundle'),marker=bytes.indexOf('\n\n')+2;
  const header=bytes.subarray(0,marker-2).toString('utf8');
  const line=header.split('\n').find(item=>item.includes(' heads/')||item.includes(' refs/heads/'));
  const modified=value=>Buffer.concat([Buffer.from(value+'\n\n'),bytes.subarray(marker)]);
  const original=P.snapshot(p.dir),projects=fs.readdirSync(P.base);
  assert.throws(()=>service.inspect(p.id,modified(header.replace('v2','v3'))),status(415));
  assert.throws(()=>service.inspect(p.id,modified(header.replace('refs/heads/main','refs/tags/old'))),status(415));
  assert.throws(()=>service.inspect(p.id,modified(header+'\n'+line)),status(409));
  assert.throws(()=>service.inspect(p.id,modified(header.replace('heads/main','heads/../other'))),status(400));
  assert.throws(()=>service.inspect(p.id,modified(header+'\n'+Array.from({length:64},(_,i)=>line+i).join('\n'))),status(413));
  assert.throws(()=>service.inspect(p.id,bytes.subarray(0,bytes.length-24)),status(400));
  const damaged=Buffer.from(bytes);damaged[damaged.length-1]^=1;
  assert.throws(()=>service.inspect(p.id,damaged),status(400));
  const excessive=Buffer.from(bytes);excessive.writeUInt32BE(32769,marker+8);
  assert.throws(()=>service.inspect(p.id,excessive),status(413));
  const oversize={req:{method:'POST',headers:{'content-type':'application/octet-stream','content-length':'134217729'}},
    project:p.project,url:new URL('http://localhost/'),op:'bundle/inspect'};
  await assert.rejects(require('../server/importer.cjs').handle(oversize),status(413));
  assert.deepEqual(fs.readdirSync(P.base),projects);
  assert.equal(P.snapshot(p.dir),original);
  assert.deepEqual(fs.readdirSync(P.cache),[]);
});

check('校验每个历史树和未选中的分支，修改过的受保护模板或构建配置不会进入恢复流程',async()=>{
  const p=local();
  await p.git('init',{});
  const original=P.snapshot(p.dir);
  await p.git('branch',{name:'历史变更'});
  const file='builds.config.js',text=io.readProjectFile(p.id,file).content;
  await p.write(file,text+'\n// 临时构建配置\n');
  await p.git('commit',{message:'构建配置改动'});
  await p.write(file,text);
  await p.git('commit',{message:'恢复模板'});
  await p.git('switch',{name:'main'});
  assert.equal(P.snapshot(p.dir),original);
  const bytes=await p.git('bundle');
  assert.throws(()=>service.inspect(p.id,bytes),status(415));
  assert.equal(P.snapshot(p.dir),original);
  const second=local('starter');
  await second.git('init',{});
  const config=JSON.parse(io.readProjectFile(second.id,'package.json').content);
  config.scripts.build='changed-for-offline-test';
  await second.write('package.json',JSON.stringify(config));
  await second.git('commit',{message:'临时配置'});
  const bundle=await second.git('bundle');
  assert.throws(()=>service.inspect(second.id,bundle),status(415));
  const third=local('starter');
  await third.git('init',{});
  await third.write('src/theme/default/index.ts','// 临时主题入口\n');
  await third.git('commit',{message:'替换模板索引'});
  const other=await third.git('bundle');
  assert.throws(()=>service.inspect(third.id,other),status(415));
  assert.deepEqual(fs.readdirSync(P.cache),[]);
});

check('票据隔离、取消、过期和失败回滚，不覆盖同名工程或写入已存在的版本库',async t=>{
  const p=local('moon'),other=local();
  await p.git('init',{});
  const bytes=await p.git('bundle');
  const review=service.inspect(p.id,bytes);
  const chosen=select(review);
  const never=()=>assert.fail('不应访问恢复回调');
  assert.equal(service.discard(other.id,review.token),false);
  assert.throws(()=>service.restore(other.id,chosen,never),status(410));
  assert.throws(()=>service.restore(p.id,chosen,({attach})=>attach(p.id)),status(409));
  assert.equal(service.discard(p.id,review.token),true);
  assert.equal(service.discard(p.id,review.token),false);
  assert.throws(()=>service.restore(p.id,chosen,never),status(410));
  const expiring=service.inspect(p.id,bytes);
  const clock=t.mock.method(Date,'now',()=>expiring.expiresAt+1);
  try{assert.throws(()=>service.restore(p.id,select(expiring),never),status(410))}finally{clock.mock.restore()}
  const fresh=service.inspect(p.id,bytes);
  const projects=[p.project,other.project],source=P.snapshot(p.dir);
  const ctx={project:p.project,data:{projects},op:'bundle/restore',req:{method:'POST'},
    url:new URL('http://localhost/'),json:value=>value,
    body:async()=>({...select(fresh),name:'回滚测试',confirmed:true}),
    queue:{save:()=>{throw new Error('模拟工作台保存失败')}},
  };
  const dirs=fs.readdirSync(P.base),history=fs.readdirSync(path.join(tmp,'workfiles'));
  await assert.rejects(require('../server/importer.cjs').handle(ctx),status(500));
  assert.deepEqual(fs.readdirSync(P.base),dirs);
  assert.deepEqual(fs.readdirSync(path.join(tmp,'workfiles')),history);
  assert.deepEqual(projects,[p.project,other.project]);
  assert.equal(P.snapshot(p.dir),source);
  assert.equal(service.discard(p.id,fresh.token),true);
});

check('HTTP 下载、审阅、确认后创建独立新工程，重启后分支、历史、二进制与工作树仍一致',async t=>{
  let server,base;
  const runtime={status:()=>({}),async inspect(){},release(){},stop(){}};
  const start=async()=>{
    server=createStudio({demo:false,agentOptions:{runtime}});
    server.listen(0,'127.0.0.1');await once(server,'listening');
    base='http://127.0.0.1:'+server.address().port;
  };
  const stop=async()=>{
    const done=once(server,'close');server.stop();await done;
  };
  async function api(route,body,expected=200){
    const binary=Buffer.isBuffer(body);
    const result=await fetch(base+route,body===undefined?{}:{
      method:'POST',headers:{'content-type':binary?'application/octet-stream':'application/json'},
      body:binary?body:JSON.stringify(body),
    });
    const data=await result.json();
    assert.equal(result.status,expected,route+' '+(data.error||''));
    return data;
  }
  await start();
  try{
    const p=(await api('/api/projects',{name:'原始本地工程',kind:'jelly',build:false},201)).project;
    const prefix='/api/projects/'+p.id,editor=prefix+'/workfiles/',route=prefix+'/importer/bundle/';
    const initial=await api(editor+'git/init',{});
    const file='assets/resources/本机素材.png';
    const data=Buffer.from([137,80,78,71,0,3,5,7,255]);
    await api(editor+'git/branch',{name:'feature/demo'});
    await api(editor+'upload',{path:file,base64:data.toString('base64'),etag:null});
    await api(editor+'write',{path:'src/源文件.txt',content:'已提交\n',etag:null});
    const commit=await api(editor+'git/commit',{message:'资源和文字'});
    const hash=P.snapshot(P.dirOf(p.id));
    await api(editor+'write',{path:'assets/草稿.txt',content:'尚未提交',etag:null});
    const original=P.snapshot(P.dirOf(p.id));
    const response=await fetch(base+editor+'git/bundle');
    assert.equal(response.status,200);
    const bytes=Buffer.from(await response.arrayBuffer());
    const inspected=await api(route+'inspect',bytes);
    const args={...select(inspected),name:'全新恢复工程',confirmed:true};
    await api(route+'restore',{...args,confirmed:false},400);
    await api(route+'restore',{...args,name:p.name},409);
    await api(route+'restore',{...args,projectId:p.id},400);
    const result=await api(route+'restore',args,201);
    const target=result.project;
    assert.notEqual(target.id,p.id);
    assert.equal(target.sourceHash,hash);
    assert.equal(target.previewId,null);
    assert.equal(result.branches,2);
    assert.equal(result.commits,2);
    assert.equal(target.kind,'jelly');
    await api(route+'restore',args,409);
    await api(route+'restore',{...args,name:'另一个工程'},410);
    await stop();await start();
    const restored='/api/projects/'+target.id+'/workfiles/';
    const state=await api(restored+'git/status');
    assert.equal(state.head,commit.head);
    assert.equal(state.branch,'feature/demo');
    assert.deepEqual(state.files,[]);
    assert.equal(state.backup,null);
    assert.equal((await api(restored+'git/bare')).initialized,false);
    assert.equal((await api('/api/state')).jobs.length,0);
    assert.equal((await api(restored+'git/log')).commits[1].id,initial.head);
    assert.equal((await api(restored+'file?path='+encodeURIComponent(file))).etag,P.sha(data));
    assert.equal(P.snapshot(P.dirOf(target.id)),hash);
    await api(restored+'file?path='+encodeURIComponent('assets/草稿.txt'),undefined,404);
    await api(restored+'git/switch',{name:'main'});
    assert.equal(P.snapshot(P.dirOf(target.id)),p.sourceHash);
    assert.equal(P.snapshot(P.dirOf(p.id)),original);
    assert.equal((await api(editor+'git/status')).head,commit.head);
    t.diagnostic('HTTP 备份 '+bytes.length+' 字节，选定提交 '+commit.head.slice(0,12)+'，恢复摘要 '+hash.slice(0,12)+'，重启和切分支成功');
  }finally{if(server?.listening)await stop()}
});
