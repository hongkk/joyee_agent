'use strict';
const {runSuite,assert}=require('./test-editor-host.cjs');
const a='assets/scripts/game/alpha.txt',b='assets/scripts/game/beta.txt';
const text='alpha\nline 2\nline 3\n';
const change=(page,path,group='changes')=>page.locator('[data-group="'+group+'"] [data-ed=select][data-path="'+path+'"]');
const menu=page=>page.locator('.ed-pop');
const dialog=page=>page.locator('dialog[open]').last();
const accept=async h=>h.click('accept',dialog(h.page));
const settled=async page=>page.locator('.ed-git[aria-busy=false]').waitFor();
const commit=async(h,msg)=>{
  const area=h.page.getByLabel('提交说明');
  await area.fill(msg);await area.press('Control+Enter');
  await h.page.locator('.ed-commit textarea:placeholder-shown').waitFor();
};
const status=h=>h.api('git/status');
const createBranch=async(h,name)=>{
  const {page,click}=h;
  await click('branches');await click('create',menu(page));
  await dialog(page).locator('input').fill(name);await accept(h);
  await page.locator('[data-ed=branches]').filter({hasText:name}).waitFor();
};
const branch=async(h,name,mode)=>{
  const {page,click}=h;
  await click('branches');await menu(page).getByText(mode==='merge'?'合并 '+name:name,{exact:true}).click();
  if(mode==='merge')await accept(h);
  else await page.locator('[data-ed=branches]').filter({hasText:name}).waitFor();
};
let initial,stagedHead,firstCheckpoint;
const tests=[
  ['G01 本地 Git 自动初始化、空状态和手改基线提交',async h=>{
    const {page,start,click,write,snap}=h;
    await start('git');await page.getByLabel('提交说明').waitFor();
    const auto=await status(h);
    assert(auto.initialized&&auto.head);assert.deepEqual(auto.files,[]);
    assert.equal((await h.api('git/log')).commits[0].playcraft?.kind,'init');
    assert.equal(await page.locator('[data-ed=init]').count(),0);
    await write(a,text);await write(b,'beta\n');
    await click('refresh');await change(page,b).waitFor();
    await commit(h,'手动保存两份初始文件');
    const data=await status(h);
    assert.notEqual(data.head,auto.head);
    assert.equal(data.available,true);assert.equal(data.initialized,true);
    assert.equal(data.branch,'main');assert.equal(data.changes.length,0);initial=data.head;
    await snap('git-reference-size');
  }],
  ['G02 真实文件变化、左右对比和统一差异切换',async h=>{
    const {write,click,page,snap}=h;
    await write(a,'alpha updated\nline 2\nline 3\n');await write(b,'beta updated\n');
    await click('refresh');await change(page,a).click();
    await page.locator('.monaco-diff-editor').waitFor();
    assert.deepEqual(await page.evaluate(()=>monaco.editor.getModels().map(m=>m.getValue()).sort()),['alpha updated\nline 2\nline 3\n',text].sort());
    await snap('git-split');
    await click('unified');assert.equal(await h.button('unified').getAttribute('aria-pressed'),'true');
    await snap('git-unified');await click('split');
  }],
  ['G03 逐个暂存、撤销、全部暂存和全部撤销',async h=>{
    const {page,click}=h;
    await change(page,a).hover();await click('stage');
    await change(page,a,'staged').waitFor();assert.equal((await status(h)).staged[0].path,a);
    await change(page,a,'staged').hover();await click('unstage');
    await change(page,a).waitFor();
    await click('stage-all');await change(page,b,'staged').waitFor();assert.equal((await status(h)).staged.length,2);
    await click('unstage-all');await change(page,b).waitFor();assert.equal((await status(h)).staged.length,0);
  }],
  ['G04 存在暂存项时 Ctrl+Enter 仅提交暂存文件',async h=>{
    const {page,click}=h;
    await change(page,a).hover();await click('stage');
    await change(page,a,'staged').waitFor();
    await commit(h,'仅提交 alpha');
    const result=await status(h);stagedHead=result.head;
    assert.notEqual(result.head,initial);assert.deepEqual(result.changes.map(c=>c.path),[b]);
    assert.equal(result.staged.length,0);
  }],
  ['G05 无暂存项时提交全部、查看历史和真实差异',async h=>{
    await commit(h,'提交剩余 beta');assert.equal((await status(h)).changes.length,0);
    await h.click('log');
    await h.page.locator('[data-ed=show-commit][data-path="'+stagedHead+'"]').click();
    await h.page.locator('.ed-patch').filter({hasText:'alpha updated'}).waitFor();
    assert(!(await h.page.locator('.ed-patch').textContent()).includes('beta updated'));
    await h.snap('git-commit');
  }],
  ['G06 历史还原为未暂存、放弃全部和恢复当前提交',async h=>{
    const before=await status(h);
    const restored=h.page.waitForResponse(r=>r.url().endsWith('/git/restore'));
    await h.click('restore');await accept(h);
    const response=await restored;
    assert(response.ok());
    assert.deepEqual(response.request().postDataJSON(),{
      commit:stagedHead,expectedHead:before.head,expectedBranch:before.branch
    });
    await change(h.page,b).waitFor();
    assert.equal((await status(h)).head,before.head);
    assert.equal(h.read(b),'beta\n');
    await h.click('discard-all');await accept(h);
    await change(h.page,b).waitFor({state:'hidden'});assert.equal(h.read(b),'beta updated\n');
  }],
  ['G07 推送到本地备份、拉取同一版本',async h=>{
    await h.click('push');await accept(h);
    await h.page.locator('[data-ed=pull]:enabled').waitFor();
    const backed=await status(h);assert.equal(backed.backup,backed.head);assert.equal(backed.ahead,0);
    await h.click('pull');await settled(h.page);
    assert.equal((await status(h)).head,backed.head);
  }],
  ['G08 创建分支、提交、切回主分支并定位另一分支的提交',async h=>{
    await createBranch(h,'demo');
    assert.equal((await status(h)).branch,'demo');
    await h.write(a,'branch version\nline 2\nline 3\n');await h.click('refresh');await change(h.page,a).waitFor();
    await commit(h,'demo 文件');
    const demo=await status(h);
    await branch(h,'main','switch');
    const main=await status(h);
    await h.open('git',{commit:demo.head});
    await h.page.locator('.ed-version[data-commit="'+demo.head+'"]').waitFor();
    await h.page.locator('.ed-pinned').first().waitFor();
    await h.page.locator('.ed-patch').filter({hasText:'branch version'}).waitFor();
    const pinned=await status(h);
    assert.equal(pinned.branch,'main');assert.equal(pinned.head,main.head);
    assert.equal(h.read(a),'alpha updated\nline 2\nline 3\n');
    await h.snap('git-other-branch');
    await h.click('back');
  }],
  ['G09 冲突标记与中止合并',async h=>{
    await h.write(a,'main version\nline 2\nline 3\n');await h.click('refresh');await change(h.page,a).waitFor();
    await commit(h,'主分支文件');await branch(h,'demo','merge');
    await change(h.page,a,'conflicts').waitFor();assert.equal((await status(h)).merging,true);
    await h.click('abort');await accept(h);
    await change(h.page,a,'conflicts').waitFor({state:'hidden'});
    assert.equal(h.read(a),'main version\nline 2\nline 3\n');
  }],
  ['G10 三方冲突解决、采用传入并产生双父合并提交',async h=>{
    await branch(h,'demo','merge');await change(h.page,a,'conflicts').waitFor();
    await h.click('resolve');await h.page.locator('.ed-merger').waitFor();
    await h.click('theirs',dialog(h.page));await h.snap('git-conflict');await h.click('apply');
    await change(h.page,a,'staged').waitFor();
    assert.equal(h.read(a),'branch version\nline 2\nline 3\n');
    await h.click('commit');await change(h.page,a,'staged').waitFor({state:'hidden'});
    assert.equal((await h.api('git/log')).commits[0].parents.length,2);
  }],
  ['G11 手动检查点、双版本比较和单文件恢复',async h=>{
    const {page,click,write,api,read,snap}=h;
    await click('checkpoints');await click('create');
    await dialog(page).locator('input').fill('手动基线');await accept(h);
    await page.locator('select[name=from] option').filter({hasText:'手动基线'}).waitFor({state:'attached'});
    firstCheckpoint=await page.locator('select[name=from]').inputValue();
    await click('close',dialog(page));
    await write(a,'temporary alpha');await write(b,'temporary beta');
    const next=await api('checkpoint',{label:'二次基线'});
    await h.open('git',{checkpoint:firstCheckpoint,path:a});
    await page.locator('.ed-check-row').first().waitFor();
    await page.locator('select[name=to]').selectOption(next.id);
    await page.locator('.ed-check-row').first().waitFor();assert(await h.button('all').isDisabled());
    await page.locator('select[name=to]').selectOption('');
    await page.getByLabel('选择 '+a,{exact:true}).check();await snap('git-checkpoint');
    await click('part');await accept(h);
    await page.locator('.ed-history').waitFor({state:'hidden'});
    assert.equal(read(a),'branch version\nline 2\nline 3\n');assert.equal(read(b),'temporary beta');
  }],
  ['G12 检查点并发保护与全量恢复、可恢复上一步',async h=>{
    const {page,click,read,api,write}=h;
    await h.open('git',{checkpoint:firstCheckpoint});await page.locator('.ed-check-row').first().waitFor();
    await write(b,'concurrent revision');
    await click('all');await accept(h);
    await page.locator('.ed-history>.ed-problem:visible').waitFor();assert.equal(read(b),'concurrent revision');
    await click('refresh',dialog(page));
    await page.locator('.ed-check-row').first().waitFor();await click('all');await accept(h);
    await page.locator('.ed-history').waitFor({state:'hidden'});assert.equal(read(b),'beta updated\n');
    const marker=(await api('checkpoints')).items[0];
    const changes=(await api('diff?fromId='+marker.id)).changes;
    assert(changes.some(c=>c.path===b&&c.diff.includes('concurrent revision')));
  }],
  ['G13 窄窗口变更列表与差异、二进制提示',async h=>{
    const {page,click,snap}=h;
    await page.setViewportSize({width:390,height:740});
    await h.api('upload',{path:'assets/binary.png',etag:null,base64:Buffer.from([0,1,2]).toString('base64')});
    await click('refresh');await change(page,'assets/binary.png').click();
    await page.getByText('二进制文件，无法显示文本对比。').waitFor();
    await snap('git-binary-narrow');await click('back');
    await change(page,'assets/binary.png').waitFor();
    assert(!await page.locator('.ed-diff').isVisible());
    await snap('git-narrow');
  }],
  ['G14 Git 历史图、分支筛选和打开提交',async({page,click,snap})=>{
    await page.setViewportSize({width:960,height:720});
    if(await page.locator('[data-ed=log]').getAttribute('aria-expanded')!=='true')await click('log');
    await click('graph');
    const list=page.locator('.ed-graph-list');
    await list.getByText('合并提交',{exact:false}).first().waitFor();
    await snap('git-graph');
    await page.getByLabel('查看分支').selectOption('demo');
    await list.getByText('demo 文件',{exact:true}).click();
    await page.locator('.ed-patch').filter({hasText:'branch version'}).waitFor();
  }],
  ['G15 无页面异常、无外部调用与 CSP 问题',async({pageErrors,consoleErrors,outside})=>{
    assert.deepEqual(pageErrors,[]);assert.deepEqual(consoleErrors,[]);assert.deepEqual(outside,[]);
  }]
];
runSuite('git',tests).catch(error=>{console.error(error);process.exitCode=1;});
