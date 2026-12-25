
'use strict';
// Full shell, ephemeral projects, real settings endpoints. Simulated network
// failures are labelled separately. This test never submits an Agent turn.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {once}=require('node:events');
const base=path.resolve(__dirname,'../.local/mcp-ui');
fs.mkdirSync(base,{recursive:true});
const home=fs.mkdtempSync(path.join(base,'test-'));
process.env.PLAYCRAFT_HOME=home;
delete process.env.PLAYCRAFT_MCP_URL;
delete process.env.PLAYCRAFT_MCP_TOOLS;
const {createStudio}=require('../server/index.cjs');
const {openBrowser}=require('./browser.cjs');
// Local test double for the optional host-provisioned endpoint. It exposes
// only its own mock tool list. No cloud service, credentials or real projects.
async function withLocalDocs(test){
  const methods=[];
  let readable=true;
  const fixture=require('node:http').createServer(async(req,res)=>{
    try{
      let data='';
      for await(const chunk of req)data+=chunk;
      const packet=JSON.parse(data);
      methods.push(packet.method);
      const send=result=>{
        res.writeHead(200,{'content-type':'application/json'});
        res.end(JSON.stringify({jsonrpc:'2.0',id:packet.id,result}));
      };
      if(packet.method==='initialize')return send({protocolVersion:packet.params.protocolVersion,
        capabilities:{tools:{}},serverInfo:{name:'read-only-ui-fixture',version:'1'}});
      if(packet.method==='notifications/initialized'){res.writeHead(202);return res.end()}
      if(packet.method==='tools/list')return send({tools:[{name:'search',annotations:{readOnlyHint:readable},
        inputSchema:{type:'object',properties:{query:{type:'string'}},required:['query']}}]});
      res.writeHead(405);res.end();
    }catch{res.writeHead(400);res.end()}
  });
  fixture.listen(0,'127.0.0.1');await once(fixture,'listening');
  process.env.PLAYCRAFT_MCP_URL='http://127.0.0.1:'+fixture.address().port+'/docs';
  process.env.PLAYCRAFT_MCP_TOOLS='search';
  try{await test(methods,()=>{readable=false})}
  finally{
    delete process.env.PLAYCRAFT_MCP_URL;
    delete process.env.PLAYCRAFT_MCP_TOOLS;
    fixture.close();fixture.closeAllConnections();
  }
}
async function main(){
  const app=createStudio({demo:false});
  app.listen(0,'127.0.0.1');
  let browser,page;
  const steps=[],errors=[],tests=[],snapshots=[],posts=[];
  let outside=0;
  const ok=(label,info={})=>{steps.push({label,...info});console.log('OK',label)};
  try{
    await once(app,'listening');
    const origin='http://127.0.0.1:'+app.address().port;
    const api=async(url,data)=>{
      const res=await fetch(origin+url,data?{method:'POST',body:JSON.stringify(data),headers:{'content-type':'application/json'}}:{});
      assert.ok(res.ok,'Local API error '+res.status+' for '+url);
      return res.json();
    };
    const create=async name=>(await api('/api/projects',{kind:'jelly',build:false,name})).project;
    const p=await create('MCP 配置验证'),other=await create('项目隔离');
    const endpoint=id=>'/api/projects/'+id+'/mcp/config';
    const config=()=>api(endpoint(p.id));
    const url=origin+'/agent?workspace='+p.id+'&environment=local&view=skills';
    browser=await openBrowser();
    page=await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(9000);
    await page.route('**/*',route=>{
      const to=new URL(route.request().url());
      if(to.origin!==origin&&['https:','http:'].includes(to.protocol)){
        outside++;
        return route.abort();
      }
      return route.continue();
    });
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{
      if(r.method()!=='POST')return;
      const route=new URL(r.url()).pathname;
      posts.push(route);
      if(route.endsWith('/mcp/test')){
        const data=r.postDataJSON();
        assert.deepEqual(Object.keys(data),['id']);
        tests.push(data.id);
      }
    });
    const dialog=page.locator('dialog.pc-mcp-dialog[open]');
    const action=(key,who=dialog)=>who.locator('[data-mcp="'+key+'"]').first();
    const card=id=>dialog.locator('article[data-id="'+id+'"]');
    const mode=name=>dialog.getByRole('tab',{name,exact:true});
    const raw=dialog.locator('textarea[data-editor]'),note=dialog.locator('[data-notes]');
    const feedback=dialog.locator('[role=alert]');
    const saved=()=>dialog.getByText('配置已保存，Codex 将在下一轮对话使用。',{exact:true}).waitFor();
    const settings=async()=>{
      await page.locator('[data-pc=profile]').click();
      await page.locator('.pc-popup').getByText('项目设置',{exact:true}).click();
      await page.locator('#settings-tools').click();
      await page.locator('#pc-setting-body [data-link=mcp]').click();
      await dialog.waitFor();
      await page.locator('.pc-settings-box').waitFor({state:'detached'});
    };
    const shown=async()=>{
      await settings();
      await mode('可视化配置').waitFor();
    };
    const close=async()=>{
      await dialog.locator('footer [data-mcp=close]').click();
      await dialog.waitFor({state:'detached'});
    };
    const screenshot=async(name,full=false)=>{
      const file=name+'.png';
      await (full?page:dialog).screenshot({path:path.join(home,file)});
      snapshots.push(file);
    };
    await page.goto(url);
    await page.locator('#chat-input').waitFor();
    await page.evaluate(()=>document.fonts.ready);
    await shown();
    await dialog.getByText('尚未配置 MCP 服务').waitFor();
    assert.ok(await action('save').isDisabled());
    assert.equal(await dialog.locator('[data-mcp=remote]').count(),3);
    const rect=await dialog.boundingBox();
    console.log('bounds',rect);
    await screenshot('empty');await screenshot('settings',true);
    assert.equal(Math.round(rect.width),722);
    assert.equal(Math.round(rect.height),584);
    ok('项目设置切至 MCP 弹窗，空状态无可保存的更改',{width:rect.width,height:rect.height});
    await mode('可视化配置').focus();
    await page.keyboard.press('ArrowRight');
    await raw.waitFor();
    assert.deepEqual(JSON.parse(await raw.inputValue()),{mcpServers:{}});
    await page.setViewportSize({width:1440,height:1160});
    await dialog.getByText('查看配置示例').click();
    assert.ok((await dialog.locator('pre').innerText()).includes('memory'));
    await screenshot('json');
    await mode('可视化配置').click();
    await page.setViewportSize({width:1440,height:900});
    ok('键盘切换页签，查看无敏感信息的 JSON 示例');
    await dialog.getByText('远程文档服务示例 (HTTP)',{exact:true}).click();
    await card('remote').getByText(/请由机主/).waitFor();
    assert.ok(await action('toggle',card('remote')).isDisabled());
    assert.ok(await action('test',card('remote')).isDisabled());
    await screenshot('unavailable');
    await action('save').click();await saved();
    assert.deepEqual((await config()).config.mcpServers,{remote:{enabled:false}});
    ok('无预设时可以保存停用的远程项，不能直接启用或探测');
    await action('remove',card('remote')).click();
    await action('undo').click();
    assert.ok(await action('save').isDisabled());
    await action('remove',card('remote')).click();
    await dialog.getByText('Memory 本地',{exact:true}).click();
    const memory=card('memory'),docs=card('docs');
    assert.equal(await memory.getByRole('switch').getAttribute('aria-checked'),'false');
    const text='果冻关卡\n保留清晰的触摸反馈。';
    await note.fill(text);
    await memory.getByRole('switch').click();
    assert.equal(await note.inputValue(),text);
    await action('test',memory).click();
    await memory.getByText(/已读取 1 项工具/).waitFor();
    const memoryTool=await memory.locator('.mcp-tool-list code').innerText();
    assert.ok(memoryTool.length>0);
    await screenshot('memory');
    ok('撤销移除、启用 Memory、检查真实本地服务，保留多行笔记',{tool:memoryTool});
    await action('local').click();
    await dialog.locator('.mcp-choice[data-id=docs]').click();
    await docs.getByRole('switch').click();
    await action('test',docs).click();
    await docs.getByText(/已读取 1 项工具/).waitFor();
    assert.deepEqual(tests,['memory','docs']);
    const docsTool=await docs.locator('.mcp-tool-list code').innerText();
    assert.ok(docsTool&&docsTool!==memoryTool);
    ok('从本地服务清单选择并检查 PlayCraft 文档。检查请求只含服务标识',{tool:docsTool});
    await mode('JSON 模式').click();
    const valid=JSON.parse(await raw.inputValue());
    assert.deepEqual(valid,{mcpServers:{memory:{enabled:true,notes:text},docs:{enabled:true}}});
    const previous=posts.filter(v=>v===endpoint(p.id)).length;
    for(const invalid of [
      '{','[]','{}','{"mcpServers":{"docs":{"enabled":true,"enabled":false}}}',
      {mcpServers:{docs:{enabled:'false'}}},
      {mcpServers:{remote:{enabled:true}}},
      {mcpServers:{memory:{enabled:true,notes:'文'.repeat(6001)}}},
      {mcpServers:{docs:{enabled:true,command:'unsupported'}}},
      {mcpServers:{remote:{enabled:false,url:'unsupported'}}},
      {mcpServers:{other:{enabled:false}}}
    ]){
      const text=typeof invalid==='string'?invalid:JSON.stringify(invalid);
      await raw.fill(text);
      assert.ok(await action('save').isDisabled());
      await mode('可视化配置').click();
      assert.equal(await raw.inputValue(),text);
      assert.ok(await feedback.isVisible());
    }
    assert.equal(posts.filter(v=>v===endpoint(p.id)).length,previous);
    ok('10 类无效输入保留草稿并在发送前被拒绝');
    await raw.fill(JSON.stringify(valid));
    await action('format').click();
    assert.equal(await raw.inputValue(),JSON.stringify(valid,null,2));
    await mode('可视化配置').click();
    assert.equal(await note.inputValue(),text);
    await action('save').click();
    await saved();
    assert.deepEqual((await config()).config,valid);
    assert.deepEqual((await api(endpoint(other.id))).config,{mcpServers:{}});
    await close();await page.reload();
    await shown();
    assert.equal(await dialog.locator('article').count(),2);
    await action('expand',memory).click();
    assert.equal(await note.inputValue(),text);
    assert.equal(await memory.getByRole('switch').getAttribute('aria-checked'),'true');
    assert.ok(await action('save').isDisabled());
    await screenshot('restored');
    ok('JSON 格式化、保存、网页刷新、跨项目隔离与启停状态恢复');
    const change=await config();
    change.config.mcpServers.docs.enabled=false;
    await api(endpoint(p.id),{revision:change.revision,config:change.config});
    const unsaved='保留这次尚未保存的编辑。';
    await note.fill(unsaved);
    await action('save').click();
    await feedback.getByText(/其他会话/).waitFor();
    assert.equal(await note.inputValue(),unsaved);
    assert.deepEqual((await config()).config,change.config);
    await action('reload').click();
    await action('cancel').click();
    assert.equal(await note.inputValue(),unsaved);
    await action('save').click();
    await feedback.getByText(/其他会话/).waitFor();
    await action('reload').click();await action('continue').click();
    await docs.locator('[role=switch][aria-checked=false]').waitFor();
    assert.ok(await action('save').isDisabled());
    ok('并发修改返回冲突。保留草稿，取消重读后仍可继续编辑，确认重读载入最新版本');
    await docs.getByRole('switch').click();
    await action('permissions').click();
    await action('cancel').click();
    assert.equal(await docs.getByRole('switch').getAttribute('aria-checked'),'true');
    await action('permissions').click();
    await action('continue').click();
    await dialog.waitFor({state:'detached'});
    await page.locator('.pc-module[data-view=tools] [data-id="read_skill"]').waitFor();
    assert.deepEqual((await config()).config,change.config);
    ok('放弃修改前提示，确认后关闭弹窗并打开工具权限');
    await page.route('**/mcp/config',route=>route.fulfill({status:503,contentType:'application/json',body:'{}'}),{times:1});
    await settings();
    await feedback.getByText(/配置读取失败/).waitFor();
    assert.ok(await action('save').isDisabled());
    await action('reload').click();
    await memory.waitFor();
    ok('模拟配置读取 503 后重试，回到真实服务仍能加载',{simulated:'HTTP 503 once'});
    await docs.getByRole('switch').click();
    await page.route('**/mcp/config',async route=>{
      await new Promise(resolve=>setTimeout(resolve,550));
      await route.continue();
    },{times:1});
    await action('save').click();
    await dialog.locator('form[aria-busy=true]').waitFor();
    assert.ok(await action('close').isDisabled());
    await page.keyboard.press('Escape');
    await saved();
    assert.deepEqual((await config()).config,valid);
    ok('保存期间不可重复提交或用 Esc 中断。完成后确实落盘',{simulated:'response delayed once'});
    await page.setViewportSize({width:390,height:844});
    await action('expand',memory).click();
    const fits=()=>dialog.evaluate(host=>host.scrollWidth<=host.clientWidth+1&&host.offsetWidth<=innerWidth);
    assert.ok(await fits());
    await dialog.evaluate(el=>{el.scrollTop=0});
    await screenshot('mobile');
    await mode('JSON 模式').click();
    assert.ok(await fits());
    await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
    assert.ok(!posts.some(route=>route.endsWith('/agent/turn')));
    assert.deepEqual(errors,[]);
    ok('390 × 844 可视化与 JSON 模式均无横向溢出，Esc 正常关闭');
    await page.setViewportSize({width:1440,height:1000});
    await withLocalDocs(async(methods,makeUnavailable)=>{
      await shown();
      await action('remote').click();
      const remote=card('remote');
      assert.equal(await remote.getByRole('switch').getAttribute('aria-checked'),'false');
      await action('test',remote).click();
      await remote.getByText(/已读取 1 项工具/).waitFor();
      assert.equal(await remote.locator('.mcp-tool-list code').innerText(),'search');
      assert.deepEqual(methods,['initialize','notifications/initialized','tools/list']);
      await remote.getByRole('switch').click();
      await action('save').click();await saved();
      assert.deepEqual((await config()).config.mcpServers.remote,{enabled:true});
      await screenshot('loopback');
      ok('机主预设后启用 HTTP，服务检查仅进行协议初始化与工具枚举',{endpoint:'local fixture',methods:[...methods]});
      makeUnavailable();
      await action('test',remote).click();
      await remote.getByText(/服务检查失败/).waitFor();
      assert.ok(!methods.includes('tools/call'));
      await close();
      ok('回环服务撤销只读声明后，页面显示实际检查失败',{endpoint:'local fixture'});
    });
    await shown();
    await feedback.getByText(/目前不可用/).waitFor();
    assert.ok(await action('save').isDisabled());
    await card('remote').getByRole('switch').click();
    await action('save').click();await saved();
    assert.deepEqual((await config()).config.mcpServers.remote,{enabled:false});
    await close();
    assert.ok(!posts.some(route=>route.endsWith('/agent/turn')));
    assert.deepEqual(errors,[]);
    ok('机主移除预设时保留原配置并提示，允许停用失效服务后保存');
    assert.equal(outside,0);
    const report={steps,errors,checks:tests,modelRequests:posts.filter(url=>url.endsWith('/agent/turn')).length,
      externalBrowserRequests:outside,snapshots};
    fs.writeFileSync(path.join(home,'results.json'),JSON.stringify(report,null,2));
    for(const file of [...snapshots,'results.json'])fs.copyFileSync(path.join(home,file),path.join(base,file));
  }catch(error){
    if(page){
      await page.screenshot({path:path.join(home,'failed.png')}).catch(()=>{});
      console.log('Last modal',await page.locator('.pc-mcp-dialog').count());
    }
    console.log(home,errors);throw error;
  }finally{await browser?.close();app.stop()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
