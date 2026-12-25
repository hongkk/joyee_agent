'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {setImmediate:tick}=require('node:timers/promises');
const parent=path.resolve(__dirname,'../.local/design-tests');
fs.mkdirSync(parent,{recursive:true});
const home=fs.mkdtempSync(path.join(parent,'scope-'));
process.env.PLAYCRAFT_HOME=home;
const P=require('../server/project.cjs');
const {createDesign,specification}=require('../server/media-design.cjs');
const {projectTools}=require('../server/agent-tools.cjs');
const {planEdits,applyEdits}=require('../server/agent-actions.cjs');
const {storeDir}=require('../server/agent-context.cjs');
P.initialize();
const sample={kind:'image',prompt:'画蓝色圆形',width:96,height:64,name:'blue',consent:true,requestId:'abc'};
const picture={layers:[{shape:'ellipse',points:[500,500,340,340],width:0,fill:'#2047FA',shade:'none',stroke:'none',opacity:95}]};
const score={category:'sfx',echo:0,notes:[{voice:'bell',start:0,end:900,pitch:60,to:60,volume:40,pan:0}]};
const status=n=>e=>e instanceof P.AppError&&e.status===n;
function fixture(options={}){
  const p=P.makeProject('素材验收 '+P.shortId(),'starter'),root=P.dirOf(p.id),before=P.snapshot(root);
  const calls=[],released=[];
  const runtime={
    status:()=>options.cli||{installed:true,authenticated:true},
    release:key=>released.push(key),
    run:async args=>{
      calls.push({key:args.key,input:args.input(),tools:args.tools,mode:args.purpose,output:args.schema});
      args.onEvent({type:'thread',model:'test'});args.onEvent({type:'turn'});
      if(options.run)return options.run(args);
      return {text:JSON.stringify(picture)};
    }
  };
  let design=createDesign(runtime);
  const call=(op,input,options={})=>{
    const url=new URL('http://localhost/'+op);
    return design.handle({req:{method:input?'POST':'GET',headers:options.range?{range:options.range}:{}},
      op:op.split('?')[0],url,project:{id:options.id||p.id},body:async()=>input,json:data=>data,
      send:(mime,bytes,code,headers)=>({bytes,code,headers,mime}),busy:()=>!!options.busy});
  };
  return {root,p,before,call,calls,released,get:()=>call('status?kind=image'),
    busy:()=>design.busy(p.id),stop:()=>design.stop(),restart:()=>{design=createDesign(runtime)}};
}
test.after(()=>{
  assert.equal(fs.realpathSync.native(home),home);
  assert.equal(path.dirname(home),parent);assert.match(path.basename(home),/^scope-[\w-]{6}$/);
  fs.rmSync(home,{recursive:true,maxRetries:3});
});
test('设计规格、主动同意、运行中、离线与登录失败均在提交前校验',async()=>{
  for(const change of [{kind:'video'},{width:9999},{height:2},{kind:'audio',duration:17},{name:'../x'},{prompt:''}]){
    assert.throws(()=>specification({...sample,...change}),status(400));
  }
  const x=fixture();
  await assert.rejects(x.call('start',{...sample,consent:false}),status(403));
  await assert.rejects(x.call('start',sample,{busy:true}),status(409));
  assert.equal(x.calls.length,0);
  for(const [cli,code] of [[{installed:false},503],[{authenticated:false},403]]){
    const y=fixture({cli});await assert.rejects(y.call('start',sample),status(code));assert.equal(y.calls.length,0);
  }
});
test('设计任务重复提交去重，工具为空，不向设计模型传入名称、工程数据或路径',async()=>{
  const f=fixture(),saved=await f.call('start',sample);
  assert.equal((await f.call('start',sample)).id,saved.id);
  await assert.rejects(f.call('start',{...sample,prompt:'another'}),status(409));
  await assert.rejects(f.call('start',{...sample,requestId:'other'}),status(409));
  await tick();assert.equal(f.calls.length,1);assert.equal(f.released.length,1);
  const msg=JSON.stringify(f.calls[0].input);
  assert(msg.includes(sample.prompt)&&!msg.includes(f.root)&&!msg.includes(sample.name)&&!msg.includes(f.p.name));
  assert.deepEqual(f.calls[0].tools,[]);assert.equal(f.calls[0].mode,'media');
  assert.equal((await f.get()).status,'ready');
  assert.equal(P.snapshot(f.root),f.before);
  await assert.rejects(f.call('start',{...sample,requestId:'two'}),status(409));
});
test('排队即取消不调用模型，运行中取消后忽略迟到的结果',async()=>{
  let resolve;
  const f=fixture({run:()=>new Promise(r=>{resolve=r})});
  const task=await f.call('start',sample);const first=await f.call('cancel',{id:task.id});
  assert.equal(first.status,'cancelled');await tick();assert.equal(f.calls.length,0);
  const live=await f.call('start',{...sample,requestId:'two'});await tick();
  await f.call('cancel',{id:live.id});
  resolve({text:JSON.stringify(picture)});await tick();
  assert.equal((await f.get()).status,'cancelled');assert.equal(f.busy(),false);
  assert.equal(P.snapshot(f.root),f.before);
  await assert.rejects(f.call('preview/'+live.id),status(404));
});
test('未采用的设计可恢复、支持 Range、不可跨工程，重复采用只产生一条记录',async()=>{
  const f=fixture(),t=await f.call('start',sample);await tick();f.restart();
  const original=await f.get();
  const route='preview/'+t.id,preview=await f.call(route);
  assert.equal(preview.code,200);assert.equal(P.sha(preview.bytes),original.hash);
  const part=await f.call(route,null,{range:'bytes=1-6'});assert.equal(part.code,206);
  assert.deepEqual(part.bytes,preview.bytes.subarray(1,7));
  assert.equal((await f.call(route,null,{range:'bytes=89000000-'})).code,416);
  await assert.rejects(f.call(route,null,{id:P.shortId()}),status(404));
  await assert.rejects(f.call('adopt',{id:t.id},{busy:true}),status(409));
  const res=await f.call('adopt',{id:t.id});
  assert(res.checkpointId);assert.equal(res.status,'saved');assert.notEqual(P.snapshot(f.root),f.before);
  f.restart();const again=await f.call('adopt',{id:t.id});
  assert.deepEqual(again.asset,res.asset);assert.equal(again.checkpointId,res.checkpointId);
  assert.deepEqual(fs.readFileSync(path.join(f.root,res.asset.path)),preview.bytes);
});
test('服务重启中断、无效图形及错配摘要均不自动写入',async()=>{
  const f=fixture();
  const folder=storeDir(f.p.id),file=path.join(folder,'design-image.json');
  fs.mkdirSync(folder,{recursive:true});
  P.jsonWrite(file,{projectId:f.p.id,id:P.shortId(),kind:'image',status:'running'});
  assert.equal((await f.get()).status,'failed');assert.equal(f.calls.length,0);
  const task=await f.call('start',sample);await tick();
  const record=P.readJSON(file);record.hash=P.sha('stale');P.jsonWrite(file,record);f.restart();
  await assert.rejects(f.call('adopt',{id:task.id}),status(409));
  assert.equal(P.snapshot(f.root),f.before);
  const wrong=fixture({run:()=>({text:'{"layers":[]}'})});
  await wrong.call('start',sample);await tick();
  assert.equal((await wrong.get()).status,'failed');assert.equal(P.snapshot(wrong.root),wrong.before);
});
test('聊天的结构化绘图与乐谱工具可连续提交，失败时撤回新文件且不附加成功回执',async()=>{
  const f=fixture(),read=projectTools(f.p,{jobs:[]},'',()=>{});
  assert.throws(()=>read.call('prepare_image',sample),status(403));
  const edit=projectTools(f.p,{jobs:[]},'',()=>{},{writable:true});
  const images=edit.tools.find(s=>s.name==='prepare_image');assert(images.inputSchema.properties.design.properties.layers);
  const a=JSON.parse(edit.call('prepare_image',{...sample,design:picture}));
  const b=JSON.parse(edit.call('prepare_audio',{name:'cue',prompt:'提示音',design:score,duration:.1}));
  assert(a.staged&&b.staged);assert.equal(edit.pending.size,2);
  assert.equal(P.snapshot(f.root),f.before);
  const plan=planEdits(f.p.id,[],f.before,[...edit.pending.values()]);
  const turn={id:P.shortId(),message:'两个设计'};
  applyEdits(f.p.id,plan,'first',turn);
  assert.equal(turn.assets.length,2);
  for(const item of turn.assets)assert.equal(P.sha(fs.readFileSync(path.join(f.root,item.path))),item.hash);
  const second=fixture();
  const provider=projectTools(second.p,{jobs:[]},'',()=>{},{writable:true});
  provider.call('prepare_image',{...sample,design:picture});
  provider.call('prepare_audio',{name:'cue',prompt:'提示音',design:score,duration:.1});
  const rows=[...provider.pending.values()];
  const store=require('../server/media-store.cjs'),history=require('../server/workfiles-history.cjs');
  const oldIndex=store.load(),oldHistory=history.recordList(second.p.id,'asset-history');
  const originalCommit=rows[1].commit;
  rows[1].commit=()=>{throw new P.AppError('故障注入',409)};
  const interrupted={id:P.shortId(),message:'故障注入'};
  assert.throws(()=>applyEdits(second.p.id,planEdits(second.p.id,[],second.before,rows),'test',interrupted),status(409));
  assert(!interrupted.assets);assert.equal(P.snapshot(second.root),second.before);
  assert.deepEqual(store.load(),oldIndex);
  assert.deepEqual(history.recordList(second.p.id,'asset-history'),oldHistory);
  rows[1].commit=originalCommit;
  const orig=history.recordAssets;
  try{
    history.recordAssets=()=>({ok:false});
    assert.throws(()=>applyEdits(second.p.id,planEdits(second.p.id,[],second.before,rows),'retry',interrupted),status(409));
    assert.equal(P.snapshot(second.root),second.before);
    assert.deepEqual(store.load(),oldIndex);
  }finally{history.recordAssets=orig}
  applyEdits(second.p.id,planEdits(second.p.id,[],second.before,rows),'retry-2',interrupted);
  const records=history.recordList(second.p.id,'asset-history');
  assert.equal(records.length,1);assert.equal(records[0].items.length,2);
  assert.equal(store.load().tasks.length,oldIndex.tasks.length+2);
  assert.equal(interrupted.assets.length,2);
});
