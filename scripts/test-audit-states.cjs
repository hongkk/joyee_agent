'use strict';
// Control the reply time, not the validation result. Exercises the production
// page, real saved files, Agent storage and independent validator. No Codex.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const tmp=path.resolve(__dirname,'../.local');
fs.mkdirSync(tmp,{recursive:true});
const dest=fs.mkdtempSync(path.join(tmp,'audit-errors-'));
process.env.PLAYCRAFT_HOME=path.join(dest,'home');
const {createStudio}=require('../server/index.cjs');
const {snapshot}=require('../server/project.cjs');
const {openBrowser}=require('./browser.cjs');
const report={transport:'controlled',checks:[],cases:[],errors:[]};
let seq=0,finish;
const control={
  stop(){},release(){},status:()=>({installed:true,authenticated:true,models:[{id:'timing',name:'受控时序',default:true}]}),
  async inspect(){return this.status()},
  async run({onEvent,signal}){
    const index=++seq;
    onEvent({type:'thread',threadId:'local-'+index,model:'timing'});
    onEvent({type:'turn',turnId:'timing-'+index});
    await new Promise((resolve,reject)=>{
      finish=resolve;
      signal.addEventListener('abort',()=>reject(Error('stopped')),{once:true});
    });
    return {text:JSON.stringify({answer:'本次只读查询已结束。请另行查看本机校验结果。',question:''})};
  }
};
const save=()=>fs.writeFileSync(path.join(dest,'states.json'),JSON.stringify(report,null,2)+'\n');
const pass=text=>{report.checks.push(text);save();console.log(text)};
async function ready(read){
  const end=Date.now()+15000;
  do{const v=await read();if(v)return v;await delay(120)}while(Date.now()<end);
  throw Error('等待状态超时');
}
async function main(){
  console.log('独立校验异常分支',path.basename(dest));
  const app=createStudio({demo:false,agentOptions:{runtime:control}});
  await new Promise(r=>app.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+app.address().port;
  const browser=await openBrowser(),page=await browser.newPage({viewport:{width:1760,height:1000},locale:'zh-CN'});
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>report.errors.push(e.message.slice(0,200)));
  const shot=name=>page.screenshot({path:path.join(dest,name+'.png')});
  const api=async(rel,body)=>{
    const r=await fetch(base+'/api/'+rel,body?{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{});
    const o=await r.json();assert(r.ok,o.error);return o;
  };
  try {
    const create=async(kind,name)=>(await api('projects',{kind,name,build:false})).project;
    const jelly=await create('jelly','参数异常测试');
    const starter=await create('starter','未初始化关卡');
    assert(jelly.directory.startsWith(process.env.PLAYCRAFT_HOME+path.sep));
    const file=path.join(jelly.directory,'assets/scripts/game/JellyBoard.ts');
    const source=fs.readFileSync(file,'utf8');
    const wrong=source.replace('GOAL = 28,','GOAL = 0,');
    assert.notEqual(source,wrong);
    fs.writeFileSync(file,wrong);
    const open=async(p,view)=>{
      await page.goto(base+'/agent?workspace='+p.id+'&view='+view);
      await page.locator('#chat-input').waitFor();
      const permission=page.locator('[aria-label="Agent 权限"]').first();
      if(!(await permission.innerText()).includes('只读')){
        await permission.click();await page.getByText('只读',{exact:true}).last().click();
      }
    };
    const issue=async message=>{
      finish=null;
      await page.locator('#chat-input').fill(message);
      await page.locator('#chat-send[data-action=send]').click();
      await ready(()=>!!finish);
    };
    const check=async (p,status)=>{
      const r=await ready(async()=>{
        const a=await api('projects/'+p.id+'/agent/state');
        const t=a.sessions.find(s=>s.id===a.currentId)?.turns.at(-1);
        if(t?.status==='completed')return t;
      });
      assert.equal(r.audit?.status,status,JSON.stringify(r.audit));
      assert.equal(r.beforeHash,snapshot(p.directory));assert.equal(r.afterHash,r.beforeHash);
      assert.equal(r.audit.sourceHash,r.beforeHash);
      report.cases.push({status:r.status,audit:r.audit,mode:r.mode});
      const el=page.locator('#conversation .chat-audit').last();
      await el.locator('li').first().waitFor();
      assert(await el.evaluate(node=>node.open));
      assert.equal(await el.getAttribute('data-state'),status);
      return el;
    };
    await open(jelly,'params');
    const task=page.locator('#tool-content [data-act=tasks]').first();
    await task.click();
    const feed=page.locator('[data-task-feed]');
    await feed.waitFor();
    await issue('【参数任务】请查看通关目标。');
    await feed.getByText(/Agent 执行中/).first().waitFor();
    pass('保持任务面板打开，发送参数请求后自动显示进行中');
    finish();
    await check(jelly,'failed');
    await feed.getByText(/本机校验未通过/).first().waitFor();
    assert.equal(fs.readFileSync(file,'utf8'),wrong);await shot('failed');
    pass('将独立工程目标预置为 0 后只读回答完成，列表和展开的独立回执都标记校验失败，文件未改');
    await page.reload();
    await check(jelly,'failed');
    await open(starter,'levels');
    assert.equal(await page.locator('#conversation .chat-audit').count(),0);
    pass('刷新仍保留失败状态，换工程后不继承其他工程的校验记录');
    await issue('【关卡编辑器】请核对当前关卡。');
    finish();await check(starter,'unavailable');
    await shot('unavailable');
    pass('未定义关卡的工程显示暂无法校验和原因，未冒充有效关卡');
    assert.equal((await api('state')).jobs.length,0);
    assert.deepEqual(report.errors,[]);assert.equal(seq,2);
    pass('两轮只读任务未触发构建、未调用真实模型，页面无脚本异常');
  } catch(e){
    report.failure=e.message.slice(0,250);save();await shot('error').catch(()=>{});throw e;
  } finally{finish?.();await browser.close();app.stop()}
}
main().catch(e=>{console.error(e.stack.slice(0,660));process.exitCode=1});
