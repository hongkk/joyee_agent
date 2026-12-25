'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');

const root=path.resolve(__dirname,'../.local/reference-batch');
fs.mkdirSync(root,{recursive:true});
const home=fs.mkdtempSync(path.join(root,'test-'));
process.env.PLAYCRAFT_HOME=home;
const P=require('../server/project.cjs');
const io=require('../server/workfiles-io.cjs');
const wf=require('../server/workfiles.cjs');
const history=require('../server/workfiles-history.cjs');
const references=require('../server/reference-store.cjs');
const {planTextureBatch,spriteMeta,folderMeta,limits}=require('../server/reference-batch.cjs');
const {planEdits,applyEdits}=require('../server/agent-actions.cjs');
const git=require('../server/agent-git.cjs');
const {open,gitLocation}=require('../server/git-local-repo.cjs');
assert.equal(P.home,home);
P.initialize();
test.after(()=>{
  assert.equal(path.dirname(home),root);
  assert.match(path.basename(home),/^test-[a-zA-Z0-9_-]{6}$/);
  assert.equal(fs.lstatSync(home).isSymbolicLink(),false);
  assert.equal(fs.realpathSync(home),path.join(fs.realpathSync(root),path.basename(home)));
  fs.rmSync(home,{recursive:true,maxRetries:8,retryDelay:250});
});
const bytes=fs.readFileSync(path.resolve(__dirname,'../docs/evidence/media/cocos-image.png'));
const hash=P.sha(bytes),folder='assets/resources/textures/reference';
const marker='assets/scripts/game/Batch.txt';
const check=code=>e=>e instanceof P.AppError&&e.status===code;
const asJSON=obj=>Buffer.from(JSON.stringify(obj,null,2)+'\n');
function texture(n=0){
  const stem='sprite_'+String(n).padStart(4,'0');
  return {path:folder+'/'+stem+'.png',key:'textures/reference/'+stem+'/spriteFrame',
    bytes,width:256,height:256,sha256:hash,mime:'image/png',name:stem,source:'ignored.png'};
}
function fixture(jelly=false){
  const project=jelly?P.makeProject('批量纹理测试','jelly'):{id:P.shortId()};
  const {id}=project,dir=P.dirOf(id);
  if(!jelly){
    fs.mkdirSync(dir);
    io.saveBytes(id,'assets/resources.meta',asJSON(folderMeta('assets/resources')),null);
    io.saveBytes(id,'assets/resources/textures.meta',asJSON(folderMeta('assets/resources/textures')),null);
  }
  const record=references.saveReference(id,{name:'test.html'},
    Buffer.from('<img src="data:image/png;base64,'+bytes.toString('base64')+'">'),
    {assets:[{name:'source.png',mime:'image/png',bytes}]});
  const session={id:P.shortId()};
  const turn={id:P.shortId(),message:'导入本次参考纹理',activity:[],changes:[],status:'completed',jobIds:[]};
  const pending=(textures=[texture()])=>planTextureBatch(id,{id:record.id,textures});
  const snapshot=()=>P.snapshot(dir);
  const plan=(items,changes=[])=>planEdits(id,changes,snapshot(),items);
  const apply=plan=>applyEdits(id,plan,session.id,turn);
  const get=name=>io.getBytes(id,name).data;
  const put=(name,buf)=>io.saveBytes(id,name,buf,null);
  const exists=name=>fs.existsSync(path.join(dir,name));
  const receipts=()=>history.recordList(id,'asset-history').flatMap(r=>r.items);
  return {project,id,dir,record,session,turn,pending,snapshot,plan,apply,get,put,exists,receipts};
}

