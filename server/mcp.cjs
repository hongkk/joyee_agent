'use strict';
const fs=require('node:fs'),path=require('node:path');
const {AppError,assert,dirOf,home,jsonWrite,readJSON,sha}=require('./project.cjs');
const {withService,endpoint}=require('./mcp-transport.cjs');
const {describe}=require('./mcp-sidecar.cjs');
const names=['memory','docs','remote'];
const obj=v=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const looksPrivate=v=>/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:\bauthorization|\bpassword|\baccess_token|\bapi[_-]?key)\s*["']?\s*[:=]|\bbearer\s+[a-z0-9_.-]{12}|\bsk-[a-z0-9_-]{18})/i.test(v);
function validate(value,saving=true){
  assert(obj(value)&&Object.keys(value).length===1&&obj(value.mcpServers),'配置需要一个 mcpServers 对象。');
  const servers=value.mcpServers;
  assert(Object.keys(servers).every(n=>names.includes(n)),'当前只支持已登记的 MCP 服务。');
  const clean={};
  for(const id of names){
    if(!Object.hasOwn(servers,id))continue;
    const data=servers[id];
    assert(obj(data)&&typeof data.enabled==='boolean'&&Object.keys(data).every(k=>k==='enabled'||(id==='memory'&&k==='notes')),
      '配置仅接受启用状态及 Memory 项目笔记，不能设置命令或凭据。');
    const item={enabled:data.enabled};
    if(id==='memory'){
      const notes=data.notes===undefined?'':data.notes;
      assert(typeof notes==='string'&&notes.length<=6000&&notes.isWellFormed()&&!notes.includes('\0'),'项目笔记不能超过 6000 字符。');
      assert(!looksPrivate(notes),'不要将密钥、令牌或密码保存在项目笔记中。');
      item.notes=notes;
    }
    if(saving&&id==='remote'&&data.enabled)assert(endpoint(),'机主尚未预设文档服务及允许使用的工具。',409);
    clean[id]=item;
  }
  return {mcpServers:clean};
}
function catalog(){
  const ext=endpoint();
  return [
    {id:'memory',name:'Memory 本地',description:'搜索此项目中由你填写的设计笔记，不能自行改写笔记。'},
    {id:'docs',name:'PlayCraft 文档',description:'查找本机 SDK 用法、渠道格式与技能摘要。'},
    {id:'remote',name:'远程文档服务',description:'按机主预设查询本机文档服务，只接受只读查询工具。'}
  ].map(i=>({...i,available:i.id!=='remote'||!!ext,
    transport:i.id==='remote'?'http':'stdio',tools:i.id==='remote'?(ext?.tools||[]):[describe(i.id).name],
    reason:i.id==='remote'&&!ext?'机主尚未设置 PLAYCRAFT_MCP_URL 和 PLAYCRAFT_MCP_TOOLS。':''}));
}
function settingsFile(id) {
  dirOf(id);
  return path.join(home,'.agent','projects',id,'mcp.json');
}
function load(id) {
  const file=settingsFile(id);
  if(!fs.existsSync(file))return {mcpServers:{}};
  const stat=fs.lstatSync(file);
  assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&stat.size<=50000,'MCP 配置文件不符合本机要求。',409);
  return validate(readJSON(file),false);
}
const hashOf=config=>sha(JSON.stringify(config));
function view(id){
  const config=load(id);
  return {revision:hashOf(config),config,catalog:catalog()};
}
function trusted(tools,id,remote){
  if(id!=='remote'){
    const expected=describe(id);
    assert(tools.length===1&&JSON.stringify(tools[0])===JSON.stringify(expected),'本机服务能力与当前版本不匹配。',502);
    return [{name:expected.name,description:expected.description}];
  }
  const selected=remote.tools.map(name=>{
    const entries=tools.filter(x=>x?.name===name);
    assert(entries.length===1,'文档服务没有唯一提供登记的工具。',502);
    const spec=entries[0],schema=spec.inputSchema;
    assert(spec.annotations?.readOnlyHint===true&&spec.annotations?.destructiveHint!==true&&
      schema?.type==='object'&&schema.properties?.query?.type==='string'&&
      (!schema.required||Array.isArray(schema.required)&&schema.required.every(k=>k==='query')),
      '登记的文档工具必须接受 query 字符串并声明只读。',502);
    return {name,description:'机主预先允许的只读文档查询'};
  });
  return selected;
}
async function check(id){
  assert(names.includes(id),'服务名称不受支持。');
  const tools=await withService(id,{},async c=>trusted(c.tools,id,c.remote));
  return {id,tools,transport:id==='remote'?'http':'stdio'};
}
async function handle(ctx){
  const {project:{id},req,op,json}=ctx;
  if(req.method==='GET'&&op==='config')return json(view(id));
  if(req.method==='POST'&&op==='config'){
    const b=await ctx.body(48000);
    assert(!ctx.busy(),'本项目还有任务，请等待它结束后再保存。',409);
    const next=validate(b.config);
    assert(view(id).revision===b.revision,'配置已在其他窗口更新，请重新打开。',409);
    // A thread must never inherit an obsolete set of tools or earlier notes.
    ctx.assistant?.runtime?.releaseProject?.(id);
    const file=settingsFile(id);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    jsonWrite(file,next);
    return json(view(id));
  }
  if(req.method==='POST'&&op==='test'){
    const b=await ctx.body(1024);
    assert(Object.keys(b).length===1&&typeof b.id==='string','只允许选择当前工作台服务。');
    return json(await check(b.id));
  }
  throw new AppError('没有此 MCP 操作。',404);
}
function bind(projectId,prompt,record,signal){
  const file=settingsFile(projectId);
  const empty={tools:[]};
  if(!fs.existsSync(file))return empty;
  const config=load(projectId);
  const tools=[],entries=new Map();
  for(const srv of catalog()){
    const {id}=srv,row=config.mcpServers[id];
    if(!row?.enabled||!srv.available)continue;
    if(id==='remote'&&!/MCP|远程文档/i.test(prompt||''))continue;
    for(const actual of srv.tools){
      const name=id==='remote'?'mcp_remote_'+actual:'mcp_'+actual;
      const spec={name,type:'function',description:id==='remote'?
        '仅在用户明确要求查询已登记的 MCP 文档服务时调用。query 只提供必要查询词，不发送会话、凭据、工程文件或笔记。':
        describe(id).description,
        inputSchema:{type:'object',properties:{query:{type:'string',maxLength:256}},required:['query'],additionalProperties:false}};
      tools.push(spec);entries.set(name,{id,actual,label:srv.name});
    }
  }
  async function call(name,args){
    const target=entries.get(name);
    assert(target,'该项目未启用此 MCP 工具。',403);
    const {id,actual,label}=target;
    try{
      assert(obj(args)&&Object.keys(args).length===1&&typeof args.query==='string'&&args.query.length<=256&&
        args.query.isWellFormed()&&!looksPrivate(args.query)&&!args.query.includes('\0'),'查询词无效。');
      const current=()=>assert(hashOf(config)===hashOf(load(projectId)),'项目工具配置已变化，请重新发送。',409);
      current();
      const answer=await withService(id,{signal},async c=>{
        assert(trusted(c.tools,id,c.remote).some(x=>x.name===actual),'当前工具不可用。',403);
        current();
        const input={query:args.query};
        if(id==='memory')input.notes=config.mcpServers.memory.notes;
        const response=await c.request('tools/call',{name:actual,arguments:input});
        assert(!response.isError&&Array.isArray(response.content),'文档工具未返回可用结果。',502);
        const text=response.content.filter(x=>x?.type==='text'&&typeof x.text==='string').map(x=>x.text).join('\n').slice(0,8000);
        assert(text&&!looksPrivate(text),'工具返回内容为空或含有敏感字段，已停止。',502);
        current();
        return JSON.stringify({kind:'reference',source:actual,content:text});
      });
      if(!signal?.aborted)record(name,label,actual+' · 查询完成','completed');
      return answer;
    }catch(e){
      if(!signal?.aborted)record(name,label,actual+' · 未完成','failed');
      throw e;
    }
  }
  return {tools,call};
}
module.exports={handle,bind,validate,check,view};
