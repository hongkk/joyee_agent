'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const test=require('node:test'),assert=require('node:assert/strict');
const {once}=require('node:events');
const parent=path.resolve(__dirname,'../.local/mcp-tests');
fs.mkdirSync(parent,{recursive:true});
const home=fs.mkdtempSync(path.join(parent,'check-'));
process.env.PLAYCRAFT_HOME=home;
delete process.env.PLAYCRAFT_MCP_URL;delete process.env.PLAYCRAFT_MCP_TOOLS;
const {createStudio}=require('../server/index.cjs');
const {snapshot}=require('../server/project.cjs');
const {projectTools}=require('../server/agent-tools.cjs');
const {endpoint,withService}=require('../server/mcp-transport.cjs');
const mcp=require('../server/mcp.cjs');
const {PROTOCOL}=require('../server/mcp-sidecar.cjs');
let base,app,project,second,source;
const setup={mcpServers:{memory:{enabled:true,notes:'家园采用雾蓝主色。\n星桥的目标为 36 颗。'},docs:{enabled:true}}};
const status=n=>e=>e.status===n;
const tools=(p=project,message='请用 MCP 搜索星桥',record=()=>{},signal)=>projectTools(p,{jobs:[]},message,record,{signal});
async function request(path,body,want=200){
  const r=await fetch(base+path,body?{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{});
  const v=await r.json();
  assert.equal(r.status,want,v.error);return v;
}
const op=(key,params,code,p=project)=>request('/api/projects/'+p.id+'/mcp/'+key,params,code);
test.before(async()=>{
  app=createStudio({demo:false,agentOptions:{file:null}});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  base='http://127.0.0.1:'+app.address().port;
  project=(await request('/api/projects',{name:'雾蓝',kind:'starter',build:false},201)).project;
  second=(await request('/api/projects',{name:'向阳',kind:'starter',build:false},201)).project;
  source=snapshot(project.directory);
});
test.after(async()=>{
  if(project)assert.equal(snapshot(project.directory),source);
  app?.stop();
  assert.equal(fs.realpathSync.native(home),home);assert.equal(path.dirname(home),parent);
  assert.match(path.basename(home),/^check-[\w-]{6}$/);
  fs.rmSync(home,{recursive:true,maxRetries:3});
});
test('空配置不注册额外工具，不允许地址、命令、未知标识、超长或私密笔记',async()=>{
  const first=await op('config');
  assert.deepEqual(first.config,{mcpServers:{}});
  assert(!first.catalog[2].available);
  assert(!tools().tools.some(t=>t.name.startsWith('mcp_')));
  for(const mcpServers of [
    {example:{enabled:true}}, {memory:{enabled:true,command:'ignored'}},
    {docs:{enabled:true,url:'not-accepted'}},{memory:{enabled:true,notes:'A'.repeat(6001)}},
    {memory:{enabled:true,notes:'password=example'}},{remote:{enabled:'yes'}},
  ])await op('config',{revision:first.revision,config:{mcpServers}},400);
  await op('config',{revision:first.revision,config:{mcpServers:{remote:{enabled:true}}}},409);
  await op('test',{id:'docs',notes:'not-accepted'},400);
  assert.equal((await op('config')).revision,first.revision);
});
test('真实 stdio 初始化，检查工具清单，按项目保存并拒绝过期写入',async()=>{
  for(const [id,name] of [['memory','memory_find'],['docs','docs_search']]){
    const info=await op('test',{id});
    assert.equal(info.transport,'stdio');assert.equal(info.tools[0].name,name);
  }
  const first=await op('config');
  const next=await op('config',{revision:first.revision,config:setup});
  assert.notEqual(first.revision,next.revision);
  await op('config',{revision:first.revision,config:{mcpServers:{}}},409);
  assert.deepEqual((await op('config')).config,setup);
  assert.deepEqual((await op('config',null,200,second)).config,{mcpServers:{}});
});
test('隔离进程读笔记和交付表，工具日志仅有摘要，不允许从模型替换笔记',async()=>{
  const log=[],provider=tools(project,'MCP',(...args)=>log.push(args));
  assert.equal(provider.tools.filter(t=>t.name.startsWith('mcp_')).length,2);
  const v=JSON.parse(await provider.call('mcp_memory_find',{query:'星桥'}));
  assert.match(v.content,/36/);assert(!v.content.includes('雾蓝'));
  const d=JSON.parse(await provider.call('mcp_docs_search',{query:'applovin'}));
  assert.match(d.content,/AppLovin.*Cocos HTML/);
  assert(!JSON.stringify(log).includes('星桥'));
  assert.equal(log.filter(t=>t[3]==='completed').length,2);
  await assert.rejects(provider.call('mcp_memory_find',{query:'',notes:'new'}),status(400));
  assert.throws(()=>tools(second).call('mcp_memory_find',{query:''}),status(403));
  assert(!provider.tools.some(t=>t.name==='prepare_image'));
});
test('保存新配置立即停用旧工具，任务繁忙时不变更配置',async()=>{
  const old=tools();
  await assert.rejects(mcp.handle({project,op:'config',req:{method:'POST'},body:async()=>({}),busy:()=>true}),status(409));
  const {revision}=await op('config');
  await op('config',{config:{mcpServers:{memory:{enabled:false}}},revision});
  await assert.rejects(old.call('mcp_memory_find',{query:'星桥'}),status(409));
  assert(!tools().tools.some(t=>t.name.startsWith('mcp_')));
});
test('启用条件仅接受机主配置的本机服务和明确的工具名单',()=>{
  for(const url of ['https://example.invalid/mcp','http://localhost:3000/mcp','http://127.0.0.1:90/mcp','http://127.0.0.1:3333/mcp?test=1'])
    assert.equal(endpoint({PLAYCRAFT_MCP_URL:url,PLAYCRAFT_MCP_TOOLS:'find'}),null);
  assert.equal(endpoint({PLAYCRAFT_MCP_URL:'http://127.0.0.1:3333/mcp'}),null);
});
async function withHttp(options,run){
  const calls=[];
  const testServer=http.createServer(async(req,res)=>{
    const finish=(n=202)=>{res.writeHead(n);res.end()};
    if(req.method==='DELETE'){calls.push({method:'close',session:req.headers['mcp-session-id']});return finish(204)}
    let raw='';for await(const content of req)raw+=content;
    const request=JSON.parse(raw);
    calls.push({method:request.method,session:req.headers['mcp-session-id'],params:request.params,version:req.headers['mcp-protocol-version']});
    if(request.method==='notifications/initialized')return finish();
    if(options.offline)return finish(503);
    if(options.pause)return;
    let value;
    if(request.method==='initialize'){
      value={protocolVersion:options.protocol||PROTOCOL,capabilities:{tools:{}},serverInfo:{name:'sample',version:'0.1'}};
      res.setHeader('mcp-session-id','sample-one');
    }
    if(request.method==='tools/list')value={tools:[
      {name:'search',inputSchema:{type:'object',properties:{query:{type:'string'}},required:['query']},annotations:{readOnlyHint:!options.unsafe}},
      {name:'unused'}]};
    if(request.method==='tools/call')value={content:[{type:'text',text:options.response||'烘焙雾蓝图标的说明'}]};
    const message=JSON.stringify({jsonrpc:'2.0',id:request.id,result:value});
    if(options.sse&&request.method==='tools/call'){
      res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8'});
      res.write(': trace\r\n\r\nevent: message\r\ndata: '+message.slice(0,30));
      res.end(message.slice(30)+'\r\n\r\n');return;
    }
    res.writeHead(200,{'Content-Type':'application/json'});res.end(message);
  });
  testServer.listen(0,'127.0.0.1');await once(testServer,'listening');
  process.env.PLAYCRAFT_MCP_URL='http://127.0.0.1:'+testServer.address().port+'/mcp';
  process.env.PLAYCRAFT_MCP_TOOLS='search';
  try{return await run(calls)}
  finally{
    delete process.env.PLAYCRAFT_MCP_URL;delete process.env.PLAYCRAFT_MCP_TOOLS;
    testServer.close();testServer.closeAllConnections();
  }
}
test('回环 MCP 仅在本轮明确请求时注册，初始化、白名单、JSON、分段 SSE 与会话释放',async()=>{
  for(const sse of [false,true]){
    await withHttp({sse},async calls=>{
      await op('config',{revision:(await op('config')).revision,config:{mcpServers:{remote:{enabled:true}}}});
      assert(!tools(project,'开始做游戏').tools.some(t=>t.name==='mcp_remote_search'));
      const t=tools();assert.deepEqual(t.tools.filter(t=>t.name.startsWith('mcp_')).map(t=>t.name),['mcp_remote_search']);
      const result=JSON.parse(await t.call('mcp_remote_search',{query:'图标'}));
      assert.match(result.content,/雾蓝/);
      assert.deepEqual(calls.map(c=>c.method),['initialize','notifications/initialized','tools/list','tools/call','close']);
      assert(calls.slice(1).every(x=>x.session==='sample-one'));
      assert(calls.slice(1,4).every(x=>x.version===PROTOCOL));
      assert.deepEqual(calls[3].params,{name:'search',arguments:{query:'图标'}});
      assert(!JSON.stringify(calls).includes(project.id));
    });
  }
});
test('不兼容协议、未声明只读、网络错误、超时及中止都有明确结果',async()=>{
  for(const options of [{protocol:'unsupported'},{unsafe:true},{offline:true}])
    await withHttp(options,()=>assert.rejects(mcp.check('remote'),status(502)));
  await withHttp({pause:true},async()=>{
    await assert.rejects(withService('remote',{timeout:120},()=>{}),status(504));
    const abort=new AbortController();
    const pending=tools(project,'远程文档',()=>{},abort.signal).call('mcp_remote_search',{query:'文档'});
    abort.abort();await assert.rejects(pending,status(409));
  });
});
test('工程源码、源包及第二个项目的可见资料中都没有笔记',async()=>{
  const {revision}=await op('config');await op('config',{revision,config:setup});
  const workspace=JSON.stringify(await request('/api/state'));
  assert(!workspace.includes('雾蓝主色'));
  assert(!JSON.stringify(await op('config',null,200,second)).includes('雾蓝主色'));
  assert.equal(snapshot(project.directory),source);
  const bytes=Buffer.from(await (await fetch(base+'/api/projects/'+project.id+'/source.zip')).arrayBuffer());
  const files=require('fflate').unzipSync(bytes);
  assert(Object.keys(files).length>5);
  assert(!Object.entries(files).some(([file,data])=>file.includes('mcp.json')||Buffer.from(data).includes('雾蓝主色')));
});
