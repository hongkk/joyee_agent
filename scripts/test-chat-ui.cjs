'use strict';
// Browser contract tests. All fixtures stay in this script, never in portal/.
// Run with node scripts/test-chat-ui.cjs. Does not touch the user's projects or Codex.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { openBrowser } = require('./browser.cjs');
const root = path.resolve(__dirname,'..');
const reportDir = path.join(root,'.local',process.argv.includes('--p0')?'p0-chat':'chat');
const out = name => path.join(reportDir,name);
const files = new Map([
  ['/chat.css','portal/chat.css'],['/chat.js','portal/chat.js'],
  ['/marked.js','node_modules/marked/marked.min.js'],['/purify.js','node_modules/dompurify/dist/purify.min.js'],
  ['/lucide.js','node_modules/lucide/dist/umd/lucide.min.js'],
]);
for (const f of fs.readdirSync(path.join(root,'portal','chat'))) if (f.endsWith('.js')) files.set('/chat/'+f,'portal/chat/'+f);
files.set('/reference.js','portal/reference.js');
for (const f of fs.readdirSync(path.join(root,'portal','reference'))) if(f.endsWith('.js'))files.set('/reference/'+f,'portal/reference/'+f);

function fixtures() {
  const events = new Map();
  const sample = {
    id:'session-first',title:'请只回复：会话创建探测成功，不要修改任何文件。',created:1700000050000,updated:1700000060000,
    turns:[{id:'first',requestId:'first',created:1700000050000,status:'completed',message:'请只回复：会话创建探测成功，不要修改任何文件。',
      mode:'read',model:'local-test',answer:'会话创建探测成功',ended:1700000055000,activity:[],changes:[]}],
  };
  const live = {
    sessions:[sample,{id:'session-second',title:'另一段对话',turns:[],updated:1700000040000,created:1700000040000}],
    currentId:sample.id,archivedSessions:[],
    cli:{installed:true,version:'test',authenticated:true,defaultModel:'local-test',
      models:[{id:'local-test',name:'测试模型',efforts:['low','medium','high']},{id:'alt-test',name:'备选模型',efforts:['medium']}]}};
  const sessionsEl = document.querySelector('#sessions');
  const project = {id:'one',name:'演示项目',previewId:'before'};
  const skills = [
    {id:'skill-a',name:'skill-a',title:'玩法检查',revision:'r1',enabled:true,description:'验证玩法与关卡'},
    {id:'skill-b',name:'disabled-skill',title:'停用技能',revision:'r1',enabled:false,description:'停用测试'},
  ];
  const records = {actions:[],emitted:[],toasts:[],opened:[],runtimeErrors:[],projects:[],drop:false};
  const current = () => live.sessions.find(s=>s.id===live.currentId);
  const ctx = {
    icon(name,size=16){
      const key = name.replace(/(^|-)([a-z0-9])/g,(_,sep,c)=>c.toUpperCase());
      if (!lucide.icons[key]) records.runtimeErrors.push('Unknown icon '+name);
      const svg=lucide.createElement(lucide.icons[key] || lucide.icons.Circle);
      svg.setAttribute('width',size);
      svg.setAttribute('height',size);
      return svg.outerHTML;
    },
    project, data:{projects:[project,{id:'other',name:'第二项目'}]},jobs:[],
    agent:live,sessionEl:sessionsEl,sessionCollapsed:false,allSessions:[{projectId:'other',id:'session-outside',title:'其他项目会话'}],
    api:op=>'/api/'+op,
    async request(url){
      if (url==='/api/skills/list') return {skills:structuredClone(skills)};
      if (url==='/api/workfiles/git/status') return {initialized:true,available:true,branches:['main','branch-a']};
      if (url.startsWith('/api/workfiles/git/diff?base=')) return {base:url.split('=').at(-1),diff:'@@ -2 +2 @@\n-a\n+b'};
      if (url==='/api/workfiles/tree') return {files:[
        {name:'Game.ts',path:'assets/Game.ts',type:'file',size:21},{name:'empty',path:'empty',type:'directory'},
      ]};
      if (url.startsWith('/api/workfiles/file?')) return {path:'assets/Game.ts',content:'alpha\nbeta\ngamma\n',size:17};
      throw new Error('No fixture for '+url);
    },
    on(event,fn) {if (!events.has(event)) events.set(event,new Set());events.get(event).add(fn);return ()=>events.get(event).delete(fn);},
    emit(event,payload){records.emitted.push([event,payload]);for (const fn of events.get(event)||[]) fn(payload);},
    open(page,detail){records.opened.push([page,detail]);},
    async selectProject(id,detail){records.projects.push([id,detail]);},
    toast(text,type){records.toasts.push([text,type]);},
    modal({title,html,onMount}) {
      const root=document.createElement('dialog');
      const h=document.createElement('strong');
      h.textContent=title;
      root.append(h);
      root.insertAdjacentHTML('beforeend',html);
      document.body.append(root);
      const close=()=>{root.close();root.remove();};
      root.addEventListener('cancel',close);
      root.showModal();
      onMount?.(root,close);
      return close;
    },
    async confirm() {return true;},
    async refresh(){ctx.emit('state');},
    async agentAction(op,body) {
      body=JSON.parse(JSON.stringify(body));
      records.actions.push([op,body]);
      if (records.drop) {records.drop=false;throw new Error('连接已断开');}
      if (records.invalid) {records.invalid=false;throw Object.assign(new Error('请求未通过校验'),{status:400});}
      const s = live.sessions.find(x=>x.id===body.sessionId) || current();
      const t = s?.turns.find(x=>x.id===body.turnId);
      if (op==='new' || op==='fork') {
        const created = {id:'session-'+records.actions.length,title:'新对话',created:Date.now(),updated:Date.now(),turns:op==='fork'?structuredClone(s.turns.slice(0,s.turns.indexOf(t)+1)):[]};
        live.sessions.unshift(created);live.currentId=created.id;
      } else if (op==='turn') {
        if (!s.turns.some(t=>t.requestId===body.requestId)) {
          const attachments=(body.attachments||[]).map(({name,mime})=>({name,mime,url:'/uploads/notes.txt',size:7}));
          s.turns.push({...body,attachments,id:'turn-'+records.actions.length,created:Date.now(),status:'running',answer:'',changes:[],activity:[]});
        }
      } else if (op==='interrupt') t.status='cancelled';
      else if (op==='steer') (t.supplements??=[]).push(body.message);
      else if (op==='select') live.currentId=body.sessionId;
      else if (op==='rename') s.title=body.title;
      else if (op==='archive') {live.archivedSessions.push(s);live.sessions=live.sessions.filter(x=>x!==s);if (live.currentId===s.id) live.currentId=live.sessions[0]?.id;}
      else if (op==='restoreSession') {
        const restore=live.archivedSessions.find(s=>s.id===body.sessionId);
        live.archivedSessions=live.archivedSessions.filter(s=>s!==restore);live.sessions.unshift(restore);live.currentId=restore.id;
      }
      else if (op==='respond') {t.status=body.approved?'running':'cancelled';t.approval=null;}
      else if (op==='undo') t.undone=true;
      else if (op==='retryCli') live.cli.authenticated=true;
      else if (op!=='compact') throw new Error('Unsupported op '+op);
      ctx.emit('agent',live);
      return live;
    },
  };
  const mountEl=document.querySelector('#chat');
  let chat=window.mountChat(mountEl,ctx);
  Object.assign(window,{ctx,live,records,skills,current,
    mutate(patch){Object.assign(current().turns.at(-1),patch);ctx.emit('agent',live);},
    remount(){chat.destroy();chat=window.mountChat(mountEl,ctx);},
  });
  window.ready=true;
}

