'use strict';
if(!process.argv.includes('--account'))throw Error('本脚本使用 Codex 登录账号额度，请确认后带 --account 运行。');
// Real-account acceptance. Only works against an explicitly selected disposable studio home.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {openBrowser}=require('./browser.cjs');
const {verifyJelly}=require('./qa-jelly.cjs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const origin='http://127.0.0.1:'+Number(process.env.TEST_PORT||4527);
const dest=path.resolve(__dirname,'../.local/live-e2e');
const prompts=[
 '读取当前项目，告诉我通关目标和步数上限，并指出定义它们的文件，先不要修改',
 '把目标改为 35 颗，步数改为 15，保留现有玩法和埋点，编译并试玩',
 '只把刚才的步数改成 18',
];
const read=async endpoint=>{
  const res=await fetch(origin+endpoint,{signal:AbortSignal.timeout(15000)});
  assert(res.ok,'无法读取验收 API · '+res.status);
  return res.json();
};
async function waitFor(fn,msg,budget=600000){
  const due=Date.now()+budget;
  while(Date.now()<due){const value=await fn();if(value)return value;await sleep(900)}
  throw Error('等待超时 · '+msg);
}
const main=async()=>{
  const initial=await read('/api/state');
  const allowed=path.resolve(__dirname,'../.local')+path.sep;
  assert(path.resolve(initial.home).startsWith(allowed),'只允许验收 .local 工作副本。');
  const id=process.env.TEST_PROJECT||initial.projects.find(p=>p.kind==='jelly')?.id;
  const current=()=>read('/api/state').then(s=>s.projects.find(p=>p.id===id));
  const prefix='/api/projects/'+id;
  const agent=()=>read(prefix+'/agent/state');
  const source=()=>read(prefix+'/files?path=assets%2Fscripts%2Fgame%2FJellyBoard.ts').then(r=>r.text);
  const info=()=>source().then(s=>[+s.match(/\bGOAL\s*=\s*(\d+)/)[1],+s.match(/\bTURNS\s*=\s*(\d+)/)[1]]);
  const session=async()=>{let a=await agent();return a.sessions.find(s=>s.id===a.currentId)};
  assert(id&&(await current()).kind==='jelly');
  const project=await current();
  const directory=path.join(dest,id);
  fs.mkdirSync(directory,{recursive:true});
  const report=path.join(directory,'result.json');
  const results=fs.existsSync(report)?JSON.parse(fs.readFileSync(report,'utf8')):{id,source:project.sourceHash,questions:[],errors:[]};
  const flush=()=>fs.writeFileSync(report,JSON.stringify(results,null,2));
  const browser=await openBrowser();
  const page=await browser.newPage({viewport:{width:1760,height:1000},deviceScaleFactor:1});
  page.setDefaultTimeout(20000);
  const shot=async name=>page.screenshot({path:path.join(directory,name+'.png')});
  page.on('pageerror',err=>{console.log('UI error',err.message.slice(0,180));results.errors.push(err.message.slice(0,160))});
  try{
    await page.goto(origin+'/agent?workspace='+id+'&view=dist');
    await page.locator('#chat-input').waitFor();
    await waitFor(async()=>!(await read('/api/state')).jobs.some(j=>j.projectId===id&&['queued','running'].includes(j.status)),'初始构建');
    if(!process.env.ASK_ONLY)await page.locator('iframe[data-ready="true"]').first().waitFor({timeout:45000});
    await page.waitForTimeout(900);
    await shot('start');
    const composed=page.locator('#chat-input');
    const line=process.env.ASK_ONLY?1:3;
    for(let i=0;i<line;i++){
      const question=prompts[i];
      const before=await current(),values=await info();
      let s=await session(),t=s?.turns[i];
      if(t&&t.message!==question)throw new Error('测试工程已有其它会话，请创建独立副本。');
      const count=s?.turns.length||0;
      if(!t){
        console.log('send',i+1,values,before.previewId);
        await composed.fill(question);
        await page.locator('#chat-send').click({timeout:45000});
        await waitFor(async()=>((await session())?.turns.length||0)>count,'网页发送消息',30000);
        await page.waitForTimeout(550);await shot('running-'+i);
        if(i===0){
          await page.reload();await composed.waitFor();
          await waitFor(async()=>page.locator('#conversation').innerText().then(t=>t.includes('读取当前项目')),'刷新恢复',15000);
          results.reload=true;
        }
      }
      let prior='';
      t=await waitFor(async()=>{
        s=await session();const turn=s?.turns[i];
        if(!turn)return false;
        const progress=[turn.status,turn.activity.at(-1)?.title,turn.activity.at(-1)?.detail?.slice(0,62)].join(' ');
        if(prior!==progress){console.log(progress);prior=progress}
        if(turn.status==='approval')throw Error('本自动模式用例要求人工确认，请检查模型提问。');
        return ['completed','failed','cancelled'].includes(turn.status)&&turn;
      },'真实 CLI 回合',950000);
      await page.waitForTimeout(1100);await shot('turn-'+i);
      console.log('reply',t.status,t.answer.slice(0,195),t.error,t.warning);
      if(t.status!=='completed')throw Error(t.error||'回合异常');
      assert(t.threadId&&t.codexTurnId);
      assert(s.turns.filter(turn=>turn.requestId===t.requestId).length===1);
      const after=await current(),now=await info();
      results.questions[i]={id:t.id,session:s.id,threadId:t.threadId,codexTurnId:t.codexTurnId,toolCalls:t.activity.filter(a=>a.type==='tool'),
        question,answer:t.answer,model:t.model,status:t.status,beforeHash:t.beforeHash,afterHash:t.afterHash,job:t.jobId,checkpoint:t.checkpointId,changes:t.changes,playtest:t.playtest,warning:t.warning};
      flush();
      if(i===0){
        assert(t.answer.includes(String(process.env.EXPECT_GOAL||values[0]))&&t.answer.includes(String(process.env.EXPECT_TURNS||values[1]))&&/JellyBoard\.ts/.test(t.answer));
        assert.equal(t.beforeHash,t.afterHash);
        assert.equal(t.changes.length,0);
        if(!count)assert.equal(before.sourceHash,after.sourceHash);
        if(!process.env.ASK_ONLY)await shot('readonly');
      }else{
        const turns=i===1?15:18;
        assert(t.checkpointId&&t.jobId);
        assert(t.changes.some(c=>c.path==='assets/scripts/game/JellyBoard.ts'));
        assert.notEqual(t.afterHash,t.beforeHash);
        if(count>i)continue;
        assert.deepEqual(now,[35,turns]);assert.equal(after.previewId,t.jobId);
        const frame=page.locator('iframe[data-job-id="'+t.jobId+'"][data-ready="true"]').first();
        await frame.waitFor({timeout:60000});
        const proof=await verifyJelly(page,{frame,goal:35,turns,dir:directory,prefix:'35-'+turns,mode:'start'});
        results.questions[i].visible={goal:proof.goal,remaining:proof.remaining};
        await shot('played-'+turns);flush();
      }
    }
    if(line===3){
      const target=(await session()).turns[2];
      if(!target.undone){
        await page.locator('[data-action=undo]').last().click();
        await page.locator('.pc-dialog .strong').last().click();
        await waitFor(async()=>!!(await session()).turns[2].undone,'撤销',50000);
      }
      const after=await current();assert.deepEqual(await info(),[35,15]);
      assert.equal(after.sourceHash,target.beforeHash);
      const frame=page.locator('iframe[data-job-id="'+after.previewId+'"][data-ready="true"]').first();
      await frame.waitFor({timeout:60000});
      const proof=await verifyJelly(page,{frame,goal:35,turns:15,dir:directory,prefix:'restored',mode:'start'});
      results.restored={sourceHash:after.sourceHash,preview:after.previewId,remaining:proof.remaining};
      await shot('restored');flush();
    }
    console.log('verified',results.questions.length,'turns',results.restored||'read-only');
    results.passed=true;delete results.failure;
  }catch(e){
    await shot('failure').catch(()=>{});results.failure=e.message.slice(0,500);throw e;
  }finally{flush();await browser.close()}
};
if(require.main===module)main().catch(e=>{console.error(e.stack.slice(0,620));process.exitCode=1});