test('RB01 大批量纹理、元数据和实际脚本同一回合入库，去重、重试及撤销可核验',
  {skip:!gitLocation()&&'需要本机 Git'},t=>{
  const p=fixture(true);
  const {project,id,session,turn}=p;
  const count=process.env.PLAYCRAFT_TEXTURE_STRESS==='1'?limits.count:110;
  const textures=Array.from({length:count},(_,i)=>texture(i));
  const script='assets/scripts/game/JellyBoard.ts';
  const initial=p.snapshot();
  const first=git.initializeProject(project);
  assert.equal(first.status,'initialized',JSON.stringify(first));
  const items=p.pending(textures);
  assert.equal(items.length,count*2+1);
  assert.equal(p.exists(folder),false);
  assert.equal(p.snapshot(),initial);
  const plan=p.plan(items,[{path:script,before:'GOAL = 28,',after:'GOAL = 35,'}]);
  assert.equal(plan.changes.length,count*2+2);
  assert.equal(plan.changes.filter(row=>row.binary).length,count);
  assert.equal(p.snapshot(),initial);
  assert.equal(wf.listCheckpoints(id).length,0);
  assert.equal(p.receipts().length,0);
  assert.equal(git.prepare(project,session,turn,plan).status,'unchanged');
  const interrupted=structuredClone(turn);
  Object.assign(turn,p.apply(plan));
  git.applied(turn,plan);
  assert.equal(turn.changes.length,count*2+2);
  const delta=turn.changes.find(c=>c.path===script);
  assert(!delta.truncated);
  assert.match(delta.diff,/^-.*GOAL = 28,/m);
  assert.match(delta.diff,/^\+.*GOAL = 35,/m);
  const metaRow=turn.changes.find(c=>c.path===textures[0].path+'.meta');
  assert(metaRow.truncated);
  assert(metaRow.diff.includes(JSON.parse(p.get(metaRow.path)).uuid));
  assert.equal(turn.assets.length,count);
  assert.equal(turn.assets.at(-1).resource,textures.at(-1).key);
  assert.equal(turn.assets[0].referenceId,p.record.id);
  assert.equal(p.receipts().filter(item=>item.checkpointId===turn.checkpointId).length,count);
  assert.match(p.get(script).toString(),/GOAL = 35,/);
  assert.equal(p.pending(textures).length,0);
  git.associate({jobs:[]},null,project,session,turn);
  assert.equal(turn.git.status,'committed',JSON.stringify(turn.git));
  assert.equal(turn.git.paths.length,count*2+2);
  // Simulate a restart after Git was published, before the turn was saved.
  git.associate({jobs:[]},null,project,session,interrupted);
  assert.equal(interrupted.git.id,turn.git.id);
  assert.equal(interrupted.checkpointId,turn.checkpointId);
  assert.equal(interrupted.afterHash,turn.afterHash);
  assert.equal(interrupted.preparedPaths,undefined);
  assert.equal(interrupted.changes.length,turn.changes.length);
  assert.equal(interrupted.changes.find(c=>c.path===script).diff,delta.diff);
  assert(interrupted.changes.find(c=>c.path===metaRow.path).truncated);
  const repo=open(id);
  const log=()=>repo.run(['rev-list','--count','HEAD']).text().trim();
  assert.equal(log(),'2');
  const committed=repo.run(['diff-tree','-r','-z','--no-commit-id','--name-only',first.id,turn.git.id])
    .text().split('\0').filter(Boolean);
  assert.deepEqual(new Set(committed),new Set(plan.changes.map(row=>row.path)));
  assert.deepEqual(repo.run(['cat-file','blob',turn.git.id+':'+textures.at(-1).path]).data,bytes);
  const uuid=JSON.parse(p.get(textures.at(-1).path+'.meta')).uuid;
  assert.equal(JSON.parse(repo.run(['cat-file','blob',turn.git.id+':'+textures.at(-1).path+'.meta']).text()).uuid,uuid);
  assert.equal(repo.run(['status','--porcelain','-z']).data.length,0);
  const restored=wf.restore(id,turn.checkpointId,{expectedHash:turn.afterHash,paths:turn.git.paths});
  turn.undoId=restored.undoId;
  git.associate({jobs:[]},null,project,session,turn,true,restored);
  assert.equal(turn.undoGit.status,'committed',JSON.stringify(turn.undoGit));
  assert.equal(p.snapshot(),initial);
  assert.equal(log(),'3');
  assert.equal(repo.run(['diff','--quiet',first.id,turn.undoGit.id,'--']).code,0);
  assert.equal(repo.run(['fsck','--full','--strict']).code,0);
  assert.equal(p.exists(textures.at(-1).path),false);
  assert.equal(p.exists(folder+'.meta'),false);
  assert.equal(p.pending(textures).length,count*2+1);
  t.diagnostic(count+' 张图片，'+committed.length+' 个文件，'+[first.id,turn.git.id,turn.undoGit.id]
    .map(id=>id.slice(0,12)).join(' → ')+'，审批和回合记录分别为 '+
    Buffer.byteLength(JSON.stringify(plan.changes))+' / '+Buffer.byteLength(JSON.stringify(turn))+' 字节');
});

