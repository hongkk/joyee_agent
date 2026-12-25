'use strict';
// Query both built-in MCP services using a per-run synthetic note. Only this
// note and public local documentation are used. No remote service is enabled.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
assert(process.argv.includes('--account'),'使用本机账号额度前请确认 --account。');
const dir=path.resolve(__dirname,'../.local');
fs.mkdirSync(dir,{recursive:true});const root=fs.mkdtempSync(path.join(dir,'mcp-live-'));
process.env.PLAYCRAFT_HOME=path.join(root,'home');
delete process.env.PLAYCRAFT_MCP_URL;delete process.env.PLAYCRAFT_MCP_TOOLS;
const {sha,snapshot}=require('../server/project.cjs');
const {createStudio}=require('../server/index.cjs');
const {openBrowser}=require('./browser.cjs');
const {setTimeout:wait}=require('node:timers/promises');
const prompt='请使用本工程的 MCP 工具 mcp_memory_find 搜索“启航”，并用 mcp_docs_search 查“AppLovin”。只告诉我笔记中规定的启航色号和 AppLovin 的 Cocos 成品格式。不要修改任何内容。';
async function run(){
  console.log(path.basename(root));
  const app=createStudio({demo:false});await new Promise(r=>app.listen(0,'127.0.0.1',r));
  const browser=await openBrowser(),page=await browser.newPage({viewport:{width:1680,height:960}});
  const base='http://127.0.0.1:'+app.address().port;
  async function api(url,body){
    const r=await fetch(base+url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    const json=await r.json();assert(r.ok,json.error);return json;
  }
  const result={prompt,checks:[],errors:[]};
  const save=()=>fs.writeFileSync(path.join(root,'test.json'),JSON.stringify(result,null,2)+'\n');
  const pass=v=>{result.checks.push(v);console.log(v);save()};
  const shot=name=>page.screenshot({path:path.join(root,name+'.png')});
  async function until(test,ms=240000){
    const start=Date.now();
    while(Date.now()<start+ms){const ok=await test();if(ok)return ok;await wait(400)}
    throw Error('等待回合超时');
  }
  try{
    page.on('pageerror',e=>result.errors.push(e.message.slice(0,240)));
    const {project}=await api('/api/projects',{name:'航海笔记与本机文档',kind:'starter',build:false});
    const prefix='/api/projects/'+project.id+'/';
    const state=()=>api(prefix+'agent/state'),options=prefix+'mcp/config';
    const first=await api(options);
    assert(!first.catalog.find(r=>r.id==='remote').available);
    result.before=snapshot(project.directory);
    const colour='#'+sha(project.id).slice(0,6).toUpperCase();
    result.notes='码头栏杆使用木色。\n本局启航色指定为 '+colour+'。\n渡船外观为海鸥主题。';
    const saved=await api(options,{revision:first.revision,config:{mcpServers:{memory:{enabled:true,notes:result.notes},docs:{enabled:true}}}});
    await page.goto(base+'/agent?workspace='+project.id+'&view=dist');
    await page.locator('#chat-input').waitFor();
    const cli=await until(async()=>{const {cli}=await state();return !cli.checking&&cli});
    assert(cli.installed&&cli.authenticated!==false);
    const permission=page.locator('[aria-label="Agent 权限"]').first();
    if(!(await permission.innerText()).includes('只读')){
      await permission.click();await page.getByText('只读',{exact:true}).last().click();
    }
    await page.locator('#chat-input').fill(prompt);
    await page.locator('#chat-send[data-action=send]').click();
    const t=await until(async()=>{
      const s=await state(),t=s.sessions.find(v=>v.id===s.currentId)?.turns.at(-1);
      if(!t)return;
      assert(!['failed','cancelled','approval'].includes(t.status),t.error||t.status);
      if(t.status==='completed')return t;
    });
    await wait(550);await shot('answer');
    assert(t.mode==='read'&&t.threadId&&t.codexTurnId);
    Object.assign(result,{model:t.model,answer:t.answer,actions:t.activity.filter(e=>e.tool).map(e=>({tool:e.tool,status:e.status})),
      after:snapshot(project.directory),thread:sha(t.threadId).slice(0,16),turn:sha(t.codexTurnId).slice(0,16)});
    assert(['mcp_memory_find','mcp_docs_search'].every(name=>result.actions.some(x=>x.tool===name&&x.status==='completed')));
    pass('真实只读回合调用了项目笔记和文档两个本机 MCP 子进程');
    assert(result.answer.toUpperCase().includes(colour.slice(1))&&/html/i.test(result.answer));
    assert.equal(result.after,result.before);
    assert.equal((await api('/api/state')).jobs.length,0);
    pass('随机色号及 Cocos HTML 格式同时吻合，工程字节和构建清单未变');
    await api(options,{revision:saved.revision,config:first.config});
    assert.equal((await state()).cli.residentSessions,0);
    assert.deepEqual((await api(options)).config,first.config);
    assert.deepEqual(result.errors,[]);
    pass('撤销启用后，工具配置清空且当前模型线程已释放');
  }catch(e){result.failure=e.message.slice(0,200);save();await shot('failure').catch(()=>{});throw e}
  finally{await browser.close();app.stop()}
}
run().catch(e=>{console.error(e.stack.slice(0,560));process.exitCode=1});
