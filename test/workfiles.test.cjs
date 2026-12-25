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
      url,project:{id},dir,busy:()=>!!options.busy,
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

test('文本保存按原始字节计算版本并在路径检索中保持行、列和大小写', async()=>{
  const {id,get,post,write,read}=fixture();
  const file='src/示例/hello.ts';
  const folder=await post('mkdir',{path:'src/示例'});
  assert.equal(folder.type,'directory');
  const init=await write(file,'hello\r\n你好 Hello  hello!\r\n');
  const data=await get('file?path='+encodeURIComponent(file));
  assert.equal(data.content,'hello\r\n你好 Hello  hello!\r\n');
  assert.equal(data.etag,init.etag);
  assert.equal(data.revision,init.etag);
  assert.equal(init.etag,P.sha(Buffer.from(data.content)));
  const inventory=await get('tree');
  assert.deepEqual(inventory.files.map(e=>e.path),['src','src/示例',file]);
  assert.equal(inventory.sourceHash,P.snapshot(P.dirOf(id)));
  const q=await get('search?q=hello&limit=2');
  assert.equal(q.truncated,true);
  assert.deepEqual(q.matches.map(m=>[m.path,m.line,m.column]),[[file,1,1],[file,2,4]]);
  assert.equal((await get('search?q=hello&limit=2&cursor='+q.nextCursor)).matches[0].column,11);
  assert.equal((await get('search?q=hello&case=1')).matches.length,2);
  assert.equal((await get('search?mode=path&q=.ts')).matches[0].path,file);
  await assert.rejects(write(file,'overwrite'),error(409));
  await assert.rejects(post('write',{path:file,content:''}),error(428));
  const update=await write(file,'更新',init.etag);
  assert.notEqual(update.etag,init.etag);
  assert.ok(update.undoId);
  await assert.rejects(write(file,'旧数据',init.etag),error(409));
  await assert.rejects(post('write',{path:file,content:'新数据',etag:update.etag},{busy:true}),error(409));
  assert.equal(read(file),'更新');
  await assert.rejects(write('src/large.ts','a'.repeat(io.TEXT_LIMIT+1)),error(413));
  await assert.rejects(write('src/invalid.txt','\0'),error(400));
  await assert.rejects(write('src/invalid.txt','\ud800'),error(400));
  await assert.rejects(post('move',{path:'src/示例',to:'src/foo',etag:folder.etag}),error(409));
});

test('文件上传、二进制预览、单区间请求、危险内容作为纯文本返回和下载名',async()=>{
  const {id,get,post,write,upload}=fixture();
  const p='assets/声音 x.mp3',name=encodeURIComponent(p),data=Buffer.from([0,13,255,3,5,1]);
  const entry=await upload(p,data);
  const info=await get('file?path='+name);
  assert.equal(info.content,null);
  assert.equal(info.binary,true);
  await assert.rejects(write(p,'text',entry.etag),error(415));
  const request=headers=>get('raw?path='+name,{headers});
  const full=await request();
  assert.deepEqual(full.bytes,data);
  const history=await get('asset-history');
  assert.equal(history.items[0].path,p);
  assert.equal(history.items[0].etag,entry.etag);
  assert.equal(history.items[0].source,'声音 x.mp3');
  const another=io.saveBytes(id,'assets/other.mp3',data,null);
  const batch=wf.recordAssets(id,[entry,another].map(info=>({...info,source:'media/'+info.name,tool:'素材库导入',batchId:'media-1'})));
  assert.equal(batch.ok,true);
  const recorded=(await get('asset-history')).items.filter(row=>row.batchId==='media-1');
  assert.equal(recorded.length,2);
  assert.equal(recorded[1].source,'other.mp3');
  assert.equal(recorded[1].tool,'素材库导入');
  const image='assets/original/演示.png';
  await upload(image,data);
  for(const [tool,source,out,expected] of [
    ['batchAudio',p,'export.wav',p],['batchImage',image,'export.webp',image],
    ['batchAudio','C:\\private\\music.ogg','export-2.wav','music.ogg'],
    ['batchAudio','assets/missing.ogg','export-3.wav','missing.ogg'],
    ['batchImage','assets/../other/icon.png','export-2.webp','icon.png'],
    ['batchImage',p,'export-3.webp','声音 x.mp3'],['upload',image,'copy.png','演示.png'],
  ]){
    const path='assets/out/'+out;
    await post('upload',{path,source,tool,etag:null,base64:data.toString('base64')});
    const row=(await get('asset-history')).items.find(r=>r.path===path);
    assert.equal(row.source,expected);
    assert.equal(row.tool,tool);
  }
  assert.equal(wf.recordAssets(id,[]).ok,false);
  const other=fixture();
  assert.equal((await other.get('asset-history')).items.length,0);
  assert.equal(full.mime,'audio/mpeg');
  assert.equal(full.headers.ETag,'"'+entry.etag+'"');
  assert.equal((await request({'if-none-match':full.headers.ETag})).status,304);
  const partial=await request({range:'bytes=1-3'});
  assert.equal(partial.status,206);
  assert.equal(partial.headers['Content-Range'],'bytes 1-3/6');
  assert.deepEqual(partial.bytes,data.subarray(1,4));
  assert.deepEqual((await request({range:'bytes=-2'})).bytes,data.subarray(-2));
  assert.equal((await request({range:'bytes=3-2'})).status,416);
  assert.equal((await request({range:'bytes=10-'})).status,416);
  assert.match((await get('download?path='+name)).headers['Content-Disposition'],/filename\*=UTF-8''%E5%A3%B0%E9%9F%B3%20x\.mp3/);
  await write('src/test.html','<script>foo()</script>');
  const raw=await get('raw?path=src/test.html');
  assert.match(raw.mime,/^text\/plain/);
  assert.match(raw.headers['Content-Security-Policy'],/sandbox/);
  await assert.rejects(post('upload',{path:'assets/bad.png',base64:'a==d',etag:null}),error(400));
  await assert.rejects(upload('assets/app.EXE',data),error(415));
  await assert.rejects(upload('assets/huge.bin',Buffer.alloc(io.UPLOAD_LIMIT+1)),error(413));
});

