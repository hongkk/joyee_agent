'use strict';
if(!process.argv.includes('--account'))throw Error('本脚本使用 Codex 登录账号额度，请确认后带 --account 运行。');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {openBrowser}=require('./browser.cjs');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const url='http://127.0.0.1:'+Number(process.env.TEST_PORT||4527);
const title='月港点灯 · 原创验收';
const prompt='请在这个空白 Cocos 工程从零做一款原创竖屏游戏《月港点灯》，直接写入代码并编译。画面是有星光、月牙、海面倒影、小船和两座精致灯塔的夜港。主色靛蓝，暖金灯光，海面青绿，动画自然，画出有层次的原创插画，避免表情符号和外部依赖。首页有“开始航行”，按钮在屏幕下方约 76% 高处。开始后左右两座塔依次发光，第一座是左塔。点亮的塔给小船导航，左右交替连续点对 6 次即胜利，点错塔立即失败。左右塔各有足够大的点击区，中心接近宽度的 25% 和 75%、高度的 58%。结算分别显示胜负、真正可用的“再试一次”和“下载”按钮，放在页面约 70% 和 82% 高的位置。重试回到游戏的第一步。保留 PlayCraft SDK，接上开局、进度、胜负、重试和下载打点。不要沿用默认示例玩法。';
const destination=path.resolve(__dirname,'../.local/live-e2e/lunar');
fs.mkdirSync(destination,{recursive:true});
const get=async op=>{const r=await fetch(url+op);assert(r.ok,'读取失败 '+r.status);return r.json()};
async function main(){
  const state=await get('/api/state');
  assert(path.resolve(state.home).startsWith(path.resolve(__dirname,'../.local')+path.sep),'必须在一次性测试工作区执行');
  const browser=await openBrowser(),page=await browser.newPage({viewport:{width:1770,height:1040}});
  const shot=name=>page.screenshot({path:path.join(destination,name+'.png')});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message.slice(0,200)));
  page.setDefaultTimeout(20000);
  try {
    let p=state.projects.find(p=>p.name===title);
    await page.goto(url+'/agent'+(p?'?workspace='+p.id:''));
    await page.locator('#chat-input').waitFor();
    if(!p){
      await page.locator('.chat-project-new').click();
      await page.locator('#project-name').fill(title);
      await shot('new-project');
      await page.locator('#project-form button[type=submit]').click();
      await page.locator('#project-form').waitFor({state:'detached'});
      p=(await get('/api/state')).projects.find(p=>p.name===title);
      assert(p?.kind==='starter'&&!p.previewId);
    }
    const scope='/api/projects/'+p.id+'/agent/state';
    const session=async()=>{const a=await get(scope);return a.sessions.find(s=>s.id===a.currentId)};
    const prior=await session();
    console.log('project',p.id,p.kind,prior?.turns.length||0);
    if(!prior?.turns.length){
      await page.locator('#chat-input').fill(prompt);
      await shot('request');
      await page.locator('#chat-send').click({timeout:45000});
      console.log('request submitted');
    }
    let stamp='',turn;
    for(let i=0;i<1000;i++){
      const db=await session();
      turn=db?.turns.at(-1);
      if(turn){
        const msg=[turn.status,turn.activity.at(-1)?.title,turn.activity.at(-1)?.detail?.slice(0,80)].join(' ');
        if(msg!==stamp){console.log(msg);stamp=msg}
        if(['failed','completed','approval','cancelled'].includes(turn.status))break;
        if(i===16)await shot('generating');
      }
      await sleep(1000);
    }
    assert(turn,'没有收到模型任务');
    fs.writeFileSync(path.join(destination,'result.json'),JSON.stringify({projectId:p.id,prompt,turn,errors},null,2));
    console.log(turn.answer.slice(0,290),turn.error,turn.jobId);
    assert.equal(turn.status,'completed');
    assert(turn.threadId&&turn.codexTurnId&&turn.jobId&&turn.changes?.some(c=>c.added>=25));
    const frame=page.locator('iframe[data-job-id="'+turn.jobId+'"][data-ready="true"]').first();
    await frame.waitFor({timeout:60000});
    await sleep(1600);await shot('ready');await frame.screenshot({path:path.join(destination,'game.png')});
    assert.equal(errors.length,0,errors.join('\n'));
  }catch(e){await shot('failed').catch(()=>{});throw e}finally{await browser.close()}
}
main().catch(e=>{console.log('error',e.stack?.slice(0,460));process.exitCode=1});
