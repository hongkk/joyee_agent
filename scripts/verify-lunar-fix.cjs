'use strict';
if(!process.argv.includes('--account'))throw Error('本脚本使用 Codex 登录账号额度，请确认后带 --account 运行。');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {openBrowser}=require('./browser.cjs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const base='http://127.0.0.1:'+Number(process.env.TEST_PORT||4527);
const read=async s=>fetch(base+s).then(r=>r.json());
(async()=>{
  const db=await read('/api/state');assert(path.resolve(db.home).startsWith(path.resolve(__dirname,'../.local')+path.sep));
  const p=db.projects.find(p=>p.name==='月港点灯 · 原创验收');
  assert(p?.previewId,'当前没有可复测的原创构建');
  const folder=path.resolve(__dirname,'../.local/live-e2e/lunar');
  const file=path.join(p.directory,'assets/scripts/game/MoonHarbor.ts');
  const current=fs.readFileSync(file,'utf8');
  const agent=async()=>{const a=await read('/api/projects/'+p.id+'/agent/state');return a.sessions.find(s=>s.id===a.currentId)};
  const browser=await openBrowser();
  const page=await browser.newPage({viewport:{width:1856,height:1080}});
  const shot=name=>page.screenshot({path:path.join(folder,name+'.png')});
  const send=async message=>{
    const count=(await agent()).turns.length;
    await page.locator('#chat-input').fill(message);await page.locator('#chat-send').click();
    console.log('sent',message.slice(0,52));
    for(let i=0;i<20;i++){if((await agent()).turns.length>count)return;await sleep(600)}
    throw Error('发送失败');
  };
  try{
    page.setDefaultTimeout(15000);
    await page.goto(base+'/agent?workspace='+p.id+'&view=dist');
    await page.locator('#chat-input').waitFor();
    const label=page.locator('[aria-label="Agent 权限"]').first();
    if(!(await label.innerText()).includes('需要时确认')){
      await label.click();await page.getByText('需要时确认',{exact:true}).last().click();
    }
    const prompt='请只修改 MoonHarbor.ts 里的进度埋点。实测胜负、重试和下载都正常，但没有收到 25%/50%/75% 的进度事件。已安装 SDK 的正确接口是 sdk.recordPlaycraftChallengeProgress(Math.floor(this.count * 100 / 6))，每点对一座后调用一次，删除先前猜测的 report 和 emit 回退。保留玩法和所有界面，编译，不需要自动录制。';
    if((await agent()).turns.length===1)await send(prompt);
    let approved=false,answered='';
    for(let i=0;i<750;i++){
      const t=(await agent()).turns.at(-1);
      if(t.status==='approval'&&t.approval?.questions?.length){
        if(answered===t.approval.id){await sleep(300);continue}
        assert.match(t.approval.detail,/确认.*编译/);
        assert.equal(fs.readFileSync(file,'utf8'),current);
        const q=page.locator('[data-question] textarea,[data-question] input:not([type=radio])').first();
        await q.fill('确认这个方案，请立即返回精确补丁。由网页在下一步展示差异并完成写入授权，不要再次向我提问。');
        await shot('confirm-question');
        await page.locator('[data-action=approve]').click();answered=t.approval.id;continue;
      }
      if(t.status==='approval'&&!approved){
        assert.equal(t.mode,'edit');assert.equal(t.proposedChanges.length,1);
        assert.equal(t.proposedChanges[0].path,'assets/scripts/game/MoonHarbor.ts');
        const patch=t.proposedChanges[0].diff;
        const plus=patch.split('\n').filter(s=>/^\+[^+]/.test(s)).join('\n');
        assert(plus.includes('recordPlaycraftChallengeProgress')&&!/(?:import|fetch|require|eval|open\()/.test(plus)&&plus.length<420,'只核准预定进度修正');
        assert.equal(fs.readFileSync(file,'utf8'),current);
        await page.locator('[data-action=approve]').waitFor();await shot('approval');
        await page.locator('[data-action=approve]').click();console.log('approved',plus);approved=true;
      }
      if(['completed','failed','cancelled'].includes(t.status)){
        await sleep(900);
        await shot('fixed');
        console.log('finish',t.status,t.jobId,t.error,t.answer?.slice(0,95));
        fs.writeFileSync(path.join(folder,'fix.json'),JSON.stringify(t,null,2));
        assert(t.status==='completed'&&t.changes.length===1&&t.jobId);
        assert(fs.readFileSync(file,'utf8').includes('recordPlaycraftChallengeProgress'));
        return;
      }
      await sleep(900);
    }
    throw new Error('等待修复超时');
  }catch(e){await shot('fix-failure');throw e}finally{await browser.close()}
})().catch(e=>{console.log(e.stack.slice(0,460));process.exitCode=1});
