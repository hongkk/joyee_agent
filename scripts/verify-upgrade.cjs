'use strict';
// Acceptance of an existing Jelly workspace. Test a fresh backup restore by
// default. --running checks a server already running against its own home.
// Never posts to the API or sends a model request. Game taps live in a tab.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const {setTimeout:wait}=require('node:timers/promises');
const {restore,load,latest}=require('./workspace-backup.cjs');
const {root,home,snapshot,dirOf,readJSON}=require('../server/project.cjs');
const {openBrowser}=require('./browser.cjs');
const {verifyJelly}=require('./qa-jelly.cjs');
const VERSION=require('../package.json').version;
const supplied=process.argv.find(a=>a.startsWith('--id='))?.slice(5);
const live=process.argv.includes('--running');
async function run(){
  if(!live&&!process.argv.includes('--restored')){
    const id=supplied||latest(),r=restore(id);
    console.log('恢复副本',path.basename(r.to),r.projects,'个项目',r.jobs,'项构建');
    const child=spawnSync(process.execPath,[__filename,'--restored','--id='+id],{
      windowsHide:true,stdio:'inherit',env:{...process.env,PLAYCRAFT_HOME:r.to}
    });
    if(child.error)throw child.error;
    process.exitCode=child.status??1;return;
  }
  if(!live)assert.equal(path.dirname(home),path.join(root,'.local','restored'));
  const proof=path.join(root,'.local',live?'running-check':'upgrade-check');
  fs.mkdirSync(proof,{recursive:true});
  const report={checks:[],mode:live?'running':'restored',version:VERSION,errors:[]};
  let app,port=Number(process.env.PLAYCRAFT_PORT||4380);
  const pass=label=>{console.log(label);report.checks.push(label)};
  if(!live){
    const {meta}=load(supplied);
    report.copiedFiles=meta.count;
    report.copiedBytes=meta.size;
    pass('复核备份清单及恢复副本中每个文件的 SHA-256');
  }
  const before=readJSON(path.join(home,'studio.json'));
  const project=before.projects[0],prior=project.previewId;
  const file=path.join(dirOf(project.id),'assets','scripts','game','JellyBoard.ts');
  const src=fs.readFileSync(file,'utf8');
  const number=key=>Number(src.match(new RegExp('\\b'+key+'\\s*=\\s*(\\d+)\\b'))?.[1]);
  const goal=number('GOAL'),turns=number('TURNS');
  assert(goal&&turns&&prior,'此验收需要已编译的果冻示例和常量参数');
  const digest=snapshot(dirOf(project.id));
  assert.equal(before.jobs.find(j=>j.id===prior)?.sourceHash,digest,'验收前预览和源码摘要不同，请先核对版本');
  const browser=await openBrowser();
  try{
    if(!live){
      app=require('../server/index.cjs').createStudio();
      await new Promise(r=>app.listen(0,'127.0.0.1',r));port=app.address().port;
    }
    const base='http://127.0.0.1:'+port;
    async function api(url){
      const r=await fetch(base+'/api/'+url,{signal:AbortSignal.timeout(10000)});
      assert.equal(r.status,200);return r.json();
    }
    const health=await api('health');
    assert.equal(health.version,VERSION);assert.equal(health.app,'playcraft-local-studio');
    const check=async()=>{
      const state=await api('state');
      assert.equal(path.resolve(state.home),home);
      assert.deepEqual(state.jobs,before.jobs);
      assert.equal(state.projects.length,before.projects.length);
      for(const p of before.projects){
        const now=state.projects.find(q=>q.id===p.id);
        assert.equal(now.name,p.name);assert.equal(now.previewId,p.previewId);
      }
      assert.equal(state.projects[0].sourceHash,digest);
      report.projects=state.projects.length;report.jobs=state.jobs.length;
      report.previewKind=state.jobs.find(j=>j.id===prior).mode;
    };
    await check();pass('版本与数据目录匹配，工程、历史构建及原选中预览全部一致');
    const page=await browser.newPage({viewport:{width:1680,height:960},locale:'zh-CN'});
    page.setDefaultTimeout(28000);
    page.on('pageerror',err=>report.errors.push(err.name));
    await page.goto(base+'/');
    const input=page.locator('#chat-input');
    await input.waitFor();
    const box=await input.boundingBox();assert(box&&box.y>0&&box.y+box.height<=960);
    pass('从首页进入 Agent，首屏可见输入区');
    const frame=page.locator('iframe[data-job-id="'+prior+'"][data-ready=true]').first();
    await frame.waitFor();
    await page.screenshot({path:path.join(proof,'agent.png')});
    const info=await verifyJelly(page,{frame,goal,turns,dir:proof,prefix:'recovery'});
    assert.equal(info.remaining,turns-1);
    report.hud={goal:info.goal,turns:info.turns,remaining:info.remaining};
    pass('真实点击恢复后的原预览，画面目标和剩余步数与源码一致');
    const end=Date.now()+30000;
    let cli;
    do{
      cli=(await api('projects/'+project.id+'/agent/state')).cli;
      if(cli&&!cli.checking&&cli.authenticated&&cli.models?.length)break;
      await wait(450);
    }while(Date.now()<end);
    report.cli={version:cli?.version,installed:cli?.installed,authenticated:cli?.authenticated,models:cli?.models?.length||0};
    assert(report.cli.authenticated&&report.cli.models>0,'未找到可用模型或登录状态');
    pass('检测到本机已登录 CLI 和可用模型，未发送聊天消息');
    await page.goto(base+'/classic/');
    await page.locator('#project .projectLabel b').filter({hasText:project.name}).waitFor();
    await page.locator('iframe').first().waitFor();
    pass('旧版界面仍能打开同一工程并显示预览');
    await check();
    assert.deepEqual(report.errors,[]);
    assert.equal(snapshot(dirOf(project.id)),digest);
    pass('浏览器无脚本异常，复核源码及全部历史构建未改变');
    fs.writeFileSync(path.join(proof,'summary.json'),JSON.stringify(report,null,2)+'\n');
    console.log(report.cli,report.hud);
  }finally{await browser.close();app?.stop()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
