
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {once}=require('node:events');
const {setTimeout:wait}=require('node:timers/promises');
const root=path.resolve(__dirname,'../.local/reference-flow');
fs.mkdirSync(root,{recursive:true});
const home=process.env.PLAYCRAFT_HOME=fs.mkdtempSync(path.join(root,'check-'));
const P=require('../server/project.cjs');
const {createStudio}=require('../server/index.cjs');
const {createAgent}=require('../server/agent.cjs');
const store=require('../server/reference-store.cjs');
const uploads=require('../server/reference-upload.cjs');
const flow=require('../server/references.cjs');
const plan=require('../server/reference-plan.cjs');
const {projectTools}=require('../server/agent-tools.cjs');
const {makeReferenceSamples}=require('../scripts/test-reference-media.cjs');
const {png}=makeReferenceSamples();
const sample=fs.readFileSync(path.join(__dirname,'fixtures/lantern-playable.html'));
const denied=(fn,status)=>assert.throws(fn,e=>e.status===status,e=>String(e));
P.initialize();
function make(){
  const p=P.makeProject('参考试验 '+P.shortId(),'jelly');
  const img=store.saveReference(p.id,{name:'sample.png'},png,{width:160,height:96,
    summary:'画面分析',frames:[{atMs:0,bytes:png}],sections:[{name:'调色板',text:'参考主体为金色方块，仅作参考。'}]});
  return {p,img};
}
test.after(()=>{
  assert.equal(path.dirname(home),root);assert.equal(fs.realpathSync.native(home),home);
  assert.match(path.basename(home),/^check-[a-zA-Z0-9_-]{6}$/);
  fs.rmSync(home,{recursive:true,maxRetries:4});
});

