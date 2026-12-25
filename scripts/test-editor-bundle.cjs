'use strict';
// All browser traffic is restricted to the isolated studio created by runSuite.
// Only temporary PlayCraft fixtures are exported, restored or edited.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {runSuite,assert}=require('./test-editor-host.cjs');

const file='assets/resources/branch-proof.txt',source='assets/scripts/game/GameRoot.ts';
const marker='assets/scripts/game/ImportProbe.ts';
const optional='version-two',original='main';
const fileName='星港开发备份.bundle';
const projectName='星港游戏 · 副本';
const importer=h=>h.page.locator('dialog.ed-git-import');
const approval=h=>h.page.locator('dialog[aria-label="确认恢复到新项目"]');
const endpoint=(id,op)=>'/api/projects/'+id+'/importer/bundle/'+op;
const api=(h,id,op,body)=>h.call('/api/projects/'+id+'/workfiles/'+op,body);
const list=h=>h.call('/api/state?brief=1');
const response=(h,op)=>h.page.waitForResponse(r=>r.url().endsWith('/importer/bundle/'+op));
const act=(h,key)=>h.click(key,importer(h));
const choose=(h,name,buffer)=>importer(h).locator('input[type=file]').setInputFiles({name,mimeType:'application/octet-stream',buffer});
const ready=h=>importer(h).locator('select').waitFor();
const read=(p,name)=>fs.readFileSync(path.join(p.directory,name),'utf8');
const picture=(h,name,element=importer(h))=>element.screenshot({path:path.join(h.output,name+'.png'),animations:'disabled'});
const digest=b=>createHash('sha256').update(b).digest('hex');
const fileHash=folder=>require('../server/project.cjs').snapshot(folder);
const refs=id=>require('../server/git-local-repo.cjs').open(id).run(['for-each-ref','--format=%(refname) %(objectname)','refs/heads'])
  .text().trim().split('\n').sort();