test('RB02 Creator 图片、纹理、SpriteFrame UUID 和原始矩形一致，命名空间隔离',()=>{
  const sample=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../docs/evidence/media/cocos-image.png.meta')));
  const name=texture().path,options={width:37,height:20,namespace:'independent'};
  const meta=spriteMeta(name,options);
  assert.deepEqual(spriteMeta(name,options),meta);
  assert.notEqual(spriteMeta(name,{...options,namespace:'other'}).uuid,meta.uuid);
  assert.notEqual(spriteMeta(texture(1).path,options).uuid,meta.uuid);
  assert.equal(meta.ver,sample.ver);
  assert.equal(meta.importer,'image');
  assert.equal(meta.userData.type,'sprite-frame');
  const tex=meta.subMetas['6c48a'],frame=meta.subMetas.f9941;
  for(const item of [tex,frame]){
    assert.equal(item.ver,sample.subMetas[item.id].ver);
    assert.equal(item.uuid,meta.uuid+'@'+item.id);
  }
  assert.equal(tex.userData.imageUuidOrDatabaseUri,meta.uuid);
  assert.equal(frame.userData.imageUuidOrDatabaseUri,tex.uuid);
  assert.equal(meta.userData.redirect,tex.uuid);
  assert.equal(frame.name,'spriteFrame');
  assert.equal(frame.userData.trimType,'none');
  assert.deepEqual(frame.userData.vertices.maxPos,[18.5,10,0]);
  assert.deepEqual(frame.userData.vertices.uv,[0,20,37,20,0,0,37,0]);
  assert.deepEqual(frame.userData.vertices.nuv,[0,0,1,0,0,1,1,1]);
  assert.equal(folderMeta('assets/resources').userData.bundleName,'resources');
  assert.equal(folderMeta(folder).importer,'directory');
  assert.throws(()=>spriteMeta(name,{width:8192,height:8192}),check(413));
  assert.throws(()=>folderMeta('../outside'),P.AppError);
  assert.throws(()=>spriteMeta(name+'.js',options),check(415));
});

test('RB03 静态纹理计划接入 PNG、JPEG 和 WebP，保留私有字节并忽略附件中的路径指令',()=>{
  const p=fixture();
  const png=Buffer.from(bytes);
  const jpeg=fs.readFileSync(path.resolve(__dirname,'../docs/evidence/reference/model-popup.jpg'));
  const webp=Buffer.from('524946461a000000574542505650384c0d0000002f00000010071011118888fe0700','hex');
  const sources=[{bytes:png,mime:'image/png',name:'coin.png'},
    {bytes:jpeg,mime:'image/jpeg',name:'note.jpg'},{bytes:webp,mime:'image/webp',name:'dot.webp'}];
  const ref=references.saveReference(p.id,{name:'batch.html'},Buffer.from('<html></html>'),{assets:sources});
  const {textures}=require('../server/reference-textures.cjs').planTextures(sources);
  assert.equal(textures.length,3);
  textures[0].source='../../private/config.json';
  textures[0].name='../../used-as-label.png';
  const pending=planTextureBatch(p.id,{id:ref.id,textures});
  assert.equal(pending.length,7);
  const plan=p.plan(pending);
  const ui=JSON.stringify(plan);
  assert.doesNotMatch(ui,/used-as-label|private\/config|Buffer|data:image|[A-Za-z0-9+/]{150,}/);
  const first=textures[0];
  first.bytes.fill(0);
  first.path='../../private';
  const result=p.apply(plan);
  assert.equal(result.changes.length,7);
  const images=pending.filter(item=>item.kind==='image');
  assert.deepEqual(p.get(images[0].path),bytes);
  assert.deepEqual(p.get(images[1].path),jpeg);
  assert.deepEqual(p.get(images[2].path),webp);
  assert.equal(JSON.parse(p.get(images[1].path+'.meta')).userData.hasAlpha,false);
  assert.equal(p.receipts().length,3);
  assert(p.receipts().every(item=>item.batchId===ref.id));
  const desc=images[1],alt={...textures[1],path:folder+'/other.jpeg',key:'textures/reference/other/spriteFrame'};
  const extra=p.pending([alt]);
  assert.equal(extra.length,2);
  p.apply(p.plan(extra));
  assert.equal(P.sha(p.get(alt.path)),desc.hash);
});

