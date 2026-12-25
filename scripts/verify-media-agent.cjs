'use strict';
if(!process.argv.includes('--account'))throw Error('本脚本使用 Codex 登录账号额度，请确认后带 --account 运行。');
// Real account test. No pre-filled answers. No project data from the user's workspace.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {setTimeout:sleep}=require('node:timers/promises');
const dir=path.resolve(__dirname,'../.local');
fs.mkdirSync(dir,{recursive:true});
const work=fs.mkdtempSync(path.join(dir,'agent-media-'));
process.env.PLAYCRAFT_HOME=path.join(work,'home');
const {createStudio}=require('../server/index.cjs');
const {openBrowser}=require('./browser.cjs');
const {sha,snapshot}=require('../server/project.cjs');
const prompt='请用本机 prepare_image 生成一张 128×128 的金色星形图标（preset=star，命名 goldstar），再用 prepare_audio 合成 0.4 秒的奖励音效（preset=coin，命名 reward）。仅提交这两份资源，不改代码和玩法。网页会负责审批与编译，你无需再次询问。';
async function run(){
  console.log('验收路径',path.basename(work));
  const app=createStudio({demo:false});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+app.address().port;
  const get=async (route,body)=>{
    const r=await fetch(base+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    const v=await r.json();if(!r.ok)throw Error(v.error||r.status);return v;
  };
  const browser=await openBrowser();
  const page=await browser.newPage({viewport:{width:1696,height:1010}});
  page.setDefaultTimeout(15000);
  const notes={passed:[],errors:[],prompt};
  const save=()=>fs.writeFileSync(path.join(work,'test.json'),JSON.stringify(notes,null,2));
  page.on('pageerror',e=>{notes.errors.push(e.message.slice(0,80))});
  const shot=label=>page.screenshot({path:path.join(work,label+'.png')});
  const pass=line=>{console.log(line);notes.passed.push(line);save()};
  async function until(f,timeout=360000) {
    const due=Date.now()+timeout;
    while(Date.now()<due){const x=await f();if(x)return x;await sleep(450)}
    throw Error('等待结果超时');
  }
  try{
    const {project:p}=await get('/api/projects',{name:'星星与奖励音效',kind:'jelly',build:false});
    const agent=()=>get('/api/projects/'+p.id+'/agent/state');
    const turns=async()=>{const s=await agent();return s.sessions.find(t=>t.id===s.currentId)?.turns||[]};
    const waitTurn=(i,test=()=>true)=>until(async()=>{
      const t=(await turns())[i];
      if(!t)return;
      if(test(t))return t;
      if(['failed','cancelled','completed'].includes(t.status))throw Error('意外回合状态 '+t.status+' '+(t.error||t.answer)?.slice(0,120));
    });
    const sync=async i=>{const t=await waitTurn(i,t=>t.status==='approval');
      assert.equal(t.mode,'edit');
      assert(!t.approval.questions,'本次无需自动回答任何额外问题');
      assert.equal(t.proposedChanges.length,2);
      assert.equal(snapshot(p.directory),p.sourceHash);
      const expected=[/^assets\/resources\/aigc\/images\/goldstar-[0-9a-f]{10}\.png$/, /^assets\/resources\/aigc\/audio\/reward-[0-9a-f]{10}\.wav$/];
      for(const pattern of expected)assert(t.proposedChanges.some(c=>pattern.test(c.path)),'检测到未授权的资源名，停止');
      await page.locator('[data-action=approve]').waitFor();
      return t;
    };
    const composer=page.locator('#chat-input'),send=page.locator('#chat-send');
    const submit=async message=>{await composer.fill(message);await page.locator('#chat-send[data-action=send]').click()};
    await page.goto(base+'/agent?workspace='+p.id+'&view=dist');
    await composer.waitFor();
    const cli=(await until(async()=>{const a=await agent();if(!a.cli.checking)return a.cli})); 
    notes.cli={version:cli.version,models:cli.models.length,authenticated:cli.authenticated};
    console.log(notes.cli);save();
    assert(cli.installed&&cli.authenticated!==false);
    const permissions=page.locator('[aria-label="Agent 权限"]').first();
    if(!(await permissions.innerText()).includes('需要时确认')){
      await permissions.click();
      await page.getByText('需要时确认',{exact:true}).last().click();
    }
    await submit(prompt);
    const first=await sync(0);
    await shot('approval');await page.locator('[data-action=reject]').click();
    const rejected=await waitTurn(0,t=>t.status==='cancelled'&&t.rejected);
    assert.equal(rejected.beforeHash,snapshot(p.directory));assert(!rejected.jobId);
    pass('拒绝两份素材后源码未改且没有构建');
    await page.locator('#conversation [data-action=retry]').last().click();
    const next=await sync(1);
    assert(first.codexTurnId&&next.codexTurnId&&first.codexTurnId!==next.codexTurnId);
    await shot('retry');await page.locator('[data-action=approve]').click();
    pass('网页重试生成新回合并再次请求同等审批');
    const t=await waitTurn(1,t=>t.status==='completed');
    assert(t.jobId&&t.checkpointId&&t.changes.length===2);
    assert.equal(t.afterHash,snapshot(p.directory));
    assert.equal(t.assets.length,2);
    for(const asset of t.assets){
      const bytes=fs.readFileSync(path.join(p.directory,asset.path));
      assert.equal(sha(bytes),asset.hash);
      if(asset.kind==='image'){
        assert.equal(bytes.toString('ascii',1,4),'PNG');
        assert.equal(bytes.readUInt32BE(16),128);assert.equal(bytes.readUInt32BE(20),128);
      }else{
        assert.equal(bytes.toString('ascii',8,12),'WAVE');
        assert(Math.abs(bytes.readUInt32LE(40)/bytes.readUInt32LE(28)-0.4)<0.04);
      }
      fs.writeFileSync(path.join(work,asset.name),bytes);
    }
    notes.result={jobId:t.jobId,assets:t.assets,model:t.model,tools:t.activity.map(a=>a.tool).filter(Boolean),beforeHash:t.beforeHash,afterHash:t.afterHash};
    const state=await get('/api/state');
    assert.equal(state.projects[0].previewId,t.jobId);
    await page.locator('iframe[data-ready="true"]').first().waitFor({timeout:30000});
    await sleep(500);await shot('created');
    pass('本机 Codex 两个工具都返回真实字节并经过网页审批，文件摘要、尺寸、时长、编译与预览核验通过');
    await submit('请逐个读取 assets/scripts/game 下的源码，帮我逐行解释果冻游戏的消除和得分逻辑。只阅读，不能修改工程。');
    const running=await waitTurn(2,t=>!!t.codexTurnId);
    await submit('补充说明游戏如何统计剩余步数。');
    const extra=await waitTurn(2,t=>t.supplements.length===1);
    assert.equal(extra.codexTurnId,running.codexTurnId);
    await shot('steer');await page.locator('#chat-send[data-action=interrupt]').click();
    const cancelled=await waitTurn(2,t=>t.status==='cancelled');
    assert.equal(cancelled.codexTurnId,running.codexTurnId);
    assert.equal(snapshot(p.directory),t.afterHash);
    await page.reload();await composer.waitFor();await sleep(650);await shot('stopped');
    const history=await turns();assert.equal(history.length,3);assert.equal(history[2].supplements.length,1);
    assert.equal(history[2].status,'cancelled');
    pass('真实模型回合接受追加后可中断，刷新没有多建回合或丢失状态');
    assert(!notes.errors.length,'发现页面异常');
  }catch(e){notes.error=e.message;save();await shot('failed').catch(()=>{});throw e}
  finally{await browser.close();app.stop()}
}
run().catch(e=>{console.error(e.stack.slice(0,540));process.exitCode=1});
