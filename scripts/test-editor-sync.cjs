'use strict';
// Offline only. All repositories and generated files belong to the temporary
// PLAYCRAFT_HOME allocated by setup(). No external URL or user Git config.
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {runSuite,assert}=require('./test-editor-host.cjs');
const file='assets/sync-note.txt',other='assets/local-only.txt';
const sync=h=>h.page.locator('dialog.ed-git-sync');
const approval=h=>h.page.locator('.ed-dialog[open]').last();
const ready=h=>sync(h).locator('.ed-sync-metrics').waitFor();
const enabled=(h,name)=>sync(h).locator('[data-ed="bare-'+name+'"]:enabled').waitFor();
const disabled=(h,name)=>h.button('bare-'+name,sync(h)).isDisabled();
const observed=[];
const git=h=>require('../server/git-local-repo.cjs').open(h.project.id);
let original,posted,latest;
const reviewKeys=['branch','head','remoteHead','sourceHash','trackingHead'];
async function refresh(h){
  const response=h.page.waitForResponse(r=>r.url().endsWith('/git/bare'));
  await h.click('bare-refresh',sync(h));await response;await ready(h);
}
async function open(h){
  await h.click('sync',h.page.locator('.ed-git-head'));await ready(h);
}
async function dismiss(h){
  await h.click('close',sync(h));await sync(h).waitFor({state:'hidden'});
}
async function review(h,name){
  const count=observed.length;
  await h.click('bare-'+name,sync(h));
  const dialog=approval(h);
  await dialog.locator('.ed-sync-review').waitFor();
  const lines=await dialog.locator('.ed-sync-review dd').allTextContents();
  assert.equal(lines[0],h.project.name);
  assert.equal(lines[1],'本机独立裸仓库');
  assert.equal(lines[2],'main');
  assert.match(lines[3],/^[a-f0-9]{40}$/);
  assert.equal(observed.length,count,'确认前不能执行写入');
}
async function cancel(h,name){
  const count=observed.length;
  await review(h,name);
  await h.page.keyboard.press('Escape');await h.page.locator('.ed-sync-review').waitFor({state:'hidden'});
  assert.equal(observed.length,count,'取消后不能执行写入');
}
async function confirm(h,name,expected=200){
  const url='/git/bare/'+name;
  const result=h.page.waitForResponse(r=>r.url().endsWith(url)&&r.request().method()==='POST');
  await h.click('accept',approval(h));
  const response=await result;
  const data=await response.json();
  assert.equal(response.status(),expected,data.error||name);
  assert.deepEqual(Object.keys(response.request().postDataJSON()).sort(),reviewKeys);
  if(expected===200){
    await ready(h);
    await sync(h).locator('.ed-sync-receipt:visible').waitFor();
    assert.equal(data.external,false);
  }
  return data;
}
async function execute(h,name){
  await review(h,name);
  return confirm(h,name);
}
async function incoming(h,branch,text){
  const {api,write}=h;
  await api('git/branch',{name:branch});
  await write(file,text);
  const {head}=await api('git/commit',{message:branch+' change'});
  await api('git/switch',{name:'main'});
  git(h).pushBare('main',head);
  return head;
}
function verifyDownloaded(h,bytes){
  // Clone the downloaded bundle to an empty bare repository. No configured
  // server or network transport participates. The empty template disables hooks.
  const home=process.env.PLAYCRAFT_HOME;
  assert(path.dirname(home)===h.output&&/^home-[A-Za-z0-9_-]+$/.test(path.basename(home)));
  const pack=path.join(home,'saved.bundle'),target=path.join(home,'restored.git'),empty=path.join(home,'empty-template');
  fs.writeFileSync(pack,bytes,{flag:'wx'});fs.mkdirSync(empty);
  const g=git(h);
  assert.equal(g.run(['bundle','verify',pack]).code,0);
  const heads=g.run(['bundle','list-heads',pack]).text();
  assert(heads.includes(latest+' HEAD')&&heads.includes(latest+' refs/heads/main'));
  assert(heads.includes('refs/heads/feature-one')&&heads.includes('refs/heads/feature-two'));
  assert(!heads.includes('refs/remotes/'));
  const env={
    PATH:path.dirname(g.bin),HOME:empty,USERPROFILE:empty,XDG_CONFIG_HOME:empty,
    GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_CONFIG_NOSYSTEM:'1',
    GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1',GIT_ATTR_NOSYSTEM:'1'
  };
  for(const key of ['SystemRoot','WINDIR','TEMP','TMP','TMPDIR','PATHEXT'])if(process.env[key])env[key]=process.env[key];
  const run=args=>execFileSync(g.bin,['--no-pager','-c','core.hooksPath='+empty,'-c','submodule.recurse=false',...args],
    {cwd:home,env,windowsHide:true,timeout:20000,encoding:'utf8'});
  run(['clone','--bare','--quiet','--template='+empty,'--',pack,target]);
  const clone=args=>run(['--git-dir='+target,...args]);
  const listed=heads.trim().split('\n').filter(entry=>entry.includes(' refs/heads/')).sort();
  assert.deepEqual(clone(['show-ref','--heads']).trim().split('\n').sort(),listed);
  assert.equal(clone(['rev-parse','refs/heads/main']).trim(),latest);
  assert.equal(clone(['show','refs/heads/main:'+file]),'second incoming');
  assert.equal(clone(['show','refs/heads/main:'+other]),'local change');
  const destination=path.join(home,'recovered');
  run(['clone','--quiet','--no-hardlinks','--template='+empty,'--',target,destination]);
  assert.equal(run(['-C',destination,'rev-parse','HEAD']).trim(),latest);
  assert.equal(fs.readFileSync(path.join(destination,file),'utf8'),'second incoming');
  assert.equal(fs.readFileSync(path.join(destination,other),'utf8'),'local change');
  assert.equal(h.read(file),'uncommitted, exclude from bundle','下载和恢复不应影响已有工作区');
  fs.writeFileSync(path.join(h.output,'git-bundle-proof.json'),JSON.stringify({
    bytes:bytes.length,format:bytes.subarray(0,16).toString().trim(),verified:true,branches:listed.length,
    allBranchTipsMatch:true,checkoutVerified:true,
    restoredCommit:latest,unchangedWorkingCopy:true,uncommittedExcluded:true,transport:'offline file'
  },null,2));
}
const tests=[
  ['Y01 从 ↑↓ 打开同步与备份，不自动创建或传输，取消后无写入',async h=>{
    h.page.setDefaultTimeout(22000);
    h.page.on('request',r=>{
      if(r.method()==='POST'&&r.url().includes('/git/bare/'))observed.push(r.url().split('/').pop());
    });
    const initial=await h.api('git/status');
    assert(initial.initialized&&initial.head);
    await h.write(file,'base');
    original=(await h.api('git/commit',{message:'建立同步基线'})).head;
    assert.notEqual(original,initial.head);
    await h.api('git/push',{});
    await h.start('git');await open(h);
    assert.equal(await sync(h).locator('input,textarea').count(),0);
    assert((await sync(h).textContent()).includes('不连接网络'));
    assert(!git(h).bareInfo('main').initialized);
    await h.snap('git-sync-initial');await cancel(h,'init');
    assert(!git(h).bareInfo('main').initialized);assert.deepEqual(observed,[]);
  }],
  ['Y02 明确创建裸仓、复核推送、取消和首次同步',async h=>{
    const created=await execute(h,'init');
    assert(created.initialized&&!created.remoteHead&&!created.trackingHead);
    await cancel(h,'push');assert.equal(git(h).bareInfo('main').remoteHead,null);
    await review(h,'push');await h.snap('git-sync-review');
    const result=await confirm(h,'push');
    assert.equal(result.remoteHead,original);assert.equal(result.trackingHead,original);
    assert.equal((await h.api('git/status')).backup,original);
    assert(await disabled(h,'push'));assert(await disabled(h,'pull'));
    await h.snap('git-sync-ready');
  }],
  ['Y03 复核期间工程变化，409 阻止过期推送，刷新后重新确认',async h=>{
    await h.write(file,'local candidate');
    await h.api('git/commit',{message:'Local candidate'});
    await refresh(h);await enabled(h,'push');await review(h,'push');
    await h.write(file,'local approved');
    await confirm(h,'push',409);
    await sync(h).getByRole('alert').waitFor();
    assert.equal(git(h).bareInfo('main').remoteHead,original);
    assert.equal(await sync(h).locator('[data-ed=bare-push]').count(),0);
    await refresh(h);assert(await disabled(h,'push'));
    posted=(await h.api('git/commit',{message:'Current approved'})).head;
    await refresh(h);const result=await execute(h,'push');
    assert.equal(result.remoteHead,posted);assert.equal(result.trackingHead,posted);
    assert.equal((await h.api('git/status')).backup,original);
  }],
  ['Y04 独立仓库前进，取消获取无变化，确认获取后仅跟踪记录更新',async h=>{
    const remote=await incoming(h,'feature-one','first incoming');
    await refresh(h);await enabled(h,'fetch');
    assert(await disabled(h,'pull'));assert(await disabled(h,'push'));
    await cancel(h,'fetch');assert.equal((await h.api('git/bare')).trackingHead,posted);
    const data=await execute(h,'fetch');
    assert.equal(data.trackingHead,remote);assert.equal(data.head,posted);
    assert.equal(h.read(file),'local approved');assert(data.canPull);
    await h.snap('git-sync-fetched');
  }],
  ['Y05 查看已获取的差异、取消和确认快进，工作区更新并可恢复',async h=>{
    await h.click('bare-diff',sync(h));
    const delta=h.page.locator('dialog.ed-sync-diff');
    await delta.locator('.ed-patch').filter({hasText:'+first incoming'}).waitFor();
    assert((await delta.textContent()).includes('-local approved'));
    await h.snap('git-sync-diff');await h.click('close',delta);
    await cancel(h,'pull');assert.equal(h.read(file),'local approved');
    const data=await execute(h,'pull');
    assert.equal(data.head,data.remoteHead);assert.equal(h.read(file),'first incoming');
    assert((await h.api('checkpoints')).items.some(item=>item.id===data.undoId));
  }],
  ['Y06 分叉后拒绝直推和拉取，保留为独立分支再人工合并',async h=>{
    const remote=await incoming(h,'feature-two','second incoming');
    await h.write(other,'local change');
    await h.api('git/commit',{message:'独立本机修改'});
    await refresh(h);const fetched=await execute(h,'fetch');
    assert(fetched.diverged);assert(await disabled(h,'pull'));assert(await disabled(h,'push'));
    await h.snap('git-sync-diverged');await cancel(h,'branch');
    const result=await execute(h,'branch'),name='incoming/'+remote.slice(0,12);
    assert.equal(result.mergeBranch,name);assert.equal(h.read(file),'first incoming');
    await sync(h).locator('[data-ed=bare-branches]:enabled').waitFor();
    await h.click('bare-branches',sync(h));
    await h.page.locator('.ed-pop').getByText('合并 '+name,{exact:true}).click();
    const done=h.page.waitForResponse(r=>r.url().endsWith('/git/merge'));
    await h.click('accept',approval(h));const response=await done;
    const merged=await response.json();assert.equal(response.status(),200,merged.error);
    latest=merged.head;assert.notEqual(latest,remote);
    assert.equal(h.read(file),'second incoming');assert.equal(h.read(other),'local change');
    assert.equal((await h.api('git/log')).commits[0].parents.length,2);
    assert.equal(git(h).bareInfo('main').remoteHead,remote);
  }],
  ['Y07 分支菜单和窄屏操作，合并后单独复核推送，原有本地备份不变',async h=>{
    await h.page.setViewportSize({width:390,height:780});
    await h.click('branches');await h.click('sync',h.page.locator('.ed-pop'));
    await enabled(h,'push');
    assert(await sync(h).evaluate(el=>el.scrollWidth<=el.clientWidth&&el.getBoundingClientRect().width<=390));
    await h.snap('git-sync-narrow');
    const result=await execute(h,'push');
    assert.equal(result.remoteHead,latest);assert.equal(result.trackingHead,latest);
    assert.equal((await h.api('git/status')).backup,original);
    await dismiss(h);await h.page.setViewportSize({width:960,height:800});
  }],
  ['Y08 下载 .bundle，真实校验并离线克隆全部分支，排除未提交修改',async h=>{
    await h.write(file,'uncommitted, exclude from bundle');
    await h.click('branches');await h.click('bundle',h.page.locator('.ed-pop'));
    await h.page.getByText(/历史可能包含已删除/).waitFor();
    await h.page.keyboard.press('Escape');
    await open(h);await h.click('bundle',sync(h));
    const download=h.page.waitForEvent('download');
    await h.click('accept',approval(h));const saved=await download;
    assert.match(saved.suggestedFilename(),/^playcraft-[a-f0-9]{12}-[a-f0-9]{12}\.bundle$/);
    verifyDownloaded(h,fs.readFileSync(await saved.path()));
    await h.page.locator('dialog[aria-label="导出 Git 备份文件"]').waitFor({state:'hidden'});
  }],
  ['Y09 下载错误不报成功，拒绝未识别目标，刷新重新获取本机状态',async h=>{
    let downloads=0;
    const count=()=>downloads++;
    h.page.on('download',count);
    await h.page.route('**/git/bundle',r=>r.fulfill({status:413,contentType:'application/json',body:'{"error":"测试超限 128 MiB"}'}),{times:1});
    await h.click('bundle',sync(h));await h.click('accept',approval(h));
    await h.page.getByText('测试超限 128 MiB',{exact:true}).waitFor();assert.equal(downloads,0);
    await h.page.keyboard.press('Escape');h.page.off('download',count);
    const state=await h.api('git/bare');
    await h.page.route('**/git/bare',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({...state,external:true})}),{times:1});
    await h.click('bare-refresh',sync(h));await sync(h).getByText(/未取得可复核/).waitFor();
    assert.equal(await sync(h).locator('[data-ed=bare-push]').count(),0);
    await refresh(h);assert(await disabled(h,'push'));
    await dismiss(h);
  }],
  ['Y10 仅明确确认产生同步 POST，页面无外部请求或脚本错误',async h=>{
    assert.deepEqual(observed,['init','push','push','push','fetch','pull','fetch','branch','push']);
    assert.deepEqual(h.pageErrors,[]);assert.deepEqual(h.consoleErrors,[]);assert.deepEqual(h.outside,[]);
  }]
];
runSuite('sync',tests).catch(error=>{console.error(error);process.exitCode=1;});