function scenario(t,proposals,results,{iterations=1,mode='auto',prepareImage=false}={}){
  const {p,img}=make();
  require('../server/agent-git.cjs').initializeProject(p);
  const hash=()=>P.snapshot(P.dirOf(p.id)),initial=hash(),data={projects:[p],jobs:[]};
  const prompts=[],previews=[],recorded=[];
  const queue={save(){},find(id){return data.jobs.find(j=>j.id===id)},enqueue(project,which){
    assert.equal(project,p);assert.equal(which,'preview');
    const job={id:P.shortId(),projectId:p.id,status:'success',mode:which,stage:'已完成',sourceHash:hash()};
    previews.push(job);data.jobs.unshift(job);p.previewId=job.id;
    return job;
  }};
  const runtime={status:()=>({installed:true,authenticated:true,models:[]}),stop(){},release(){},
    async run(a){
      const input=a.input(prompts.length===0);
      prompts.push(input);
      const response=proposals.shift();
      assert(response,'未预期的额外请求');
      if(prepareImage&&prompts.length===1)await a.callTool('prepare_reference_image',{id:img.id,index:0,name:'approved'});
      a.onEvent({type:'turn',turnId:'reply-'+prompts.length});
      return {text:JSON.stringify({answer:'分析 '+prompts.length,build:false,changes:[],...response})};
    }};
  async function compare(id,job,opts,signal){
    const goal=results.shift();
    if(typeof goal==='function')return goal(signal);
    assert(goal,'未预期的额外对比');
    const result={score:goal.score,usable:goal.usable!==false,summary:'中部差异 · '+goal.score,
      reviewReasons:goal.reasons||[],warnings:[],pairs:[{atMs:0,score:goal.score,summary:'底部按钮',heatmap:png}],
      contactSheet:png,contactSheetTimes:[0]};
    const row=store.publicRecord(store.saveComparison(id,img,job,{frames:[{atMs:0,bytes:png}]},result,[0],[0]));
    recorded.push(row);return row;
  }
  const service=createAgent(data,queue,{runtime,compare});
  t.after(()=>service.stop());
  const action=(op,args)=>service.action(p,op,args);
  async function start(){
    await action('turn',{requestId:'initial',message:'按示例实现',mode,referenceIds:[img.id],
      referenceOptions:{primaryId:img.id,compare:true,iterations,target:85}});
  }
  async function until(predicate=r=>['completed','failed','cancelled'].includes(r.status)){
    const end=Date.now()+45000;
    while(Date.now()<end){
      const row=service.view(p.id).sessions[0]?.turns[0];
      if(row&&predicate(row))return row;
      await wait(30);
    }
    throw Error('超时 '+JSON.stringify(service.view(p.id).sessions[0]?.turns[0]?.error));
  }
  return {p,initial,hash,prompts,previews,recorded,action,start,until};
}
const patch=(before,after)=>({changes:[{path:'assets/scripts/game/JellyBoard.ts',before:'GOAL = '+before+',',after:'GOAL = '+after+','}]});
test('参考迭代 · 视觉高分但局部不一致仍修正，二次审批，合并提交并一次撤销',async t=>{
  const s=scenario(t,[patch(28,32),patch(32,38)],[{score:96,reasons:['胜负不一致']},{score:97}],
    {iterations:2,mode:'edit',prepareImage:true});
  await s.start();
  const confirm=async n=>{
    const r=await s.until(r=>r.status==='approval'&&s.prompts.length===n);
    assert.equal(r.proposedChanges.length,n===1?2:1);
    if(n===1)assert.equal(s.hash(),s.initial);
    else assert.notEqual(s.hash(),s.initial);
    await s.action('respond',{turnId:r.id,approvalId:r.approval.id,approved:true});
  };
  await confirm(1);await confirm(2);
  const r=await s.until();
  assert.equal(r.status,'completed',r.error);
  assert.equal(r.comparisonState,'matched');assert.equal(r.comparisonIterations,1);
  assert.equal(s.prompts.length,2);assert.equal(r.comparisons.length,2);
  assert.match(s.prompts[1][0].text,/latestComparison/);
  assert.match(s.prompts[1][0].text,/中部差异 · 96/);
  assert.equal(s.prompts[1].filter(e=>e.type==='image').length,2);
  assert.equal(r.git.status,'committed',r.git.message);
  assert.equal(s.previews[0].gitTurnCommit,r.git.id);assert(!s.previews[0].gitCommit);
  assert.equal(s.previews[1].gitCommit,r.git.id);
  assert.equal(s.previews[1].referenceComparison.id,s.recorded[1].id);
  assert.equal(r.changes.length,2);
  assert.equal(r.assets[0].hash,P.sha(png));
  const file=path.join(P.dirOf(s.p.id),r.assets[0].path);
  assert(fs.readFileSync(file).equals(png));
  await s.action('undo',{turnId:r.id});
  assert.equal(s.hash(),s.initial);assert(!fs.existsSync(file));assert.equal(r.undoGit.status,'committed');
  assert.notEqual(r.undoGit.id,r.git.id);
});
test('参考迭代 · 只对比模式零次修正，来源图不写入工程',async t=>{
  const s=scenario(t,[patch(28,32)],[{score:48}],{iterations:0});
  await s.start();const r=await s.until();
  assert.equal(r.status,'completed',r.error);assert.equal(s.prompts.length,1);
  assert.equal(r.changes.length,1);assert.equal(r.comparisonState,'review');
  assert.equal(r.git.status,'committed');
});
test('参考迭代 · 限两轮额外修改，始终未达标时保留三次对比和三项构建',async t=>{
  const s=scenario(t,[patch(28,29),patch(29,30),patch(30,31)],[{score:20},{score:40},{score:65}],{iterations:2});
  await s.start();const r=await s.until();
  assert.equal(r.status,'completed',r.error);assert.equal(s.prompts.length,3);
  assert.equal(r.comparisonState,'review');assert.equal(r.comparisonIterations,2);
  assert.equal(r.comparisons.length,3);assert.equal(r.jobIds.length,3);
  assert(r.changes[0].diff.includes('GOAL = 28,')&&r.changes[0].diff.includes('GOAL = 31,'));
  assert.equal(r.git.status,'committed');
});
test('参考迭代 · 对比缺帧或浏览器失败均不追加模型支出',async t=>{
  for(const result of [{score:1,usable:false},()=>{throw new P.AppError('没有可用浏览器。',503)}]){
    const s=scenario(t,[patch(28,33)],[result]);
    await s.start();const r=await s.until();
    assert.equal(r.status,'completed',r.error);assert.equal(s.prompts.length,1);
    assert(['unavailable','insufficient'].includes(r.comparisonState));assert(r.warning);
    assert.equal(s.previews.length,1);assert.equal(r.git.status,'committed');
  }
});
test('参考迭代 · 后续未产出补丁则不重复编译，明确保留首版',async t=>{
  const s=scenario(t,[patch(28,33),{}],[{score:55}]);
  await s.start();const r=await s.until();
  assert.equal(r.status,'completed',r.error);
  assert.equal(r.comparisonState,'review');assert.equal(s.prompts.length,2);
  assert.equal(s.previews.length,1);assert.equal(r.git.status,'committed');
});
test('参考迭代 · 拒绝第二个补丁，仅第一个获批版本进入 Git，用户可以撤销',async t=>{
  const s=scenario(t,[patch(28,37),patch(37,38)],[{score:66}],{mode:'edit'});
  await s.start();
  const a=await s.until(r=>r.status==='approval');
  await s.action('respond',{turnId:a.id,approvalId:a.approval.id,approved:true});
  const b=await s.until(r=>r.status==='approval'&&s.prompts.length===2);
  await s.action('respond',{turnId:b.id,approvalId:b.approval.id,approved:false});
  const r=await s.until();
  assert.equal(r.status,'cancelled');assert(r.rejected);
  assert.equal(s.previews.length,1);assert.equal(r.git.status,'committed');
  assert.match(r.changes[0].diff,/GOAL = 37,/);assert(!r.changes[0].diff.includes('GOAL = 38,'));
  await s.action('undo',{turnId:r.id});assert.equal(s.hash(),s.initial);
});
test('参考迭代 · 对比阶段停止会中断采集，保留已写入版本和可追溯构建',async t=>{
  let started=false;
  const s=scenario(t,[patch(28,39)],[signal=>new Promise((resolve,reject)=>{
    started=true;
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  })]);
  await s.start();const a=await s.until(()=>started);
  await s.action('interrupt',{turnId:a.id});
  const r=await s.until();assert.equal(r.status,'cancelled');assert.equal(r.git.status,'committed');
  assert.equal(s.prompts.length,1);assert.equal(s.previews[0].gitCommit,r.git.id);
});
test('视频推断 · 自动播放操作限定主视频，手动输入、清空和已比较的时间轴都受保护',()=>{
  const ref={id:P.shortId(),kind:'video',durationMs:3000,frames:[{atMs:0},{atMs:2500}],
    actions:[{type:'tap',atMs:500,x:.5,y:.64}]};
  const fresh=opts=>({references:[ref],referenceOptions:plan.normalized(ref,{inferActions:true,...opts})});
  const taps=[{type:'tap',atMs:200,x:.36,y:.42},
    {type:'drag',atMs:1200,durationMs:240,x:.3,y:.5,toX:.45,toY:.96}];
  const turn=fresh();assert(turn.referenceOptions.inferActions);
  assert.match(plan.infer(turn,taps),/推测 2/);
  assert.equal(turn.referenceOptions.actionSource,'model');
  assert.deepEqual(turn.referenceOptions.actions,taps);
  assert.equal(plan.infer(turn,[]),undefined);
  assert.deepEqual(turn.referenceOptions.actions,taps);
  for(const opts of [{actions:[]},{actions:taps},{compare:false},{inferActions:false}]){
    const manual=fresh(opts);
    assert(!manual.referenceOptions.inferActions);assert.equal(plan.infer(manual,taps),undefined);
    assert.deepEqual(manual.referenceOptions.actions,opts.actions||ref.actions);
  }
  const completed=fresh();completed.comparisons=[{}];
  assert.equal(plan.infer(completed,taps),undefined);
  assert.deepEqual(completed.referenceOptions.actions,ref.actions);
  assert(!plan.normalized({...ref,kind:'html'},{inferActions:true}).inferActions);
  const schema=require('../server/agent-tools.cjs').schema;
  assert(!schema(true,true).properties.referenceActions);
  assert(schema(false,true).required.includes('referenceActions'));
  assert(!schema(false).properties.referenceActions);
});
test('视频推断 · 不接受越界、过密、未知操作，允许仅观察画面',()=>{
  const ref={id:P.shortId(),kind:'video',durationMs:3000,frames:[{atMs:0},{atMs:2100}],
    actions:[{type:'tap',atMs:500,x:.5,y:.64}]};
  const trial=actions=>{
    const turn={references:[ref],referenceOptions:plan.normalized(ref,{inferActions:true})};
    plan.infer(turn,actions);return turn.referenceOptions;
  };
  const a=ref.actions[0];
  for(const bad of [undefined,null,'tap',[a,a],[{...a,x:3}],[{...a,atMs:2050}],[{...a,type:'navigate'}],
    [{...a,atMs:0,type:'drag',durationMs:1200,toX:.9,toY:.4},a]]){
    const result=trial(bad);assert.equal(result.actionSource,'fallback');assert.deepEqual(result.actions,ref.actions);
  }
  assert.equal(trial([]).actionSource,'model');assert.deepEqual(trial([]).actions,[]);
});
test('附件协议 · 保留主次引用，拦截伪造元数据与跨工程读取',()=>{
  const {p,img}=make(),other=P.makeProject('其他','starter');
  const selected=plan.forTurn(p.id,{referenceIds:[img.id],references:[{name:'替换内容'}]});
  assert.equal(selected.references[0].name,'sample.png');assert.equal(selected.referenceOptions.compare,true);
  assert(!Object.hasOwn(selected.references[0],'source'));
  assert(!Object.hasOwn(selected.references[0],'files'));
  assert.equal(plan.forTurn(p.id,{referenceIds:[img.id],mode:'read'}).referenceOptions.compare,false);
  assert.equal(plan.forTurn(p.id,{referenceIds:[img.id],workMode:'plan'}).referenceOptions.iterations,0);
  denied(()=>plan.forTurn(p.id,{referenceIds:[img.id,img.id]}),400);
  denied(()=>plan.forTurn(p.id,{referenceIds:[img.id],referenceOptions:{primaryId:'dddddddddddd'}}),409);
  denied(()=>plan.forTurn(p.id,{referenceIds:[img.id]},8),400);
  denied(()=>plan.forTurn(other.id,{referenceIds:[img.id]}),404);
  denied(()=>store.image(other.id,img.id,'frame-0.png'),404);
  denied(()=>store.image(p.id,img.id,'../sections.json'),404);
  denied(()=>store.image(p.id,img.id,'asset-0.bin'),404);
  assert(store.image(p.id,img.id,'frame-0.png').equals(png));
  for(const bad of ['../x.png','.ssh.png','d\\file.png','run.exe','alert.svg','paper.mov ','a\u202e.png']){
    assert.throws(()=>store.descriptor(bad,512));
  }
  denied(()=>store.descriptor('test.mp4',100000001),413);
  assert.equal(store.descriptor('demo.MOV',100000000).mime,'video/quicktime');
  const pathToFrame=path.join(home,'.agent','projects',p.id,'references','items',img.id,'frame-0.png');
  fs.writeFileSync(pathToFrame,Buffer.from('damaged'));
  denied(()=>store.image(p.id,img.id,'frame-0.png'),409);
});
test('分片上传 · 顺序与完整性、重复确认、工程隔离、取消清理',async()=>{
  const a=P.shortId(),b=P.shortId(),size=store.CHUNK+9;
  const data=Buffer.alloc(store.CHUNK,'a').toString('base64'),last=Buffer.from('123456789').toString('base64');
  const init=uploads.start(a,{name:'self.webm',size});
  assert.equal(init.chunkSize,8388608);
  const part={uploadId:init.uploadId,index:0,data};
  denied(()=>uploads.append(b,part),404);
  denied(()=>uploads.append(a,{...part,index:1}),409);
  denied(()=>uploads.append(a,{...part,data:'Zg=='}),400);
  assert.equal(uploads.append(a,part).received,store.CHUNK);
  assert.equal(uploads.append(a,part).received,store.CHUNK);
  denied(()=>uploads.append(a,{...part,data:last}),409);
  await assert.rejects(uploads.finish(a,part,()=>{}),{status:409});
  assert.equal(uploads.append(a,{...part,index:1,data:last}).received,size);
  assert.equal(await uploads.finish(a,part,async(info,bytes)=>{
    assert.equal(info.kind,'video');assert.equal(bytes.subarray(-9).toString(),'123456789');
    return bytes.length;
  }),size);
  denied(()=>uploads.cancel(a,part),404);
  const waiting=uploads.start(a,{name:'small.htm',size:2});
  denied(()=>uploads.cancel(b,waiting),404);
  assert(uploads.cancel(a,waiting).cancelled);
  assert.deepEqual(fs.readdirSync(path.join(P.cache,'reference-uploads')),[]);
  denied(()=>uploads.decode('ZZ=='),400);
});
test('时轴 · 主参考动作校验，长视频压缩提示与显式空操作',()=>{
  const ref={id:P.shortId(),kind:'video',width:720,height:1280,durationMs:180000,
    frames:[0,65000,180000].map(atMs=>({atMs})),actions:[{type:'tap',atMs:220,x:.4,y:.7}]};
  const options=plan.normalized(ref,{actions:[]});
  const result=plan.playback(ref,options);
  assert.equal(result.times.at(-1),30000);
  assert.equal(result.actions.length,0);assert.match(result.warnings[0],/压缩/);
  assert.deepEqual(result.sourceTimes,[0,65000,180000]);
  denied(()=>plan.normalized(ref,{times:[0,1]}),409);
  denied(()=>plan.normalized(ref,{iterations:3}),400);
  denied(()=>plan.normalized(ref,{target:NaN}),400);
  denied(()=>plan.normalized(ref,{actions:[{type:'tap',x:1.5,y:0,atMs:3}]}),400);
  denied(()=>plan.normalized(ref,{actions:[{type:'tap',x:0,y:0,atMs:3},{type:'tap',x:0,y:0,atMs:4}]}),400);
  denied(()=>plan.normalized({...ref,kind:'html',frames:[{atMs:0}]},{actions:[]}),409);
  assert.equal(plan.normalized({...ref,kind:'html',frames:[]}).compare,false);
  const reasons=flow.review({events:[{name:'CHALLENGE_SOLVED'}]},{events:[{name:'CHALLENGE_FAILED'}]},
    {score:99,usable:true,pairs:[{score:99,local:true}],motion:{score:30}},85);
  assert.equal(reasons.length,3);assert.match(reasons.join(','),/胜负.*集中差异.*动作/);
});
test('HTML 静态接口 · 不在网页响应执行代码，附件 ID 可发起空文本只读回合',async t=>{
  const calls=[];
  const runtime={status:()=>({installed:true,authenticated:true,models:[]}),async inspect(){return this.status()},
    release(){},stop(){},async run(a){
      const info=a.input(true);
      assert(!a.tools.some(t=>t.name==='prepare_reference_image'));
      const key=/"primaryId":"([a-f0-9]{12})"/.exec(info[0].text)[1];
      const result=JSON.parse(await a.callTool('read_reference',{id:key,search:'phase'}));
      calls.push(result.found.length);
      return {text:JSON.stringify({answer:'静态结果',question:''})};
    }};
  const app=createStudio({demo:false,agentOptions:{runtime}});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  t.after(()=>app.stop());
  const origin='http://127.0.0.1:'+app.address().port;
  async function api(url,b,status=200){
    const res=await fetch(origin+'/api/'+url,b?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}:{});
    const json=await res.json();assert.equal(res.status,status,json.error);return json;
  }
  const {project:p}=await api('projects',{name:'网页附件 API',kind:'starter',build:false},201);
  const base='projects/'+p.id+'/',prefix=base+'references/';
  const raw={name:'lantern.html',size:sample.length,data:sample.toString('base64'),staticOnly:true};
  const before=P.snapshot(P.dirOf(p.id));
  await api(prefix+'video',raw,415);
  const r=await api(prefix+'upload',raw,201);
  assert.equal(r.frames.length,0);assert(r.sectionCount>0);
  const resp=await fetch(origin+'/api/'+prefix+'source?id='+r.id);
  assert.match(resp.headers.get('content-type'),/^application\/json/);
  assert((await resp.json()).text.includes('暮色信标'));
  assert.equal((await api(prefix+'list')).items[0].id,r.id);
  const sent=await api(base+'agent/turn',{message:'',mode:'read',referenceIds:[r.id]},202);
  assert.equal(sent.sessions[0].title,r.name);
  let last;
  for(let i=0;i<65;i++){
    last=(await api(base+'agent/state')).sessions[0].turns[0];
    if(['failed','completed'].includes(last.status))break;
    await wait(60);
  }
  assert.equal(last.status,'completed',last.error);
  assert(calls[0]>0);assert.equal(last.referenceOptions.compare,false);
  assert.equal(P.snapshot(P.dirOf(p.id)),before);assert.equal(last.git,undefined);
});
test('工具权限 · 只开放本次素材，采用静态图须进入补丁计划',async()=>{
  const {p,img}=make(),other=make();
  const opts={writable:true,references:[{id:img.id}]};
  const before=P.snapshot(P.dirOf(p.id));
  const tools=projectTools(p,{jobs:[]},'采用参考图',()=>{},opts);
  const read=JSON.parse(tools.call('read_reference',{id:img.id,section:0}));
  assert.match(read.text,/金色方块/);
  denied(()=>tools.call('read_reference',{id:other.img.id}),403);
  const readonly=projectTools(p,{jobs:[]},'分析',()=>{},{...opts,writable:false});
  denied(()=>readonly.call('prepare_reference_image',{id:img.id,index:0,name:'beacon'}),403);
  const none=projectTools(p,{jobs:[]},'分析',()=>{});
  assert(!none.tools.some(t=>t.name.includes('reference')));
  const asset=JSON.parse(await tools.call('prepare_reference_image',{id:img.id,index:0,name:'beacon'}));
  assert.match(asset.path,/^assets\/resources\/aigc\/images\/beacon-/);
  assert.equal(asset.hash,P.sha(png));
  assert.equal(P.snapshot(P.dirOf(p.id)),before);
  assert.equal(tools.pending.size,1);
  await assert.rejects(tools.call('prepare_reference_image',{id:img.id,index:2,name:'other'}),{status:415});
});