const documentText=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
  <style>
    *{box-sizing:border-box}
    :root{--bg:#0f172a;--surface:#1e293b;--workspace-stage-surface:#1d2839;--workspace-rail-surface:#111827;--elevated:#263449;
      --border:#334155;--accent:#7b61ff;--primary:#7b61ff;--text:#f8fafc;--muted:#94a3b8;--ok:#34d399;--warn:#fbbf24;--danger:#fb7185;color-scheme:dark}
    body{margin:0;display:grid;font:14px system-ui,"Microsoft Yahei";grid-template-columns:260px minmax(0,1fr);padding:16px 16px 16px 272px;height:100vh;background:var(--bg)}
    @media(max-width:1800px){body{padding-left:16px}}
    @media(max-width:810px){body{padding:0;grid-template-columns:minmax(0,1fr)}#sessions{display:none}}
    dialog{max-width:92vw;border:1px solid var(--border);background:var(--surface);border-radius:12px;padding:18px}
  </style>
  <link rel="stylesheet" href="/chat.css">
  <script src="/marked.js"></script><script src="/purify.js"></script><script src="/lucide.js"></script>
  </head><body><aside id="sessions"></aside><div id="chat"></div>
  <script type="module">import {mount} from '/chat.js';window.mountChat=mount;(${fixtures.toString()})();</script>
  </body></html>`;

async function main(){
  fs.mkdirSync(reportDir,{recursive:true});
  const server=http.createServer((req,res)=>{
    const key=new URL(req.url,'http://127.0.0.1').pathname;
    if (key==='/') {res.writeHead(200,{'content-type':'text/html;charset=utf-8'});return res.end(documentText);}
    if (key==='/uploads/notes.txt') {res.writeHead(200,{'content-type':'text/plain'});return res.end('context');}
    if (files.has(key)) {
      res.writeHead(200,{'content-type':key.endsWith('css')?'text/css;charset=utf-8':'application/javascript;charset=utf-8'});
      fs.createReadStream(path.join(root,files.get(key))).pipe(res);return;
    }
    res.writeHead(404);res.end();
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const results=[];
  const errors=[];
  const screenshots=[];
  const browser=await openBrowser();
  let page;
  const report=()=>fs.writeFileSync(out('ui-report.json'),JSON.stringify({
    scope:'Chat UI with local event fixtures. Does not exercise real Codex or remote PlayCraft.',
    when:new Date().toISOString(),results,errors,screenshots,
  },null,2));
  try {
    page=await browser.newPage({viewport:{width:2552,height:1274},locale:'zh-CN'});
    page.on('pageerror',e=>{errors.push(e.stack);console.warn(e.message);});
    await page.route('**/*',route=>{
      if (route.request().url().startsWith(origin+'/')) return route.continue();
      errors.push('Unexpected external fetch '+route.request().url());
      return route.abort();
    });
    page.setDefaultTimeout(10000);
    const ask=page.locator('#chat-input');
    const send=page.locator('#chat-send');
    const latest=page.locator('.chat-turn').last();
    const act=(name,where=page)=>where.locator('[data-action="'+name+'"]').first().click();
    const option=(value)=>page.locator('#chat-menu button[data-value="'+value+'"]').first().click();
    const menu=(value)=>page.locator('.chat-composer [data-action=menu][data-value="'+value+'"]').first().click();
    const last=()=>page.evaluate(()=>records.actions.at(-1));
    const mutate=patch=>page.evaluate(p=>mutate(p),patch);
    const done=async patch=>mutate({answer:'**已处理**',status:'completed',...patch});
    const resetDraft=async()=>{await ask.fill('');};
    const shot=async(name,locator)=>{
      if (locator) await locator.screenshot({path:out(name+'.png')});else await page.screenshot({path:out(name+'.png')});
      screenshots.push(name+'.png');
    };
    const test=async(name,run)=>{
      try{await run();results.push({name,pass:true});console.log('OK',name);}
      catch(error){results.push({name,pass:false,error:error.message});throw error;}
    };
    await page.goto(origin);
    await page.waitForFunction(()=>window.ready);
    await test('01 已有会话、原图尺寸、输入框可见',async()=>{
      assert.match(await latest.innerText(),/会话创建探测成功/);
      const viewport=await ask.boundingBox();
      assert.ok(Math.abs(viewport.width-1000)<2,JSON.stringify(viewport));
      assert.ok(Math.abs(viewport.height-88)<2,JSON.stringify(viewport));
      await shot('session-desktop');
    });
    await page.setViewportSize({width:1366,height:768});
    await test('02 项目与会话搜索、跨项目选择',async()=>{
      await act('search-sessions');
      await page.locator('.chat-session-search input').fill('其他');
      await act('select',page.locator('.chat-session-search'));
      assert.deepEqual(await page.evaluate(()=>records.projects.at(-1)),['other',{sessionId:'session-outside'}]);
      assert.equal(await page.locator('.chat-session-search').count(),0);
    });
    await test('03 此项目新对话与原站起始提示',async()=>{
      await act('new',page.locator('.chat-project.current'));
      await shot('empty-desktop');
      await act('starter');
      assert.match(await ask.inputValue(),/确认玩法/);
    });
    await test('04 中文输入法、Shift+Enter 与快捷键',async()=>{
      await ask.fill('第一句');
      await ask.evaluate(e=>{e.dispatchEvent(new CompositionEvent('compositionstart'));e.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter',isComposing:true}));e.dispatchEvent(new CompositionEvent('compositionend'));});
      await ask.press('Shift+Enter');
      assert.equal(await ask.inputValue(),'第一句\n');
      assert.equal((await last())[0],'new');
    });
    await test('05 选择真实接口公布的模型与强度',async()=>{
      await menu('model');await option('models');await option('alt-test');
      await menu('model');await option('effort');await option('medium');
      assert.match(await page.locator('.chat-model').innerText(),/备选模型/);
    });
    await test('06 只读权限',async()=>{
      await menu('permissions');await option('read');
      assert.equal(await page.locator('.chat-permission').innerText(),'只读');
    });
    await test('07 @ 文件键盘选择、固定上下文',async()=>{
      await ask.fill('请阅读 @Game');
      await page.locator('#chat-menu [data-action=add-file]').waitFor();
      assert.equal(await page.locator('#chat-menu [role=option][aria-selected=true]').count(),1);
      await ask.press('Enter');
      assert.equal(await ask.inputValue(),'请阅读 ');
      await act('pin',page.locator('.chat-context'));
      assert.equal(await page.locator('.chat-chip[data-fixed]').count(),1);
    });
    await test('08 技能搜索与停用条目过滤、版本锁',async()=>{
      await menu('home');await option('selected');await option('skills');
      await page.locator('#chat-menu [data-action=add-skill]').waitFor();
      assert.equal(await page.locator('#chat-menu [data-action=add-skill]').count(),1);
      await shot('skill-picker',page.locator('#chat'));
      await option('skill-a');await page.keyboard.press('Escape');
      assert.equal(await page.locator('.chat-chip').count(),2);
    });
    await test('09 引用当前工程的对话摘要',async()=>{
      await menu('home');await option('selected');await option('conversations');await option('session-second');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.chat-chip').count(),3);
    });
    await test('10 添加附件与组件重挂载恢复',async()=>{
      await page.locator('[data-upload]').setInputFiles({name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('context')});
      assert.equal(await page.locator('.chat-upload').count(),1);
      await page.evaluate(()=>remount());
      await page.locator('.chat-upload').waitFor();
      assert.equal(await page.locator('.chat-chip').count(),3);
      assert.equal(await ask.inputValue(),'请阅读 ');
    });
    await test('11 提交失败保留草稿、相同请求编号重试',async()=>{
      await page.evaluate(()=>records.drop=true);
      await send.click();
      assert.match(await page.locator('.chat-notices').innerText(),/连接已断开/);
      const first=await last();
      await send.click();
      const [op,body]=await last();
      assert.equal(op,'turn');assert.ok(body.requestId);
      assert.equal(body.requestId,first[1].requestId);
      assert.equal(body.model,'alt-test');assert.equal(body.effort,'medium');assert.equal(body.mode,'read');
      assert.deepEqual(body.files,[{path:'assets/Game.ts'}]);
      assert.deepEqual(body.conversationIds,['session-second']);
      assert.deepEqual(body.skills,[{id:'skill-a',revision:'r1'}]);
      assert.equal(body.attachments[0].dataUrl,'data:text/plain;base64,Y29udGV4dA==');
      assert.equal(await page.locator('.chat-chip').count(),1);
    });
    await test('12 增量活动和答案、隐私、Markdown 链接和代码',async()=>{
      await mutate({activity:[{id:'x',type:'command',title:'查看工程',detail:'first line',status:'running'},{type:'reasoning',title:'PRIVATE'}],answer:'**Hello**'});
      await latest.locator('.chat-step summary').click();
      await mutate({activity:[{id:'x',type:'command',title:'查看工程',detail:'first line\nsecond line',status:'completed'},{type:'reasoning',title:'PRIVATE'}],answer:'**Hello**\n\n[打开文件](assets/Game.ts#L3)\n\n~~~js\nx = 1\n~~~\n\n<img src="https://invalid.example"> ![外部](https://invalid.example/a.png)'});
      assert.equal(await latest.locator('.chat-md strong').textContent(),'Hello');
      assert.equal(await latest.locator('.chat-md img').count(),0);
      assert.equal(await latest.locator('.chat-md pre code').innerText(),'x = 1\n');
      assert.ok(await latest.locator('.chat-step pre').isVisible());
      assert.doesNotMatch(await latest.innerText(),/PRIVATE/);
      await latest.locator('.chat-md a').click();
      assert.deepEqual(await page.evaluate(()=>records.emitted.at(-1)),['openFile',{path:'assets/Game.ts',line:3}]);
      await mutate({activity:[{type:'tool',visibility:'internal',title:'PRIVATE'},{type:'unrecognized',title:'PRIVATE'}],
        answer:'[无效链接](https://) [工具说明](./assets/Game.ts:10)'});
      assert.doesNotMatch(await latest.innerText(),/PRIVATE/);
      assert.equal(await latest.locator('.chat-md a').count(),1);
    });
    await test('13 执行中补充携带原回合 ID',async()=>{
      await ask.fill('还要检查图片');
      await send.click();
      const [op,body]=await last();
      assert.equal(op,'steer');
      assert.equal(body.turnId,await latest.getAttribute('data-turn'));
      assert.match(await latest.innerText(),/执行中补充/);
    });
    await test('14 执行中恢复、停止与重试',async()=>{
      await page.evaluate(()=>remount());
      assert.equal(await send.getAttribute('aria-label'),'停止执行');
      await send.click();
      assert.equal((await last())[0],'interrupt');
      await act('retry',latest);
      await page.waitForFunction(()=>records.actions.at(-1)[0]==='turn');
      assert.equal((await last())[0],'turn');
    });
    await test('15 拒绝修改审批',async()=>{
      await mutate({status:'approval',approval:{id:'p1',title:'允许修改文件？',detail:'assets/Game.ts'},proposedChanges:[{path:'assets/Game.ts',added:1,removed:1,diff:'@@ -1 +1 @@\n-a\n+b'}]});
      await act('diff',latest);
      assert.match(await page.locator('dialog').innerText(),/尚未应用/);
      await page.keyboard.press('Escape');
      await act('reject',latest);
      const [op,body]=await last();
      assert.equal(op,'respond');assert.equal(body.approved,false);assert.equal(body.approvalId,'p1');
    });
    await test('16 结构化问题、阻止空回答、选项与自由回答',async()=>{
      await ask.fill('下一轮');await ask.press('Enter');
      await mutate({status:'approval',approval:{id:'p2',title:'请确认玩法',questions:[
        {id:'x',header:'方向',question:'朝向',options:[{label:'竖屏',description:'手机'}]},
        {id:'y',header:'颜色',question:'偏好'},
      ]}});
      await act('approve',latest);
      assert.equal((await last())[0],'turn');
      await latest.locator('input[type=radio]').check();
      await latest.locator('textarea').last().fill('紫色');
      await page.evaluate(()=>remount());
      assert.equal(await latest.locator('input[type=radio]').isChecked(),true);
      assert.equal(await latest.locator('textarea').last().inputValue(),'紫色');
      await shot('approval',page.locator('#chat'));
      await act('approve',latest);
      assert.deepEqual((await last())[1].answers,{x:['竖屏'],y:['紫色']});
      assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).some(k=>k.startsWith('playcraft:question:'))),false);
    });
    await test('17 差异、检查点恢复与旧预览说明',async()=>{
      await page.evaluate(()=>ctx.jobs=[{id:'job1',status:'failed',stage:'构建失败'}]);
      await done({jobId:'job1',warning:'试玩未完成',checkpointId:'ck',changes:[{path:'assets/Game.ts',added:1,removed:1,diff:'@@ -1 +1 @@\n-a\n+b'}]});
      assert.match(await latest.innerText(),/试玩未完成/);
      assert.match(await latest.innerText(),/此前的可用预览/);
      await act('diff',latest);
      assert.equal(await page.locator('.chat-line-add').innerText(),'+b');
      await page.keyboard.press('Escape');
      await act('undo',latest);
      assert.equal((await last())[0],'undo');
        await page.evaluate(()=>{
          ctx.jobs.push({id:'restored',stage:'编译成功',status:'success'});
          ctx.project.previewId='restored';mutate({restoreJobId:'restored'});
        });
        assert.match(await latest.locator('.chat-job').innerText(),/检查点恢复/);
        assert.doesNotMatch(await latest.innerText(),/最新编译失败/);
        await act('preview',latest);
        assert.deepEqual(await page.evaluate(()=>records.opened.at(-1)),['preview',{jobId:'restored'}]);
    });
    await test('18 反馈保存在本机、从回复分支',async()=>{
      await latest.hover();
      await act('vote-up',latest);
      assert.equal(await latest.locator('[data-action=vote-up]').getAttribute('aria-pressed'),'true');
      await act('fork',latest);
      assert.equal((await last())[0],'fork');
    });
    await test('19 文件预览指定行附加、会话草稿隔离',async()=>{
      await menu('home');await option('selected');await option('files');
      await act('preview-file');
      await page.locator('.chat-line-picker input').first().fill('2');
      await page.locator('.chat-line-picker input').last().fill('3');
      await page.locator('[data-part]').click();
      await ask.fill('草稿 A');
      const activeId=await page.evaluate(()=>live.currentId);
      await page.locator('.chat-session-row [data-action=select][data-value="session-second"]').click();
      assert.equal(await ask.inputValue(),'');
      await ask.fill('草稿 B');
      await page.locator('.chat-session-row [data-action=select][data-value="'+activeId+'"]').click();
      assert.equal(await ask.inputValue(),'草稿 A');
      await send.click();
      assert.deepEqual((await last())[1].files,[{path:'assets/Game.ts',startLine:2,endLine:3}]);
      await done();
    });
    await test('20 指令 /plan、计划只读、恢复执行模式',async()=>{
      await menu('permissions');await option('auto');
      await ask.fill('/plan');await ask.press('Enter');
      await ask.fill('制定计划');await ask.press('Enter');
      assert.equal((await last())[1].workMode,'plan');
      assert.equal((await last())[1].mode,'read');
      await done();await act('execute-plan',latest);
      assert.match(await ask.inputValue(),/计划执行/);
      await resetDraft();
    });
    await test('21 /compact 与 /review 只读审查',async()=>{
      await ask.fill('/compact');await ask.press('Enter');
      assert.equal((await last())[0],'compact');
      await ask.fill('/review');await ask.press('Enter');
      await page.locator('dialog button[type=submit]').click();
      const [op,body]=await last();
      assert.equal(op,'turn');assert.equal(body.mode,'read');assert.equal(body.workMode,'review');
      assert.equal(body.attachments[0].name,'review-diff.txt');await done();
    });
    await test('22 技能版本变化禁止提交',async()=>{
      await page.evaluate(()=>{ctx.emit('compose',{text:'请审查',skills:[{id:'skill-a',revision:'r1'}]});skills[0].revision='r2';});
      const count=await page.evaluate(()=>records.actions.length);
      await send.click();
      await page.locator('.chat-notices [role=alert]').waitFor();
      assert.match(await page.locator('.chat-notices').innerText(),/版本已改变/);
      assert.equal(await page.evaluate(()=>records.actions.length),count);
      await act('remove-context',page.locator('.chat-context'));
    });
    await test('23 文件类型和体积超限错误',async()=>{
      await page.locator('[data-upload]').setInputFiles({name:'large.txt',mimeType:'text/plain',buffer:Buffer.alloc(6*1024*1024+1)});
      assert.match(await page.locator('.chat-notices').innerText(),/6 MB/);
      await page.locator('[data-upload]').setInputFiles({name:'odd.dat',mimeType:'application/octet-stream',buffer:Buffer.from('hello')});
      assert.match(await page.locator('.chat-notices').innerText(),/源码/);
    });
    await test('24 模型不可用时阻止发送',async()=>{
      await page.evaluate(()=>{live.cli.authenticated=false;ctx.emit('agent');});
      assert.equal(await send.isDisabled(),true);
      assert.match(await page.locator('.chat-notices').innerText(),/登录/);
      await page.evaluate(()=>{live.cli.authenticated=true;ctx.emit('agent');});
    });
    await test('25 重命名、归档和记录下载',async()=>{
      await act('rename');
      await page.locator('dialog input').fill('聊天记录');
      await page.locator('dialog button[type=submit]').click();
      assert.equal((await last())[0],'rename');
      const download=page.waitForEvent('download');
      await act('project-download');
      await page.locator('dialog [data-session-download]').click();
      assert.equal((await download).suggestedFilename(),'聊天记录.md');
      const row=page.locator('.chat-session-row[aria-current=page]');
      await row.hover();await act('manage-session',row);
      await page.locator('dialog [data-op=archive]').click();
      assert.equal((await last())[0],'archive');
      await act('show-more',page.locator('.chat-archived'));
      await act('restore-session');
      assert.equal((await last())[0],'restoreSession');
    });
    await test('26 窄窗口与较矮窗口保持首屏可操作',async()=>{
      for (const [width,height] of [[1024,640],[768,600],[390,730],[320,480],[360,345]]) {
        await page.setViewportSize({width,height});
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        const a=await ask.boundingBox(), b=await send.boundingBox();
        assert.ok(a.y>=0 && a.y+a.height<=height,JSON.stringify(a));
        assert.ok(b.x>=0 && b.x+b.width<=width && b.y+b.height<=height,JSON.stringify(b));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
        if(width===390) await shot('narrow');
      }
    });
    await test('27 多轮导航、处理时间、键盘跳转与提示',async()=>{
      await page.setViewportSize({width:1280,height:740});
      await page.evaluate(()=>{
        current().turns=Array.from({length:12},(_,i)=>({
          id:'round-'+i,status:'completed',message:'第 '+(i+1)+' 轮测试',answer:'本地 UI 测试段落\\n'.repeat(7),
          created:1700000000000,started:1700000000000,ended:1700003662000,
          tokenUsage:{totalTokens:2030,inputTokens:2000,outputTokens:30},contextWindow:1000,contextTokens:20,
        }));
        ctx.emit('agent');
      });
      assert.equal(await page.locator('.chat-ticks button').count(),12);
      await page.locator('.chat-ticks button').last().focus();
      await page.keyboard.press('Home');
      await page.keyboard.press('Enter');
      await page.waitForFunction(()=>document.querySelector('.chat-viewport').scrollTop<30);
      assert.match(await page.locator('.chat-nav-preview').innerText(),/第 1 \/ 12 轮/);
      assert.match(await page.locator('.chat-duration').first().innerText(),/1 小时 1 分钟 2 秒/);
      assert.match(await page.locator('.chat-usage').getAttribute('title'),/2%/);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.chat-nav-preview').isVisible(),false);
    });
    await test('28 顶部新标签与附件菜单顺序、云盘本机替代说明',async()=>{
      await act('new-tab');
      assert.equal((await page.evaluate(()=>records.emitted.at(-1)))[0],'newTab');
      await menu('home');
      const slots=await page.locator('#chat-menu [data-action]').evaluateAll(els=>els.map(e=>e.dataset.action));
      assert.deepEqual(slots.slice(0,6),['menu','assets','cloud','gallery','work','work']);
      assert.match(await page.locator('#chat-menu [data-action=compact]').innerText(),/已使用 2%/);
      await shot('attachment-menu',page.locator('#chat-menu'));
      await act('cloud');
      assert.match(await page.locator('dialog').innerText(),/本机|同步/);
      await page.keyboard.press('Escape');
    });
    await test('29 其他会话占用与断线期间阻止误发、保留草稿',async()=>{
      await ask.fill('等待重连');
      await page.evaluate(()=>{
        const second=live.sessions.find(s=>s!==current());
        second.turns.push({id:'busy-1',message:'忙碌中',status:'running'});
        ctx.emit('agent');
      });
      assert.equal(await send.isDisabled(),true);
      assert.match(await page.locator('.chat-notices').innerText(),/前往会话/);
      await page.evaluate(()=>{
        live.sessions.find(s=>s!==current()).turns.pop();
        ctx.emit('agent');ctx.emit('connection',false);
      });
      assert.equal(await send.isDisabled(),true);
      assert.match(await page.locator('.chat-notices').innerText(),/连接断开/);
      await page.evaluate(()=>ctx.emit('connection',true));
      assert.equal(await send.isEnabled(),true);
      assert.equal(await ask.inputValue(),'等待重连');
    });
    await test('30 Ctrl+Enter 发送、Enter 换行和重复按键',async()=>{
      await page.locator('.chat-header [data-value=tools]').click();
      await act('shortcut');
      await page.locator('dialog [value="mod-enter"]').click();
      const n=await page.evaluate(()=>records.actions.length);
      await ask.fill('多行');
      await ask.press('Enter');
      await ask.evaluate(input=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,repeat:true,bubbles:true})));
      assert.equal(await page.evaluate(()=>records.actions.length),n);
      assert.match(await ask.inputValue(),/\n/);
      await ask.press('Control+Enter');
      assert.equal(await page.evaluate(()=>records.actions.length),n+1);
      await done();
    });
    await test('31 粘贴图片、拖入文本、附件预览、移除和敏感文件跳过',async()=>{
      await ask.evaluate(input=>{
        const transfer=new DataTransfer();
        const image=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='),c=>c.charCodeAt(0));
        transfer.items.add(new File([image],'paste.png',{type:'image/png'}));
        input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));
        const text=new DataTransfer();
        text.items.add(new File(['hello'],'drag.txt',{type:'text/plain'}));
        input.dispatchEvent(new DragEvent('drop',{dataTransfer:text,bubbles:true,cancelable:true}));
      });
      assert.equal(await page.locator('.chat-upload').count(),2);
      await page.locator('.chat-upload [data-action=preview-upload]').last().click();
      await page.locator('dialog .chat-preview-code').waitFor();
      assert.equal(await page.locator('dialog .chat-preview-code').textContent(),'hello');
      await page.keyboard.press('Escape');
      await act('remove-upload');await act('remove-upload');
      await page.locator('[data-upload]').setInputFiles({name:'credentials.json',mimeType:'application/json',buffer:Buffer.from('{}')});
      assert.match(await page.locator('.chat-notices').innerText(),/私有配置/);
      assert.equal(await page.locator('.chat-upload').count(),0);
    });
    await test('32 计划和审批后警告、试玩记录卡片跳转',async()=>{
      await mutate({warning:'尚未到达结算',playtest:{id:'record-1',ok:true,mode:'record',durationMs:2500,steps:{passed:3,total:4},endingReached:false,sha256:'test-hash'}});
      assert.match(await latest.innerText(),/3\/4 步 · 未到达结算/);
      await act('view-playtest',latest);
      assert.deepEqual(await page.evaluate(()=>records.opened.at(-1)),['dist',{recordingId:'record-1',sha256:'test-hash'}]);
    });
    await test('33 每轮上下文限制、输入字数超限保留全文',async()=>{
      await page.evaluate(()=>ctx.emit('compose',{text:'长'.repeat(6001),
        files:Array.from({length:15},(_,i)=>({path:'files/'+i+'.js'})),
        skills:Array.from({length:11},(_,i)=>({id:'s'+i})),
      }));
      assert.equal(await page.locator('.chat-context .chat-chip').count(),20);
      assert.equal(await send.isDisabled(),true);
      assert.ok((await ask.inputValue()).length>=6001);
      assert.match(await page.locator('.chat-notices').innerText(),/6000/);
      await act('new',page.locator('.chat-project.current'));
    });
    await test('34 分支审查传入选定基准分支和真实补丁附件字段',async()=>{
      await ask.fill('/review');await ask.press('Enter');
      await page.locator('dialog [value=branch]').check();
      await page.locator('dialog select').selectOption('branch-a');
      await page.locator('dialog button[type=submit]').click();
      await page.waitForFunction(()=>records.actions.at(-1)[1].workMode==='review');
      const [,body]=await last();
      assert.match(body.message,/branch-a/);
      assert.equal(Buffer.from(body.attachments[0].dataUrl.split(',')[1],'base64').toString(),'@@ -2 +2 @@\n-a\n+b');
      await done();
    });
    await test('35 首次发言自动建会话、快速重载回执去重',async()=>{
      await page.evaluate(()=>{
        live.currentId=null;ctx.emit('agent');
        const input=document.getElementById('chat-input');
        input.value='已被服务器接受';input.dispatchEvent(new Event('input',{bubbles:true}));
        const key='playcraft:chat:v1:one:session:draft';
        const data=JSON.parse(localStorage.getItem(key));
        data.pending='accepted-id';data.pendingKind='turn';data.files=[{path:'fixed.ts',pinned:true}];
        localStorage.setItem(key,JSON.stringify(data));
        live.currentId='newly-accepted';
        live.sessions.unshift({id:live.currentId,title:'自动会话',turns:[{id:'accepted',requestId:'accepted-id',message:data.text,status:'running'}]});
        remount();
      });
      assert.equal(await ask.inputValue(),'');
      assert.equal(await page.locator('.chat-chip[data-fixed]').count(),1);
      assert.equal(await page.evaluate(()=>localStorage.getItem('playcraft:chat:v1:one:session:draft')),null);
      await done();
    });
    await test('36 空会话快速引用文件和技能、切换中英界面',async()=>{
      await act('new',page.locator('.chat-project.current'));
      await page.locator('.chat-quick-context [data-value=skills]').click();
      await page.locator('#chat-menu [data-action=add-skill]').waitFor();
      await page.keyboard.press('Escape');
      await page.evaluate(()=>{document.documentElement.lang='en';ctx.emit('language','en');});
      assert.match(await page.locator('.chat-welcome h1').textContent(),/What would you like/);
      assert.equal(await send.getAttribute('aria-label'),'Send');
      await page.evaluate(()=>{
        for(const key of ['SpeechRecognition','webkitSpeechRecognition']) Object.defineProperty(window,key,{value:undefined,configurable:true});
      });
      await act('dictate');
      assert.match(await page.locator('dialog').innerText(),/Windows \+ H/);
      await page.keyboard.press('Escape');
      await act('usage');
      assert.match(await page.locator('dialog').innerText(),/Conversation details/);
      await page.keyboard.press('Escape');
      await page.locator('.chat-quick-context [data-value=files]').click();
      assert.equal(await page.locator('#chat-menu input').getAttribute('placeholder'),'Search files in this project…');
      await page.keyboard.press('Escape');
      await ask.fill('原始用户文本 · 新项目');
      await page.evaluate(()=>{document.documentElement.lang='zh-CN';ctx.emit('language','zh');});
      assert.equal(await send.getAttribute('aria-label'),'发送');
      assert.equal(await ask.inputValue(),'原始用户文本 · 新项目');
    });
    await test('37 目录拖放按文件处理，隐藏目录和私有配置不进入附件',async()=>{
      const files=await page.evaluate(async()=>{
        const {droppedFiles}=await import('/chat/drafts.js');
        const file=(name)=>({name,isFile:true,file(accept){accept(new File(['x'],name));}});
        const folder=(name,list)=>({name,isDirectory:true,createReader(){
          let first=true;return {readEntries(resolve){resolve(first?list:[]);first=false;}};
        }});
        const root=folder('drop',[file('demo.txt'),file('auth.json'),folder('.git',[file('ignored.txt')]),folder('sub',[file('style.css')])]);
        return (await droppedFiles({items:[{webkitGetAsEntry:()=>root}]})).map(f=>f.name);
      });
      assert.deepEqual(files,['demo.txt','style.css']);
    });
    await test('38 反复失败建议换会话，草稿和原记录均保留',async()=>{
      await page.evaluate(()=>{
        current().turns=[1,2].map(n=>({id:'failed-'+n,status:'failed',message:'第 '+n+' 次任务',mode:'read',error:'未完成'}));
        ctx.emit('agent');
      });
      const original=await page.evaluate(()=>live.currentId);
      await act('new-retry');
      assert.equal(await ask.inputValue(),'第 2 次任务');
      assert.equal(await page.evaluate(id=>live.sessions.find(s=>s.id===id).turns.length,original),2);
      assert.equal(await page.evaluate(()=>current().turns.length),0);
    });
    await test('39 服务端明确拒绝请求时不显示待确认，保留草稿并允许修正',async()=>{
      await page.evaluate(()=>records.invalid=true);
      await send.click();
      const info=await page.locator('.chat-notices').innerText();
      assert.match(info,/未通过校验/);
      assert.doesNotMatch(info,/结果待确认/);
      assert.equal(await ask.inputValue(),'第 2 次任务');
      const bad=(await last())[1].requestId;
      await ask.fill('校正后的任务');
      await send.click();
      assert.notEqual((await last())[1].requestId,bad);
      await done();
    });
    await test('40 图片与只支持文本的模型不兼容时提供替代并阻止提交',async()=>{
      await page.evaluate(()=>{live.cli.models.forEach(m=>m.image=false);ctx.emit('agent');});
      await ask.evaluate(input=>{
        const transfer=new DataTransfer();
        const image=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='),c=>c.charCodeAt(0));
        transfer.items.add(new File([image],'sample.png',{type:'image/png'}));
        input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));
      });
      await page.locator('.chat-upload img').waitFor();
      await ask.fill('分析附件');
      const count=await page.evaluate(()=>records.actions.length);
      assert.equal(await send.isDisabled(),true);
      assert.match(await page.locator('.chat-notices').innerText(),/不支持图片/);
      await ask.press('Enter');
      assert.equal(await page.evaluate(()=>records.actions.length),count);
      await page.evaluate(()=>{live.cli.models[0].image=true;ctx.emit('agent');});
      assert.equal(await send.isEnabled(),true);
      await act('remove-upload');await send.click();
    });
    await test('41 补充要求回执丢失，重载后按回合和请求编号恢复',async()=>{
      await ask.fill('只补充一次');
      await page.evaluate(()=>records.drop=true);
      await send.click();
      assert.match(await page.locator('.chat-notices').innerText(),/待确认/);
      await page.evaluate(()=>{
        const id=records.actions.at(-1)[1].requestId;
        Object.assign(current().turns.at(-1),{supplements:['只补充一次'],supplementRequestIds:[id]});
        remount();
      });
      assert.equal(await ask.inputValue(),'');
      assert.equal(await latest.locator('.chat-slot-supplements .chat-plain').count(),1);
      assert.doesNotMatch(await page.locator('.chat-notices').innerText(),/待确认/);
      await done();
    });
    await test('42 粘贴长文本时保留完整草稿和替换范围',async()=>{
      await ask.fill('开头之前的文本结尾');
      await ask.evaluate(input=>{
        input.setSelectionRange(2,input.value.length-2);
        const data=new DataTransfer();data.setData('text/plain','甲'.repeat(6010));
        input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
      });
      assert.equal(await ask.inputValue(),'开头'+'甲'.repeat(6010)+'结尾');
      assert.equal(await send.isDisabled(),true);
      await ask.fill('');
    });
    await test('43 重复引用 Remix 按名称和内容去重，保留同名不同内容的文件',async()=>{
      const add=(text,time)=>page.evaluate(([text,time])=>{
        ctx.emit('compose',{attachments:[new File([text],'example.ts',{lastModified:time})]});
      },[text,time]);
      await add('abc',1);
      await page.locator('.chat-upload').waitFor();
      await add('abc',2);
      await page.locator('.chat-notices').filter({hasText:'已添加'}).waitFor();
      assert.equal(await page.locator('.chat-upload').count(),1);
      await add('xyz',1);
      await page.locator('.chat-upload').nth(1).waitFor();
      await page.evaluate(()=>remount());
      await page.locator('.chat-upload').nth(1).waitFor();
      assert.equal(await page.locator('.chat-upload').count(),2);
    });
    await test('44 工程附带的长描述首行可读，在矮窗口可滚动',async()=>{
      await page.setViewportSize({width:1440,height:900});
      await page.evaluate(()=>ctx.emit('compose',{text:'请参考下面的资料\n'+'仅用于当前会话\n'.repeat(14)}));
      await page.waitForFunction(()=>document.querySelector('#chat-input').scrollTop===0);
      await page.setViewportSize({width:860,height:465});
      await page.waitForFunction(()=>{
        const box=document.querySelector('#chat-input');
        return box.scrollHeight>box.clientHeight && getComputedStyle(box).overflowY==='auto';
      });
      await ask.evaluate(input=>input.scrollTop=input.scrollHeight);
      assert.ok(await ask.evaluate(input=>input.scrollTop>0));
      await page.evaluate(()=>ctx.emit('compose',{
        files:Array.from({length:12},(_,i)=>({path:'assets/sample-file-name-'+i+'.ts'})),
        skills:Array.from({length:8},(_,i)=>({id:'sample-skill-'+i})),
        attachments:Array.from({length:6},(_,i)=>new File(['ctx'],'sample-file-'+i+'.txt')),
      }));
      await page.locator('.chat-upload').nth(7).waitFor({state:'attached'});
      for (const [width,height] of [[1440,900],[390,768],[320,480],[360,345]]) {
        await page.setViewportSize({width,height});
        await page.waitForFunction(()=>{
          const button=document.querySelector('#chat-send');
          const rect=button.getBoundingClientRect();
          const target=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
          return target && button.contains(target);
        });
        const materials=await page.locator('.chat-materials').evaluate(el=>el.scrollHeight>el.clientHeight && el.clientHeight>0);
        assert.equal(materials,true);
      }
    });
    await page.setViewportSize({width:1366,height:768});
    await act('new',page.locator('.chat-project.current'));
    const search=page.locator('.chat-session-search');
    const query=search.locator('input');
    const prompt=page.locator('#chat-prediction');
    const actionCount=()=>page.evaluate(()=>records.actions.length);
    const popup=page.locator('#chat-menu');
    await test('45 Ctrl+K 搜索、输入法、空结果快捷操作和键盘焦点恢复',async()=>{
      const before=await actionCount();
      await ask.press('Control+k');
      await query.waitFor();
      assert.equal((await search.boundingBox()).width,640);
      await query.fill('项目暂不存在');
      assert.match(await search.innerText(),/没有找到匹配/);
      await query.evaluate(e=>e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true})));
      assert.equal(await actionCount(),before);
      await query.press('ArrowUp');
      assert.equal(await search.locator('[aria-selected=true]').getAttribute('data-action'),'project-new');
      await query.press('ArrowDown');
      assert.equal(await search.locator('[aria-selected=true]').getAttribute('data-action'),'new');
      await query.press('Escape');
      assert.equal(await ask.evaluate(input=>input===document.activeElement),true);
      await ask.press('Control+k');
      await query.fill('第二项目');
      await query.press('ArrowDown');
      await query.press('Enter');
      assert.equal(await page.evaluate(()=>records.projects.at(-1)[0]),'other');
    });
    await test('46 搜索加载失败时显示缓存结果，允许原地重试和继续检索',async()=>{
      await page.evaluate(()=>{
        const refresh=ctx.refresh;
        ctx.refresh=()=>new Promise((_,reject)=>{window.rejectSearch=()=>{ctx.refresh=refresh;reject(new Error('offline'));};});
      });
      await ask.press('Control+k');
      await search.locator('[role=status]').filter({hasText:'正在加载聊天'}).waitFor();
      await query.fill('其他');
      await page.evaluate(()=>rejectSearch());
      assert.match(await search.innerText(),/部分聊天未能加载/);
      assert.match(await search.innerText(),/其他项目会话/);
      await search.locator('[data-retry]').click();
      assert.equal(await search.locator('[role=alert]').count(),0);
      assert.equal(await query.inputValue(),'其他');
      await query.press('Escape');
    });
    await test('47 权限三档、高亮标识和模型二级菜单左右方向键、Esc 返回',async()=>{
      await menu('permissions');
      const bounds=await popup.boundingBox();
      assert.equal(bounds.width,288);
      assert.ok(Math.abs(bounds.height-247)<=1,JSON.stringify(bounds));
      assert.equal(await popup.locator('[role=radio]').count(),3);
      assert.equal(await popup.locator('[aria-checked=true]').getAttribute('data-value'),'auto');
      await page.keyboard.press('End');await page.keyboard.press('Enter');
      assert.match(await page.locator('.chat-permission').innerText(),/只读/);
      await menu('permissions');await option('auto');
      await menu('model');
      const sizes=await popup.boundingBox();
      assert.equal(sizes.width,278);
      assert.ok(Math.abs(sizes.height-85)<=1,JSON.stringify(sizes));
      await page.keyboard.press('ArrowRight');
      assert.equal(await popup.getAttribute('data-menu'),'models');
      await page.keyboard.press('ArrowLeft');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
      assert.equal(await popup.getAttribute('data-menu'),'effort');
      await page.keyboard.press('Escape');
      assert.equal(await popup.getAttribute('data-menu'),'model');
      await page.keyboard.press('Escape');
    });
    await test('48 模型列表载入期间可见进度，打开的菜单自动显示检测结果',async()=>{
      await page.evaluate(()=>{window.rows=live.cli.models;live.cli.models=[];live.cli.checking=true;ctx.emit('agent');});
      await menu('model');await option('models');
      assert.match(await popup.innerText(),/正在读取模型/);
      assert.equal(await popup.locator('.chat-menu-body').getAttribute('aria-busy'),'true');
      await page.evaluate(()=>{live.cli.models=rows;live.cli.checking=false;ctx.emit('agent');});
      assert.equal(await popup.locator('[data-action=model]').count(),2);
      assert.equal(await popup.locator('.chat-menu-body').getAttribute('aria-busy'),'false');
      await option('local-test');
    });
    await test('49 本机建议在空白草稿出现，中文输入法和 Shift+Tab 保持原有行为',async()=>{
      const before=await actionCount();
      await page.evaluate(()=>{
        current().turns.push({id:'suggestion-1',workMode:'plan',message:'制定计划',answer:'任务计划',status:'completed',created:Date.now()});
        ctx.emit('agent');
      });
      assert.match(await prompt.innerText(),/本机建议/);
      assert.equal(await ask.getAttribute('placeholder'),'');
      await ask.evaluate(input=>input.dispatchEvent(new CompositionEvent('compositionstart')));
      assert.equal(await prompt.isVisible(),false);
      await ask.evaluate(input=>{
        input.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,isComposing:true}));
        input.dispatchEvent(new CompositionEvent('compositionend'));
      });
      await ask.press('Shift+Tab');
      assert.equal(await ask.inputValue(),'');
      await ask.press('Tab');
      assert.match(await ask.inputValue(),/根据刚才的计划执行/);
      assert.equal(await actionCount(),before);
      await resetDraft();
      assert.equal(await prompt.isVisible(),false);
    });
    await test('50 建议来源、Esc 关闭、手动填入和存在上下文时的正常占位符',async()=>{
      const before=await actionCount();
      await mutate({id:'suggestion-2',workMode:'execute',changes:[{path:'Game.ts',status:'modified'}]});
      assert.match(await prompt.innerText(),/请复核/);
      await ask.press('Escape');
      assert.equal(await prompt.isVisible(),false);
      assert.match(await ask.getAttribute('placeholder'),/下一步/);
      await mutate({id:'suggestion-3',suggestions:['介绍刚才的改动']});
      assert.match(await prompt.innerText(),/猜你想问/);
      await prompt.locator('[data-suggest]').click();
      assert.equal(await ask.inputValue(),'介绍刚才的改动');
      assert.equal(await actionCount(),before);
      await resetDraft();await mutate({id:'suggestion-4',suggestions:[]});
      await page.evaluate(()=>ctx.emit('compose',{files:[{path:'assets/Game.ts'}]}));
      assert.equal(await prompt.isVisible(),false);
      assert.match(await ask.getAttribute('placeholder'),/下一步/);
      await act('new',page.locator('.chat-project.current'));
    });
    await test('51 发送状态阻止重复点击，网络失败保留草稿并说明本机连接问题',async()=>{
      await page.evaluate(()=>{
        const old=ctx.agentAction;
        ctx.agentAction=()=>new Promise((_,reject)=>{window.dropSend=()=>{ctx.agentAction=old;reject(new TypeError('Failed to fetch'));};});
      });
      await ask.fill('保留这份草稿');await send.click();
      await page.locator('.chat-composer[aria-busy=true]').waitFor();
      assert.equal(await send.isDisabled(),true);
      assert.match(await page.locator('.chat-notices').innerText(),/正在发送/);
      await page.evaluate(()=>dropSend());
      assert.match(await page.locator('.chat-notices').innerText(),/无法连接本机服务/);
      assert.equal(await ask.inputValue(),'保留这份草稿');
      await resetDraft();
    });
    await test('52 失败原因分级提示、原始信息可展开和未知错误保真',async()=>{
      await ask.fill('检查错误提示');await send.click();
      await mutate({status:'failed',error:'429 Too Many Requests'});
      const problem=latest.locator('.chat-failure');
      assert.match(await problem.innerText(),/请求过多/);
      await problem.locator('summary').click();
      assert.match(await problem.innerText(),/Too Many Requests/);
      await shot('cause',problem);
      for(const [error,hint] of [
        ['context_length_exceeded','压缩历史'],['quota exceeded','剩余额度'],['service unavailable','繁忙'],
        ['stream disconnected','核对本轮结果'],['unknown local error 456','unknown local error 456'],
      ]) {
        await mutate({error});
        assert.ok((await problem.innerText()).includes(hint));
      }
    });
    await test('53 上下文悬浮显示用量、剩余数和接近上限的提示',async()=>{
      await done({tokenUsage:{totalTokens:9400},contextTokens:9000,contextWindow:10000,error:''});
      const hint=page.locator('#chat-control-hint');
      await page.locator('.chat-usage').hover();await hint.waitFor();
      const detail=await hint.innerText();
      for (const item of ['90%','1,000','9,000','10,000','即将用尽']) assert.ok(detail.includes(item),detail);
      await page.mouse.move(0,0);
      await hint.waitFor({state:'hidden'});
      await page.locator('[data-action=new-tab]').hover();await hint.waitFor();
      assert.match(await hint.innerText(),/打开新标签页/);
      await ask.click();
    });
    const fakeSpeech=()=>page.evaluate(()=>{
      class LocalSpeech {
        static async available(arg) {window.speechCheck=arg;return 'available';}
        get processLocally(){return this.local;}
        set processLocally(value){this.local=value;}
        start(){window.speech=this;this.onstart?.();}
        stop(){this.onend?.();}
        abort(){this.aborted=true;this.onend?.();}
      }
      Object.defineProperty(window,'SpeechRecognition',{value:LocalSpeech,configurable:true});
    });
    const hear=text=>page.evaluate(transcript=>speech.onresult?.({
      resultIndex:0,results:[Object.assign([{transcript}],{isFinal:true})],
    }),text);
    await test('54 受控听写只请求本机语言包，取消恢复原稿，结束仅写入草稿',async()=>{
      await fakeSpeech();
      const before=await actionCount();
      await ask.fill('保留原文');
      await act('dictate');
      assert.deepEqual(await page.evaluate(()=>speechCheck),{langs:['zh-CN'],processLocally:true});
      assert.equal(await page.evaluate(()=>speech.processLocally),true);
      await shot('speech',page.locator('.chat-voice-panel'));
      await hear('取消这段');await act('voice-cancel');
      assert.equal(await ask.inputValue(),'保留原文');
      await act('dictate');await hear('新增文字');await act('voice-stop');
      assert.equal(await ask.inputValue(),'保留原文新增文字');
      assert.equal(await actionCount(),before);
    });
    await test('55 受控听写拒绝麦克风、空白和跨会话迟到回调均不发送',async()=>{
      const before=await actionCount();
      await act('dictate');
      await page.evaluate(()=>speech.onerror({error:'not-allowed'}));
      assert.match(await page.evaluate(()=>records.toasts.at(-1)[0]),/麦克风权限/);
      await act('dictate');await act('voice-send');
      assert.equal(await actionCount(),before);
      await act('dictate');
      await page.evaluate(()=>{window.late=speech.onresult;});
      await act('new',page.locator('.chat-project.current'));
      await page.evaluate(()=>late({resultIndex:0,results:[Object.assign([{transcript:'不得越过会话'}],{isFinal:true})]}));
      assert.equal(await ask.inputValue(),'');
      assert.equal(await actionCount(),before+1);
    });
    await test('56 明确点击结束听写并发送只提交一次，包含识别的最终文本',async()=>{
      const before=await actionCount();
      await act('dictate');await hear('测试语音文字');await act('voice-send');
      await page.waitForFunction(()=>current().turns.length>0);
      assert.equal(await actionCount(),before+1);
      assert.equal((await last())[1].message,'测试语音文字');
      await done();
    });
    await test('57 切换英文搜索、权限、推理强度，保留原始中文对话',async()=>{
      await page.evaluate(()=>{document.documentElement.lang='en';ctx.emit('language','en');});
      assert.match(await latest.innerText(),/测试语音文字/);
      await ask.press('Control+k');
      assert.equal(await query.getAttribute('placeholder'),'Search chats or projects');
      await query.press('Escape');
      await menu('model');
      assert.match(await popup.innerText(),/Reasoning effort/);
      await page.keyboard.press('Escape');await menu('permissions');
      assert.match(await popup.innerText(),/Ask when needed/);
      await page.keyboard.press('Escape');
      await page.evaluate(()=>{document.documentElement.lang='zh-CN';ctx.emit('language','zh');});
    });
    await test('58 英文文件预览、差异、审查、快捷键和源码下载弹窗',async()=>{
      await page.evaluate(()=>{document.documentElement.lang='en';ctx.emit('language','en');});
      const dialog=page.locator('dialog[open]');
      const checkDialog=async phrase=>{
        await dialog.waitFor();
        assert.ok((await dialog.innerText()).includes(phrase),await dialog.innerText());
        await page.keyboard.press('Escape');
      };
      await page.locator('.chat-header [data-value=tools]').click();
      await act('shortcut');await checkDialog('Tab accepts');
      await act('project-download');await checkDialog('Download ZIP');
      await menu('home');await option('selected');await option('files');await act('preview-file');
      await checkDialog('Add selection to chat');
      await mutate({changes:[{path:'Game.ts',status:'modified',diff:'@@ -1 +1 @@\n-旧文本\n+新文本'}]});
      await act('diff',latest);
      assert.match(await dialog.innerText(),/旧文本/);
      await checkDialog('View current changes');
      await ask.fill('/review');await send.click();
      await checkDialog('Select changes for a read-only review');
      await page.evaluate(()=>{document.documentElement.lang='zh-CN';ctx.emit('language','zh');});
    });
    await test('59 取消等待中的听写请求后，迟到的语言包检测结果不启动麦克风',async()=>{
      const before=await actionCount();
      await page.evaluate(()=>{
        window.speech=null;
        SpeechRecognition.available=()=>new Promise(resolve=>{window.allowSpeech=()=>resolve('available');});
      });
      await ask.fill('未发送的草稿');await act('dictate');
      assert.match(await page.locator('.chat-voice-panel').innerText(),/正在检查本机语言包/);
      await act('voice-cancel');
      await page.evaluate(()=>allowSpeech());
      assert.equal(await page.evaluate(()=>window.speech),null);
      assert.equal(await ask.inputValue(),'未发送的草稿');
      assert.equal(await actionCount(),before);
    });
    await test('60 页面无未处理错误与外部请求',async()=>{
      errors.push(...await page.evaluate(()=>records.runtimeErrors));
      assert.deepEqual([...new Set(errors)],[]);
    });
  } catch(e) {
    if (page) await page.screenshot({path:out('failure.png')});
    errors.push(e.stack);
    throw e;
  } finally {report();await browser.close();server.close();}
}
main().catch(e=>{console.error(e);process.exit(1);});
