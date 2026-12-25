'use strict';
// Real studio HTTP, conversation persistence, SSE and browser UI. A local,
// deterministic model transport supplies the test conversation only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');

const work = path.resolve(__dirname, '../.local/shares');
fs.mkdirSync(work, { recursive: true });
const home = fs.mkdtempSync(path.join(work, 'run-'));
process.env.PLAYCRAFT_HOME = home;
const { createStudio } = require('../server/index.cjs');
const P = require('../server/project.cjs');
assert.equal(P.home, home);
assert.equal(path.dirname(home), work);

const sample = {
  title: '果冻消消乐 · 对话摘录',
  message: '现在的通关目标和步数上限是多少？',
  supplement: '请用表格列出，并保留单位。',
  answer: '## 当前参数\n\n| 项目 | 数量 |\n| --- | ---: |\n| 通关目标 | 28 颗 |\n| 步数上限 | 12 步 |\n\n**玩法保持不变。**',
  skipped: '这轮只用于测试取消勾选。',
  last: '如果目标改为 35 颗，步数改为 15，该如何验证？',
  lastAnswer: '1. 编译预览，确认目标显示为 **35 颗**。\n2. 点击一组相邻的同色果冻，确认剩余 **14 步**。\n\n~~~ts\nconst GOAL = 35\nconst TURNS = 15\n~~~',
  newer: '这轮在分享后才新增。',
  attachment: 'only-in-source.txt',
  privateBody: 'ATTACHMENT_FIXTURE_ONLY',
};
const privateFile = { name: sample.attachment,
  dataUrl: 'data:text/plain;base64,' + Buffer.from(sample.privateBody).toString('base64') };
const resourceFiles = [
  { name:'玩法说明.txt', dataUrl:'data:text/plain;base64,' + Buffer.from('目标 28 颗，步数上限 12 步。\n<p>文字示例</p>').toString('base64') },
  { name:'色样.png', dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aMj0AAAAASUVORK5CYII=' },
];

async function fixture() {
  const env = { home, work };
  const queue = [];
  const runtime = {
    status: () => ({ installed: true, authenticated: true, models: [{id:'fixture-only'}] }),
    async inspect() { return this.status(); },
    async run(args) {
      const next = queue.shift();
      assert(next, '本套验收没有安排额外的模型请求');
      args.onEvent({ type: 'thread', threadId: 'LOCAL_FIXTURE_THREAD', model: 'fixture-only' });
      args.onEvent({ type: 'turn', turnId: 'LOCAL_FIXTURE_TURN' });
      if (next.gate) {
        const abort = () => next.gate.reject(new P.AppError('已停止',409));
        args.signal.addEventListener('abort', abort, { once:true });
        try { await next.gate.promise; }
        finally { args.signal.removeEventListener('abort', abort); }
      }
      return { text: JSON.stringify({ answer: next.answer, question:'', changes:next.changes, build:next.build }) };
    },
    async steer() {}, stop() {}, release() {},
  };
  env.start = async () => {
    const app = createStudio({ demo:false, agentOptions:{ runtime } });
    app.listen(0,'127.0.0.1');
    await once(app,'listening');
    env.origin = 'http://127.0.0.1:' + app.address().port;
    env.app = app;
  };
  env.stop = async () => {
    if (!env.app?.listening) return;
    const closed = once(env.app,'close');
    env.app.stop();
    await closed;
  };
  env.json = async (route, body, expected = 200) => {
    const res = await fetch(env.origin + route, { signal: AbortSignal.timeout(20000),
      ...(body === undefined ? {} : { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) }) });
    const data = await res.json();
    assert.equal(res.status, expected, route.split('/').slice(4,6).join('/') + ' · ' + (data.error || res.status));
    return data;
  };
  env.project = async (name = '测试工程 ' + P.shortId()) => {
    const {project} = await env.json('/api/projects',{name,kind:'jelly',build:false},201);
    assert(project.directory.startsWith(home + path.sep));
    const id = project.id, prefix = '/api/projects/' + id + '/';
    const call = (route,...args) => env.json(prefix+route, ...args);
    const agent = (op,...args) => call('agent/'+op,...args);
    const share = (op,...args) => call('shares/'+op,...args);
    const find = async (turnId, status, compiling = false) => {
      const stop = Date.now() + (compiling ? 240000 : 18000);
      do {
        const seen = (await agent('state')).sessions.flatMap(s => s.turns).find(t => t.id === turnId);
        if (seen?.status === status) return seen;
        if (seen && ['failed','cancelled','completed'].includes(seen.status)) assert.fail(seen.error || seen.status);
        await wait(compiling ? 350 : 30);
      } while (Date.now() < stop);
      throw new Error('未进入预期的回合状态 ' + status);
    };
    const turn = async (message, answer, options = {}) => {
      const gate = options.supplement || options.interrupt ? Promise.withResolvers() : null;
      queue.push({answer,gate,build:!!options.build,changes:options.changes || []});
      const sent = await agent('turn',{ mode:options.build ? 'auto' : 'read', message,
        attachments: options.resources ? resourceFiles : options.file ? [privateFile] : [] },202);
      const session = sent.sessions.find(s => s.id === sent.currentId);
      const detail = {sessionId:session.id,turnId:session.turns.at(-1).id};
      if (gate) {
        await find(detail.turnId, 'running');
        if (options.interrupt) await agent('interrupt', detail);
        else {
          await agent('steer',{...detail,message:options.supplement});
          gate.resolve();
        }
      }
      const row = await find(detail.turnId,options.interrupt?'cancelled':'completed',options.build);
      return { ...detail, row };
    };
    return { id, prefix, share, agent, turn };
  };
  env.seed = async p => {
    const a = await p.turn(sample.message, sample.answer,{ file:true, supplement:sample.supplement });
    const b = await p.turn(sample.skipped,'不应出现在选定分享中。');
    const c = await p.turn(sample.last,sample.lastAnswer);
    const d = await p.turn('取消中的回合','不应保存的中断输出',{interrupt:true});
    return {sessionId:a.sessionId, first:a.turnId, second:b.turnId, third:c.turnId, cancelled:d.turnId};
  };
  await env.start();
  return env;
}

