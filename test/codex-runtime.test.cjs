'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter,once}=require('node:events');
const {setImmediate:tick}=require('node:timers/promises');
const path=require('node:path'),fs=require('node:fs');
const parent=path.resolve(__dirname,'../.local/codex-tests');
fs.mkdirSync(parent,{recursive:true});
const home=fs.mkdtempSync(path.join(parent,'mock-'));
process.env.PLAYCRAFT_HOME=home;
const {createRuntime}=require('../server/codex-runtime.cjs');
const {Rpc,cleanError,cliEnv}=require('../server/codex.cjs');
const {AppError}=require('../server/project.cjs');
const unsupported=e=>e.status===503;
test.after(()=>{
  assert.equal(fs.realpathSync.native(home),home);assert.equal(path.dirname(home),parent);
  assert.match(path.basename(home),/^mock-[\w-]{6}$/);
  fs.rmSync(home,{recursive:true,maxRetries:3});
});
function fixture(options={}){
  const rows=[],sent=[],events=[],calls=[],signals=new EventEmitter();
  let fallback=0,thread=0,turn=0;
  class LocalRpc extends EventEmitter{
    constructor(file,cwd){super();this.cwd=cwd;rows.push(this);this.closed=false}
    async init(){return 'test'}
    async request(method,params){
      sent.push({method,params});signals.emit(method,params);
      switch(method){
        case 'account/read':
          assert.equal(params.refreshToken,false);
          if(options.fallback)throw Error('unavailable');
          return {account:{type:options.offline?'unknown':'chatgpt',email:'example@invalid',planType:'demo'}};
        case 'model/list':return {data:[{model:'sample',isDefault:true,defaultReasoningEffort:'low',
          supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'medium'}]}, {model:'hidden',hidden:true}]};
        case 'thread/start':
          this.id='thread-'+(++thread);return {model:'sample',thread:{id:this.id,ephemeral:true},
            approvalPolicy:'never',sandbox:{type:'readOnly'},cwd:this.cwd,...options.patch};
        case 'turn/start':
          this.turnId='turn-'+(++turn);
          this.event('turn/started',{turn:{id:this.turnId}});
          return {turn:{id:this.turnId}};
        case 'turn/steer':return {turnId:this.turnId};
        case 'turn/interrupt':this.finish('interrupted');return {};
        default:throw Error('unexpected request');
      }
    }
    event(name,p){this.emit('event',name,{threadId:this.id,turnId:this.turnId,...p})}
    finish(status='completed'){this.event('turn/completed',{turn:{id:this.turnId,status}})}
    end(){if(!this.closed){this.closed=true;this.emit('close',new AppError('模拟关闭',503))}}
  }
  const runtime=createRuntime({file:'test',RpcClass:LocalRpc,statusFallback:async()=>{fallback++;return true}});
  const controller=new AbortController();
  const key='project-a/session-a';
  const run=(params={})=>runtime.run({key,signal:controller.signal,onEvent:e=>events.push(e),
    tools:[{name:'read_file'}],schema:{type:'object'},input:fresh=>[{type:'text',text:fresh?'首轮':'继续'}],
    callTool:name=>{calls.push(name);return 'ok'},...params});
  const start=async params=>{
    const started=once(signals,'turn/start'),response=run(params);
    await started;await tick();return {rpc:rows.at(-1),response};
  };
  return {sent,events,rows,calls,run,start,controller,runtime,key,get fallback(){return fallback}};
}
test('CLI 状态合并并发探测，仅公开当前可用名称，账号信息不出探测器',async t=>{
  const f=fixture();t.after(()=>f.runtime.stop());
  const [a,b]=await Promise.all([f.runtime.inspect(),f.runtime.inspect()]);
  assert.deepEqual(a,b);assert.equal(f.rows.length,1);
  assert.equal(a.models.length,1);assert.equal(a.defaultModel,'sample');assert.equal(a.authenticated,true);
  assert(!JSON.stringify(a).includes('example@invalid'));assert(!JSON.stringify(a).includes('planType'));
  assert.equal(f.fallback,0);
});
test('只在 account/read 出错时读取一次登录状态，不覆盖确认为未登录的结果',async t=>{
  const a=fixture({fallback:true}),b=fixture({offline:true});
  t.after(()=>{a.runtime.stop();b.runtime.stop()});
  assert.equal((await a.runtime.inspect()).authenticated,true);assert.equal(a.fallback,1);
  assert.equal((await b.runtime.inspect()).authenticated,false);assert.equal(b.fallback,0);
  await assert.rejects(b.run(),e=>e.status===403);
  assert.equal(b.sent.some(r=>r.method==='thread/start'),false);
});
test('缺少只读、禁止提权、临时线程、线程号或固定目录任一确认时，不会生成工程输入',async t=>{
  for(const patch of [{sandbox:{}},{approvalPolicy:'prompt'},{thread:{id:'demo'}},{thread:{ephemeral:true}},{cwd:home}]){
    const f=fixture({patch});t.after(()=>f.runtime.stop());
    let observed=0;
    await assert.rejects(f.run({input:()=>{observed++;return []}}),unsupported);
    assert.equal(observed,0);assert.equal(f.sent.some(r=>r.method==='turn/start'),false);
    assert(f.rows.every(r=>r.closed));
  }
});
test('单一线程支持连续回合，工具范围变化时释放并带入新上下文',async t=>{
  const f=fixture();t.after(()=>f.runtime.stop());await f.runtime.inspect();
  let {rpc,response}=await f.start({model:'sample',effort:'low'});
  const cfg=f.sent.find(x=>x.method==='thread/start').params;
  assert(cfg.ephemeral&&cfg.isolatedDynamicTools);
  assert.deepEqual(cfg.environments,[]);assert.deepEqual(cfg.selectedCapabilityRoots,[]);
  rpc.event('item/agentMessage/delta',{delta:'真实'});rpc.event('item/agentMessage/delta',{delta:'事件'});
  rpc.event('item/agentMessage/delta',{threadId:'foreign',delta:'不应出现'});
  rpc.event('item/reasoning/textDelta',{delta:'不应出现'});
  rpc.event('item/completed',{item:{type:'agentMessage',text:'最后答复'}});
  rpc.finish();assert.equal((await response).text,'最后答复');
  assert(!JSON.stringify(f.events).includes('不应出现'));
  assert(f.events.some(e=>e.text==='真实事件'));
  const prev=rpc;
  ({rpc,response}=await f.start());
  assert.equal(rpc,prev);rpc.finish();await response;
  ({rpc,response}=await f.start({tools:[]}));
  assert.notEqual(rpc,prev);assert(prev.closed);
  rpc.finish();await response;
  assert.deepEqual(f.sent.filter(x=>x.method==='turn/start').map(x=>x.params.input[0].text),['首轮','继续','首轮']);
  assert.equal(f.runtime.releaseProject('project-b'),0);
  assert.equal(f.runtime.status('project-a').residentSessions,1);
  assert.equal(f.runtime.releaseProject('project-a'),1);assert(rpc.closed);
});
test('工具只接受正确项目线程、回合与可见工具清单，模型不得请求命令、写文件或额外目录',async t=>{
  const f=fixture();t.after(()=>f.runtime.stop());
  const {rpc,response}=await f.start();
  const params={threadId:rpc.id,turnId:rpc.turnId,tool:'read_file',arguments:{}};
  for(const x of [{threadId:'other'},{turnId:'other'},{tool:'write_file'}])assert(!(await rpc.onTool({...params,...x})).success);
  assert((await rpc.onTool(params)).success);assert.deepEqual(f.calls,['read_file']);
  for(const method of ['item/commandExecution/requestApproval','item/fileChange/requestApproval'])
    assert.deepEqual(await Rpc.prototype.handleRequest.call({},{method}),{decision:'decline'});
  assert.deepEqual(await Rpc.prototype.handleRequest.call({},{method:'item/permissions/requestApproval'}),{permissions:{},scope:'turn'});
  rpc.finish();await response;
});
test('追加与停止锁定当前回合，忙碌时不能释放或替换线程',async t=>{
  const f=fixture();t.after(()=>f.runtime.stop());
  const {rpc,response}=await f.start();
  assert.throws(()=>f.runtime.releaseProject('project-a'),e=>e.status===409);
  await assert.rejects(f.run({tools:[]}),e=>e.status===409);
  await f.runtime.steer(f.key,'更多要求');
  assert.equal(f.sent.at(-1).params.expectedTurnId,rpc.turnId);
  f.controller.abort();await assert.rejects(response,e=>e.status===409);
  assert(rpc.closed);assert.equal(f.runtime.status('project-a').residentSessions,0);
});
test('异常输入或不支持的模型强度不留进程；公开错误和环境变量仅保留必要信息',async t=>{
  const f=fixture();t.after(()=>f.runtime.stop());await f.runtime.inspect();
  await assert.rejects(f.run({model:'missing'}),e=>e.status===409);
  await assert.rejects(f.run({model:'sample',effort:'unsupported'}));
  await assert.rejects(f.run({input:()=>{throw new Error('fixture')}}),/fixture/);
  assert(f.rows.every(r=>r.closed));
  assert(!cleanError('https://example.invalid/trace Bearer fixture access_token=fixture').includes('fixture'));
  for(const k of ['NODE_OPTIONS','OPENAI_API_KEY','PLAYCRAFT_MCP_URL','PLAYCRAFT_MEDIA_TOKEN'])assert(!(k in cliEnv()));
});