test('RB04 已有目录和兼容元数据保持原样，复用相同图片，缺少元数据时只补配套文件',()=>{
  const p=fixture(),img=texture();
  const custom=folderMeta(folder,{namespace:'user-data'});
  custom.userData={priority:7,customName:'keep'};
  const original=asJSON(custom);
  p.put(folder+'.meta',original);
  p.put(img.path,bytes);
  const todo=p.pending();
  assert.deepEqual(todo.map(item=>item.path),[img.path+'.meta']);
  const done=p.apply(p.plan(todo));
  assert.deepEqual(done.changes.map(c=>c.path),[img.path+'.meta']);
  assert.deepEqual(p.get(folder+'.meta'),original);
  assert.equal(p.receipts().length,0);
  assert.equal(p.pending().length,0);
  const customImage=fs.readFileSync(path.resolve(__dirname,'../docs/evidence/media/cocos-image.png.meta'));
  io.saveBytes(p.id,img.path+'.meta',customImage,P.sha(p.get(img.path+'.meta')));
  assert.equal(p.pending().length,0);
  assert.deepEqual(p.get(img.path+'.meta'),customImage);
  assert.equal(wf.listCheckpoints(p.id).length,1);
  const collision=fixture(),other='assets/resources/textures/other.meta';
  const dupe=folderMeta('assets/resources/textures/other');
  dupe.uuid=spriteMeta(img.path,{namespace:collision.id,width:img.width,height:img.height}).uuid;
  collision.put(other,asJSON(dupe));
  assert.throws(()=>collision.pending(),check(409));
  assert.equal(collision.exists(img.path),false);
});

test('RB05 限制目录、资源键、摘要、图片结构、数量、项目归属和批次完整性',()=>{
  const p=fixture(),q=fixture(),item=texture();
  const original=p.snapshot();
  for(const path of ['../outside.png','C:/temp/a.png','assets/resources/other/img.png',folder+'/../a.png',
    folder+'/sub/a.png',folder+'/a.png.meta',folder+'/CON.png',folder+'/x.cmd',folder+'/x.png\n','assets/resources/textures/../x.png']){
    assert.throws(()=>p.pending([{...item,path}]),P.AppError);
  }
  for(const extra of [{key:'other/spriteFrame'},{sha256:'0'.repeat(64)},{width:0},{height:99}])
    assert.throws(()=>p.pending([{...item,...extra}]),check(409));
  for(const bad of [Buffer.from('<html>'),bytes.subarray(0,-1),Buffer.concat([bytes,Buffer.from('script')])])
    assert.throws(()=>p.pending([{...item,bytes:bad,sha256:P.sha(bad)}]),check(415));
  assert.throws(()=>p.pending([{...item,mime:'image/webp'}]),check(415));
  assert.throws(()=>p.pending([{...item,bytes:Buffer.alloc(limits.fileBytes+1)}]),check(413));
  assert.throws(()=>p.pending(Array(limits.count+1).fill(item)),check(413));
  assert.throws(()=>p.pending([item,item]),check(409));
  assert.throws(()=>p.pending([item,{...item,path:item.path.replace('sprite','Sprite'),key:item.key.replace('sprite','Sprite')}]),check(409));
  assert.throws(()=>planTextureBatch(q.id,{id:p.record.id,textures:[item]}),check(404));
  const pending=p.pending();
  assert.throws(()=>q.plan(pending),check(403));
  assert.throws(()=>p.plan(pending.slice(1)),check(409));
  assert.throws(()=>p.plan([...pending,...pending]),check(409));
  assert.throws(()=>p.plan([{...pending[0],commit(){throw new Error('不应执行')}}]),check(403));
  const fake=p.plan(pending);
  fake.changes[0].afterHash='0'.repeat(64);
  assert.throws(()=>p.apply(fake),check(409));
  assert.equal(p.snapshot(),original);
  assert.equal(wf.listCheckpoints(p.id).length,0);
  assert.equal(p.receipts().length,0);
});

