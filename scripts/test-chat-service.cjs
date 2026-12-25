'use strict';
// Real HTTP server, UI, event stream, disk state and independent project copies.
// Only the model transport is injected. This suite NEVER makes a billable CLI call.
const fs=require('node:fs');
const path=require('node:path');
const { once }=require('node:events');
const { setTimeout: delay }=require('node:timers/promises');
const { controlledTransport }=require('./test-chat-fixture.cjs');
const assert=require('node:assert/strict');
const { openBrowser }=require('./browser.cjs');
const { unzipSync }=require('fflate');
const root=path.resolve(__dirname,'..');
const reports=path.join(root,'.local',process.argv.includes('--p0')?'p0-chat':'chat');
fs.mkdirSync(reports,{recursive:true});
const out=file=>path.join(reports,file);
const projectHome=fs.mkdtempSync(out('service-'));
process.env.PLAYCRAFT_HOME=projectHome;
const { createStudio }=require('../server/index.cjs');
const { snapshot,dirOf }=require('../server/project.cjs');

const timeout=14000;
async function until(fn,reason,ms=timeout) {
  const deadline=Date.now()+ms;
  while (Date.now()<deadline) {
    const value=await fn();
    if (value) return value;
    await delay(45);
  }
  throw new Error('等待超时 · '+reason);
}