test('移动与回收站携带 Cocos .meta，恢复不会覆盖同名内容',async()=>{
  const {get,post,write,read}=fixture();
  const file='assets/旧.txt',to='assets/新.txt';
  const original=await write(file,'第一版');
  await write(file+'.meta','元数据');
  const moved=await post('move',{path:file,to,etag:original.etag});
  assert.equal(read(to+'.meta'),'元数据');
  const gone=await post('delete',{path:to,etag:moved.etag});
  await assert.rejects(get('file?path='+to+'.meta'),error(404));
  const list=await get('trash');
  assert.equal(list.items[0].id,gone.id);
  const next=await write(to,'占位');
  await assert.rejects(post('recover',{id:gone.id}),error(409));
  const movedAgain=await post('move',{path:to,to:file,etag:next.etag});
  assert.equal(movedAgain.path,file);
  await post('recover',{id:gone.id});
  assert.equal(read(to),'第一版');
  assert.equal(read(to+'.meta'),'元数据');
  assert.equal(read(file),'占位');
  assert.equal((await get('trash')).items.length,0);
  const root=(await get('tree')).files.find(entry=>entry.path==='assets');
  await post('mkdir',{path:'assets/sub'});
  await assert.rejects(post('delete',{path:root.path,etag:root.etag}),error(409));
  const root2=(await get('tree')).files.find(entry=>entry.path==='assets');
  const folder=await post('delete',{path:'assets',etag:root2.etag});
  assert.equal((await get('tree')).files.length,0);
  await post('recover',{id:folder.id});
  assert.equal(read(to),'第一版');
  assert.ok((await get('tree')).files.find(entry=>entry.path==='assets/sub'));
});