test('RB06 审批前后均复核快照，用户同名文件和不兼容元数据不受覆盖',()=>{
  const p=fixture(),img=texture();
  const pending=p.pending(),plan=p.plan(pending);
  p.put(img.path,Buffer.from('手工文件'));
  assert.throws(()=>p.plan(pending),check(409));
  assert.throws(()=>p.apply(plan),check(409));
  assert.throws(()=>p.pending(),check(409));
  assert.equal(p.get(img.path).toString(),'手工文件');
  assert.equal(wf.listCheckpoints(p.id).length,0);
  const q=fixture();
  q.put(img.path,bytes);
  const meta=folderMeta(folder);
  q.put(img.path+'.meta',asJSON(meta));
  assert.throws(()=>q.pending(),check(409));
  assert.deepEqual(q.get(img.path+'.meta'),asJSON(meta));
  const r=fixture();
  r.put(img.path.replace('.png','.webp'),Buffer.from('同名不同类型'));
  assert.throws(()=>r.pending(),check(409));
});

test('RB07 第二张图写入中断时回退整批与脚本，保留并发编辑，原批准计划可安全重试',t=>{
  for(const concurrent of [false,true]){
    const p=fixture(),old=p.snapshot();
    const plan=p.plan(p.pending([texture(),texture(1)]),[{path:marker,before:'',after:'此次导入'}]);
    const open=fs.openSync;
    const occupied=t.mock.method(fs,'openSync',(to,...args)=>{
      if(to===path.join(p.dir,texture(1).path+'.meta')&&args[0]==='wx'){
        if(concurrent)fs.writeFileSync(path.join(p.dir,texture().path),'外部编辑');
        throw Object.assign(new Error('test occupied'),{code:'EBUSY'});
      }
      return open(to,...args);
    });
    try{assert.throws(()=>p.apply(plan),e=>check(409)(e)&&!e.message.includes('test occupied')&&
      e.message.includes(concurrent?'已保留外部改动':'参考纹理写入失败'))}
    finally{occupied.mock.restore()}
    assert.equal(p.exists(marker),false);
    assert.equal(p.exists(texture(1).path),false);
    assert.equal(p.exists(texture().path+'.meta'),false);
    assert.equal(p.exists(folder+'.meta'),false);
    assert.equal(p.receipts().length,0);
    assert.equal(p.turn.assets,undefined);
    if(concurrent){
      assert.equal(p.get(texture().path).toString(),'外部编辑');
      assert.throws(()=>p.apply(plan),check(409));
    }else{
      assert.equal(p.snapshot(),old);
      assert.equal(p.exists(folder),false);
      const saved=p.apply(plan);
      assert.equal(saved.changes.length,6);
      assert.equal(p.receipts().length,2);
    }
  }
});

test('RB08 与原素材库图片一起审批，处理记录写入失败时一同回滚且可恢复',t=>{
  const p=fixture(),before=p.snapshot();
  const library=require('../server/media-store.cjs'),original=library.load();
  const legacy=require('../server/media-local.cjs').prepareReferenceImage(
    p.id,{name:'batchcoin',referenceId:p.record.id,index:0},Buffer.from(bytes));
  const plan=p.plan([legacy,...p.pending()],[{path:marker,before:'',after:'混合批次'}]);
  assert.equal(plan.changes.length,5);
  const parent=io.storeDir(p.id,'asset-history');
  const rename=fs.renameSync;
  const occupied=t.mock.method(fs,'renameSync',(from,to)=>{
    if(path.dirname(to)===parent)throw Object.assign(new Error('test receipt'),{code:'EBUSY'});
    return rename(from,to);
  });
  try{assert.throws(()=>p.apply(plan),check(409))}finally{occupied.mock.restore()}
  assert.deepEqual(library.load(),original);
  assert.equal(p.receipts().length,0);
  assert.equal(p.snapshot(),before);
  assert.equal(p.exists(legacy.path),false);
  assert.equal(p.exists(folder),false);
  const success=p.apply(plan);
  assert.equal(success.changes.length,5);
  assert.equal(p.turn.assets.length,2);
  assert.equal(library.load().items.length,original.items.length+1);
  assert.equal(library.load().tasks.length,original.tasks.length+1);
  assert.equal(p.receipts().length,2);
  assert.deepEqual(new Set(p.receipts().map(row=>row.tool)),new Set(['参考素材导入','参考纹理导入']));
  assert.deepEqual(p.get(texture().path),p.get(legacy.path));
});

