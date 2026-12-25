'use strict';
// Browser + actual loopback workbench. Only the model transport is replaced,
// with manually authored numeric designs. No CLI account or network is used.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {openBrowser}=require('./browser.cjs');
const {sailboat,melody}=require('./test-media-fixture.cjs');
const temp=path.resolve(__dirname,'../.local/media');
fs.mkdirSync(temp,{recursive:true});
const home=fs.mkdtempSync(path.join(temp,'design-'));
process.env.PLAYCRAFT_HOME=home;
delete process.env.PLAYCRAFT_MEDIA_ENDPOINT;
delete process.env.PLAYCRAFT_MEDIA_TOKEN;
const {createStudio}=require('../server/index.cjs');
const {sha}=require('../server/project.cjs');
const {prepareLocalMedia}=require('../server/media-local.cjs');
const {setTimeout:delay}=require('node:timers/promises');
const groups=[],errors=[],calls=[],external=[];
let project,page,browser,base;
const runtime={
  status:()=>({installed:true,authenticated:true,model:'offline-fixture',models:[]}),
  async inspect(){return this.status()},release(){},stop(){},
  async run(opts){
    assert.equal(opts.purpose,'media');assert.deepEqual(opts.tools,[]);
    const kind=opts.schema.properties.layers?'image':'audio';
    const input=opts.input();
    assert.equal(input.length,1);assert.equal(input[0].type,'text');
    assert.ok(!input[0].text.includes('private_source')&&!input[0].text.includes(project.directory));
    calls.push(kind);
    opts.onEvent({type:'thread',model:'离线测试稿'});
    opts.onEvent({type:'turn'});
    const content=input[0].text;
    if(content.includes('停止测试')){
      if(!opts.signal.aborted)await new Promise(resolve=>opts.signal.addEventListener('abort',resolve,{once:true}));
      throw new Error('aborted');
    }
    await delay(85);
    if(content.includes('异常测试'))return {text:JSON.stringify({layers:[{shape:'script'}]})};
    return {text:JSON.stringify(kind==='image'?sailboat():melody())};
  }
};
const app=createStudio({demo:false,agentOptions:{runtime}});
async function query(url,body,expect=200){
  const res=await fetch(base+url,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
  const data=await res.json();
  if(Array.isArray(expect))assert.ok(expect.includes(res.status),data?.error||url);
  else assert.equal(res.status,expect,data?.error||url);
  return data;
}
const api=(op,data,status)=>query('/api/projects/'+project.id+'/'+op,data,status);
const task=kind=>api('design/status?kind='+kind);
const action=name=>page.locator('.pm-design [data-act="design-'+name+'"]');
const field=name=>page.locator('.pm-design [name="'+name+'"]');
const stage=status=>page.locator('.pm-design [data-status="'+status+'"]');
const closeDialog=async()=>{await page.keyboard.press('Escape');await page.locator('.pm-design').waitFor({state:'detached'})};
const library=()=>page.goto(base+'/asset-library?workspace='+project.id);
const shot=name=>page.locator('.pm-design').screenshot({path:path.join(temp,'design-'+name+'.png')});
async function openDialog(kind,status){
  if(!await page.locator('.pm-studio').count())await page.locator('#subpage [data-act=studio-'+kind+']').first().click();
  await page.locator('.pm-studio [data-act=design]').click();
  await stage(status).waitFor();
}
async function runJob(text,status){
  await field('prompt').fill(text);
  assert.equal(await action('start').isDisabled(),true);
  await field('consent').check();
  await action('start').click();await stage(status).waitFor();
}
async function check(name,run){await run();groups.push(name);console.log('✓ '+name)}
async function verifyDraft(kind){
  const t=await task(kind);
  assert.equal(t.status,'ready');
  const res=await fetch(base+t.previewUrl);assert.equal(res.status,200);
  const bytes=Buffer.from(await res.arrayBuffer());assert.equal(sha(bytes),t.hash);
  const plan=prepareLocalMedia(project.id,{...t,name:t.sourceName});
  assert.ok(plan.preview().equals(bytes));
  assert.ok(!Object.keys(plan).includes('preview'));
  const copy=plan.preview();copy[0]=0;
  assert.equal(sha(plan.preview()),plan.hash);
  assert.ok(!fs.existsSync(path.join(project.directory,plan.path)));
  const files=await api('media/list');
  assert.ok(!files.items.find(i=>i.hash===t.hash));
  return {plan,t,bytes};
}
async function downloadJson(t){
  const wait=page.waitForEvent('download');
  await action('export').click();
  const download=await wait;
  const saved=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
  assert.deepEqual(saved.design,t.design);
  assert.ok(!Object.hasOwn(saved,'prompt')&&!Object.hasOwn(saved,'name'));
}
async function adoption(kind,draft){
  await action('adopt').click();await stage('saved').waitFor();
  const saved=await task(kind),list=await api('media/list'),jobs=await api('media/tasks');
  assert.equal(saved.asset.hash,draft.plan.hash);assert.ok(saved.checkpointId);
  assert.equal(saved.asset.path,draft.plan.path);
  assert.deepEqual(fs.readFileSync(path.join(project.directory,draft.plan.path)),draft.bytes);
  fs.writeFileSync(path.join(temp,'design-fixture.'+(kind==='image'?'png':'wav')),draft.bytes);
  assert.ok(list.items.find(it=>it.hash===draft.plan.hash));
  const job=jobs.tasks.find(it=>it.id===saved.asset.taskId);
  assert.equal(job.settings.engine,'codex-design');
  assert.ok(job.hasDesign);assert.ok(!Object.hasOwn(job,'drawing'));
  const original=await api('media/design?id='+job.id);
  assert.deepEqual(original.design,draft.t.design);assert.ok(!Object.hasOwn(original,'prompt'));
  assert.ok(!JSON.stringify(list).includes('drawing'));
  const again=await api('design/adopt',{id:saved.id});
  assert.deepEqual(again.asset,saved.asset);
  assert.equal((await api('media/tasks')).tasks.filter(it=>it.id===job.id).length,1);
  assert.equal(await field('consent').isChecked(),false);
}
async function run(){
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+app.address().port;
  project=(await query('/api/projects',{name:'素材设计隔离测试',kind:'starter',build:false},[200,201])).project;
  browser=await openBrowser();
  page=await browser.newPage({viewport:{width:1430,height:873},locale:'zh-CN',colorScheme:'dark'});
  page.setDefaultTimeout(7500);
  await page.route('**/*',async r=>{
    const u=new URL(r.request().url());
    if(u.protocol.startsWith('http')&&u.origin!==base){external.push(u.origin);return r.abort()}
    return r.continue();
  });
  page.on('pageerror',e=>errors.push(e.message));
  await library();
  await check('未确认时禁止提交，修改参数重新征求同意，未发送参考文件或名称',async()=>{
    await api('design/start',{kind:'image',name:'demo',prompt:'不应开始',consent:false,requestId:'probe'},403);
    await openDialog('image','new');
    await field('prompt').fill('可爱小船');
    await field('consent').check();assert.ok(await action('start').isEnabled());
    await field('width').fill('384');assert.ok(!await field('consent').isChecked());
    await field('height').fill('384');await field('name').fill('private_source');
    assert.ok(await action('start').isDisabled());assert.equal(calls.length,0);
    await shot('consent');
  });
  await check('取消进行中的设计，拒绝错误数据后可再次生成，无额外落盘',async()=>{
    await runJob('停止测试','running');
    await action('cancel').click();await stage('cancelled').waitFor();
    await runJob('异常测试','failed');assert.equal((await api('media/list')).items.length,0);
    assert.equal((await api('media/tasks')).tasks.length,0);
  });
  await check('校验失败时禁止采用，放弃草稿后关闭预览，工程与素材库不变',async()=>{
    const route=base+'/api/projects/'+project.id+'/design/preview/*';
    await page.route(route,r=>r.fulfill({contentType:'image/png',body:Buffer.from('not-complete')}));
    await runJob('透明背景小船','ready');
    await page.locator('.pm-design .pm-error').filter({hasText:'长度不一致'}).waitFor();
    assert.ok(await action('adopt').isDisabled());
    await page.unroute(route);await action('refresh').click();
    await page.locator('.pm-design [data-act=design-adopt]:enabled').waitFor();
    const {plan,t}=await verifyDraft('image');
    await action('cancel').click();await stage('cancelled').waitFor();
    assert.equal((await fetch(base+t.previewUrl)).status,404);
    assert.ok(!fs.existsSync(path.join(project.directory,plan.path)));
    assert.equal((await api('media/list')).items.length,0);
  });
  await check('刷新工作台后恢复多层图形设计，PNG 可解码，导出仅含图层和规格',async()=>{
    await field('name').fill('夜航');
    await runJob('画一艘原创小帆船，夜空有星光，金色灯笼和蓝绿色海浪。','ready');
    await page.reload();await openDialog('image','ready');
    const {t}=await verifyDraft('image');
    await page.locator('.pm-design [data-act=design-adopt]:enabled').waitFor();
    await page.locator('.pm-design img').evaluate(i=>i.decode());
    assert.deepEqual(await page.locator('.pm-design img').evaluate(i=>[i.naturalWidth,i.naturalHeight]),[384,384]);
    await downloadJson(t);await shot('image');
  });
  await check('两次采用只写入一个 PNG，实际工程、素材库、任务和检查点一致',async()=>{
    await adoption('image',await verifyDraft('image'));await shot('saved');
    await closeDialog();await page.locator('.pm-studio [data-act=back]').click();
  });
  await check('音符编排、分声部预览、四秒双声道解码、声音写入与任务记录',async()=>{
    await openDialog('audio','new');
    await field('duration').fill('4');await field('name').fill('清晨');
    await runJob('创作四秒轻快的小段配乐，拨弦和铃声交替，带有鼓点。','ready');
    const draft=await verifyDraft('audio');
    const ranged=await fetch(base+draft.t.previewUrl,{headers:{Range:'bytes=4-11'}});
    assert.equal(ranged.status,206);assert.equal(ranged.headers.get('content-length'),'8');
    assert.ok(Buffer.from(await ranged.arrayBuffer()).equals(draft.bytes.subarray(4,12)));
    await page.locator('.pm-design [data-act=design-adopt]:enabled').waitFor();
    const audio=page.locator('.pm-design audio');
    assert.equal(await audio.evaluate(a=>a.duration),4);
    assert.ok(await audio.evaluate(async a=>{
      a.muted=true;await a.play();
      await new Promise(resolve=>{
        const timer=setTimeout(resolve,1800);
        const step=()=>{if(a.currentTime>.05){clearTimeout(timer);a.removeEventListener('timeupdate',step);resolve()}};
        a.addEventListener('timeupdate',step);step();
      });
      a.pause();return a.currentTime>.05;
    }));
    assert.ok(await page.locator('.pm-design canvas').evaluate(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(x=>x===255)));
    await downloadJson(draft.t);await shot('audio');
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.locator('.pm-design').evaluate(el=>[el,...el.querySelectorAll('.pm-dialog-body,.pm-design-layout,.pm-design-result,.pm-dialog-foot')].every(e=>e.scrollWidth<=e.clientWidth+1)));
    await shot('narrow');
    await adoption('audio',draft);
    await closeDialog();
  });
  await check('任务可重新导出采用时的设计，跨工程拒绝读取，复用参数仍需手动授权',async()=>{
    const imageJob=(await api('media/tasks')).tasks.find(it=>it.kind==='image');
    const other=(await query('/api/projects',{name:'素材设计隔离检查',kind:'starter',build:false},[200,201])).project;
    await query('/api/projects/'+other.id+'/media/design?id='+imageJob.id,undefined,404);
    await page.setViewportSize({width:1800,height:1000});
    await page.goto(base+'/agent?workspace='+project.id+'&view=aigc');
    const card=page.locator('.pm-tasks [data-task="'+imageJob.id+'"]');
    await card.locator('[data-act=detail]').click();
    const waiting=page.waitForEvent('download');
    await page.locator('.pm-dialog [data-act=saved-design]').click();
    const saved=JSON.parse(fs.readFileSync(await (await waiting).path(),'utf8'));
    assert.deepEqual(saved.design,sailboat());assert.ok(!saved.prompt);
    await page.keyboard.press('Escape');
    await card.locator('[data-act=retry]').click();await stage('saved').waitFor();
    assert.equal(await field('prompt').inputValue(),imageJob.prompt);
    assert.ok(await action('start').isDisabled());await closeDialog();
  });
  assert.deepEqual(calls,['image','image','image','image','audio']);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
}
run().catch(async e=>{
  console.error(e);process.exitCode=1;
  if(page){await page.screenshot({path:path.join(temp,'design-failure.png')}).catch(()=>{});console.log(errors,await page.evaluate(()=>document.body.innerText.slice(-900)).catch(()=>''))}
}).finally(async()=>{
  if(browser)await browser.close();
  if(app.listening)app.stop();
  fs.writeFileSync(path.join(temp,'design-report.json'),JSON.stringify({input:'hand-authored, offline fixture',groups,calls,errors,external},null,2));
  if(fs.realpathSync(path.dirname(home))===fs.realpathSync(temp)&&/^design-\w+$/.test(path.basename(home)))fs.rmSync(home,{recursive:true,force:true,maxRetries:3});
});