async function main() {
  assert.ok(fs.existsSync(path.join(root,'portal','main.js')),'请先准备 portal/main.js');
  const runtime=controlledTransport();
  const results=[],errors=[],screenshots=[],requests=[];
  const streams=new Set(),geometry={};
  let host,app,page,second,project;
  const browser=await openBrowser();
  const context=await browser.newContext({viewport:{width:1460,height:900},locale:'zh-CN',reducedMotion:'reduce'});
  const launch=async(port=0,agentOptions={runtime})=>{
    app=createStudio({demo:false,agentOptions});
    app.on('request',(req,res)=>{
      if (!/\/agent\/events$/.test(req.url)) return;
      streams.add(res);
      res.once('close',()=>streams.delete(res));
    });
    app.listen(port,'127.0.0.1');
    await once(app,'listening');
    host='http://127.0.0.1:'+app.address().port;
  };
  const shutdown=async()=>{
    if (!app?.listening) return;
    const done=once(app,'close');
    app.stop();app.closeAllConnections();await done;
  };
  const request=async(url,body)=>{
    const res=await fetch(host+url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    const value=await res.json();
    assert.ok(res.ok,JSON.stringify(value.error||value));
    return value;
  };
  const getState=()=>request('/api/projects/'+project.id+'/agent/state');
  const active=db=>db.sessions.find(s=>s.id===db.currentId);
  const latest=async()=>(active(await getState()))?.turns.at(-1);
  const entry=()=>host+'/agent?workspace='+project.id;
  const startPage=async()=>{
    const p=await context.newPage();
    p.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
    p.on('request',req=>{if (req.method()==='POST'&&req.url().includes('/agent/')) requests.push(req.url().split('/').at(-1));});
    p.setDefaultTimeout(timeout);
    await p.goto(entry(),{waitUntil:'domcontentloaded'});
    await p.locator('#chat-input').waitFor();
    await p.locator('.chat-model').filter({hasText:'浏览器隔离测试'}).waitFor();
    return p;
  };
  const ask=()=>page.locator('#chat-input');
  const send=()=>page.locator('#chat-send');
  const turn=()=>page.locator('.chat-turn').last();
  const click=(where,act)=>where.locator('[data-action="'+act+'"]').first().click();
  const waitStatus=async(status,p=page)=>{
    await p.locator('.chat-content .chat-turn:last-child[data-status="'+status+'"]').waitFor();
    return latest();
  };
  const call=async(n)=>until(()=>runtime.rows[n-1],'测试运行时的第 '+n+' 次调用');
  const shot=async name=>{await page.screenshot({path:out(name+'.png')});screenshots.push(name+'.png');};
  const test=async(name,fn)=>{
    try {await fn();results.push({name,pass:true});console.log('OK',name);}
    catch(e){results.push({name,pass:false,error:e.message});throw e;}
  };
  try {
    await launch();
    project=(await request('/api/projects',{name:'隔离聊天回归',kind:'starter',build:false})).project;
    const initialHash=snapshot(dirOf(project.id));
    let firstSession;
    await test('S01 主界面加载，打开隔离工程，文件与文本附件',async()=>{
      page=await startPage();
      await ask().fill('请查看 @GameRoot.ts');
      await page.locator('#chat-menu [data-action=add-file]').first().waitFor();
      await ask().press('Enter');
      await page.locator('[data-upload]').setInputFiles({name:'context.md',mimeType:'text/markdown',buffer:Buffer.from('attachment-01')});
      await page.locator('.chat-chip').first().waitFor();
      await page.locator('.chat-upload').waitFor();
      await click(page.locator('.chat-context'),'pin');
      await shot('service-start');
    });
    await test('S02 连续触发提交，真实文件上下文与附件传入同一回合',async()=>{
      await ask().evaluate(e=>{const f=e.closest('form');f.requestSubmit();f.requestSubmit();f.requestSubmit();});
      const step=await call(1);
      await waitStatus('running');
      const db=await getState();
      firstSession=db.currentId;
      assert.equal(active(db).turns.length,1);
      assert.equal(requests.filter(v=>v==='turn').length,1);
      assert.match(JSON.stringify(step.input),/attachment-01/);
      assert.match(JSON.stringify(step.input),/GameRoot\.ts/);
      assert.equal(runtime.rows.length,1);
      assert.ok((await latest()).activity.some(a=>a.type==='tool'));
      step.delta('第一段增量');
      await turn().locator('.chat-md').filter({hasText:'第一段增量'}).waitFor();
    });
    await test('S03 执行中刷新，续接事件流，保持固定文件与原请求',async()=>{
      const request=(await latest()).requestId;
      await page.reload({waitUntil:'domcontentloaded'});
      await waitStatus('running');
      assert.equal(await send().getAttribute('aria-label'),'停止执行');
      assert.equal((await latest()).requestId,request);
      assert.equal(runtime.rows.length,1);
      assert.equal(await page.locator('.chat-chip[data-fixed]').count(),1);
      await shot('service-running');
    });
    await test('S04 多标签页观察、补充要求与回合关联',async()=>{
      second=await startPage();
      await waitStatus('running',second);
      await ask().fill('追加约束 A');
      await send().click();
      await second.locator('.chat-slot-supplements').filter({hasText:'追加约束 A'}).waitFor();
      assert.equal(runtime.notes.length,1);
      assert.equal(runtime.notes[0].key,runtime.rows[0].key);
      assert.deepEqual((await latest()).supplements,['追加约束 A']);
      await second.locator('.chat-project.current [data-action=new]').click();
      await second.locator('.chat-welcome').waitFor();
      await second.locator('#chat-input').fill('另一个标签的草稿');
      await second.locator('.chat-notices [data-action=select]').waitFor();
      assert.equal(await second.locator('#chat-send').isDisabled(),true);
      assert.equal(await turn().getAttribute('data-status'),'running');
      assert.equal(new URL(page.url()).searchParams.get('sessionId'),firstSession);
      await second.locator('.chat-notices [data-action=select]').click();
      await waitStatus('running',second);
    });
    await test('S05 浏览器离线再恢复，已结束任务无重复执行',async()=>{
      await until(()=>streams.size===2,'两个标签同时订阅');
      await context.setOffline(true);
      for(const stream of streams) stream.end();
      await page.locator('.chat-notices').filter({hasText:'连接断开'}).waitFor();
      await second.locator('.chat-notices').filter({hasText:'连接断开'}).waitFor();
      await shot('service-disconnect');
      runtime.rows[0].finish({answer:'第一轮已结束'});
      await until(async()=>(await latest()).status==='completed','离线后服务端完成');
      await context.setOffline(false);
      await waitStatus('completed');await waitStatus('completed',second);
      await until(()=>streams.size===2,'两个标签重新订阅');
      await page.locator('.chat-notices').filter({hasText:'连接断开'}).waitFor({state:'hidden'});
      assert.equal(runtime.rows.length,1);
      await second.close();second=null;
    });
    await test('S06 停止执行再重试，旧回合关闭，新回合请求编号不同',async()=>{
      await ask().fill('本轮将由测试停止');await ask().press('Enter');
      const row=await call(2);
      const first=await waitStatus('running');
      await send().click();
      await waitStatus('cancelled');
      assert.equal(row.done,true);
      await click(turn(),'retry');
      await call(3);
      const next=await waitStatus('running');
      assert.notEqual(first.requestId,next.requestId);
      assert.equal(first.message,next.message);
      assert.equal((await getState()).currentId,firstSession);
    });
    await test('S07 问答卡片，补充答案进入后续模型输入',async()=>{
      runtime.rows[2].finish({question:'请选择方向'});
      await waitStatus('approval');
      await turn().locator('.chat-approval textarea').fill('竖屏');
      await page.reload({waitUntil:'domcontentloaded'});
      await waitStatus('approval');
      assert.equal(await turn().locator('.chat-approval textarea').inputValue(),'竖屏');
      assert.equal(runtime.rows.length,3);
      await click(turn(),'approve');
      const step=await call(4);
      assert.match(JSON.stringify(step.input),/竖屏/);
      step.finish({answer:'问答已结束'});
      const t=await waitStatus('completed');
      assert.deepEqual(t.supplements,['竖屏']);
      assert.equal(t.codexTurnIds.length,2);
      await turn().hover();
      await click(turn(),'turn-info');
      await page.locator('.pc-chat-dialog .chat-related summary').click();
      const details=await page.locator('.pc-chat-dialog .chat-related').innerText();
      for (const id of [project.id,firstSession,t.id,t.threadId,t.requestId,...t.codexTurnIds]) {
        assert.ok(id && details.includes(id));
      }
      await page.keyboard.press('Escape');
    });
    await test('S08 真实拟议差异，拒绝修改后工程哈希不变',async()=>{
      await page.locator('.chat-permission').click();
      await page.locator('#chat-menu [data-value=edit]').click();
      await ask().fill('处理准备拒绝的测试补丁');await send().click();
      const step=await call(5);
      step.finish({answer:'等待本机确认',changes:[{path:'assets/scripts/game/RejectedProposal.ts',before:'',after:'export const sample = 1;\n'}]});
      await waitStatus('approval');
      assert.match(await turn().locator('.chat-proposed').innerText(),/RejectedProposal.ts/);
      assert.equal(await turn().locator('.chat-proposed [data-action=open-file]').count(),0);
      await click(turn().locator('.chat-proposed'),'diff');
      assert.equal(await page.locator('.pc-chat-dialog [data-open]').count(),0);
      assert.match(await page.locator('.chat-diff').innerText(),/export const sample/);
      await page.keyboard.press('Escape');
      await shot('service-approval');
      await click(turn(),'reject');
      const rejected=await waitStatus('cancelled');
      assert.equal(rejected.rejected,true);
      assert.equal(snapshot(dirOf(project.id)),initialHash);
      assert.equal(fs.existsSync(path.join(dirOf(project.id),'assets/scripts/game/RejectedProposal.ts')),false);
    });
    await test('S09 新会话引用旧对话，草稿和会话隔离',async()=>{
      await ask().fill('仅原会话的草稿');
      await page.locator('.chat-project.current [data-action=new]').click();
      await until(async()=>(await getState()).currentId!==firstSession,'新会话生效');
      await page.locator('.chat-welcome').waitFor();
      assert.equal(await ask().inputValue(),'');
      await page.locator('.chat-composer [data-value=home]').click();
      await page.locator('#chat-menu [data-value=selected]').click();
      await page.locator('#chat-menu [data-value=conversations]').click();
      await page.locator('#chat-menu [data-value="'+firstSession+'"]').click();
      await page.keyboard.press('Escape');
      await ask().fill('引用上文');await send().click();
      const step=await call(6);
      assert.match(JSON.stringify(step.input),/第一轮已结束/);
      step.finish();
      const t=await waitStatus('completed');
      assert.deepEqual(t.conversationIds,[firstSession]);
      await page.locator('.chat-session-row [data-action=select][data-value="'+firstSession+'"]').click();
      await until(async()=>await ask().inputValue()==='仅原会话的草稿','原草稿恢复');
    });
    await test('S10 服务重启、历史与附件恢复',async()=>{
      const port=app.address().port;
      const prior=await getState();
      await shutdown();
      await launch(port);
      await page.reload({waitUntil:'domcontentloaded'});
      await waitStatus('cancelled');
      assert.equal((await getState()).sessions.length,prior.sessions.length);
      assert.equal((await getState()).currentId,firstSession);
      await click(page.locator('.chat-turn').first(),'history-file');
      await page.locator('.chat-open-file').filter({hasText:'attachment-01'}).waitFor();
      await page.keyboard.press('Escape');
      assert.equal(runtime.rows.length,6);
      assert.equal(await ask().inputValue(),'仅原会话的草稿');
      await shot('service-restored');
    });
    await test('S11 模型账户异常与主动重检',async()=>{
      runtime.offline();
      await page.reload({waitUntil:'domcontentloaded'});
      await page.locator('.chat-notices').filter({hasText:'尚未登录'}).waitFor();
      assert.ok(await send().isDisabled());
      await click(page.locator('.chat-notices'),'reconnect');
      await until(async()=>await send().isEnabled(),'重检成功');
      assert.ok(requests.includes('retryCli'));
    });
    await test('S12 隔离工程与浏览器错误检查',async()=>{
      assert.equal(snapshot(dirOf(project.id)),initialHash);
      assert.equal((await request('/api/state')).jobs.length,0);
      assert.deepEqual(errors,[]);
    });
    await test('S13 归档和恢复会话，不丢消息',async()=>{
      const s=active(await getState());
      const row=page.locator('.chat-session-row[aria-current=page]');
      await row.hover();
      await click(row,'manage-session');
      await page.locator('.chat-session-actions [data-op=archive]').click();
      await page.locator('[role=dialog] .pc-btn.strong').click();
      await until(async()=>(await getState()).archivedSessions.some(a=>a.id===s.id),'归档写入');
      await click(page.locator('.chat-archived'),'show-more');
      await click(page.locator('.chat-archived'),'restore-session');
      await until(async()=>(await getState()).currentId===s.id,'恢复会话');
      assert.equal(active(await getState()).turns.length,s.turns.length);
      await waitStatus('cancelled');
    });
    await test('S14 从实际技能目录按名称选择，传入锁定版本',async()=>{
      const registry=await request('/api/projects/'+project.id+'/skills/list');
      const skill=registry.skills.find(s=>s.enabled);
      assert.ok(skill,'项目默认至少有一项已启用技能');
      await ask().fill('/'+skill.id);
      const item=page.locator('#chat-menu [data-action=add-skill][data-value="'+skill.id+'"]');
      await item.waitFor();
      await shot('service-skill');
      await item.click();
      await ask().fill('使用上文选择的技能概述工程');
      await send().click();
      const step=await call(7);
      const t=await waitStatus('running');
      assert.equal(t.skills[0].revision,skill.revision);
      assert.equal(t.skills[0].id,skill.id);
      step.finish();await waitStatus('completed');
    });
    await test('S15 /review 读取真实 Git 差异，包含尚未跟踪的新增文件',async()=>{
      const pathBase='/api/projects/'+project.id+'/workfiles/';
      const status=await request(pathBase+'git/status');
      assert.ok(status.available,'本机需要 Git 执行本条验收');
      if (!status.initialized) await request(pathBase+'git/init',{});
      await request(pathBase+'write',{path:'assets/scripts/game/ChatReview.ts',etag:null,content:'export const testValue = 318;\n'});
      const patch=await request(pathBase+'git/diff?base=HEAD');
      assert.match(patch.diff,/ChatReview\.ts/);
      const before=snapshot(dirOf(project.id));
      await ask().fill('/review');await ask().press('Enter');
      await page.locator('.pc-chat-dialog button[type=submit]').click();
      const step=await call(8);
      const t=await waitStatus('running');
      assert.equal(t.mode,'read');assert.equal(t.workMode,'review');
      assert.equal(t.attachments[0].name,'review-diff.txt');
      assert.match(JSON.stringify(step.input),/testValue = 318/);
      step.finish();await waitStatus('completed');
      assert.equal(snapshot(dirOf(project.id)),before);
    });
    await test('S16 跨项目新会话与原项目草稿隔离',async()=>{
      const other=(await request('/api/projects',{name:'另一隔离工程',kind:'starter',build:false})).project;
      await page.reload({waitUntil:'domcontentloaded'});
      await waitStatus('completed');
      await ask().fill('留在当前工程');
      const otherGroup=page.locator('.chat-project[data-project-id="'+other.id+'"]');
      await click(otherGroup,'new');
      await page.locator('.chat-project.current[data-project-id="'+other.id+'"]').waitFor();
      await until(async()=>!!(await request('/api/projects/'+other.id+'/agent/state')).currentId,'跨项目新会话');
      assert.equal(await ask().inputValue(),'');
      assert.equal(await page.locator('.chat-turn').count(),0);
      await ask().fill('另一工程的独立草稿');
      await page.locator('.chat-session-row [data-action=select][data-value="'+firstSession+'"]').click();
      await waitStatus('completed');
      assert.equal(await ask().inputValue(),'留在当前工程');
    });
    await test('S17 原截图尺寸和窄窗口下的完整主界面、输入框与菜单',async()=>{
      await page.setViewportSize({width:2552,height:1274});
      const fold=page.locator('#tabs [data-pc=fold]');
      if (await fold.isVisible()) await fold.click();
      await page.locator('.chat-project.current [data-action=new]').click();
      await page.locator('.chat-welcome').waitFor();
      await ask().fill('请只回复：会话创建探测成功，不要修改任何文件。');
      await send().click();
      const step=await call(9);
      step.finish({answer:'会话创建探测成功'});
      await waitStatus('completed');
      await page.mouse.move(50,90);
      const box=await ask().boundingBox();
      for (const selector of ['.chat-header','.chat-composer','#chat-input','.chat-bubble','.chat-slot-reply','#chat-send']) {
        geometry[selector]=await page.locator(selector).first().boundingBox();
      }
      assert.ok(Math.abs(box.width-1000)<2,JSON.stringify(box));
      assert.ok(Math.abs(box.height-88)<2,JSON.stringify(box));
      await shot('service-wide');
      await page.locator('.chat-composer [data-value=home]').click();
      const pop=page.locator('#chat-menu');
      const pb=await pop.boundingBox();
      geometry['#chat-menu']=pb;
      assert.equal(pb.width,400);
      await pop.screenshot({path:out('service-menu-top.png')});screenshots.push('service-menu-top.png');
      await pop.locator('.chat-menu-body').evaluate(el=>el.scrollTop=el.scrollHeight);
      await pop.screenshot({path:out('service-menu-bottom.png')});screenshots.push('service-menu-bottom.png');
      await page.keyboard.press('Escape');
      await page.setViewportSize({width:390,height:768});
      await page.locator('.phone-bar').waitFor();
      await page.locator('[data-pc=mobile-chat]').click();
      const submit=await send().boundingBox();
      geometry['#chat-send@390']=submit;
      assert.ok(submit.x>=0 && submit.x+submit.width<=390 && submit.y+submit.height<=768,JSON.stringify(submit));
      await shot('service-narrow');
    });
    await test('S18 使用未安装 CLI 的真实运行时路径，阻断发送并保留草稿',async()=>{
      const port=app.address().port;
      await shutdown();
      await launch(port,{file:''});
      await page.reload({waitUntil:'domcontentloaded'});
      await ask().waitFor();
      await ask().fill('保留到模型可用');
      await page.locator('.chat-notices').filter({hasText:'Codex'}).waitFor();
      assert.equal(await send().isDisabled(),true);
      const before=(await getState()).version;
      await ask().press('Enter');
      assert.equal(await ask().inputValue(),'保留到模型可用');
      assert.equal((await getState()).version,before);
      assert.equal(runtime.rows.length,9);
      await shot('service-offline');
      assert.deepEqual(errors,[]);
    });
    await test('S19 运行时恢复，创建会话分支、重命名与压缩，原记录不变',async()=>{
      const port=app.address().port;
      await shutdown();await launch(port);
      await page.setViewportSize({width:1460,height:900});
      await page.reload({waitUntil:'domcontentloaded'});
      await waitStatus('completed');
      assert.equal(await ask().inputValue(),'保留到模型可用');
      const source=active(await getState());
      await turn().hover();await click(turn(),'fork');
      await page.locator('[role=dialog] .pc-btn.strong').click();
      await page.locator('.chat-history-note').filter({hasText:'继承'}).waitFor();
      assert.equal(await ask().inputValue(),'');
      const fork=active(await getState());
      assert.equal(fork.originId,source.id);
      assert.equal(fork.turns[0].inherited,true);
      assert.notEqual(fork.turns[0].id,source.turns[0].id);
      assert.equal(fork.turns[0].checkpointId,undefined);
      await page.locator('.chat-header [data-value=tools]').click();
      await page.locator('#chat-menu [data-action=rename]').click();
      const name=page.locator('.pc-chat-dialog input[aria-label="会话名称"]');
      await name.fill('压缩分支');await name.press('Enter');
      await page.locator('.chat-heading').filter({hasText:'压缩分支'}).waitFor();
      await ask().fill('/compact');await ask().press('Enter');
      await page.locator('.chat-history-note').filter({hasText:'已压缩'}).waitFor();
      const after=await getState();
      assert.equal(active(after).turns.length,fork.turns.length);
      assert.match(active(after).summary,/会话创建探测成功/);
      assert.deepEqual(after.sessions.find(s=>s.id===source.id),source);
    });
    await test('S20 图片规范帧逐字节进入模型输入，计划模式拦截写文件和编译',async()=>{
      const image=require('./test-reference-media.cjs').makeReferenceSamples().png.toString('base64');
      await page.locator('[data-upload]').setInputFiles({name:'sample.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
      await page.locator('.chat-upload img').waitFor();
      await ask().fill('/plan');await ask().press('Enter');
      await page.locator('.chat-work-mode').waitFor();
      const before=snapshot(dirOf(project.id));
      await ask().fill('分析附图，只给出计划');await send().click();
      const step=await call(10);
      const t=await waitStatus('running');
      assert.equal(t.mode,'read');assert.equal(t.workMode,'plan');
      assert.equal(t.references[0].kind,'image');
      assert.equal(t.referenceOptions.compare,false);
      const res=await fetch(host+t.references[0].frames[0].url);
      assert.equal(res.status,200);
      const png=Buffer.from(await res.arrayBuffer());
      assert.equal(png.readUInt32BE(16),160);assert.equal(png.readUInt32BE(20),96);
      assert.ok(JSON.stringify(step.input).includes('data:image/png;base64,'+png.toString('base64')));
      step.finish({changes:[{path:'assets/scripts/game/ReadOnly.ts',before:'',after:'export const readOnly = 1;'}],build:true});
      const rejected=await waitStatus('failed');
      assert.match(rejected.error,/只读/);
      assert.equal(snapshot(dirOf(project.id)),before);
      assert.equal((await request('/api/state')).jobs.length,0);
      await page.locator('.chat-work-mode').click();
    });
    await test('S21 补充成功后丢失 HTTP 响应，按 SSE 回执清空草稿且只追加一次',async()=>{
      await ask().fill('等我追加要求');await send().click();
      const step=await call(11);
      await waitStatus('running');
      await page.route('**/agent/steer',async route=>{
        const response=await route.fetch();
        assert.ok(response.ok());await route.abort('failed');
      },{times:1});
      await ask().fill('补充只有一份');await send().click();
      await turn().locator('.chat-slot-supplements').filter({hasText:'补充只有一份'}).waitFor();
      await until(async()=>await ask().inputValue()==='' && await ask().isEnabled(),'SSE 回执清理');
      const t=await latest();
      assert.deepEqual(t.supplements,['补充只有一份']);
      assert.ok(t.supplementRequestIds[0]);
      assert.doesNotMatch(await page.locator('.chat-notices').innerText(),/待确认|Failed to fetch/);
      await page.reload({waitUntil:'domcontentloaded'});
      await waitStatus('running');
      assert.equal(await ask().inputValue(),'');
      assert.equal(runtime.notes.filter(n=>n.message==='补充只有一份').length,1);
      step.finish();await waitStatus('completed');
      assert.deepEqual(errors,[]);
    });
    const measure=async(label,element)=>{
      const rect=geometry['#'+label]=await element.boundingBox();
      const file='service-'+label+'.png';
      await element.screenshot({path:out(file)});
      screenshots.push(file);
      return rect;
    };
    await test('S22 完整网站核对权限、模型菜单尺寸与标题栏悬浮提示',async()=>{
      await page.setViewportSize({width:2552,height:1267});
      const fold=page.locator('#tabs [data-pc=fold]');
      if (await fold.isVisible()) await fold.click();
      await page.locator('.chat-project.current [data-action=new]').click();
      await page.locator('.chat-welcome').waitFor();
      const pop=page.locator('#chat-menu');
      await page.locator('.chat-permission').click();
      await page.mouse.move(30,90);
      assert.equal(await pop.locator('[aria-checked=true]').getAttribute('data-value'),'auto');
      const p=await measure('permission',pop);
      assert.ok(p.width===288 && Math.abs(p.height-247)<=1,JSON.stringify(p));
      await page.keyboard.press('Escape');
      await page.locator('.chat-model').click();
      await pop.locator('[data-value=models]').click();
      assert.equal(await pop.locator('[data-action=model]').count(),1);
      await page.keyboard.press('Escape');
      await pop.locator('[data-value=effort]').click();
      await pop.locator('[data-value=high]').click();
      await page.locator('.chat-model').click();await page.mouse.move(30,90);
      assert.match(await pop.innerText(),/推理强度/);
      assert.match(await pop.innerText(),/高/);
      const m=await measure('model',pop);
      assert.ok(m.width===278 && Math.abs(m.height-85)<=1,JSON.stringify(m));
      await page.keyboard.press('Escape');
      await page.locator('.chat-header [data-action=new-tab]').hover();
      const tip=page.locator('#chat-control-hint');
      await tip.filter({hasText:'打开新标签页'}).waitFor();
      geometry['#chat-control-hint']=await tip.boundingBox();
      await shot('service-header');
      assert.equal(runtime.rows.length,11);
    });
    await test('S23 从搜索结果打开已有分支，键盘新建并恢复独立草稿',async()=>{
      const previous=active(await getState());
      await ask().fill('保留在原会话的草稿');
      await ask().press('Control+k');
      const search=page.locator('.chat-session-search');
      const field=search.locator('input');
      await field.fill('压缩分支');
      await search.locator('[role=status]').waitFor({state:'hidden'});
      await search.locator('[data-action=select]').filter({hasText:'压缩分支'}).waitFor();
      assert.equal(await search.locator('[role=alert]').count(),0);
      const rect=await measure('search',search);
      assert.equal(rect.width,640);
      await field.press('Enter');
      await page.locator('.chat-heading').filter({hasText:'压缩分支'}).waitFor();
      assert.equal(await ask().inputValue(),'');
      await page.locator('.chat-session-row [data-action=select][data-value="'+previous.id+'"]').click();
      await page.locator('.chat-welcome').waitFor();
      assert.equal(await ask().inputValue(),'保留在原会话的草稿');
      await ask().press('Control+k');await field.fill('按回车新建隔离会话');
      await search.locator('[role=status]').filter({hasText:'没有找到'}).waitFor();
      await field.press('Enter');
      await until(async()=>(await getState()).currentId!==previous.id,'快捷操作的新会话');
      await until(async()=>await ask().inputValue()==='' && await ask().isEnabled(),'新会话空白输入框');
      assert.equal(runtime.rows.length,11);
    });
    await test('S24 计划完成后用 Tab 填写后续草稿，未额外调用模型或生成构建',async()=>{
      const before=snapshot(dirOf(project.id));
      await ask().fill('/plan');await ask().press('Enter');
      await page.locator('.chat-work-mode').waitFor();
      await ask().fill('只制定任务计划');await send().click();
      const step=await call(12);
      step.finish({answer:'本次计划仅用于验证输入区。'});
      await waitStatus('completed');
      await page.locator('#chat-prediction').filter({hasText:'本机建议'}).waitFor();
      await page.mouse.move(30,90);
      await measure('prediction',page.locator('.chat-composer'));
      await ask().press('Tab');
      assert.match(await ask().inputValue(),/根据刚才的计划执行/);
      assert.equal(await page.locator('.chat-work-mode').isVisible(),false);
      assert.equal(runtime.rows.length,12);
      assert.equal(active(await getState()).turns.length,1);
      assert.equal(snapshot(dirOf(project.id)),before);
      assert.equal((await request('/api/state')).jobs.length,0);
      assert.deepEqual(errors,[]);
    });
    await test('S25 下载源码包时发生失败，重试获得真实 ZIP 并核对工程文件',async()=>{
      await click(page.locator('.chat-header'),'project-download');
      const panel=page.locator('.chat-download');
      const link=panel.locator('a[download]');
      await panel.locator('summary').click();
      assert.match(await panel.innerText(),/本地版未连接/);
      assert.match(await panel.innerText(),/保存当前编辑器/);
      let resume;
      const gate=new Promise(resolve=>{resume=resolve;});
      await page.route('**/source.zip',async route=>{
        await gate;
        await route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'测试中的文件变更'})});
      },{times:1});
      await link.click();
      try {
        await link.filter({hasText:'正在打包'}).waitFor();
        assert.equal(await link.getAttribute('aria-busy'),'true');
      } finally {resume();}
      await panel.locator('[role=alert]').filter({hasText:'测试中的文件变更'}).waitFor();
      assert.match(await link.innerText(),/重试/);
      const download=page.waitForEvent('download');
      await link.click();
      await page.keyboard.press('Escape');
      const data=await download;
      const zip=unzipSync(fs.readFileSync(await data.path()));
      const file='assets/scripts/game/GameRoot.ts';
      assert.ok(Buffer.from(zip[file]).equals(fs.readFileSync(path.join(dirOf(project.id),file))));
      assert.ok(!Object.keys(zip).some(k=>k.includes('.git/') || k.includes('.agent/') || k.includes('node_modules/')));
      assert.equal(runtime.rows.length,12);
      assert.deepEqual(errors,[]);
    });
  } catch(err) {
    errors.push(err.stack);
    if (page) await page.screenshot({path:out('service-failure.png')}).catch(()=>{});
    throw err;
  } finally {
    const modelCalls=runtime.rows.length;
    await browser.close();
    await shutdown();
    fs.writeFileSync(out('service-report.json'),JSON.stringify({
      scope:'PlayCraft local HTTP service and full portal with a test-only model transport. No real CLI or build.',
      when:new Date().toISOString(),projectHome:path.relative(root,projectHome),modelCalls,requests,results,errors,screenshots,geometry,
    },null,2));
  }
}
main().catch(err=>{console.error(err);process.exit(1);});
