'use strict';
// Destructive tests use only a new workspace under .local.
// These tests use the logged-in CLI and its online model quota. Never run them on npm test.
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const fs=require('node:fs'),path=require('node:path');
const scratch=path.resolve(__dirname,'../.local');
const restart=process.argv.find(arg=>arg.startsWith('--restart='))?.slice(10);
if(restart)assert(/^chain-[a-z0-9]{6}$/i.test(restart));
else assert(process.argv.includes('--account'),'运行真实账号验收请使用 npm run test:account');
fs.mkdirSync(scratch,{recursive:true});
process.env.PLAYCRAFT_HOME=restart?path.join(scratch,restart):fs.mkdtempSync(path.join(scratch,'chain-'));
if(restart)assert(!fs.lstatSync(process.env.PLAYCRAFT_HOME).isSymbolicLink());
const {home}=require('../server/project.cjs');
const {createStudio}=require('../server/index.cjs');
const {openBrowser}=require('./browser.cjs');
const {verifyJelly}=require('./qa-jelly.cjs');
let app,port=0,base;
async function launch(options) {
  app=createStudio(options);
  await once(app.listen(port,'127.0.0.1'),'listening');
  port=app.address().port;base='http://127.0.0.1:'+port;
}
async function stop() {
  if(!app)return;
  const stopped=once(app,'close');app.stop();app.closeIdleConnections();await stopped;app=null;
}
async function verify(file){
  const child=spawn(process.execPath,[path.join(__dirname,file),'--account'],{stdio:'inherit',shell:false,windowsHide:true,
    env:{...process.env,TEST_PORT:String(port),TEST_PROJECT:'',ASK_ONLY:'',EXPECT_GOAL:'',EXPECT_TURNS:''}});
  const [code]=await once(child,'close');assert.equal(code,0,'验收脚本失败 '+file);
}
async function read(method) {
  const res=await fetch(base+'/api/'+method,{headers:{connection:'close'}});assert(res.ok);return res.json();
}
(async()=>{
  console.log('临时验收工程',home);
  try{
    await launch(restart?{demo:false,agentOptions:{file:null}}:{demo:true});
    const p=(await read('state')).projects.find(p=>p.name==='果冻消消乐'),prefix='projects/'+p.id+'/agent/state';
    if(!restart){
      await verify('verify-agent-live.cjs');
      await verify('verify-agent-variant.cjs');
    }
    const before=await read(prefix),workspace=await read('state');
    const first=workspace.projects.find(o=>o.id===p.id);
    const other=workspace.projects.find(o=>o.id!==p.id);
    const out=path.join(scratch,'live-e2e',p.id);
    await stop();
    await launch({demo:false,agentOptions:{file:null}});
    const after=await read(prefix);
    assert.equal(after.cli.installed,false);
    assert.deepEqual(after.sessions,before.sessions);
    assert.equal(after.currentId,before.currentId);
    const history=after.sessions.find(s=>s.id===after.currentId);
    const browser=await openBrowser();
    const result={project:p.id,variant:other.id,job:first.previewId,history:history.turns.length,restored:history.turns[2].restoreJobId,
      screenshot:'restart-offline.png',online:false};
    try{
      const page=await browser.newPage({viewport:{width:1760,height:1000}});
      await page.goto(base+'/agent?workspace='+p.id+'&view=dist');
      await page.locator('#chat-input').waitFor();await page.getByText(/找不到本机 Codex CLI/).first().waitFor();
      const frame=page.locator('iframe[data-job-id="'+first.previewId+'"][data-ready=true]').first();
      await frame.waitFor({timeout:45000});
      const selector=page.locator('.wk-art-versionBar select[data-version]');
      assert.equal(await selector.inputValue(),first.previewId);
      assert((await page.locator('.wk-art-versionBar a[download]').getAttribute('href')).includes(first.previewId));
      result.synced=true;
      const hud=await verifyJelly(page,{frame,goal:35,turns:15,dir:out,prefix:'restart',mode:'start'});
      assert.equal(hud.remaining,14);result.remaining=hud.remaining;
      await page.screenshot({path:path.join(out,result.screenshot)});
      await page.locator('[data-pc=projects]').click();
      await page.locator('.pc-popup [data-value="'+other.id+'"]').click();
      await page.waitForURL(u=>u.searchParams.get('workspace')===other.id);
      await page.locator('#conversation').getByText(/43/).first().waitFor();
      assert(!(await page.locator('#conversation').innerText()).includes('把目标改为 35 颗'));
      await page.locator('[data-pc=projects]').click();
      await page.locator('.pc-popup [data-value="'+p.id+'"]').click();
      await page.waitForURL(u=>u.searchParams.get('workspace')===p.id);
      await page.locator('#conversation').getByText(/只把刚才的步数改成 18/).first().waitFor();
      result.projectSwitch=true;
      assert.equal((await read(prefix)).sessions[0].turns.length,3);
      const bad=await fetch(base+'/api/projects/'+p.id+'/agent/turn',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'不可用状态检查'})});
      assert.equal(bad.status,503);result.cliUnavailable=bad.status;
      assert.equal((await read(prefix)).sessions[0].turns.length,3);
      assert((await read('state')).projects.find(o=>o.id===p.id).sourceHash===first.sourceHash);
      result.unchanged=true;
      fs.writeFileSync(path.join(out,'restart.json'),JSON.stringify(result,null,2));
      console.log('服务重启和离线读取、跨项目切换、旧预览点击与 503 拒绝通过',p.id,other.id);
    }catch(e){await browser.contexts()[0]?.pages()[0]?.screenshot({path:path.join(out,'restart-error.png')});throw e}
    finally{await browser.close()}
  }finally{await stop()}
})().catch(e=>{console.error(e.stack.slice(0,860),e.cause?.code||'');process.exitCode=1});
