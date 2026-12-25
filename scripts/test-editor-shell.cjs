'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {runSuite,assert}=require('./test-editor-host.cjs');
const game='assets/scripts/game/GameRoot.ts';
let zip;
async function toolShot(h,name) {
  const {page,output}=h;
  const host=page.locator('#tool-content');
  const rect=await host.boundingBox();
  const target=page.viewportSize();
  const width=target.width+Math.round(960-rect.width);
  const height=target.height+Math.round(1203-rect.height);
  await page.setViewportSize({width,height});
  await page.mouse.move(1,1);
  // Notifications are outside the content panel, but a recent save can
  // overlap its top edge. Capture the steady state after they fade out.
  await page.locator('#notifications .pc-toast').first().waitFor({state:'hidden'});
  await host.screenshot({path:path.join(output,name+'.png'),animations:'disabled'});
}
async function create(h,archive=false) {
  const {page,project}=h;
  await page.locator('[data-action="project-new"]').first().click();
  const form=page.locator('#project-form');
  await form.locator('[name=name]').fill(archive?'源码归档还原':'工程副本');
  await form.locator('label').filter({hasText:'已有代码仓库'}).click();
  await form.locator('[name=original]').selectOption(archive?'zip':project.id);
  if(archive)await form.locator('[name=zip]').setInputFiles({name:'工程源码.zip',mimeType:'application/zip',buffer:zip});
  const response=page.waitForResponse(r=>r.url().endsWith('/importer/'+(archive?'zip':'clone')));
  await form.locator('[type=submit]').click();
  const data=await (await response).json();
  assert(data.project?.id,data.error||'没有创建工程');
  await form.waitFor({state:'hidden'});await page.waitForURL(url=>url.searchParams.get('workspace')===data.project.id);
  assert.equal(data.project.previewId,null);
  assert.equal(data.project.projectType,archive?'external':'internal');
  assert(data.imported.includes(game)&&data.skipped.includes('builds.config.js'));
  assert.equal(fs.readFileSync(path.join(data.project.directory,game),'utf8'),h.read(game));
  assert.equal((await h.call('/api/state?brief=1')).jobs.length,0);
}
const tests=[
  ['S01 真实主界面、展开作品区与原站尺寸的加载状态',async h=>{
    const {page,site,project,row}=h;
    await page.setViewportSize({width:1504,height:1267});
    let release;
    const gate=new Promise(r=>release=r);
    await page.route('**/workfiles/tree',async route=>{await gate;await route.continue();});
    await page.goto(site+'/agent?workspace='+project.id+'&view=files',{waitUntil:'domcontentloaded'});
    await page.locator('.ed-files').waitFor();
    await page.locator('[data-pc=maximize]').click();
    try{await toolShot(h,'files-panel');}finally{release();}
    await row('assets').waitFor();
    assert.equal(await page.locator('.ed-files aside').evaluate(el=>el.clientWidth),260);
    await toolShot(h,'files-loaded');
  }],
  ['S02 真实主面板编辑保存与发送文件上下文到对话草稿',async h=>{
    const {page,click,row,read}=h;
    const source=read(game);
    await page.locator('.ed-search input').fill('GameRoot.ts');
    await row(game).click();
    await page.locator('.ed-code[data-engine=monaco]').waitFor();
    await click('edit');await page.locator('.ed-code[data-engine=monaco]').waitFor();
    await page.keyboard.press('Control+End');await page.keyboard.insertText('\n// saved by browser');
    await page.keyboard.press('Control+s');
    await page.locator('.ed-view-head [data-ed=edit]').waitFor();
    assert.equal(read(game).trimEnd().split('\n').at(-1),'// saved by browser');
    assert.notEqual(read(game),source);
    await click('add-context',page.locator('.ed-view-head'));
    await page.locator('.chat-composer').getByText(/GameRoot\.ts/).first().waitFor({state:'attached'});
    await toolShot(h,'files-code');
  }],
  ['S03 主面板下载源码、版本空状态对照及未建独立仓库时离线导出',async h=>{
    const {page,api,click}=h;
    const event=page.waitForEvent('download');
    await click('download-all');await click('accept');
    zip=fs.readFileSync(await (await event).path());
    if(!(await api('git/status')).initialized)await api('git/init',{});
    await api('git/push',{});
    await page.locator('[data-pc=new-tab]').click();
    await page.locator('button[data-value=git]').click();
    await page.locator('.ed-commit textarea').waitFor();
    await toolShot(h,'git-panel');
    assert.equal(await page.locator('.ed-git-side').evaluate(el=>el.offsetWidth),256);
    const modal=page.locator('dialog.ed-git-sync');
    await click('sync',page.locator('.ed-git-head'));
    await modal.locator('[data-ed="bare-init"]').waitFor();
    await click('bundle',modal);
    const download=page.waitForEvent('download');
    await click('accept',page.locator('dialog[aria-label="导出 Git 备份文件"]'));
    const backup=await download;
    assert.match(backup.suggestedFilename(),/^playcraft-[a-f0-9]{12}-[a-f0-9]{12}\.bundle$/);
    const restored=fs.readFileSync(await backup.path());
    assert.equal(restored.subarray(0,16).toString(),'# v2 git bundle\n');
    await click('close',modal);await modal.waitFor({state:'hidden'});
    const state=await api('git/bare');
    assert(!state.initialized&&!state.remoteHead&&!state.external);
  }],
  ['S04 主壳素材库选择器和任务列表',async h=>{
    const {page,click}=h;
    await page.locator('button[data-show=files]').click();
    await click('import');await click('library');
    await page.locator('.pm-picker-root').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.pm-picker-root').waitFor({state:'hidden'});
    await click('tasks');await page.locator('.pm-task-dialog').waitFor();
    await page.keyboard.press('Escape');await page.locator('.pm-task-dialog').waitFor({state:'hidden'});
  }],
  ['S05 新项目中复制本机已有工程、不触发构建',async h=>{
    await h.page.locator('[data-pc=maximize]').click();
    await create(h,false);
  }],
  ['S06 新项目中导入已下载 ZIP、不触发构建',async h=>create(h,true)],
  ['S07 没有页面脚本错误或网页跨站请求',async({pageErrors,consoleErrors,outside})=>{
    assert.deepEqual(pageErrors,[]);assert.deepEqual(outside,[]);assert.deepEqual(consoleErrors,[]);
  }]
];
runSuite('shell',tests).catch(error=>{console.error(error);process.exitCode=1;});