module.exports = { fixture, sample };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });

async function qaMaterials({context,p,base,shot,pass,checks,response,errors,external}) {
  const {verifyJelly}=require('./qa-jelly.cjs');
  const change={path:'assets/scripts/game/GameRoot.ts',before:"@ccclass('GameRoot')",
    after:"// LOCAL_COMMENT_NOT_IN_SUMMARY\n@ccclass('GameRoot')"};
  const built=await p.turn('生成一份可玩的果冻示例。','请试玩下面的独立副本。',
    {resources:true,build:true,changes:[change]});
  const project=await p.agent('state');
  const row=project.sessions.find(s=>s.id===built.sessionId).turns[0];
  const state=await (await fetch(base+'/api/state')).json();
  const job=state.jobs.find(j=>j.projectId===p.id && j.id===row.jobId);
  assert.equal(job.status,'success');
  assert.equal(job.sessionId,built.sessionId);
  assert.equal(job.turnId,built.turnId);
  const page=await context.newPage();
  const q=s=>page.locator(s);
  await page.goto(base+'/agent?workspace='+p.id+'&view=dist');
  await q('#chat-input').waitFor();
  await q('#tabs [data-pc=new-tab]').click();
  await q('.pc-popup [data-value=share]').click();
  await q('.pc-share-picker > summary').click();
  const choices=q('[name=resource]');
  assert.equal(await choices.count(),4);
  assert.equal(await q('[name=resource]:checked').count(),0);
  await q('.pc-share-changes summary').click();
  const detail=await q('.pc-share-changes pre').textContent();
  assert.equal(detail,change.path+'  +1 / −0');
  for (const box of await choices.all()) await box.check();
  await q('[name=turns]').uncheck();
  assert.equal(await q('[name=resource]:checked').count(),0);
  assert.equal(await q('[name=resource]:disabled').count(),4);
  await q('[name=turns]').check();
  for (const box of await choices.all()) await box.check();
  await shot(q('.pc-dialog'),'resources-select');
  pass('实际 Cocos 构建归属匹配，图片、文本、改动摘要和试玩均默认不选，取消轮次同时清空附加选择');
  const [created]=await Promise.all([response(page,'create'),q('.pc-share-dialog button[type=submit]').click()]);
  assert.equal(created.status(),201);
  const link=await created.json();
  assert.equal(link.resourceCount,4);
  const data=await p.share('view/'+link.id);
  assert(!JSON.stringify(data).includes(built.sessionId));
  assert(!JSON.stringify(data).includes(built.turnId));
  assert(!JSON.stringify(data).includes(job.id));
  const resources=data.turns[0].resources;
  assert.deepEqual(resources.map(item=>item.kind),['text','image','text','preview']);
  const content = item => base+p.prefix+'shares/content/'+link.id+'/'+item.id;
  const files=[];
  for (const item of resources) {
    const res=await fetch(content(item));
    assert.equal(res.status,200);
    assert.match(res.headers.get('content-security-policy'),/sandbox/);
    assert.equal(res.headers.get('cache-control'),'no-store');
    if (item.kind==='preview') {
      const csp = res.headers.get('content-security-policy');
      assert(csp.includes('sandbox allow-scripts') && !csp.includes('allow-same-origin') && csp.includes('connect-src data: blob:'));
    }
    const bytes=Buffer.from(await res.arrayBuffer());
    assert.equal(bytes.length,item.bytes);
    files.push({kind:item.kind,bytes:item.bytes,sha256:P.sha(bytes)});
  }
  pass('只读资源均通过分享专属路径提供，不返回附件原始地址、会话号、轮次号或构建编号');

  const [reader]=await Promise.all([context.waitForEvent('page'),q('.pc-share-created a').click()]);
  const otherApi=[];
  reader.on('request',request=>{
    const url=new URL(request.url());
    if(url.pathname.startsWith('/api/')&&!url.pathname.startsWith(p.prefix+'shares/')) otherApi.push(request.resourceType());
  });
  const r=s=>reader.locator(s);
  await r('#save').waitFor();
  await reader.setViewportSize({width:1140,height:1200});
  await reader.reload();
  const image=r('.pc-shared-file img');
  await image.waitFor();
  await image.evaluate(node=>node.decode());
  assert.equal(await image.evaluate(node=>node.naturalWidth),1);
  await r('details.pc-shared-file summary').first().click();
  await r('details.pc-shared-file pre[data-loaded]').waitFor();
  assert((await r('details pre').first().textContent()).includes('<p>文字示例</p>'));
  assert.equal(await r('details pre p').count(),0);
  assert.equal(await r('iframe').count(),0);
  pass('图片解码成功，文本附件按纯文本显示，用户点击前不启动试玩');
  await r('details.pc-shared-file summary').last().click();
  await r('details.pc-shared-file').last().locator('pre[data-loaded]').waitFor();
  assert.equal(await r('details pre').last().textContent(),detail);
  await shot(r('details.pc-shared-file').last(),'resources-changes');
  pass('真实回合新增一行源码，改动摘要与预览一致，只含相对路径与增删行数，不含补丁、源码或校验值');

  // The original bytes are changed only in this run's temporary project.
  // Rendering the saved copy must remain independent of the original job.
  const meta=job.previews.find(f=>f.id==='applovin');
  const file=path.join(P.buildDir(job.id),'preview',meta.filename);
  assert(file.startsWith(home+path.sep));
  const bytes=fs.readFileSync(file);
  assert.equal(P.sha(bytes),meta.sha256);
  let hud;
  try {
    fs.writeFileSync(file,'隔离测试中的原始产物已被替换');
    await r('.pc-shared-file button').click();
    const frame=r('.pc-shared-file iframe');
    await frame.waitFor();
    assert.equal(await frame.getAttribute('sandbox'),'allow-scripts');
    assert.equal(await frame.getAttribute('referrerpolicy'),'no-referrer');
    assert.equal(new URL(await frame.getAttribute('src'),base).href,content(resources[3]));
    hud=await verifyJelly(reader,{frame,goal:28,turns:12});
    assert.equal(hud.remaining,11);
    assert.equal(await frame.getAttribute('data-ready'),'true');
    await shot(r('.pc-shared-file').last(),'resources-game');
    assert.equal(P.sha(Buffer.from(await (await fetch(content(resources[3]))).arrayBuffer())),files[3].sha256);
  } finally { fs.writeFileSync(file,bytes); }
  pass('原构建文件被替换后，隔离分享副本仍可玩，画面识别到目标 28、操作后剩余 11 步');
  assert.deepEqual(otherApi,[]);
  assert.deepEqual(external,[]);
  assert.deepEqual(errors,[]);
  pass('分享页及其子页面未请求分享范围之外的本机 API，未访问外部网络');

  await page.bringToFront();
  await q('[data-op=manage]').click();
  await q('.pc-share-list [data-op=revoke]').click();
  const [revoked]=await Promise.all([response(page,'revoke'),
    q('.pc-dialog').last().getByText('确认',{exact:true}).click()]);
  assert.equal(revoked.status(),200);
  await reader.getByText(/已经撤销或不存在/).waitFor();
  assert.equal(await r('iframe,.pc-shared-file').count(),0);
  const revokedStatus=[];
  for(const item of resources) revokedStatus.push((await fetch(content(item))).status);
  assert.deepEqual(revokedStatus,[404,404,404,404]);
  assert.equal(P.sha(fs.readFileSync(file)),meta.sha256);
  assert.deepEqual(otherApi,[]);
  assert.deepEqual(external,[]);
  assert.deepEqual(errors,[]);
  pass('管理入口撤销后已打开的游戏、图片、文本和摘要同步移除，四个资源均返回 404，原构建字节完整');
  fs.writeFileSync(path.join(work,'resources-report.json'),JSON.stringify({
    checks,transport:'deterministic local reply',compiler:'Cocos',files,
    extracted:{goal:hud.goal,remaining:hud.remaining,readings:hud.readings},
    revokedStatus,unrelatedApiRequests:otherApi.length,externalRequests:external.length,
  },null,2)+'\n');
}

