'use strict';
// Real project files, context, checks, approvals, checkpoints and Agent logic.
// Only Codex responses and compiler results are scripted in these cases.
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {setTimeout:wait}=require('node:timers/promises');
const base=path.resolve(__dirname,'../.local/repair-tests');
fs.mkdirSync(base,{recursive:true});
const home=process.env.PLAYCRAFT_HOME=fs.mkdtempSync(path.join(base,'home-'));
const P=require('../server/project.cjs');
const {createAgent}=require('../server/agent.cjs');
P.initialize();
test.after(()=>{
  assert.equal(path.dirname(home),base);assert.match(path.basename(home),/^home-[\w-]{6}$/);
  assert.equal(fs.realpathSync.native(home),home);
  fs.rmSync(home,{recursive:true,maxRetries:4});
});
const script='assets/scripts/game/JellyBoard.ts';
const patch=(a,b)=>({answer:'修改记录 '+b,changes:[{path:script,before:'GOAL = '+a+',',after:'GOAL = '+b+','}]});
const completed=t=>['completed','failed','cancelled'].includes(t.status);
function fixture(t,steps,results){
  const p=P.makeProject('验收-'+P.shortId(),'jelly');
  const hash=()=>P.snapshot(P.dirOf(p.id)),file=path.join(P.dirOf(p.id),script);
  const orig=hash(),init=p.previewId=P.shortId(),calls=[],releases=[];
  // Undo only reuses an actual file whose digest matches its build record.
  const html=Buffer.from('<!doctype html><title>Before repair</title>');
  const previews=[{id:'applovin',filename:'before.html',format:'html',sha256:P.sha(html)}];
  fs.mkdirSync(path.join(P.buildDir(init),'preview'),{recursive:true});
  fs.writeFileSync(path.join(P.buildDir(init),'preview',previews[0].filename),html);
  const data={projects:[p],jobs:[{projectId:p.id,id:init,status:'success',mode:'preview',sourceHash:orig,previews}]};
  const queue={
    save(){},find:id=>data.jobs.find(j=>j.id===id),enqueue(project,mode){
      assert.equal(project,p);assert.equal(mode,'preview');assert.ok(results.length);
      const error=results.shift();
      const j={id:P.shortId(),projectId:p.id,sourceHash:hash(),mode,status:error?'failed':'success',stage:error?'编译失败':'已完成',error};
      if(!error)p.previewId=j.id;
      const dest=P.buildDir(j.id);
      fs.mkdirSync(dest);fs.writeFileSync(path.join(dest,'build.log'),'编译记录 '+j.id+' '+error);
      data.jobs.unshift(j);return j;
    }
  };
  let connected=false;
  const runtime={
    status:()=>({installed:true,authenticated:true,models:[]}),
    async run(args){
      const prompt=args.input(!connected)[0].text;
      connected=true;
      calls.push({prompt,hash:hash()});
      args.onEvent({type:'thread',threadId:'unit-thread',model:'unit-only'});
      args.onEvent({type:'turn',turnId:'unit-'+calls.length});
      if(!steps.length)throw Error('超出的调用');
      const step=steps.shift();
      const out=typeof step==='function'?await step({file,prompt}):step;
      return {text:JSON.stringify(out)};
    },release(key){releases.push(key);connected=false},stop(){connected=false}
  };
  const service=createAgent(data,queue,{runtime});
  t.after(()=>service.stop());
  const action=(op,fields)=>service.action(p,op,fields);
  const start=(mode='auto')=>action('turn',{requestId:'live-1',mode,message:'调整关卡并保留其余代码'});
  const until=async(filter=completed)=>{
    const end=Date.now()+25000;
    while(Date.now()<end){
      const view=service.view(p.id),turn=view.sessions[0]?.turns.at(-1);
      if(turn&&filter(turn))return turn;
      await wait(12);
    }
    assert.fail('会话超时');
  };
  return {p,hash,file,orig,init,calls,releases,data,start,action,until};
}
test('自动修复 · 无匹配的补丁不写入，收到原文件错误后重新提议且只编译一次',async t=>{
  const f=fixture(t,[patch(900,100),patch(28,35)],['']);
  await f.start();const r=await f.until();
  assert.equal(r.status,'completed',r.error);assert.equal(r.repairAttempts,1);
  assert.equal(r.jobIds.length,1);assert.equal(f.calls.length,2);
  assert.equal(f.calls[1].hash,f.orig);assert.match(f.calls[1].prompt,/未找到原始片段/);
  assert.equal(r.beforeHash,f.orig);assert.equal(r.afterHash,f.hash());
  assert.deepEqual(r.codexTurnIds,['unit-1','unit-2']);assert.equal(r.changes.length,1);
});
test('自动修复 · 把失败构建的日志和最新源码摘要交给后续调用，撤销跨越全部修复',async t=>{
  const f=fixture(t,[patch(28,31),patch(31,35)],['演练：缺少调用','']);
  await f.start();const r=await f.until();
  assert.equal(r.status,'completed',r.error);assert.equal(f.calls.length,2);
  assert.notEqual(f.calls[1].hash,f.orig);
  assert.ok(f.calls[1].prompt.includes(f.calls[1].hash));
  assert.ok(f.calls[1].prompt.includes('编译记录 '+r.jobIds[0]));
  assert.equal(f.data.jobs[1].status,'failed');assert.equal(f.data.jobs[0].status,'success');
  assert.equal(f.p.previewId,r.jobIds[1]);assert.equal(f.hash(),r.afterHash);
  assert.match(r.changes[0].diff,/GOAL = 28/);assert.match(r.changes[0].diff,/GOAL = 35/);
  await f.action('undo',{turnId:r.id});assert.equal(f.hash(),f.orig);assert.equal(f.p.previewId,f.init);
});
test('自动修复 · 失败时最多补救两次，保存旧预览和可恢复的失败差异',async t=>{
  const f=fixture(t,[patch(28,31),patch(31,32),patch(32,33),patch(33,34)],['A','B','C','']);
  await f.start();const r=await f.until();
  assert.equal(r.status,'failed');assert.equal(r.repairAttempts,2);assert.equal(f.calls.length,3);
  assert.equal(r.jobIds.length,3);assert.equal(f.p.previewId,f.init);assert.match(r.error,/未生效/);
  assert.equal(f.releases.length,1);assert.equal(r.afterHash,f.hash());assert.notEqual(f.hash(),f.orig);
  await f.action('undo',{turnId:r.id});assert.equal(f.hash(),f.orig);
});
test('自动修复 · 缺失引擎、权限或空间不会消耗后续模型调用',async t=>{
  for(const reason of ['尚未安装 Cocos 引擎','EPERM','磁盘空间不足']){
    const f=fixture(t,[patch(28,32),patch(32,38)],[reason,'']);
    await f.start();const r=await f.until();
    assert.equal(r.status,'failed');assert.equal(f.calls.length,1);
    assert.equal(f.p.previewId,f.init);assert.equal(r.jobIds.length,1);
  }
});
test('自动修复 · 确认模式每次写入都需新批准，拒绝第二次时保留已批准的改动',async t=>{
  const f=fixture(t,[patch(28,30),patch(30,31)],['演练错误','']);
  await f.start('edit');const a=await f.until(turn=>turn.status==='approval');
  const first=a.approval.id;
  assert.equal(f.hash(),f.orig);
  await f.action('respond',{turnId:a.id,approvalId:first,approved:true});
  const b=await f.until(turn=>turn.approval&&turn.approval.id!==first);
  assert.match(b.proposedChanges[0].diff,/GOAL = 31/);
  const second=b.approval.id;
  await assert.rejects(f.action('respond',{turnId:b.id,approvalId:first,approved:true}),e=>e.status===409);
  await f.action('respond',{turnId:b.id,approvalId:second,approved:false});
  const r=await f.until();assert.equal(r.status,'cancelled');assert(r.rejected);
  assert.equal(r.jobIds.length,1);assert.equal(f.hash(),f.calls[1].hash);
  assert.match(fs.readFileSync(f.file,'utf8'),/GOAL = 30/);
  await f.action('undo',{turnId:r.id});assert.equal(f.hash(),f.orig);
});
test('自动修复 · 模型响应前有人变更源码时不自动重试且不覆盖',async t=>{
  const f=fixture(t,[({file})=>{
    fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('GOAL = 28,','GOAL = 42,'));
    return patch(28,31);
  },patch(42,35)],[]);
  await f.start();const r=await f.until();
  assert.equal(r.status,'failed');assert.equal(f.calls.length,1);assert.equal(r.jobIds.length,0);
  assert.match(r.error,/源文件已变化/);assert.match(fs.readFileSync(f.file,'utf8'),/GOAL = 42/);
  assert.equal(f.p.previewId,f.init);
});
test('压缩记录 · 目标、补充和最新状态有界保留，明确说明省略的中间回合',()=>{
  const {compact,historyOf}=require('../server/agent-context.cjs');
  const turns=Array.from({length:40},(_,i)=>({id:String(i),status:'completed',message:(i?'调整 '+i:'原创小船任务')+'🌸'.repeat(400),
    answer:'答复 '+i+'🌈'.repeat(400),supplements:['限定 '+i],changes:[{path:'levels/'+i+'.json'}]}));
  const session={turns};const before=structuredClone(turns);
  compact(session);
  assert(session.summary.length<=10000);assert(session.summary.isWellFormed());
  assert.match(session.summary,/原创小船任务/);assert.match(session.summary,/中间省略/);
  assert.match(session.summary,/限定 39/);assert.match(session.summary,/levels\/39.json/);
  assert.deepEqual(historyOf(session).recent,[]);assert.deepEqual(session.turns,before);
});
test('压缩记录 · 跨压缩界线撤销后重新计算摘要，保留后续消息并可无损解除',async t=>{
  const f=fixture(t,[patch(28,34),{answer:'稍后的回答'}, {answer:'再次读取'}],['']);
  await f.start();
  const original=await f.until();
  assert.equal(original.status,'completed');
  const session=v=>v.sessions[0];
  const earlier=session(await f.action('compact',{}));
  assert.match(earlier.summary,/修改记录 34/);
  await f.action('turn',{message:'后续独立消息',mode:'read'});await f.until();
  const next=session(await f.action('undo',{turnId:original.id}));
  assert.match(next.summary,/已撤销/);assert.doesNotMatch(next.summary,/修改记录 34|后续独立消息/);
  assert.equal(next.compressedUntil,original.id);assert.equal(f.hash(),f.orig);
  const history=require('../server/agent-context.cjs').historyOf(next);
  assert.equal(history.recent.length,1);assert.equal(history.recent[0].user,'后续独立消息');
  const reset=session(await f.action('uncompact',{}));
  assert(!reset.compacted&&!reset.compressedUntil&&!reset.summary);assert.equal(reset.turns.length,2);
  await f.action('turn',{message:'检查完整记录',mode:'read'});const answer=await f.until();
  assert.equal(answer.status,'completed');assert.match(f.calls[2].prompt,/后续独立消息/);
  assert.match(f.calls[2].prompt,/已撤销/);assert.equal(f.hash(),f.orig);
});