test('Codex 前后检查点管理文本、二进制、空目录并支持单文件还原及撤销',async()=>{
  const {id,dir,get,post,write,upload,read}=fixture();
  const a='assets/scripts/game/Main.ts',b='assets/resources/word.json',texture='assets/t.png';
  assert.equal(wf.canReadProjectPath('README.md'),true);
  assert.equal(wf.canWriteProjectPath('README.md'),false);
  assert.equal(wf.canWriteProjectPath('src/theme/blue.css'),true);
  assert.equal(wf.canWriteProjectPath('assets/resources/game.js'),false);
  assert.throws(()=>wf.writeProjectFile(id,'tools/tool.js','',null),error(403));
  let previous=wf.writeProjectFile(id,a,'const GOAL = 10;\n',null);
  wf.writeProjectFile(id,b,'{}',null);
  const tex=await upload(texture,[0,255,42]);
  const first=wf.checkpoint(id,{sessionId:'s',turnId:'t',label:'初始',kind:'agent'});
  assert.equal(first.files,3);
  assert.equal(first.sourceHash,P.snapshot(dir));
  wf.writeProjectFile(id,a,'const GOAL = 35;\n',previous.etag);
  assert.throws(()=>wf.writeProjectFile(id,a,'stale',previous.etag),error(409));
  fs.unlinkSync(path.join(dir,b));
  await write('src/new.ts','export {};\n');
  await upload(texture,[0,1,2],tex.etag);
  const second=await post('checkpoint',{label:'改动后'});
  const changes=wf.diff(id,first.id,second.id);
  assert.equal(changes.changes.length,4);
  assert.equal(changes.changes.find(e=>e.path===b).status,'deleted');
  assert.ok(changes.changes.find(e=>e.path===texture).binary);
  const script=changes.changes.find(e=>e.path===a);
  assert.equal(script.status,'modified');
  assert.equal(script.added,1);assert.equal(script.removed,1);
  assert.match(script.diff,/\+const GOAL = 35;/);
  assert.deepEqual((await get('diff?fromId='+first.id)).changes,changes.changes);
  await assert.rejects(post('restore',{id:first.id}),error(428));
  await assert.rejects(post('restore',{id:first.id,expectedHash:first.sourceHash}),error(409));
  const selected=await post('restore',{id:first.id,paths:[a],expectedHash:second.sourceHash});
  assert.equal(read(a),'const GOAL = 10;\n');
  assert.equal(read('src/new.ts'),'export {};\n');
  const undo=wf.restore(id,selected.undoId,{expectedHash:selected.sourceHash});
  assert.equal(undo.sourceHash,second.sourceHash);
  const restore=wf.restore(id,first.id);
  assert.equal(restore.sourceHash,first.sourceHash);
  assert.equal(P.snapshot(dir),first.sourceHash);
  assert.equal(read(b),'{}');
  assert.deepEqual(io.getBytes(id,texture).data,Buffer.from([0,255,42]));
  assert.ok((await get('checkpoints')).items.some(e=>e.id===first.id&&e.sessionId==='s'&&e.turnId==='t'));
  const other=fixture();
  assert.throws(()=>wf.restore(other.id,first.id),error(404));
});

test('文件和目录互换、损坏的历史对象和隐藏文件不会导致部分覆盖',async()=>{
  const {id,dir,get,post,read,write}=fixture();
  const f=await write('src/path','旧文件');
  const first=wf.checkpoint(id);
  await post('delete',{path:f.path,etag:f.etag});
  await write('src/path/child.txt','子文件');
  const second=wf.checkpoint(id);
  const secret=path.join(dir,'src/path/.env.local');
  fs.writeFileSync(secret,'excluded');
  await assert.rejects(post('move',{path:'src/path',to:'src/new',etag:(await get('tree')).files.find(e=>e.path==='src/path').etag}),error(409));
  assert.throws(()=>wf.restore(id,first.id),error(409));
  assert.equal(read('src/path/child.txt'),'子文件');
  assert.equal(fs.readFileSync(secret,'utf8'),'excluded');
  fs.unlinkSync(secret);
  wf.restore(id,first.id);
  assert.equal(read('src/path'),'旧文件');
  wf.restore(id,second.id);
  assert.equal(read('src/path/child.txt'),'子文件');
  const objectPath=path.join(fresh,'workfiles',id,'objects',f.etag);
  fs.writeFileSync(objectPath,'tamper');
  assert.throws(()=>wf.restore(id,first.id),error(409));
  assert.equal(read('src/path/child.txt'),'子文件');
});