test('RB09 同名图片在审批后被其他客户端写入时不抢占，既有文件和目录均保留',t=>{
  const p=fixture(),plan=p.plan(p.pending());
  const open=fs.openSync;
  let raced=false;
  const race=t.mock.method(fs,'openSync',(to,...args)=>{
    if(!raced&&to===path.join(p.dir,texture().path)&&args[0]==='wx'){
      raced=true;
      fs.writeFileSync(to,bytes,{flag:'wx'});
    }
    return open(to,...args);
  });
  try{assert.throws(()=>p.apply(plan),check(409))}finally{race.mock.restore()}
  assert(raced);
  assert.deepEqual(p.get(texture().path),bytes);
  assert.equal(p.exists(folder+'.meta'),false);
  assert.equal(p.receipts().length,0);
  const next=p.pending();
  assert.equal(next.length,2);
  assert(next.every(item=>item.kind==='meta'));
});

test('RB10 拒绝目录链接和跨项目硬链接，外部字节不受影响',t=>{
  const p=fixture(),q=fixture();
  const peer=path.join(q.dir,'assets/resources');
  const link=path.join(p.dir,folder);
  fs.mkdirSync(path.dirname(link),{recursive:true});
  function substitute(err,file,property){
    if(!['EPERM','EACCES','ENOTSUP'].includes(err.code))throw err;
    t.diagnostic('当前沙盒禁止创建链接，使用 lstat 的 '+property+' 检查拒绝分支');
    const original=fs.lstatSync;
    return t.mock.method(fs,'lstatSync',(name,...args)=>{
      const stat=original(name,...args);
      if(name===file&&stat)stat[property]=property==='nlink'?2:()=>true;
      return stat;
    });
  }
  let simulated;
  try{
    fs.symlinkSync(peer,link,process.platform==='win32'?'junction':'dir');
    t.diagnostic('两个临时项目之间已创建实际目录链接');
  }catch(e){
    simulated=substitute(e,link,'isSymbolicLink');
    fs.mkdirSync(link);
  }
  try{
    assert.throws(()=>p.pending(),check(409));
    assert.equal(fs.existsSync(path.join(peer,'sprite_0000.png')),false);
  }finally{
    assert(fs.lstatSync(link).isSymbolicLink());
    if(simulated){simulated.mock.restore();fs.rmdirSync(link)}
    else fs.unlinkSync(link);
  }
  const src=path.join(peer,'peer.png');
  fs.writeFileSync(src,bytes,{flag:'wx'});
  fs.mkdirSync(link);
  const hard=path.join(p.dir,texture().path);
  simulated=null;
  try{
    fs.linkSync(src,hard);
    t.diagnostic('两个临时项目之间已创建实际硬链接');
  }catch(e){
    simulated=substitute(e,hard,'nlink');
    fs.writeFileSync(hard,bytes,{flag:'wx'});
  }
  try{
    assert.equal(fs.lstatSync(hard).nlink,2);
    assert.throws(()=>p.pending(),check(409));
    assert.deepEqual(fs.readFileSync(src),bytes);
  }finally{simulated?.mock.restore();fs.unlinkSync(hard)}
});

test('RB11 写到一半磁盘报错时只删除本轮创建的残缺文件，保留其他内容',t=>{
  for(const changed of [false,true]){
    const p=fixture(),plan=p.plan(p.pending());
    const write=fs.writeFileSync;
    let interrupted=false;
    const fault=t.mock.method(fs,'writeFileSync',(dest,data,...opts)=>{
      if(!interrupted&&typeof dest==='number'&&Buffer.isBuffer(data)&&data.equals(bytes)){
        interrupted=true;
        write(dest,changed?'手改':data.subarray(0,12));
        throw Object.assign(new Error('disk full'),{code:'ENOSPC'});
      }
      return write(dest,data,...opts);
    });
    try{assert.throws(()=>p.apply(plan),check(409))}finally{fault.mock.restore()}
    assert(interrupted);
    assert.equal(p.exists(folder+'.meta'),false);
    assert.equal(p.exists(folder),changed);
    assert.equal(p.exists(texture().path),changed);
    if(changed)assert.equal(p.get(texture().path).toString(),'手改');
    assert.equal(p.receipts().length,0);
  }
});

