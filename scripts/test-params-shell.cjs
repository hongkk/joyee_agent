'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {once}=require('node:events');
const {openBrowser}=require('./browser.cjs');
const scratch=path.resolve(__dirname,'../.local/params');
fs.mkdirSync(scratch,{recursive:true});
const home=fs.mkdtempSync(path.join(scratch,'shell-'));
process.env.PLAYCRAFT_HOME=home;
const p=require('../server/project.cjs');
const {createStudio}=require('../server/index.cjs');
const app=createStudio({demo:false});
const report={checks:[],requests:[],errors:[]};
let browser,page,base;
const step=title=>{console.log('✓',title);report.checks.push(title);};
function fixture() {
  const db=p.initialize(),starter=p.makeProject('空白示例','starter'),jelly=p.makeProject('果冻示例');
  db.projects.push(starter,jelly);p.jsonWrite(p.stateFile,db);
  // Reproduce the original page's "no parameter definition" state only on
  // this newly created copy. Never remove an existing project file.
  const src=path.join(p.dirOf(starter.id),'src/theme/theme.schema.json5');
  assert.ok(src.startsWith(home+path.sep));
  fs.renameSync(src,src+'.unused');
  const obj=path.join(p.dirOf(jelly.id),'src/assets/fixture.obj');
  fs.mkdirSync(path.dirname(obj),{recursive:true});
  fs.writeFileSync(obj,'o Pyramid\nv 0 1 0\nv -1 -1 1\nv 1 -1 1\nv 0 -1 -1\nf 1 2 3\nf 1 3 4\nf 1 4 2\nf 2 4 3\n');
  fs.writeFileSync(path.join(p.dirOf(jelly.id),'src/assets/triangle.fbx'),`; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
Objects:  {
\tGeometry: 100, "Geometry::Triangle", "Mesh" {
\t\tVertices: *9 {
\t\t\ta: -1,-1,0,1,-1,0,0,1,0
\t\t}
\t\tPolygonVertexIndex: *3 {
\t\t\ta: 0,1,-3
\t\t}
\t}
\tModel: 200, "Model::Triangle", "Mesh" {
\t\tVersion: 232
\t}
}
Connections:  {
\tC: "OO",100,200
\tC: "OO",200,0
}
`);
  return {starter,jelly};
}