test('限制工作目录、链接、别名、系统配置，且不读取其他工程',async t=>{
  const {id,dir,write,get}=fixture();
  const invalid=['src/../README.md','src//a','/src/file','C:/foo','src/f:ads','src\\evil','src/NUL.md',
    'src/COM1','src/name.','src/.git/config','src/.gitattributes','assets/scripts/.env','assets/key.p12',
    'assets/.aws/config','src/trailing ','../source','tools/.ssh/key','src/.codex/x','workspace/studio.json',
    'src/node_modules/module','src/id_rsa','src/CONIN$','src/LPT¹.txt'];
  for(const rel of invalid){
    assert.equal(wf.canReadProjectPath(rel),false,rel);
    await assert.rejects(write(rel,'text'),error(400));
  }
  const other=fixture();
  await write('src/normal.txt','ok');
  const outside=await other.write('src/outside.txt','outside');
  assert.throws(()=>io.getBytes(other.id,'src/normal.txt'),error(404));
  if(process.platform==='win32')await assert.rejects(write('src/NORMAL.TXT','text'),error(409));
  const hard=path.join(dir,'src/hard.txt');
  try{
    fs.linkSync(path.join(other.dir,outside.path),hard);
    assert.equal(fs.lstatSync(hard).nlink,2);
    t.diagnostic('已在临时工程间创建实际硬链接，nlink=2');
  }
  catch(err){
    if(!['EPERM','EACCES','ENOTSUP'].includes(err.code))throw err;
    t.diagnostic('当前环境禁止新建硬链接，使用 lstat 的 nlink=2 进行分支测试');
    fs.writeFileSync(hard,'outside');
    const lstat=fs.lstatSync;
    t.mock.method(fs,'lstatSync',(name,opts)=>{
      const res=lstat(name,opts);
      if(name===hard&&res)res.nlink=2;
      return res;
    });
  }
  await assert.rejects(get('file?path=src/hard.txt'),error(409));
  await assert.rejects(write('src/hard.txt','other',outside.etag),error(409));
  assert.throws(()=>P.snapshot(dir,null,true),error(409));
  fs.unlinkSync(hard);
  const link=path.join(dir,'src/link');
  let mockLink=false;
  try{
    fs.symlinkSync(path.join(other.dir,'src'),link,process.platform==='win32'?'junction':'dir');
    assert.equal(fs.lstatSync(link).isSymbolicLink(),true);
    t.diagnostic('已在临时工程间创建实际目录链接');
  }
  catch(err){
    if(!['EPERM','EACCES','ENOTSUP'].includes(err.code))throw err;
    t.diagnostic('当前环境禁止新建目录链接，使用 lstat 的 isSymbolicLink 进行分支测试');
    mockLink=true;
    fs.mkdirSync(link);
    const lstat=fs.lstatSync;
    t.mock.method(fs,'lstatSync',(name,opts)=>{
      const res=lstat(name,opts);
      if(name===link&&res)res.isSymbolicLink=()=>true;
      return res;
    });
  }
  try{
    assert.throws(()=>wf.readProjectFile(id,'src/link/outside.txt'),error(409));
    await assert.rejects(write('src/link/escape.txt','text'),error(409));
    await assert.rejects(get('tree'),error(409));
    assert.throws(()=>P.walk(dir),error(409));
    assert.equal(other.read(outside.path),'outside');
    assert.equal(fs.existsSync(path.join(other.dir,'src/escape.txt')),false);
  }finally{if(mockLink)fs.rmdirSync(link);else fs.unlinkSync(link)}
});

test('编辑器、模型、检查点、源码 ZIP 和构建共用文件清单与摘要',async()=>{
  const {id,dir,write,get}=fixture();
  const {unzipSync}=require('fflate');
  const script='assets/scripts/game/level.ts';
  await write(script,'// game');
  await write('assets/scripts/game/.gitkeep','');
  const excluded=['.env.local','.npmrc','.gitattributes','.gitconfig','.gitmodules','.ssh/config',
    '.netrc','id_ed25519','credentials.json','auth.json','refresh-token.json','keystore.p12',
    'token.key','.pc-temp-abcd','.agents/config.toml','node_modules/module/index.js'];
  for(const name of excluded){
    const rel='assets/scripts/'+name;
    const filename=path.join(dir,rel);
    fs.mkdirSync(path.dirname(filename),{recursive:true});
    fs.writeFileSync(filename,'excluded test material');
    assert.equal(wf.canReadProjectPath(rel),false,rel);
    assert.equal(wf.canWriteProjectPath(rel),false,rel);
  }
  const tree=await get('tree');
  const names=tree.files.filter(e=>e.type==='file').map(e=>e.path).sort();
  const copied=path.join(fresh,'copy-'+id);
  assert.deepEqual(names,['assets/scripts/game/.gitkeep',script]);
  assert.deepEqual(names,P.walk(dir).sort());
  assert.equal(tree.sourceHash,wf.checkpoint(id).sourceHash);
  assert.equal(P.snapshot(dir,copied),tree.sourceHash);
  assert.equal(P.snapshot(copied),tree.sourceHash);
  assert.deepEqual(Object.keys(unzipSync(P.snapshot(dir,null,true))).sort(),names);
});