const openPage=async(h,id)=>{
  await h.page.setViewportSize({width:1504,height:940});
  await h.page.goto(h.site+'/agent?workspace='+id+'&view=git',{waitUntil:'domcontentloaded'});
  await h.page.locator('#tool-content .ed-git').waitFor();
};
async function menu(h){
  await h.click('branches',h.page.locator('.ed-git-head'));
  await h.click('bundle-import',h.page.locator('.ed-pop'));
  await importer(h).waitFor();
}
async function upload(h,bytes,projectId=h.project.id){
  const res=await fetch(h.site+endpoint(projectId,'inspect'),{
    method:'POST',body:bytes,headers:{'Content-Type':'application/octet-stream'}
  });
  return {status:res.status,...await res.json()};
}
async function expectStatus(h,op,body,status){
  const res=await fetch(h.site+endpoint(h.project.id,op),{
    method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}
  });
  const result=await res.json();
  assert.equal(res.status,status,result.error||op);
  return result;
}
async function drop(h,bytes){
  await importer(h).locator('.ed-bundle-drop').evaluate((container,b64)=>{
    const file=new File([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))],'星港开发备份.bundle',{type:'application/octet-stream'});
    const dataTransfer=new DataTransfer();
    dataTransfer.items.add(file);
    container.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
  },bytes.toString('base64'));
}
async function verifyReady(h,id,branch,head){
  await h.page.waitForURL(url=>url.searchParams.get('workspace')===id);
  await h.page.locator('.ed-git-head [data-ed=branches]').filter({hasText:branch}).waitFor();
  const git=await api(h,id,'git/status');
  assert.equal(git.branch,branch);assert.equal(git.head,head);
  assert.deepEqual(git.files,[]);assert(!git.merging&&!git.hasUpstream);
  assert.deepEqual(refs(id),sourceRefs);
  assert.deepEqual((await api(h,id,'git/graph?all=1')).commits.map(c=>c.id).sort(),commits);
  assert(!(await api(h,id,'git/bare')).initialized);
  assert.equal((await api(h,id,'checkpoints')).items.length,0);
}
let bytes,main,alt,altTree,mainTree,sourceTree,sourceRefs,commits,created;
let restoredCount=0;
const stages=[];
const tests=[
  ['Z01 创建时缺少 Git，恢复可用后从未初始化版本页导入，拒绝错误文件',async h=>{
    h.page.setDefaultTimeout(30000);
    h.page.on('request',r=>{
      if(r.method()!=='POST'||!r.url().includes('/importer/bundle/'))return;
      const op=r.url().split('/').pop();stages.push(op);
      if(op==='restore')restoredCount++;
    });
    assert(h.project.gitIssue);
    await openPage(h,h.project.id);
    await h.click('bundle-import',h.page.locator('.ed-hint'));
    await picture(h,'git-import-empty');
    await choose(h,'错误.zip',Buffer.from('zip'));
    await importer(h).getByText(/后缀为/).waitFor();
    await choose(h,'损坏.bundle',Buffer.from('not a bundle'));
    await importer(h).getByText(/完整 Git 备份/).waitFor();
    assert(await h.button('bundle-review',importer(h)).isDisabled());
    assert.equal(stages.length,0);
    await h.page.keyboard.press('Escape');await importer(h).waitFor({state:'hidden'});
    assert(!(await h.api('git/status')).initialized);
    assert.equal((await list(h)).projects.length,1);
  }],
  ['Z02 创建真实分支历史和未提交修改，浏览器导出完整 Git 备份',async h=>{
    await h.write(file,'initial');
    await h.click('init',h.page.locator('.ed-hint'));
    await h.page.locator('.ed-git-head [data-ed=branches]').waitFor();
    assert.deepEqual((await h.api('git/status')).files,[]);
    await h.api('git/branch',{name:optional});
    await h.write(file,'optional branch');
    await h.write(source,h.read(source)+'\n// optional branch proof\n');
    await h.write(marker,'throw new Error("restore must not run imported scripts");\n');
    alt=(await h.api('git/commit',{message:'添加第二版关卡'})).head;
    altTree=fileHash(h.source);
    await h.api('git/switch',{name:original});
    await h.write(file,'default branch');
    main=(await h.api('git/commit',{message:'更新默认关卡'})).head;
    mainTree=fileHash(h.source);
    sourceRefs=refs(h.project.id);
    commits=(await h.api('git/graph?all=1')).commits.map(c=>c.id).sort();
    assert.equal(commits.length,3);assert.equal(sourceRefs.length,2);
    await h.write(file,'uncommitted change - keep');
    sourceTree=fileHash(h.source);
    await openPage(h,h.project.id);
    await h.click('branches',h.page.locator('.ed-git-head'));
    await h.click('bundle',h.page.locator('.ed-pop'));
    const downloaded=h.page.waitForEvent('download');
    await h.click('accept',h.page.locator('dialog[aria-label="导出 Git 备份文件"]'));
    bytes=fs.readFileSync(await (await downloaded).path());
    assert.equal(bytes.subarray(0,16).toString(),'# v2 git bundle\n');
    assert(!bytes.includes('uncommitted change - keep'));
  }],
  ['Z03 从分支菜单检查文件，核对摘要与分支，取消复核和关闭检查均不创建项目',async h=>{
    await menu(h);
    const result=response(h,'inspect');
    await choose(h,fileName,bytes);
    const info=await (await result).json();assert(!info.error,info.error);
    await ready(h);
    const host=importer(h);
    assert.equal(info.hash,digest(bytes));assert.equal(info.bytes,bytes.length);
    assert.equal(info.commits,3);assert.equal(info.branches.length,2);
    assert.equal(await host.locator('select').inputValue(),original);
    assert.equal(await host.locator('.ed-bundle-tip code').textContent(),main);
    assert((await host.textContent()).includes(fileName));
    await host.locator('select').selectOption(optional);
    assert.equal(await host.locator('.ed-bundle-tip code').textContent(),alt);
    await host.locator('input.ed-input').fill(h.project.name);
    await act(h,'bundle-review');await host.getByText(/工程名已存在/).waitFor();
    await host.locator('input.ed-input').fill(projectName);
    await picture(h,'git-import-choice');
    await act(h,'bundle-review');await approval(h).waitFor();
    for(const value of [optional,alt,info.hash,fileName,projectName])assert((await approval(h).textContent()).includes(value));
    await picture(h,'git-import-confirm',approval(h));
    await h.page.keyboard.press('Escape');await approval(h).waitFor({state:'hidden'});
    const discard=response(h,'discard');
    await h.page.keyboard.press('Escape');await importer(h).waitFor({state:'hidden'});
    assert.equal((await (await discard).json()).discarded,true);
    assert.equal(restoredCount,0);assert.equal((await list(h)).projects.length,1);
    await expectStatus(h,'restore',{token:info.token,name:projectName,head:alt,branch:optional,confirmed:true},410);
  }],
  ['Z04 仅接受本机文件与已确认的分支提交，拒绝不完整包和无效选择',async h=>{
    await expectStatus(h,'inspect',{path:'sample.bundle'},415);
    assert.equal((await upload(h,Buffer.from('invalid'))).status,415);
    assert((await upload(h,bytes.subarray(0,bytes.length-11))).status>=400);
    const info=await upload(h,bytes);assert.equal(info.status,200,info.error);
    const body={token:info.token,name:projectName,head:alt,branch:optional,confirmed:true};
    await expectStatus(h,'restore',{...body,confirmed:false},400);
    await expectStatus(h,'restore',{...body,head:main},409);
    await expectStatus(h,'restore',{...body,path:'.'},400);
    await expectStatus(h,'restore',{...body,name:h.project.name},409);
    assert((await expectStatus(h,'discard',{token:info.token},200)).discarded);
    assert.equal((await list(h)).projects.length,1);
    assert.equal(fileHash(h.source),sourceTree);assert.deepEqual(refs(h.project.id),sourceRefs);
  }],
  ['Z05 同步面板拖入备份，窄屏检查，复核后只新建一次并打开所选分支',async h=>{
    await h.click('sync',h.page.locator('.ed-git-head'));
    const sync=h.page.locator('dialog.ed-git-sync');
    await sync.locator('.ed-sync-metrics').waitFor();await h.click('bundle-import',sync);
    const inspected=response(h,'inspect');await drop(h,bytes);
    const info=await (await inspected).json();assert(!info.error,info.error);
    await ready(h);
    const host=importer(h);
    await host.locator('select').selectOption(optional);
    await host.locator('input.ed-input').fill(projectName);
    await h.page.setViewportSize({width:390,height:780});
    await host.waitFor();
    assert(await host.evaluate(el=>el.clientWidth>=el.scrollWidth&&el.querySelector('.ed-body').clientWidth>=el.querySelector('.ed-body').scrollWidth));
    await picture(h,'git-import-narrow');
    await h.page.setViewportSize({width:1504,height:940});
    await host.waitFor();
    assert.equal(await host.locator('select').inputValue(),optional);
    assert.equal(await host.locator('input.ed-input').inputValue(),projectName);
    await act(h,'bundle-review');await approval(h).waitFor();
    assert.equal(restoredCount,0);
    const posted=response(h,'restore');await h.click('accept',approval(h));
    const res=await posted;const data=await res.json();assert.equal(res.status(),201,data.error);
    assert.deepEqual(res.request().postDataJSON(),{name:projectName,token:info.token,head:alt,branch:optional,confirmed:true});
    assert.equal(restoredCount,1);
    created=data.project;
    assert.notEqual(created.id,h.project.id);assert.notEqual(created.directory,h.source);
    assert.equal(created.projectType,'external');assert.equal(created.kind,'jelly');assert.equal(created.previewId,null);
    assert.equal(data.files,78);assert.equal(data.branches,2);assert.equal(data.commits,3);
    await verifyReady(h,created.id,optional,alt);
    await expectStatus(h,'restore',{...res.request().postDataJSON(),name:'已使用的检查记录'},410);
    await h.click('log',h.page.locator('#tool-content'));await h.click('graph');
    const graph=h.page.locator('dialog.ed-graph');
    await graph.locator('[role=listitem]').nth(2).waitFor();
    for(const subject of ['添加第二版关卡','更新默认关卡','初始化 PlayCraft 工程'])
      assert((await graph.textContent()).includes(subject));
    await picture(h,'git-import-opened',graph);
    await h.click('close',graph);
  }],
  ['Z06 全量文件、提交编号、历史和原工作区逐项核对，不触发编译与脚本',async h=>{
    const state=await list(h);assert.equal(state.projects.length,2);assert.equal(state.jobs.length,0);
    assert.equal(fileHash(created.directory),altTree);assert.equal(created.sourceHash,altTree);
    assert.equal(fileHash(h.source),sourceTree);assert.deepEqual(refs(h.project.id),sourceRefs);
    assert.equal((await h.api('git/status')).head,main);
    assert.equal(h.read(file),'uncommitted change - keep');
    assert.equal(read(created,file),'optional branch');
    assert.match(read(created,source),/optional branch proof/);assert.match(read(created,marker),/^throw new Error/);
    assert(!fs.existsSync(path.join(created.directory,'.git')));
    assert.equal(fs.statSync(path.join(created.directory,source)).nlink,1);
    const restored=state.projects.find(p=>p.id===created.id);
    assert.deepEqual(restored.restoredFrom,{type:'git-bundle',branch:optional,head:alt});
    fs.writeFileSync(path.join(h.output,'git-bundle-web-proof.json'),JSON.stringify({
      bytes:bytes.length,hash:digest(bytes),branches:sourceRefs.length,commits:commits.length,
      defaultBranch:original,selectedBranch:optional,head:alt,tree:altTree,restoredTree:fileHash(created.directory),
      allBranchTipsMatch:true,allCommitIdsMatch:true,unchangedOriginal:true,builds:state.jobs.length
    },null,2));
  }],
  ['Z07 恢复后切换分支再独立提交，原工程仍保留未提交内容与原分支',async h=>{
    await h.click('branches',h.page.locator('.ed-git-head'));
    const changed=h.page.waitForResponse(r=>r.url().endsWith('/git/switch'));
    await h.page.locator('.ed-pop').getByText(original,{exact:true}).click();
    const next=await (await changed).json();assert.equal(next.head,main,next.error);
    assert.equal(fileHash(created.directory),mainTree);assert.equal(read(created,file),'default branch');
    const current=await api(h,created.id,'file?path='+encodeURIComponent(file));
    await api(h,created.id,'write',{path:file,etag:current.etag,content:'isolated recovery'});
    const revised=await api(h,created.id,'git/commit',{message:'修改恢复后的独立副本'});
    assert.notEqual(revised.head,main);assert.notDeepEqual(refs(created.id),sourceRefs);
    assert.equal(read(created,file),'isolated recovery');assert.equal(fileHash(h.source),sourceTree);
    assert.equal(h.read(file),'uncommitted change - keep');assert.deepEqual(refs(h.project.id),sourceRefs);
  }],
  ['Z08 从自动建库的新工程恢复默认分支，不更改入口工程和初始提交',async h=>{
    const fresh=(await h.call('/api/projects',{name:'空白工程',kind:'starter',build:false})).project;
    const baseline=await api(h,fresh.id,'git/status');
    assert(baseline.initialized&&baseline.head);
    const before=fileHash(fresh.directory);await openPage(h,fresh.id);
    await h.page.setViewportSize({width:390,height:780});
    await h.page.locator('#conversation [data-action=new-tab]').click();
    await h.page.locator('.pc-popup [data-value=git]').click();
    await menu(h);
    await choose(h,fileName,bytes);await ready(h);
    assert.equal(await importer(h).locator('select').inputValue(),original);
    await importer(h).locator('input.ed-input').fill('另一份默认分支副本');
    await act(h,'bundle-review');const result=response(h,'restore');
    await h.click('accept',approval(h));const data=await (await result).json();assert(data.project,data.error);
    assert.equal(restoredCount,2);
    await verifyReady(h,data.project.id,original,main);
    await h.page.setViewportSize({width:1504,height:940});
    assert.equal(fileHash(data.project.directory),mainTree);
    assert.equal(fileHash(fresh.directory),before);
    assert.equal((await api(h,fresh.id,'git/status')).head,baseline.head);
    assert.equal((await api(h,fresh.id,'git/log')).commits.length,1);
    assert.equal((await list(h)).projects.length,4);
  }],
  ['Z09 末次保存故障撤销新项目目录与 Git 数据，受保护配置在旧版本出现也拒绝整包',async h=>{
    const imported=await upload(h,bytes);assert.equal(imported.status,200,imported.error);
    const data=await list(h),home=process.env.PLAYCRAFT_HOME;
    const dirs=()=>['projects','workfiles'].map(name=>fs.readdirSync(path.join(home,name)).sort());
    const before=dirs();
    const mock={op:'bundle/restore',req:{method:'POST'},url:{search:''},project:h.project,
      body:async()=>({token:imported.token,branch:optional,head:alt,confirmed:true,name:'模拟保存失败'}),
      data,json:item=>item,queue:{save(){throw Error('fixture only');}}};
    await assert.rejects(()=>require('../server/importer.cjs').handle(mock),/恢复未完成/);
    assert.deepEqual(dirs(),before);assert.equal(data.projects.length,4);assert.equal(fileHash(h.source),sourceTree);
    await expectStatus(h,'discard',{token:imported.token},200);
    const config='builds.config.js';
    const write=async suffix=>{
      const current=await api(h,created.id,'file?path='+config);
      await api(h,created.id,'write',{path:config,etag:current.etag,content:h.read(config)+suffix});
      await api(h,created.id,'git/commit',{message:'模板兼容性测试'});
    };
    await write('\n// incompatible template\n');await write('');
    const file=await fetch(h.site+'/api/projects/'+created.id+'/workfiles/git/bundle');
    assert.equal(file.status,200);
    const refused=await upload(h,Buffer.from(await file.arrayBuffer()));
    assert.equal(refused.status,415,refused.error);assert.match(refused.error,/模板|构建配置/);
    assert.equal((await list(h)).projects.length,4);assert.equal(fileHash(h.source),sourceTree);
  }],
  ['Z10 全程只向本机上传，确认两次创建两个副本，没有页面异常或自动任务',async h=>{
    assert.deepEqual(stages,['inspect','discard','inspect','restore','inspect','restore']);
    assert.equal(restoredCount,2);assert.equal((await list(h)).jobs.length,0);
    assert.deepEqual(h.outside,[]);assert.deepEqual(h.pageErrors,[]);assert.deepEqual(h.consoleErrors,[]);
    assert.equal(fileHash(h.source),sourceTree);assert.deepEqual(refs(h.project.id),sourceRefs);
  }]
];
runSuite('bundle',tests,{gitUnavailableOnCreate:true}).catch(error=>{console.error(error);process.exitCode=1;});
