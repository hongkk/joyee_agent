'use strict';
// Real studio, browser, local Git and Cocos. Only the model transport is a fixture.
// Set PLAYCRAFT_HOME before loading any module that resolves a project or cache path.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const output=path.resolve(__dirname,'..','.local','p0git-ui');
fs.mkdirSync(output,{recursive:true});
const run=fs.mkdtempSync(path.join(output,'run-'));
process.env.PLAYCRAFT_HOME=path.join(run,'home');
const {createStudio}=require('../server/index.cjs');
const {openBrowser}=require('./browser.cjs');
const {controlledTransport}=require('./test-chat-fixture.cjs');
const {dirOf,snapshot,environment}=require('../server/project.cjs');
const file='assets/scripts/game/GameRoot.ts';
const config='build-configs/web-mobile.json';
const manual='assets/scripts/game/ManualNotes.txt';
const timeout=30000,buildTimeout=480000;
const hash=/^[a-f\d]{40}$/;

async function waitFor(check,label,ms=timeout){
  const stop=Date.now()+ms;
  while(Date.now()<stop){
    const result=await check();
    if(result)return result;
    await delay(120);
  }
  throw Error('超时 · '+label);
}

async function main(){
  const runtime=controlledTransport();
  const app=createStudio({demo:false,agentOptions:{runtime}});
  const report={run:path.basename(run),model:'controlledTransport',environment:environment(),screenshots:[],checks:[],errors:[],external:[]};
  const save=()=>{
    const json=JSON.stringify(report,null,2);
    fs.writeFileSync(path.join(run,'report.json'),json);
    fs.writeFileSync(path.join(output,'report.json'),json);
  };
  let browser,page,site,project,base,initial,first,second,undo,broken,priorPreview;
  const check=(name,fn)=>report.checks.push({name,fn,status:'not-run'});
  const shot=async name=>{
    await page.screenshot({path:path.join(run,name+'.png'),animations:'disabled'});
    report.screenshots.push(name+'.png');
  };
  const call=async(url,body)=>{
    const response=await fetch(site+url,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const result=await response.json();
    assert(response.ok,url+' · '+(result.error||response.status));
    return result;
  };
  const work=(op,body)=>call(base+'workfiles/'+op,body);
  const git=(op,body)=>work('git/'+op,body);
  const db=()=>call(base+'agent/state');
  const state=()=>call('/api/state');
  const latest=async()=>{
    const data=await db(),session=data.sessions.find(s=>s.id===data.currentId);
    return {...session.turns.at(-1),sessionId:session.id};
  };
  const read=p=>fs.readFileSync(path.join(dirOf(project.id),p),'utf8');
  const write=async(p,content)=>{
    const entry=(await work('tree')).files.find(e=>e.path===p);
    return work('write',{path:p,content,etag:entry?.etag??null});
  };
  const locator=selector=>page.locator(selector);
  const click=key=>locator('[data-ed="'+key+'"]:visible').first().click();
  const card=(turn,kind='turn')=>locator('[data-turn="'+turn.id+'"] .chat-git[data-kind="'+kind+'"]');
  const version=id=>locator('.ed-version[data-commit="'+id+'"]');
  const goVersion=async id=>{
    if(await locator('.ed-version [data-ed=back]:visible').count())await click('back');
    if(await locator('[data-ed=log]').getAttribute('aria-expanded')!=='true')await click('log');
    await locator('[data-ed=show-commit][data-path="'+id+'"]').click();
    await version(id).waitFor();
  };
  async function applyTurn(message,before,after){
    const n=runtime.rows.length;
    await locator('#chat-input').fill(message);
    await locator('#chat-send').click();
    const response=await waitFor(()=>runtime.rows[n],'等待隔离模型输入');
    response.finish({answer:'已提交本轮测试补丁。',changes:[{path:file,before,after}],build:true});
    const turn=await waitFor(async()=>{
      const turn=await latest();
      if(runtime.rows.length>n+1)throw Error('意外触发自动修复 · '+(await state()).jobs[0]?.error);
      return turn.message===message&&['completed','failed','cancelled'].includes(turn.status)&&turn;
    },'真实 Cocos 编译',buildTimeout);
    assert.equal(turn.status,'completed',turn.error);
    assert.ok(read(file).includes(after));
    return turn;
  }
  async function edit(message,before,after){
    const turn=await applyTurn(message,before,after);
    assert.equal(turn.git?.status,'committed',JSON.stringify(turn.git));
    assert.match(turn.git.id,hash);
    assert.equal((await git('status')).head,turn.git.id);
    assert.equal((await state()).jobs.find(j=>j.id===turn.jobId)?.gitCommit,turn.git.id);
    await card(turn).getByText(turn.git.id.slice(0,8)).waitFor();
    return turn;
  }
  async function confirmRollback(target){
    const before=await git('status');
    await click('rollback');
    await locator('.ed-rollback [data-ed=accept]:enabled').waitFor();
    await locator('.ed-rollback-diff .ed-patch').waitFor();
    const response=page.waitForResponse(r=>r.url().endsWith('/git/rollback'));
    await click('accept');
    const res=await response,request=res.request().postDataJSON(),result=await res.json();
    assert.deepEqual(request,{commit:target,expectedHead:before.head,expectedBranch:before.branch});
    assert(res.ok(),JSON.stringify(result.error));
    assert(result.undoId);
    assert.equal(result.git.status,'committed');
    assert.notEqual(result.head,target);
    assert.equal(result.head,result.git.id);
    const {commits}=await git('log?commit='+result.head);
    assert.equal(commits[0].playcraft.target,target);
    assert.deepEqual(commits[0].parents,[before.head]);
    await version(result.head).waitFor();
    return result;
  }
  async function finishBuild(id){
    return waitFor(async()=>{
      const job=(await call('/api/state?brief')).jobs.find(j=>j.id===id);
      return job&&!['queued','running'].includes(job.status)&&job;
    },'回滚构建 '+id,buildTimeout);
  }
  async function assertStarterPreview(jobId,title,shotName){
    await click('view-preview');
    const visible=locator('iframe[data-job-id="'+jobId+'"][data-ready=true]').first();
    await visible.waitFor();
    const frame=await (await visible.elementHandle()).contentFrame();
    assert(frame,'未找到实际试玩窗口');
    // The SDK's initialization handshake can precede the starter menu.
    // Read the title from the live Cocos scene, then allow a frame to paint.
    const scene=await frame.waitForFunction(()=>{
      const cc=window.cc,scene=cc?.director?.getScene?.();
      const root=scene?.getChildByName('Canvas')?.getChildByName('UIRoot');
      const title=root?.getChildByName('Title')?.getComponent(cc.Label)?.string;
      if(title&&root.getChildByName('Btn-Success')?.activeInHierarchy)
        return {scene:scene.name,title};
    },null,{timeout});
    const shown=await scene.jsonValue();
    assert.equal(shown.title,title);
    (report.previews??=[]).push({jobId,...shown});
    await frame.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await shot(shotName);
    await locator('[data-show=git]').click();
    await locator('.ed-git-side').waitFor();
  }

  check('G01 · 新建独立工程即有 Git 初始版本',async()=>{
    project=(await call('/api/projects',{name:'版本历史浏览器回归',kind:'starter',build:false})).project;
    base='/api/projects/'+project.id+'/';
    report.projectId=project.id;
    assert.equal(path.dirname(dirOf(project.id)),path.join(process.env.PLAYCRAFT_HOME,'projects'));
    initial=await git('status');
    assert.equal(initial.initialized,true);
    assert.match(initial.head,hash);
    assert.equal((await git('log')).commits[0].playcraft?.kind,'init');
    report.initial={head:initial.head,sourceHash:snapshot(dirOf(project.id))};
    await page.goto(site+'/agent?workspace='+project.id+'&view=git',{waitUntil:'domcontentloaded'});
    await locator('.chat-model').filter({hasText:'浏览器隔离测试'}).waitFor();
    await click('open-history');
    await version(initial.head).getByText('工程初始化').waitFor();
    assert(await locator('[data-ed=rollback]').isDisabled());
  });
  check('G02 · 两轮真实写入和编译，刷新仍能定位 SHA 与构建',async()=>{
    first=await edit('把标题改为晴空航线','ThemeConfig.TITLE',"'晴空航线'");
    second=await edit('只改成云中航线',"'晴空航线'","'云中航线'");
    assert.notEqual(first.git.id,second.git.id);
    report.turns=[first,second].map(t=>({sessionId:t.sessionId,id:t.id,commit:t.git.id,jobId:t.jobId}));
    await page.reload({waitUntil:'domcontentloaded'});
    await card(first).locator('button').click();
    await version(first.git.id).getByText('AI 自动提交').waitFor();
    await version(first.git.id).locator('[data-ed=view-build]').filter({hasText:first.jobId}).waitFor();
    await locator('.ed-patch').filter({hasText:'晴空航线'}).waitFor();
    await shot('chat-history');
    await click('view-build');
    await locator('.wk-job[data-id="'+first.jobId+'"] .wk-job-files').waitFor();
  });
  check('G03 · 从另一会话的最大化版本面板跳回对应回合',async()=>{
    await card(first).locator('button').click();
    await version(first.git.id).waitFor();
    await locator('.chat-project.current [data-action=new]').click();
    await locator('.chat-welcome').waitFor();
    await locator('[data-pc=maximize]').click();
    await click('view-turn');
    await locator('.chat-turn.is-focused[data-turn="'+first.id+'"]').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('sessionId'),first.sessionId);
    await shot('focused-turn');
  });
  check('G04 · 撤销卡片保留原提交和撤销提交，可查看复用构建',async()=>{
    await locator('[data-turn="'+second.id+'"] [data-action=undo]').click();
    await locator('.pc-shell-form .strong').click();
    await card(second,'undo').locator('button').waitFor();
    undo=await latest();
    assert.equal(undo.undoGit?.status,'committed');
    assert.notEqual(undo.git.id,undo.undoGit.id);
    assert.equal(undo.restoreJobId,first.jobId);
    assert(read(file).includes("'晴空航线'"));
    await card(second,'undo').locator('button').click();
    await version(undo.undoGit.id).getByText('对话撤销').waitFor();
    await version(undo.undoGit.id).locator('[data-ed=view-build]').filter({hasText:first.jobId}).waitFor();
    await shot('undo');
    await click('view-target');
    await version(second.git.id).waitFor();
  });
  check('G05 · 回滚预览展示所有跨版本差异，取消不改文件',async()=>{
    await goVersion(initial.head);
    await click('rollback');
    const diff=locator('.ed-rollback-diff .ed-patch');
    await diff.filter({hasText:'晴空航线'}).waitFor();
    const text=await diff.innerText();
    assert(text.includes('ThemeConfig.TITLE')&&!text.includes('云中航线'));
    await shot('rollback-preview');
    await page.keyboard.press('Escape');
    assert.equal((await git('status')).head,undo.undoGit.id);
    assert(read(file).includes("'晴空航线'"));
  });
  check('G06 · 确认时出现手改，服务端拒绝，暂存和未暂存状态均禁用回滚',async()=>{
    await click('rollback');
    await locator('.ed-rollback [data-ed=accept]:enabled').waitFor();
    await write(manual,'手动修改，保留这行文字\n');
    const response=page.waitForResponse(r=>r.url().endsWith('/git/rollback'));
    await click('accept');
    assert.equal((await response).status(),409);
    await locator('.ed-rollback .ed-problem:visible').waitFor();
    assert(await locator('.ed-rollback [data-ed=accept]').isDisabled());
    await page.keyboard.press('Escape');
    await locator('.ed-version [data-ed=rollback]:disabled').waitFor();
    assert.equal(read(manual),'手动修改，保留这行文字\n');
    assert.equal((await git('status')).head,undo.undoGit.id);
    assert(await locator('[data-ed=restore]').isDisabled());
    await shot('dirty-blocked');
    await git('stage',{paths:[manual]});
    await click('refresh');
    await locator('[data-group=staged] [data-ed=select][data-path="'+manual+'"]').waitFor({state:'attached'});
    assert(await locator('[data-ed=rollback]').isDisabled());
    await git('commit',{message:'保留手动修改',stagedOnly:true});
  });
  check('G07 · 切换分支后拒绝过期确认',async()=>{
    await click('refresh');
    await locator('.ed-version [data-ed=rollback]:enabled').waitFor();
    await click('rollback');
    await locator('.ed-rollback [data-ed=accept]:enabled').waitFor();
    const branch=await git('branch',{name:'concurrent'});
    const response=page.waitForResponse(r=>r.url().endsWith('/git/rollback'));
    await click('accept');
    assert.equal((await response).status(),409);
    await locator('.ed-rollback .ed-problem').filter({hasText:'分支'}).waitFor();
    assert(await locator('.ed-rollback [data-ed=accept]').isDisabled());
    await page.keyboard.press('Escape');
    assert.equal((await git('status')).head,branch.head);
    await git('switch',{name:initial.branch});
  });
  check('G08 · 跨多步恢复初始提交，构建成功后打开本次试玩',async()=>{
    await click('refresh');
    await locator('[data-ed=branches]').filter({hasText:initial.branch}).waitFor();
    await goVersion(initial.head);
    const result=await confirmRollback(initial.head);
    assert.equal(result.reused,false);
    assert.equal(snapshot(dirOf(project.id)),report.initial.sourceHash);
    const panel=version(result.head);
    await panel.locator('[data-ed=view-build]').filter({hasText:result.job.id}).waitFor();
    await shot('rollback-building');
    const job=await finishBuild(result.job.id);
    assert.equal(job.status,'success',job.error);
    assert.equal(job.gitCommit,result.head);
    assert.equal(job.sourceHash,report.initial.sourceHash);
    assert.equal((await state()).projects.find(p=>p.id===project.id).previewId,job.id);
    report.rolledBack={to:initial.head,commit:result.head,jobId:job.id,undoId:result.undoId};
    await panel.locator('[data-state=success] [data-ed=view-preview]').waitFor();
    await shot('rollback-success');
    await assertStarterPreview(job.id,'默认主题','rollback-preview-ready');
  });
  check('G09 · 回滚复用已有构建，刷新后保留新旧关联',async()=>{
    await goVersion(first.git.id);
    const result=await confirmRollback(first.git.id);
    assert.equal(result.reused,true);
    assert.equal(result.job.id,first.jobId);
    priorPreview=result.job.id;
    assert.equal((await state()).jobs.find(j=>j.id===first.jobId).gitCommit,first.git.id);
    await version(result.head).locator('[data-ed=view-build]').filter({hasText:first.jobId}).waitFor();
    await page.reload({waitUntil:'domcontentloaded'});
    await locator('.ed-git-side').waitFor();
    await goVersion(result.head);
    await version(result.head).locator('[data-ed=view-build]').filter({hasText:first.jobId}).waitFor();
    await assertStarterPreview(first.jobId,'晴空航线','reused-preview-ready');
  });
  check('G10 · 失败构建显示真实错误并保留可用预览',async()=>{
    const valid=read(config);
    await write(config,'{invalid build config');
    broken=(await git('commit',{message:'隔离测试 · 无效的编译配置'})).head;
    await write(config,valid);
    await git('commit',{message:'恢复有效的编译配置'});
    await click('refresh');
    await locator('[data-ed=show-commit][data-path="'+broken+'"]').waitFor({state:'attached'});
    await goVersion(broken);
    const result=await confirmRollback(broken);
    const job=await finishBuild(result.job.id);
    assert.equal(job.status,'failed');
    assert.equal((await state()).projects.find(p=>p.id===project.id).previewId,priorPreview);
    const failure=version(result.head).locator('[data-state=failed]');
    await failure.getByText(/当前预览未切换/).waitFor();
    assert((await failure.innerText()).includes(job.id));
    assert.equal(await failure.locator('[data-ed=view-preview]').count(),0);
    report.failedBuild={id:job.id,commit:result.head,preserved:priorPreview};
    await shot('rollback-failed');
  });
  check('G11 · 390 像素窄屏浏览历史、回滚和跳回对话',async()=>{
    await page.setViewportSize({width:390,height:760});
    await card(second).locator('button').click();
    await version(second.git.id).waitFor();
    await locator('[data-ed=rollback]:enabled').waitFor();
    assert(await locator('.ed-version').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await locator('#notifications .pc-toast').first().waitFor({state:'hidden'});
    await shot('narrow-commit');
    const result=await confirmRollback(second.git.id);
    assert.equal(result.job.id,second.jobId);
    await click('view-target');
    await click('view-turn');
    await locator('.chat-turn.is-focused[data-turn="'+second.id+'"]').waitFor();
    assert(await card(second).evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await shot('narrow-turn');
  });
  check('G12 · 组件夹具覆盖七种回执、撤销、长分支与 HTML 转义',async()=>{
    const info=await page.evaluate(async()=>{
      const {timeline}=await import('/portal/chat/messages.js');
      const host=document.createElement('div');
      const controller=timeline(host,{icon:()=>'',jobs:[],project:{id:'fixture'}},{read:()=>''});
      const statuses=['committed','initialized','unchanged','skipped','unavailable','conflict','failed'];
      const turns=statuses.map((status,i)=>({
        id:String(i),status:'completed',mode:'auto',message:'组件夹具',changes:[],activity:[],
        git:{status,id:i<2?'1'.repeat(40):'',branch:'示例'.repeat(96),message:'<img src=x onerror=alert(1)>'},
        undoGit:{status:'conflict',message:'请检查工作区'}
      }));
      controller.render({id:'sample',turns});
      return {cards:host.querySelectorAll('.chat-git').length,
        receipts:Array.from(host.querySelectorAll('.chat-git[data-kind=turn]'),node=>node.textContent),
        images:host.querySelectorAll('img').length,links:host.querySelectorAll('.chat-git [data-value]:not([data-value=""])').length};
    });
    assert.equal(info.cards,14);assert.equal(info.links,2);assert.equal(info.images,0);
    assert(info.receipts.slice(3).every(s=>s.includes('<img src=x')));
    assert(info.receipts[6].includes('自动提交失败'));
  });
  check('G13 · 其他文件暂存时仅提交 AI 改动，构建标为同轮关联',async()=>{
    await page.setViewportSize({width:1780,height:960});
    await write(manual,'保留独立暂存内容\n');
    await git('stage',{paths:[manual]});
    const turn=await applyTurn('把标题换成群岛航线',"'云中航线'","'群岛航线'");
    assert.equal(turn.git?.status,'committed',JSON.stringify(turn.git));
    assert.deepEqual(turn.git.paths,[file]);
    const status=await git('status');
    assert.equal(status.head,turn.git.id);
    assert.deepEqual(status.staged.map(c=>c.path),[manual]);
    const job=(await state()).jobs.find(j=>j.id===turn.jobId);
    assert.equal(job.gitTurnCommit,turn.git.id);
    assert.equal(job.gitCommit,undefined);
    await card(turn).locator('button').click();
    await version(turn.git.id).getByText(/这是同轮构建/).waitFor();
    await shot('partial-commit');
  });
  check('G14 · 同文件暂存阻止自动提交，保留手改及暂存区并显示原因',async()=>{
    const before=(await git('status')).head;
    const staged=read(file)+'\n// 手工备注，请保留\n';
    await write(file,staged);
    await git('stage',{paths:[file]});
    const turn=await applyTurn('将标题换成海边跑道',"'群岛航线'","'海边跑道'");
    assert.equal(turn.git?.status,'conflict',JSON.stringify(turn.git));
    assert(!turn.git.id);
    assert.equal((await git('status')).head,before);
    assert.equal((await git('file?path='+file+'&ref=index')).content,staged);
    assert(read(file).includes('手工备注'));
    await card(turn).locator('[role=status]').filter({hasText:turn.git.message}).waitFor();
    await card(turn).locator('button').click();
    await locator('[data-group=staged] [data-ed=select][data-path="'+file+'"]').waitFor();
    await locator('[data-group=changes] [data-ed=select][data-path="'+file+'"]').waitFor();
    await shot('same-file-conflict');
  });
  check('G15 · 没有浏览器脚本错误、外部请求或额外模型调用',async()=>{
    assert.equal(runtime.rows.length,4);
    assert.deepEqual(report.errors,[]);
    assert.deepEqual(report.external,[]);
  });

  try{
    app.listen(0,'127.0.0.1');
    await once(app,'listening');
    site='http://127.0.0.1:'+app.address().port;
    report.port=app.address().port;
    browser=await openBrowser();
    page=await browser.newPage({viewport:{width:1780,height:960},locale:'zh-CN',reducedMotion:'reduce'});
    page.setDefaultTimeout(timeout);
    page.on('pageerror',e=>report.errors.push(e.message));
    page.on('console',msg=>{
      if(msg.type()==='error'&&!/server responded with a status of 409/.test(msg.text()))report.errors.push(msg.text());
    });
    await page.route('**/*',route=>{
      const url=route.request().url();
      if(url.startsWith(site+'/'))return route.continue();
      report.external.push(url.split('?')[0]);
      return route.abort();
    });
    for(const task of report.checks){
      const start=Date.now();
      try{
        await task.fn();
        task.status='pass';
        console.log('PASS',task.name);
      }catch(error){
        task.status='failed';task.error=error.message;
        await shot('stopped').catch(()=>{});
        throw error;
      }finally{task.ms=Date.now()-start;save();}
    }
  }finally{
    console.log(report.checks.filter(c=>c.status==='pass').length+'/'+report.checks.length,run);
    save();
    await browser?.close();
    app.stop();app.closeAllConnections();
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