test('本机 HTTP 与果冻示例真实集成，重启保留检查点、二进制、Git 和源码压缩包',async t=>{
  const {createStudio}=require('../server/index.cjs');
  const {once}=require('node:events');
  const {unzipSync}=require('fflate');
  const home=P.home;
  let server,root;
  async function start(){
    server=createStudio({demo:false});
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    root='http://127.0.0.1:'+server.address().port+'/api/projects';
  }
  async function stop(){
    const closed=once(server,'close');
    server.stop();
    await closed;
  }
  async function call(url,data,expected=200){
    const r=await fetch(root+url,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(data)});
    const parsed=await r.json();
    assert.equal(r.status,expected,JSON.stringify({url,error:parsed.error}));
    return parsed;
  }
  await start();
  try{
    const {project,job}=await call('',{name:'文件历史测试',kind:'jelly',build:false},201);
    assert.equal(job,null);
    assert.equal(path.dirname(project.directory),path.join(home,'projects'));
    const base='/'+project.id+'/workfiles/';
    const api=(op,payload,status)=>call(base+op,payload,status);
    const tree=await api('tree');
    assert.equal(tree.sourceHash,project.sourceHash);
    const key='assets/scripts/game/GameRoot.ts';
    const file=await api('file?path='+key);
    assert.equal(file.binary,false);
    const check=await api('save',{label:'Before',expectedHash:tree.sourceHash});
    assert.equal(check.kind,'workspace.save');
    assert.equal(check.status,'saved');
    assert.equal(check.savedAt,check.created);
    const revised=file.content+'\n// local test\n';
    await api('write',{path:key,content:revised,etag:file.etag});
    await api('save',{expectedHash:tree.sourceHash},409);
    await api('write',{path:key,content:'stale',etag:file.etag},409);
    const bytes=Buffer.alloc(80*1024,5);
    const image='assets/resources/media/新文件.bin';
    const media=await api('upload',{path:image,base64:bytes.toString('base64'),etag:null});
    const range=await fetch(root+base+'raw?path='+encodeURIComponent(image),{headers:{Range:'bytes=17-48'}});
    assert.equal(range.status,206);
    assert.equal(range.headers.get('etag'),'"'+media.etag+'"');
    assert.deepEqual(Buffer.from(await range.arrayBuffer()),bytes.subarray(17,49));
    const download=await fetch(root+base+'download?path='+encodeURIComponent(image));
    assert.equal(download.status,200);
    assert.match(download.headers.get('content-disposition'),/filename\*=/);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()),bytes);
    const git=await api('git/status');
    const initialized=git.available?await api('git/init',{}):null;
    if(initialized){
      assert(git.initialized);
      assert.equal(initialized.head,git.head);
      assert.deepEqual(git.changes.map(row=>row.path).sort(),[key,image].sort());
    }
    assert.equal(fs.existsSync(path.join(project.directory,'.git')),false);
    const zipBytes=await fetch(root+'/'+project.id+'/source.zip');
    const archive=unzipSync(Buffer.from(await zipBytes.arrayBuffer()));
    assert.equal(Buffer.from(archive[key]).toString('utf8'),revised);
    assert.deepEqual(Buffer.from(archive[image]),bytes);
    assert.equal(Object.keys(archive).some(e=>e.startsWith('.git/')||e.startsWith('workfiles/')),false);
    await stop();
    await start();
    assert.equal((await api('file?path='+key)).content,revised);
    assert.equal((await api('asset-history')).items[0].etag,media.etag);
    if(initialized){
      const restarted=await api('git/status');
      assert.equal(restarted.head,initialized.head);
      assert.deepEqual(restarted.changes.map(row=>row.path).sort(),[key,image].sort());
    }
    const delta=await api('diff?fromId='+check.id);
    assert.equal(delta.changes.length,2);
    const undo=await api('restore',{id:check.id,expectedHash:delta.sourceHash});
    assert.equal(undo.sourceHash,project.sourceHash);
    assert.equal((await api('file?path='+key)).content,file.content);
    await api('file?path='+encodeURIComponent(image),undefined,404);
    if(initialized){
      const restored=await api('git/status');
      assert.equal(restored.head,initialized.head);
      assert.deepEqual(restored.changes,[]);
    }
    t.diagnostic('已验证 '+tree.files.length+' 项真实模板内容，上传 '+bytes.length+' 字节，原摘要 '+tree.sourceHash.slice(0,12)+'，恢复一致');
  }finally{
    if(server.listening)await stop();
  }
});