async function main() {
  const { openBrowser } = require('./browser.cjs');
  const env = await fixture();
  const checks = [], external = [], errors = [];
  const pass = name => { checks.push(name); console.log('PASS',name); };
  const shot = (node,name) => node.screenshot({path:path.join(work,name+'.png')});
  const response = (page,op) => page.waitForResponse(r => r.url().endsWith('/shares/'+op) && r.request().method()==='POST');
  let browser, page;
  try {
    const p = await env.project('果冻消消乐');
    const base = env.origin;
    browser = await openBrowser();
    const context = await browser.newContext({ viewport:{width:1500,height:910},locale:'zh-CN' });
    context.setDefaultTimeout(16000);
    await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:base});
    context.on('page', tab => {
      tab.on('pageerror',e=>errors.push(e.message));
      tab.on('response',r=>{
        const path = new URL(r.url()).pathname;
        if (r.status()>=400 && !(r.status()===404 && (path.startsWith(p.prefix+'shares/view/') ||
            path.startsWith(p.prefix+'shares/status/'))))
          errors.push(path.split('/').slice(0,3).join('/')+' · '+r.status());
      });
    });
    await context.route('**/*',route=>{
      const url = route.request().url();
      if (/^https?:/.test(url) && !url.startsWith(base+'/')) {
        external.push('外部网络请求');
        return route.abort();
      }
      return route.continue();
    });
    if (process.argv.includes('--resources')) {
      await qaMaterials({context,p,base,shot,pass,checks,response,errors,external});
      return;
    }
    page = await context.newPage();
    const q = s => page.locator(s);
    const open = async mode => {
      await q('#tabs [data-pc=new-tab]').click();
      await q('.pc-popup [data-value="'+mode+'"]').click();
    };
    await page.goto(base + '/agent?workspace='+p.id+'&view=dist');
    await q('#chat-input').waitFor();
    await open('share');
    await page.getByText('请先完成至少一轮对话。',{exact:true}).waitFor();
    assert.equal(await q('.pc-share-dialog').count(),0);
    pass('空对话从作品标签菜单进入分享，提示完成一轮后再试');

    const source = await env.seed(p);
    await page.reload();
    await q('#chat-input').waitFor();
    await open('share');
    await q('.pc-share-dialog').waitFor();
    await shot(q('.pc-dialog'),'create');
    await q('.pc-share-picker > summary').click();
    const turns = q('input[name=turns]');
    const title = q('.pc-share-dialog input[name=title]');
    const submit = q('.pc-share-dialog button[type=submit]');
    assert.equal(await turns.count(),3);
    assert.deepEqual(await turns.evaluateAll(nodes=>nodes.map(n=>n.value)),[source.first,source.second,source.third]);
    const preview = await q('.pc-share-dialog').textContent();
    assert(preview.includes(sample.supplement) && preview.includes(sample.attachment));
    assert.equal(await q('[name=resource]:checked').count(),0);
    assert(!preview.includes('取消中的回合'));
    await turns.nth(0).uncheck();
    assert.equal(await title.inputValue(),sample.skipped);
    await q('.pc-share-dialog [data-toggle]').click();
    assert(await submit.isDisabled());
    await q('.pc-share-dialog [data-toggle]').click();
    await turns.nth(1).uncheck();
    await title.fill('    ');
    assert(await submit.isDisabled());
    await title.fill(sample.title);
    assert(!await submit.isDisabled());
    await shot(q('.pc-dialog'),'select');
    pass('三轮可选，补充要求可见，中断轮隐藏，标题由选中内容推导，空选择和空标题禁用提交');
    await page.setViewportSize({width:360,height:760});
    await submit.scrollIntoViewIfNeeded();
    const narrowDialog = await q('.pc-share-frame').evaluate(el=>{
      const frame = el.getBoundingClientRect();
      const create = el.querySelector('button[type=submit]').getBoundingClientRect();
      return {width:el.clientWidth,scrollWidth:el.scrollWidth,inside:frame.left>=0 && frame.right<=innerWidth &&
        frame.top>=0 && frame.bottom<=innerHeight && create.top>=frame.top && create.bottom<=frame.bottom};
    });
    await shot(q('.pc-dialog'),'narrow-dialog');
    assert(narrowDialog.inside && narrowDialog.scrollWidth<=narrowDialog.width,JSON.stringify(narrowDialog));
    await page.setViewportSize({width:1500,height:910});
    assert.equal(await title.inputValue(),sample.title);
    pass('桌面切换 360 像素窄屏后，选择弹窗无横向溢出，提交可见，恢复桌面后选中内容仍保留');

    const [create] = await Promise.all([response(page,'create'),submit.click()]);
    assert.equal(create.status(),201);
    const link=await create.json();
    assert.equal(link.count,2);
    const href = base+link.path;
    const firstLink = q('.pc-share-entry a');
    await firstLink.waitFor();
    assert.equal(await firstLink.getAttribute('href'),link.path);
    await page.getByText('已复制本机分享链接',{exact:true}).waitFor();
    assert(await page.evaluate(async expected=>(await navigator.clipboard.readText())===expected,href));
    pass('通过真实对话框提交选定两轮，复制的链接与当前回环服务返回值一致');

    const [reader]=await Promise.all([context.waitForEvent('page'),firstLink.click()]);
    const r=s=>reader.locator(s);
    await r('#save').waitFor();
    assert.equal(reader.url(),href);
    assert.equal(await r('article h1').innerText(),sample.title);
    assert.equal(await r('article section').count(),2);
    assert.deepEqual(await r('.pc-share-question').allTextContents(),[sample.message+'\n'+sample.supplement,sample.last]);
    assert.equal(await r('article table tbody tr').count(),2);
    assert.match(await r('article pre code').innerText(),/TURNS = 15/);
    assert.equal(await r('article input,article img,#chat-input,#studio').count(),0);
    const body = await r('article').innerText();
    for (const omitted of [sample.skipped,sample.attachment,sample.privateBody,'LOCAL_FIXTURE'])
      assert(!body.includes(omitted));
    await reader.setViewportSize({width:1120,height:925});
    await shot(reader,'snapshot');
    pass('新标签页只读展示两轮、表格和代码，顺序正确且未出现其他轮次、附件与操作日志');

    await reader.setViewportSize({width:360,height:760});
    const mobile = await reader.evaluate(()=>({
      width:innerWidth,scrollWidth:document.documentElement.scrollWidth,
      saveRight:document.querySelector('#save').getBoundingClientRect().right,
      articleWidth:document.querySelector('article').getBoundingClientRect().width,
    }));
    assert.equal(mobile.width,360);
    assert(mobile.scrollWidth<=mobile.width && mobile.saveRight<=mobile.width && mobile.articleWidth>=300);
    await shot(reader,'narrow');
    const [download]=await Promise.all([reader.waitForEvent('download'),r('#save').click()]);
    assert.equal(await download.failure(),null);
    assert.match(download.suggestedFilename(),/^PlayCraft-[0-9a-f]{8}\.md$/);
    const md=fs.readFileSync(await download.path(),'utf8');
    assert.equal(md,'# '+sample.title+'\n\n## 提问\n\n'+sample.message+'\n'+sample.supplement+
      '\n\n## 回复\n\n'+sample.answer+'\n\n---\n\n## 提问\n\n'+sample.last+'\n\n## 回复\n\n'+sample.lastAnswer);
    fs.writeFileSync(path.join(work,'export.md'),md,'utf8');
    pass('360 像素视口无水平溢出，导出的 Markdown 逐字匹配所选轮次');

    await p.turn(sample.newer,'只有源会话能看到这条更新。');
    await p.agent('rename',{sessionId:source.sessionId,title:'源对话的新名称'});
    await reader.reload();
    await r('#save').waitFor();
    assert.equal(await r('article').innerText(),body);
    assert(!(await r('article').innerText()).includes(sample.newer));
    pass('源会话追加新轮次并改名后，刷新快照仍显示原有两轮和旧标题');

    await page.bringToFront();
    await page.keyboard.press('Escape');
    await open('shares');
    await q('.pc-share-entry').waitFor();
    assert.equal(await q('.pc-share-entry').count(),1);
    await shot(q('.pc-dialog'),'list');
    // Some Chromium builds still grant a foreground write on click even
    // after clearing permission. Exercise the no-Clipboard-API branch.
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined}));
    await q('.pc-share-entry [data-op=copy]').click();
    const manual=q('.pc-dialog input[readonly]');
    await manual.waitFor();
    assert.equal(await manual.inputValue(),href);
    await page.evaluate(()=>{delete navigator.clipboard;});
    pass('模拟浏览器没有剪贴板接口时展示可手动复制的只读地址');
    const isolated=await browser.newContext({viewport:{width:1024,height:760}});
    const independent=await isolated.newPage();
    await independent.goto(href);
    await independent.locator('#save').waitFor();
    assert.equal(await independent.locator('article section').count(),2);
    const revoke=q('.pc-share-entry [data-op=revoke]');
    await revoke.click();
    await q('.pc-dialog').last().getByText('取消',{exact:true}).click();
    assert.equal((await p.share('view/'+link.id)).turns.length,2);
    assert(await revoke.isEnabled());
    pass('我的分享只列当前项目，取消撤销后原链接仍有效');

    await revoke.click();
    const [revoked] = await Promise.all([response(page,'revoke'),
      q('.pc-dialog').last().getByText('确认',{exact:true}).click()]);
    assert.equal(revoked.status(),200);
    await q('.pc-share-entry[data-revoked=true]').waitFor();
    assert.equal(await q('.pc-share-entry[data-revoked=true] a').count(),0);
    assert(!(await q('.pc-share-entry[data-revoked=true]').textContent()).includes(sample.title));
    await shot(q('.pc-dialog'),'removed');
    await r('article').getByText(/已.*撤销/).waitFor();
    assert(await r('#save').isHidden());
    assert.equal(await r('article section').count(),0);
    await reader.reload();
    await r('article').getByText(/已.*撤销/).waitFor();
    assert(await r('#save').isHidden());
    await shot(reader,'revoked');
    await p.share('view/'+link.id,undefined,404);
    const original = (await p.agent('state')).sessions.find(s=>s.id===source.sessionId);
    assert(original.turns.some(t=>t.id===source.first) && original.turns.some(t=>t.message===sample.newer));
    pass('确认撤销后已打开的标签自动清空，重载无法导出，正文接口返回 404，原会话保留');

    await independent.locator('article').getByText(/已.*撤销/).waitFor({timeout:16000});
    assert(await independent.locator('#save').isHidden());
    await isolated.close();
    pass('独立浏览器上下文未收到标签广播时也自动复核并清空撤销的分享');

    await q('[data-op=forget]').click();
    await q('.pc-dialog').last().getByText('确认',{exact:true}).click();
    await page.getByText('当前项目还没有分享。',{exact:true}).waitFor();
    await p.share('view/'+link.id,undefined,404);
    pass('撤销记录只显示撤销时间，移除记录不会恢复旧链接');

    await page.close();
    const bulk = await env.project('分享数量边界');
    const ids = [];
    for (let n=1;n<=201;n++)
      ids.push((await bulk.turn('第 '+n+' 轮','已完成第 '+n+' 次测试。')).turnId);
    page=await context.newPage();
    await page.goto(base + '/agent?workspace='+bulk.id+'&view=dist');
    await q('#chat-input').waitFor();
    await open('share');
    await q('.pc-share-picker > summary').click();
    await q('.pc-share-turns').waitFor();
    const rows=q('[name=turns]');
    assert.equal(await rows.count(),201);
    assert.equal(await q('[name=turns]:checked').count(),200);
    assert(await rows.first().isDisabled());
    await rows.last().uncheck();
    await rows.first().check();
    assert(await rows.last().isDisabled());
    const [bulkResponse]=await Promise.all([response(page,'create'),q('.pc-share-dialog button[type=submit]').click()]);
    assert.equal(bulkResponse.status(),201);
    const bulkSnapshot=await bulkResponse.json();
    const stored=await bulk.share('view/'+bulkSnapshot.id);
    assert.equal(stored.turns.length,200);
    assert.equal(stored.turns[0].question,'第 1 轮');
    assert.equal(stored.turns.at(-1).question,'第 200 轮');
    await bulk.share('revoke',{id:bulkSnapshot.id});
    pass('201 轮真实会话存储默认选最近 200 轮，替换首尾后成功保存第 1 到 200 轮');

    assert.deepEqual(external,[]);
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(work,'browser-report.json'),JSON.stringify({
      checks, transport:'deterministic local replies', rows:{completed:3,cancelled:1,selected:2,addedAfterSharing:1},
      mobile,narrowDialog,selectionLimit:{source:ids.length,selected:stored.turns.length},
      markdownSha256:P.sha(Buffer.from(md)), revocation:{openTabCleared:true,isolatedTabCleared:true,
        readStatus:404,sourcePreserved:true},
      externalRequests:external.length, browserErrors:errors.length,
    },null,2)+'\n');
  } catch (error) {
    if (page&&!page.isClosed()) {
      await shot(page,'failure').catch(()=>{});
      console.error((await page.locator('body').innerText()).slice(-500));
    }
    throw error;
  } finally {
    await browser?.close();
    await env.stop();
  }
}