test('RB12 已入库参考只接受本工程索引中的纹理及位置，审批期间索引变化须重新确认',()=>{
  const p=fixture();
  const assets=[{name:'saved.png',mime:'image/png',bytes}];
  const {textures}=require('../server/reference-textures.cjs').planTextures(assets);
  const ref=references.saveReference(p.id,{name:'catalog.html'},Buffer.from('<html></html>'),
    {assets,textures,replica:{folder:'reference'}});
  const row=references.texture(p.id,ref,0);
  const plan=one=>planTextureBatch(p.id,{id:ref.id,textures:[one]});
  assert.throws(()=>plan({...row,index:25}),check(409));
  assert.throws(()=>plan({...row,path:texture().path,key:texture().key}),check(409));
  const ready=p.plan(plan(row));
  assert.equal(ready.media.length,3);
  const filename=path.join(home,'.agent','projects',p.id,'references','items',ref.id,'record.json');
  const saved=fs.readFileSync(filename);
  const edited=JSON.parse(saved);
  edited.textures[0].key='textures/other/asset/spriteFrame';
  fs.writeFileSync(filename,JSON.stringify(edited));
  assert.throws(()=>p.apply(ready),check(409));
  assert.equal(p.exists(row.path),false);
  assert.equal(wf.listCheckpoints(p.id).length,0);
  fs.writeFileSync(filename,saved);
  assert.equal(p.apply(ready).changes.length,3);
  assert.deepEqual(p.get(row.path),bytes);
});

test('RB13 只延长大批量索引操作，超时仅清理已退出进程本次独占的临时锁',
  {skip:!gitLocation()&&'需要本机 Git'},t=>{
  const child=require('node:child_process');
  const mod=require.resolve('../server/git-local-repo.cjs'),cached=require.cache[mod];
  let lock,delay,mode='success';
  const spawn=t.mock.method(child,'spawnSync',(_bin,_args,opts)=>{
    delay=opts.timeout;
    lock=opts.env.GIT_INDEX_FILE+'.lock';
    if(mode==='success')return {status:0,stdout:Buffer.alloc(0)};
    fs.writeFileSync(lock,'in use',{flag:'wx'});
    return {error:{code:'ETIMEDOUT'},pid:77,status:null,signal:mode==='closed'?'SIGTERM':null};
  });
  let repo;
  try{
    delete require.cache[mod];
    repo=require(mod).open(fixture().id);
  }finally{
    require.cache[mod]=cached;
    spawn.mock.restore();
  }
  const many={input:Buffer.alloc(8193)},few={input:Buffer.alloc(256)};
  const flags=['--pathspec-from-file=-','--pathspec-file-nul'];
  const add=['add','-A',...flags];
  const realLock=path.join(repo.repo,'index.lock');
  fs.writeFileSync(realLock,'preserve',{flag:'wx'});
  repo.withIndex(run=>{
    run(add,few);assert.equal(delay,20000);
    run(['status'],many);assert.equal(delay,20000);
    run(['restore',...flags],many);assert.equal(delay,20000);
    run(['restore','--staged',...flags],many);assert.equal(delay,90000);
    run(add,many);assert.equal(delay,90000);
    fs.writeFileSync(lock,'original',{flag:'wx'});
    assert.throws(()=>run(add,many),check(409));
  });
  assert.equal(fs.readFileSync(lock,'utf8'),'original');
  const existing=lock;
  for(mode of ['closed','unknown']){
    assert.throws(()=>repo.withIndex(run=>run(add,many)),check(504));
    assert.equal(fs.existsSync(lock),mode!=='closed');
    assert.equal(fs.readFileSync(existing,'utf8'),'original');
    assert.equal(fs.readFileSync(realLock,'utf8'),'preserve');
  }
});

test('RB14 回退时保留外部程序用相同字节替换的新文件',t=>{
  const p=fixture(),plan=p.plan(p.pending());
  const original=path.join(p.dir,texture().path),backup=original+'.saved';
  const open=fs.openSync;
  let replaced=false;
  const interrupt=t.mock.method(fs,'openSync',(to,...args)=>{
    if(to===original+'.meta'&&args[0]==='wx'){
      fs.renameSync(original,backup);
      fs.writeFileSync(original,bytes,{flag:'wx'});
      replaced=true;
      throw Object.assign(new Error('locked'),{code:'EBUSY'});
    }
    return open(to,...args);
  });
  try{assert.throws(()=>p.apply(plan),/已保留外部改动/)}finally{interrupt.mock.restore()}
  assert(replaced);
  assert.deepEqual(fs.readFileSync(backup),bytes);
  assert.deepEqual(p.get(texture().path),bytes);
  assert.equal(p.exists(folder+'.meta'),false);
  assert.equal(p.receipts().length,0);
});