async function run() {
  const {starter,jelly}=fixture();
  console.log('Evidence',home);
  await once(app.listen(0,'127.0.0.1'),'listening');
  base='http://127.0.0.1:'+app.address().port;
  browser=await openBrowser();
  page=await browser.newPage({viewport:{width:1920,height:1267},locale:'zh-CN'});
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>{report.errors.push(e.message);console.error(e.message);});
  page.on('console',m=>{if(m.type()==='error') console.log(m.text().slice(0,180));});
  page.on('response',r=>{if(r.status()>=400)console.log(r.status(),new URL(r.url()).pathname);});
  await page.route('**/*',r=>{
    const url=r.request().url();
    if (url.startsWith(base+'/')||url.startsWith('blob:')||url.startsWith('data:'))return r.continue();
    report.requests.push('blocked-external');return r.abort();
  });
  const go=(project,view)=>page.goto(base+'/agent?workspace='+project.id+'&view='+view);
  const shot=async(name,element=page.locator('#inspector'))=>element.screenshot({path:path.join(home,name+'.png')});
  const panel=page.locator('#tool-content .pc-params.pp-panel');
  const act=name=>panel.locator('[data-act="'+name+'"]').first().click();
  const ready=()=>page.locator('#tool-content [aria-busy="true"]').first().waitFor({state:'detached'});
  const field=key=>panel.locator('[data-key="'+key+'"] [data-field]');
  await go(starter,'params');
  await panel.locator('.pp-config-empty').waitFor();
  const dock=page.locator('#inspector'),split=page.locator('#splitter');
  const b=await dock.boundingBox(),bar=await split.boundingBox();
  if (bar) {
    await page.mouse.move(bar.x+bar.width/2,bar.y+bar.height/2);
    await page.mouse.down();await page.mouse.move(b.x+b.width-960,bar.y+bar.height/2,{steps:6});await page.mouse.up();
  }
  await page.mouse.move(20,20);await page.waitForTimeout(300);
  report.panelSize=await dock.boundingBox();
  await shot('params-empty');
  await panel.locator('.pp-config-empty [data-act=agent]').click();
  assert.match(await page.locator('#chat-input').inputValue(),/【参数任务】/);
  step('Agent 正式网页的参数空态、初始化和聊天预填');
  await go(starter,'levels');
  await panel.locator('.pp-level-init').waitFor();
  await shot('levels-empty');
  await panel.locator('[data-goal]').fill('加入颜色工具');
  await act('agent');
  assert.match(await page.locator('#chat-input').inputValue(),/加入颜色工具/);
  step('关卡空态、补充需求和聊天预填');
  await go(jelly,'params');await field('jelly.goal').waitFor();
  await shot('params-ready');
  await act('discover');await panel.locator('.pp-task').waitFor();
  assert.match(await panel.locator('.pp-task').innerText(),/静态扫描/);
  await act('cancel');
  await panel.locator('.pp-search input').fill('通关');
  assert.equal(await panel.locator('[data-key]').count(),1);
  await field('jelly.goal').fill('36');
  await act('save');await ready();
  const src=path.join(p.dirOf(jelly.id),'assets/scripts/game/JellyBoard.ts');
  assert.match(fs.readFileSync(src,'utf8'),/GOAL = 36/);
  await panel.locator('.pp-search input').clear();
  await field('jelly.turns').fill('0');
  assert.equal(await panel.locator('[data-act=save]').isDisabled(),true);
  await field('jelly.turns').fill('12');
  await act('copy');
  const form=page.locator('.pp-dialog form');
  await form.locator('input[name=theme]').fill('evening');
  await form.locator('button[type=submit]').click();await ready();
  assert.equal(await panel.locator('[data-theme]').inputValue(),'evening');
  step('搜索、候选、目标写入、无效步数与复制主题');
  const asset=panel.locator('[data-key="assets.buttonImage"]');
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),asset.locator('[data-act=upload]').click()]);
  await picker.setFiles({name:'sample.png',mimeType:'image/png',
    buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
  await asset.locator('img').waitFor();await ready();await act('save');await ready();
  const themeData=path.join(p.dirOf(jelly.id),'src/theme/evening/theme.data.json5');
  assert.match(fs.readFileSync(themeData,'utf8'),/sample\.png/);
  await asset.locator('[data-act=clear]').click();await asset.locator('[data-act=choose]').click();
  await page.locator('.pp-dialog .pp-assets button').first().click();
  await asset.locator('img').waitFor();
  await asset.locator('[data-act=library]').click();
  await page.locator('.pm-picker-root').waitFor();
  await page.keyboard.press('Escape');await page.waitForTimeout(200);
  step('图片上传、绑定、清空、工程重选和素材库打开');
  await go(jelly,'levels');await panel.locator('[data-row]').first().waitFor();
  await panel.locator('[data-brush="2"]').click();
  const first=panel.locator('[data-row="0"][data-column="0"]');
  const bounds=await first.boundingBox();
  await page.mouse.move(bounds.x+10,bounds.y+10);await page.mouse.down();
  await page.mouse.move(bounds.x+bounds.width+10,bounds.y+10,{steps:6});await page.mouse.up();await ready();
  assert.equal(await first.innerText(),'2');
  assert.equal(await panel.locator('[data-row="0"][data-column="1"]').innerText(),'2');
  await act('undo');await ready();assert.equal(await first.innerText(),'0');
  await act('add');
  await form.locator('input[maxlength]').fill('new_level');await form.locator('button[type=submit]').click();await ready();
  assert.equal(await panel.locator('[data-level]').inputValue(),'theme:new_level');
  await shot('levels-ready');
  step('连续拖动涂色、撤销与新建主题关卡');
  await go(jelly,'model');
  await panel.locator('canvas').waitFor();await page.waitForTimeout(250);
  await shot('model-obj');
  const [down]=await Promise.all([page.waitForEvent('download'),act('download')]);
  assert.equal(fs.readFileSync(await down.path()).toString('ascii',0,4),'glTF');
  step('OBJ 加载、WebGL 渲染并导出 GLB');
  await panel.locator('[data-model]').selectOption('src/assets/triangle.fbx');
  await panel.locator('canvas').waitFor();await page.waitForTimeout(250);
  await shot('model-fbx');
  assert.match(await panel.locator('.pp-model-controls').textContent(),/1 个三角形/);
  step('ASCII FBX 加载与网格统计');
  await go(jelly,'params');await field('jelly.goal').waitFor();
  await page.setViewportSize({width:1350,height:860});
  await page.waitForTimeout(450);await shot('params-narrow');
  const dim=await panel.locator('.pp-inspector').evaluate(el=>({w:el.clientWidth,scroll:el.scrollWidth}));
  assert.ok(dim.scroll<=dim.w+1,JSON.stringify(dim));
  step('缩窄面板无横向溢出');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.requests,[]);
}
run().catch(async err=>{
  report.failure=err.message;process.exitCode=1;console.error(err);
  if (page) {
    console.log((await page.locator('body').innerText().catch(()=>'' )).slice(0,440));
    await page.screenshot({path:path.join(home,'failed.png')}).catch(()=>{});
  }
}).finally(async()=>{
  fs.writeFileSync(path.join(home,'report.json'),JSON.stringify(report,null,2));
  await browser?.close();app.stop();
});
