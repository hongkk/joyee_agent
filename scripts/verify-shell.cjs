'use strict';
// Full, unmodified website on a random loopback port. Does not send model prompts.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {setTimeout:pause}=require('node:timers/promises');
const {once}=require('node:events');
const scratch=path.resolve(__dirname,'../.local');
fs.mkdirSync(scratch,{recursive:true});
const dir=fs.mkdtempSync(path.join(scratch,'ui-'));
process.env.PLAYCRAFT_HOME=path.join(dir,'projects-home');
const {openBrowser}=require('./browser.cjs');
const {createStudio}=require('../server/index.cjs');
const {snapshot,dirOf}=require('../server/project.cjs');
const {unzipSync}=require('fflate');
const dims=[[2552,1274],[1920,1080],[1440,900],[1366,768],[1280,720],[1024,768],[971,729],[880,730],[768,1024],[390,844],[360,640]];
async function until(fn,ms=25000,what='条件') {
  const end=Date.now()+ms;
  while(Date.now()<end){const result=await fn();if(result)return result;await pause(250)}
  throw Error('超时 · '+what);
}
const test=async()=>{
  const app=createStudio({demo:false});
  await once(app.listen(0,'127.0.0.1'),'listening');
  const base='http://127.0.0.1:'+app.address().port;
  const api=async(route,body)=>{
    const r=await fetch(base+'/api/'+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    const result=await r.json();assert(r.ok,result.error);return result;
  };
  const browser=await openBrowser({showScrollbars:true});
  const page=await browser.newPage({viewport:{width:2552,height:1274},deviceScaleFactor:1});
  page.setDefaultTimeout(9500);
  const report={checks:[],errors:[],layout:[],tabs:[],links:[],reference:[]};
  const save=()=>fs.writeFileSync(path.join(dir,'results.json'),JSON.stringify(report,null,2));
  const pass=title=>{report.checks.push(title);save();console.log('✓',title)};
  const fail=message=>report.errors.push(message);
  page.on('pageerror',err=>fail(err.message.slice(0,220)));
  page.on('console',msg=>{if(msg.type()==='error')fail(msg.text().slice(0,220))});
  page.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(base+'/'))fail('非本地请求')});
  const q=selector=>page.locator(selector).first();
  const click=selector=>q(selector).click();
  const keys=key=>page.keyboard.press(key);
  const resize=async([width,height])=>{await page.setViewportSize({width,height});await pause(280)};
  const shot=async (name,options={})=>{await page.mouse.move(2,2);await pause(220);await page.screenshot({path:path.join(dir,name+'.png'),animations:'disabled',...options})};
  const menuClip=async(name,selector,width,height,left,top)=>{
    await pause(200);
    const b=await q(selector).boundingBox(),v=page.viewportSize();
    const x=Math.min(v.width-width,Math.max(0,Math.round(b.x-left)));
    const y=Math.min(v.height-height,Math.max(0,Math.round(b.y-top)));
    (report.menus||={})[name]={x:Math.round(b.x)-x,y:Math.round(b.y)-y,w:Math.round(b.width),h:Math.round(b.height)};
    await shot(name,{clip:{x,y,width,height}});
  };
  const visible=async(selector)=>{
    const loc=q(selector);await loc.waitFor();
    await until(()=>loc.evaluate(e=>{
      const b=e.getBoundingClientRect();
      const top=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);
      return b.x>=-.5&&b.y>=-.5&&b.right<=innerWidth+.5&&b.bottom<=innerHeight+.5&&e.contains(top);
    }),2600,selector+' 应当可见且不被遮挡');
  };
  const close=()=>keys('Escape');
  const menu=async item=>{await click('[data-pc=projects]');await click('.pc-popup [data-value="'+item+'"]')};
  const open=async id=>{
    await click('#tabs [data-pc=new-tab]');
    await click('.pc-popup button[data-value="'+id+'"]');
    await q('#tool-content [data-view="'+id+'"]').waitFor();
    await q('#tool-content .pc-loading').waitFor({state:'detached'});
    await pause(370);
  };
  const checkSize=async ()=>{
    const r=await page.evaluate(()=>{
      const size=e=>{const b=e.getBoundingClientRect();return [b.x,b.y,b.width,b.height].map(Math.round)};
      return {width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth-innerWidth,
        nav:size(document.querySelector('#navigation')),composer:size(document.querySelector('.chat-composer')),
        inspector:size(document.querySelector('#inspector')),send:size(document.querySelector('#chat-send'))};
    });
    report.layout.push(r);save();assert(r.overflow===0);
    await visible('#chat-input');await visible('#chat-send');
    if(r.width>=1024)assert(r.inspector[2]>=350,'作品不在首屏 '+r.width);
  };
  console.log('界面独立验收',path.basename(dir));
  try{
    const {project:initial}=await api('projects',{kind:'starter',name:'创作空间',build:false});
    await page.goto(base+'/');
    await q('#chat-input').waitFor();
    await until(async()=>!(await api('projects/'+initial.id+'/agent/state')).cli.checking,48000,'CLI 检测');
    assert.equal(new URL(page.url()).pathname,'/agent');
    await page.evaluate(()=>document.fonts.ready);await pause(380);
    const full=await q('#navigation').boundingBox();
    assert.equal(full.width,256);
    assert.equal(await page.locator('.pc-nav a').count(),8);
    assert.equal(await page.locator('.pc-nav [aria-current=page]').innerText().then(x=>x.includes('Agent')),true);
    pass('默认打开 Agent，256px 导航和 8 个入口正确');
    for(const pair of dims){
      await resize(pair);await checkSize();await shot('desktop-'+pair[0]);
    }
    pass('11 个尺寸首屏输入与发送完整可见，页面无横向溢出');
    await click('[data-pc=mobile-work]');await visible('#tabs [data-pc=fold]');await shot('narrow-work');
    await click('[data-pc=mobile-chat]');await visible('#chat-input');
    await click('[data-pc=drawer]');await visible('#navigation [data-page=gallery]');await shot('narrow-nav');
    await click('[data-pc=projects]');await visible('.pc-popup [data-value=new]');
    await click('.pc-popup [data-value=new]');await q('#project-name').waitFor();await shot('narrow-dialog');await close();
    await visible('#chat-input');
    pass('360px 窄屏抽屉、作品、聊天和新项目弹窗可触达');
    await resize(dims[0]);
    await click('[data-pc=mini]');await pause(400);assert((await q('#navigation').boundingBox()).width<100);
    await click('[data-pc=mini]');await pause(400);assert.equal((await q('#navigation').boundingBox()).width,256);
    await click('[data-pc=language]');await click('.pc-popup [data-value=en]');
    assert.equal(await page.locator('html').getAttribute('lang'),'en');
    await click('[data-pc=language]');await click('.pc-popup [data-value=zh]');
    await click('[data-pc=theme]');await shot('light');
    assert(!(await q('html').getAttribute('class')).includes('dark'));
    await click('[data-pc=theme]');await click('[data-pc=notices]');await q('.pc-dialog [data-link=tasks]').waitFor();await close();
    pass('导航收放、切换中英入口、明暗主题、通知');
    await menu('new');await q('#project-name').waitFor();
    await shot('new-project',{clip:{x:972,y:329,width:608,height:616}});
    await q('#project-name').fill('创作空间');await click('#project-form [type=submit]');
    await q('#project-form [data-fail]').waitFor();
    assert((await q('#project-form [data-fail]').innerText()).includes('已存在'));
    await q('#project-name').fill('另一份独立工程');await click('#project-form [type=submit]');
    await page.waitForURL(u=>!!u.searchParams.get('workspace')&&u.searchParams.get('workspace')!==initial.id);
    await q('#chat-input').waitFor();
    const nextId=new URL(page.url()).searchParams.get('workspace');assert.notEqual(nextId,initial.id);
    assert.equal((await api('state')).projects.length,2);
    pass('重复项目名有错误提示，修正后创建独立空白工程');
    await q('#chat-input').fill('仅存在另一份工程中的本地草稿');
    await click('[data-pc=projects]');await q('.pc-popup input').fill('创作空间');await keys('Enter');
    await page.waitForURL(u=>u.searchParams.get('workspace')===initial.id);
    await visible('#chat-input');assert.equal(await q('#chat-input').inputValue(),'');
    await menu(nextId);
    await page.waitForURL(u=>u.searchParams.get('workspace')===nextId);await q('#chat-input').waitFor();
    assert((await q('#chat-input').inputValue()).includes('本地草稿'));await q('#chat-input').fill('');
    pass('项目搜索、键盘切换、草稿隔离与恢复');
    const projectActions='#sessions [data-action=manage-project][data-value="'+nextId+'"]';
    await click(projectActions);await visible('.project-shortcuts [data-value=base]');
    await pause(220);
    const menuSize=await q('.project-shortcuts').boundingBox();
    assert.equal(menuSize.width,176);assert.equal(menuSize.height,167);
    await menuClip('project-menu','.project-shortcuts',176,167,0,0);
    await click('.project-shortcuts [data-value=base]');await visible('.pc-popup [data-value=clone]');await close();
    await click(projectActions);await click('.project-shortcuts [data-value=clean]');
    await q('.pc-dialog [data-clean]').waitFor();assert(await q('.pc-dialog [data-clean]').isDisabled());await close();
    await click(projectActions);await click('.project-shortcuts [data-value=archive]');
    await click('.pc-dialog .strong');await page.waitForURL(u=>u.searchParams.get('workspace')===initial.id);
    assert((await api('state')).projects.find(p=>p.id===nextId).archivedAt);
    await menu(nextId);await page.waitForURL(u=>u.searchParams.get('workspace')===nextId);
    await click(projectActions);await click('.project-shortcuts [data-value=archive]');await click('.pc-dialog .strong');
    await until(async()=>!(await api('state')).projects.find(p=>p.id===nextId).archivedAt);
    pass('项目菜单切换基础工程、清理空态、归档后隐藏、切换器重新打开并恢复');
    await menu('settings');await q('.pc-dialog [name=title]').waitFor();
    for(const id of ['info','tools','runtime','more']){
      await click('.pc-settings-tabs [data-kind='+id+']');
      if(id==='runtime')await q('.pc-settings-inner meter').waitFor();
      await pause(190);
      const b=await q('.pc-settings-box').boundingBox();assert.equal(b.width,688);assert.equal(b.height,490);
      await shot('settings-'+id,{clip:b});
    }
    pass('项目设置 4 个页签和 688×490 参考尺寸');
    await click('.pc-settings-tabs [data-kind=info]');await q('.pc-dialog [name=title]').fill('项目设置验收');
    await shot('settings');await click('.pc-dialog [type=submit]');
    await until(async()=>(await api('state')).projects.some(p=>p.name==='项目设置验收'));
    await menu('settings');await click('.pc-dialog [data-link=environment]');await q('.pc-dialog [data-action=test]').waitFor();
    await shot('environment');await close();
    pass('设置中修改项目名，运行环境显示真实组件状态');
    await click('#sessions [data-action=connection]');
    await q('.env-pop .env-panel').waitFor();
    await q('.env-panel').getByText('本机工作区可访问').waitFor();
    await pause(250);
    const current=await q('.env-panel').boundingBox();
    assert.equal(current.width,448);assert(current.height<=640.5);
    const clip={x:Math.round(current.x),y:Math.round(current.y),width:448,height:640};
    await shot('env-main',{clip});
    await click('.env-head [data-pane=connection]');
    assert((await q('.env-details').innerText()).includes(nextId));
    await shot('env-connect',{clip});
    await keys('ArrowRight');await q('.env-resources').waitFor();
    const controls=await page.locator('.env-content .env-line [data-action]').evaluateAll(els=>els.map(b=>[b.getAttribute('aria-label'),b.offsetWidth,b.offsetHeight]));
    assert.equal(controls.length,3);
    assert(controls.every(([label,w,h])=>label&&w>=24&&h>=24&&h<=34));
    report.resources=controls;
    assert.equal(await page.locator('.env-meter meter').count(),3);
    assert(await page.locator('.env-meter meter').evaluateAll(meters=>meters.every(x=>x.value>=0&&x.value<=100)));
    await shot('env-resources',{clip});
    await close();
    pass('会话栏运行环境弹层、当前项目对应关系、键盘切换、三项本机资源表');
    await click('.chat-permission');await q('#chat-menu').waitFor();
    await menuClip('permission-panel','#chat-menu',294,253,3,3);
    assert.equal(report.menus['permission-panel'].w,288);
    await close();
    await click('.chat-model');await q('#chat-menu').waitFor();
    await menuClip('model-popup','#chat-menu',288,96,5,5);
    assert.equal(report.menus['model-popup'].w,278);
    await click('#chat-menu [data-value=models]');
    const cliModels=(await api('projects/'+nextId+'/agent/state')).cli.models;
    assert(cliModels.length>0);
    const listed=await page.locator('#chat-menu [data-action=model]').evaluateAll(nodes=>nodes.map(n=>n.dataset.value));
    assert.deepEqual([...listed].sort(),cliModels.map(m=>m.id).sort());
    report.modelCount=listed.length;
    await shot('models');
    await keys('ArrowLeft');await click('#chat-menu [data-value=effort]');
    await shot('effort');await keys('ArrowLeft');
    await close();
    pass('权限菜单和由本机实际目录填充的模型选单均可展开');
    await click('#conversation [data-action=project-download]');
    const download=page.waitForEvent('download');await click('.pc-dialog a[download]');await close();
    const pack=unzipSync(fs.readFileSync(await (await download).path()));
    assert(pack['assets/scripts/game/GameRoot.ts']&&!Object.keys(pack).some(s=>s.includes('.agent/')));
    const write=page.waitForResponse(r=>r.url().includes('/workfiles/save')&&r.request().method()==='POST');
    await click('#conversation [data-action=save]');assert((await write).ok());
    pass('对话顶栏直接下载干净源码并保存检查点');
    await click('#tabs [data-pc=fold]');await resize([2552,1267]);
    await until(async()=>await page.locator('.pc-toast').count()===0,9000,'通知消失');await shot('home');
    assert.equal((await q('.chat-composer').boundingBox()).width,1024);
    await click('[data-attach]');await q('#chat-menu').waitFor();await shot('context');
    await menuClip('attach','#chat-menu',725,690,83,278);
    await q('#chat-menu .chat-menu-body').evaluate(n=>n.scrollTop=n.scrollHeight);
    await menuClip('attach-bottom','#chat-menu',430,390,28,13);
    await close();
    await click('#conversation [data-action=new-tab]');await visible('.pc-popup [data-value=dist]');await shot('tab-menu');
    await menuClip('tab-select','.pc-popup',652,720,460,52);
    await click('.pc-popup [data-value=dist]');await resize(dims[0]);
    pass('作品收起时对话宽度 1024px，附件菜单与加号重开作品');
    const splitter=await q('#splitter').boundingBox();
    const drag=async x=>{
      const s=await q('#splitter').boundingBox();
      await page.mouse.move(s.x,s.y+200);await page.mouse.down();await page.mouse.move(x,s.y+200,{steps:14});await page.mouse.up();await pause(280);
    };
    await drag(splitter.x+123);
    assert((await q('#splitter').boundingBox()).x-splitter.x>100);
    await q('#splitter').focus();await keys('ArrowRight');await pause(160);
    assert((await q('#splitter').boundingBox()).x-splitter.x>130);
    await drag(1576);
    const after=await q('#inspector').boundingBox();
    assert(Math.abs(after.x-1576)<=1);
    await click('#tabs [data-pc=maximize]');assert(await q('#chat-input').isHidden());
    await click('#tabs [data-pc=maximize]');await visible('#chat-input');
    await q('#tabs [data-show=dist]').focus();await keys('Alt+ArrowRight');
    assert.equal(await page.locator('[data-tab]').nth(1).getAttribute('data-tab'),'dist');
    await keys('Alt+ArrowLeft');
    await click('#tabs [data-drop=export]');assert.equal(await page.locator('[data-tab]').count(),2);
    await open('export');await click('#tabs [data-show=dist]');
    pass('分栏拖动与键盘移动、最大化与还原、重排、删除和重开标签');
    for(const [id,reference] of Object.entries({dist:'dist-panel','batch-export':'batch',export:'delivery',files:'files',git:'git',params:'params',levels:'levels',aigc:'aigc',tasks:'tasks',desktop:'',terminal:'',tracking:'',history:'',model:'',skills:'',tools:'',preview:''})){
      await open(id);
      const content=await page.locator('#tool-content').innerText();
      assert(!/Failed to fetch|找不到工具|正在加载…|Cannot read properties/.test(content),content.slice(0,120));
      assert(content.trim().length>0||await page.locator('#tool-content canvas').count()>0,id+' 无内容');
      report.tabs.push(id);
      if(reference){
        await shot(reference,{clip:{x:1572,y:0,width:980,height:1274}});
        report.reference.push(reference);
      }else await shot(id);
      save();
    }
    pass('通过正式标签菜单载入 17 个作品工具并记录同尺寸截图');
    await click('[data-pc=fold]');await click('[data-pc=projects]');await click('.pc-popup [data-value="'+initial.id+'"]');
    await page.waitForURL(u=>u.searchParams.get('workspace')===initial.id);
    for(const [id,url] of Object.entries({inspiration:'/inspiration',gallery:'/gallery',docs:'/docs',remixes:'/remix',playables:'/builds',assets:'/asset-library',feedback:'/feedbacks',agent:'/agent'})){
      await click('.pc-nav [data-page='+id+']');await page.waitForURL(u=>u.pathname===url);
      if(id!=='agent'){
        await until(async()=>!(await page.locator('#subpage .pc-loading').count())&&(await q('#subpage').innerText()).trim().length>3,12500,id+' 内容加载');
        await pause(200);
      }
      await visible('.pc-nav [aria-current=page]');
      report.links.push(url);save();
    }
    await page.goBack();await page.waitForURL(u=>u.pathname==='/feedbacks');await page.goForward();await page.waitForURL(u=>u.pathname==='/agent');
    pass('8 个一级入口逐页切换、浏览器后退与前进');
    const {project}=await api('projects',{name:'未编译的月港',kind:'moon',build:false});
    assert(fs.readFileSync(path.join(dirOf(project.id),'assets/scripts/game/MoonHarbor.ts'),'utf8').includes('recordPlaycraftChallengeProgress'));
    assert.equal(snapshot(dirOf(initial.id)),initial.sourceHash);
    pass('月港示例包含已修正的进度调用，原工程摘要不变');
    const only404=report.errors.filter(e=>!e.includes('409 (Conflict)'));
    assert.deepEqual(only404,[]);report.expectedErrors=report.errors;report.errors=[];
    pass('无非预期控制台错误和非本机网页请求');
  }catch(e){report.failure=e.message.slice(0,300);await shot('failure').catch(()=>{});throw e}
  finally{save();await browser.close();app.stop()}
};
test().catch(e=>{console.error(e.stack.slice(0,620));process.exitCode=1});
