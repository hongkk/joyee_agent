'use strict';
// Two real browser submissions. Defaults to deterministic model transport.
// --account uses the signed-in CLI and can consume usage. Both variants run
// genuine Cocos jobs and only approve an exact, known two-number change.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const scratch=path.resolve(__dirname,'../.local');
fs.mkdirSync(scratch,{recursive:true});
const dest=fs.mkdtempSync(path.join(scratch,'task-audit-'));
process.env.PLAYCRAFT_HOME=path.join(dest,'home');
const real=process.argv.includes('--account');
const replayName=process.argv.find(a=>a.startsWith('--replay='))?.slice(9);
const prior=replayName&&path.join(scratch,replayName);
if(prior){
  assert(!real&&/^task-audit-[a-zA-Z0-9_-]{6}$/.test(replayName),'仅能读取独立验收目录，重放不使用账号。');
  assert.equal(fs.realpathSync.native(prior),prior);
  const home=path.join(prior,'home');
  for(const file of fs.readdirSync(home,{recursive:true,withFileTypes:true})){
    assert((file.isFile()||file.isDirectory())&&!file.isSymbolicLink());
    if(file.isFile())assert.equal(fs.statSync(path.join(file.parentPath,file.name)).nlink,1);
  }
  const state=JSON.parse(fs.readFileSync(path.join(home,'studio.json'),'utf8'));
  assert.equal(state.projects.length,1);
  assert.equal(state.projects[0].name,'果冻关卡独立校验');
  assert.equal(state.jobs.length,2);
  assert(state.jobs.every(j=>j.status==='success'));
  fs.cpSync(home,process.env.PLAYCRAFT_HOME,{recursive:true,errorOnExist:true,force:false});
}
const {sha,snapshot}=require('../server/project.cjs');
const {openBrowser}=require('./browser.cjs');
const {verifyJelly}=require('./qa-jelly.cjs');
const {createStudio}=require('../server/index.cjs');
const src='assets/scripts/game/JellyBoard.ts';
const result={transport:real?'Codex CLI':'controlled',checks:[],turns:[],errors:[]};
const save=()=>fs.writeFileSync(path.join(dest,'result.json'),JSON.stringify(result,null,2)+'\n');
const pass=text=>{result.checks.push(text);save();console.log(text)};
const fixture={
  calls:0,release(){},stop(){},status(){return {authenticated:true,installed:true,models:[{id:'fixture',name:'测试传输',default:true}]};},
  async inspect(){return this.status()},
  async run({onEvent,callTool,input}){
    const i=this.calls++,s=input(true)[0].text;
    const check=['parameters','level'][i];
    assert(s.includes('check="'+check+'"'));
    if(i)assert(s.includes('【参数任务】')&&s.includes('受控回合读取 28 和 12'));
    onEvent({type:'thread',threadId:'isolated-thread-'+i,model:'fixture'});
    onEvent({type:'turn',turnId:'fixture-'+i});
    const report=JSON.parse(await callTool('get_project',{check}));
    assert.equal(report.audit.status,'passed',JSON.stringify(report.audit));
    const file=JSON.parse(await callTool('read_file',{path:src,startLine:94,endLine:102}));
    assert.match(file.text,/GOAL = 28/);
    return {text:JSON.stringify(i===0?{answer:'受控回合读取 28 和 12。',question:''}:
       {answer:'受控修改目标和上限。',question:'',build:true,playtest:[],
       changes:[{path:src,before:'GOAL = 28,',after:'GOAL = 37,'},{path:src,before:'TURNS = 12;',after:'TURNS = 16;'}]})};
  }
};
async function until(fn,label,limit=real?925000:360000) {
  const end=Date.now()+limit;
  do{const v=await fn();if(v)return v;await delay(300)}while(Date.now()<end);
  throw Error('等待超时 '+label);
}
async function run() {
  console.log('独立校验专项',path.basename(dest),result.transport);
  const app=createStudio({demo:false,agentOptions:real?{}:{runtime:fixture}});
  await new Promise(r=>app.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+app.address().port;
  const browser=await openBrowser(),page=await browser.newPage({viewport:{width:1920,height:1080},locale:'zh-CN'});
  page.setDefaultTimeout(19000);
  const shot=(name,el=page)=>el.screenshot({path:path.join(dest,name+'.png'),animations:'disabled'});
  page.on('pageerror',e=>result.errors.push(e.message.slice(0,170)));
  async function api(endpoint,body){
    const r=await fetch(base+'/api/'+endpoint,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
    const j=await r.json();assert.ok(r.ok,j.error);return j;
  }
  try{
    const pre=prior?await api('state'):null;
    const {project:p,job}=prior?{project:pre.projects[0],job:pre.jobs.at(-1)}:
      await api('projects',{name:'果冻关卡独立校验',kind:'jelly',build:true});
    assert(p.directory.startsWith(process.env.PLAYCRAFT_HOME+path.sep));
    const go=view=>page.goto(base+'/agent?workspace='+p.id+'&view='+view);
    const url='projects/'+p.id+'/agent/';
    const state=()=>api(url+'state');
    const current=async()=>{const r=await state();return r.sessions.find(s=>s.id===r.currentId)};
    const turn=async(i,status)=>until(async()=>{
      const t=(await current())?.turns[i];if(!t)return;
      assert(!['failed','cancelled'].includes(t.status),t.error);
      if(status==='approval'&&t.status==='completed')throw Error('等待审批却提前结束。'+t.answer.slice(0,120));
      if(t.status==='approval'&&t.approval?.questions)throw Error('模型要求额外澄清。');
      if(t.status===status)return t;
    },i+' '+status);
    const active=()=>api('state');
    const original=prior?job.sourceHash:snapshot(p.directory),file=path.join(p.directory,src);
    const text=fs.readFileSync(prior?path.join(process.env.PLAYCRAFT_HOME,'builds',job.id,'source',src):file,'utf8');
    const edited=text.replace('GOAL = 28,','GOAL = 37,').replace('TURNS = 12;','TURNS = 16;');
    assert.notEqual(edited,text);
    const panel=page.locator('#tool-content .pc-params.pp-panel');
    const act=name=>panel.locator('[data-act="'+name+'"]').first().click();
    const input=page.locator('#chat-input');
    const emit=async(mode,message)=>{
      const permission=page.locator('[aria-label="Agent 权限"]').first();
      if(!(await permission.innerText()).includes(mode)){
        await permission.click();await page.getByText(mode,{exact:true}).last().click();
      }
      await input.fill(message);
      await page.locator('#chat-send[data-action=send]').click();
    };
    function collect(t,kind) {
      const tools=t.activity.filter(a=>a.tool).map(a=>({name:a.tool,status:a.status,detail:a.detail}));
      assert(tools.some(a=>a.name==='get_project'&&a.detail.includes(kind==='level'?'关卡校验':'参数校验')&&a.status==='completed'));
      assert(t.codexTurnId&&t.threadId);
      assert.equal(t.audit.kind,kind);assert.equal(t.audit.status,'passed',JSON.stringify(t.audit));
      assert.equal(t.audit.sourceHash,snapshot(p.directory));
      result.turns.push({model:t.model,thread:sha(t.threadId).slice(0,16),turn:sha(t.codexTurnId).slice(0,16),
        tools,message:t.message,answer:t.answer,mode:t.mode,audit:t.audit,job:t.jobId,checkpoint:t.checkpointId,
        before:t.beforeHash,after:t.afterHash,files:t.changes.map(c=>({path:c.path,diff:c.diff}))});
    }
    const cards=page.locator('#conversation .chat-audit');
    let two,sessionId;
    if(prior){
      const record=JSON.parse(fs.readFileSync(path.join(prior,'result.json'),'utf8'));
      assert.equal(record.transport,'Codex CLI');
      assert.equal(record.checks.length,3);
      assert.equal(record.turns.length,2);
      assert.equal(record.errors.length,0);
      const history=await current();
      sessionId=history.id;
      assert.equal(history.turns.length,2);
      for(const [i,t] of history.turns.entries()){
        assert.equal(t.status,'completed');
        assert.equal(t.mode,i?'edit':'read');
        assert.equal(record.turns[i].turn,sha(t.codexTurnId).slice(0,16));
        assert.equal(record.turns[i].thread,sha(t.threadId).slice(0,16));
        assert.deepEqual(record.turns[i].audit,t.audit);
      }
      assert.equal(history.turns[0].afterHash,original);
      assert.equal(history.turns[1].beforeHash,original);
      assert.equal(history.turns[0].changes.length,0);
      assert.equal(history.turns[1].changes.length,1);
      two=history.turns[1];
      assert.equal(two.afterHash,snapshot(p.directory));
      assert(!two.undone);
      result.transport=record.transport;
      result.replay='两轮实际请求及构建完成后，在独立副本内继续核验历史、游戏画面和撤销。未再次提交请求。';
      result.turns=record.turns;result.checks=record.checks;
      for(const name of ['parameters','tasks','selection','approval'])fs.copyFileSync(path.join(prior,name+'.png'),path.join(dest,name+'.png'));
      await go('levels');
    }else{
    await go('params');
    await panel.locator('[data-key="jelly.goal"]').first().waitFor();
    await act('discover');await act('discover-agent');
    const discovery=await until(async()=>{const v=await input.inputValue();if(v.startsWith('【参数任务】'))return v},'预填参数要求',15000);
    await until(async()=>{const c=(await state()).cli;if(!c?.checking&&c?.installed&&c.authenticated!==false)return c},'模型状态');
    const firstJob=await until(async()=>{const v=(await active()).jobs.find(v=>v.id===job.id);return ['failed','success'].includes(v.status)&&v},'首次预览');
    assert.equal(firstJob.status,'success',firstJob.error);
    pass('从网页参数面板发起发现，读取真实预填的参数任务，首次编译和登录状态可用');
    await emit('只读',discovery+' 请一定先调用 get_project 并指定 check 为 parameters，再读取 JellyBoard.ts。只报告实际生效的通关目标和步数，简短回答。');
    const one=await turn(0,'completed');
    collect(one,'parameters');assert.equal(one.mode,'read');
    assert.equal(one.beforeHash,original);assert.equal(one.afterHash,original);
    assert(one.answer.includes('28')&&one.answer.includes('12'));
    assert.equal((await active()).jobs.length,1);
    sessionId=(await current()).id;
    await cards.first().locator('summary').click();
    assert(await cards.first().locator('li').count()>0);
    await shot('parameters');
    await act('tasks');
    await page.locator('.pp-audit-result').filter({hasText:'本机校验通过'}).first().waitFor();
    await shot('tasks');
    pass('只读回合调用参数校验，目标 28、步数 12，源码和任务数未变，聊天及任务列表显示独立结果');
    await go('levels');
    await panel.locator('[data-row="0"][data-column="1"]').first().waitFor();
    await act('agent');
    const message=await until(async()=>{const v=await input.inputValue();if(v.startsWith('【关卡编辑器】'))return v},'预填关卡要求',15000);
    assert(message.includes(src));await shot('selection');
    await emit('需要时确认',message+' 只做以下精确修改。请先调用 get_project 工具并指定 check 为 level，检查当前关卡。然后读取 JellyBoard.ts，只把 GOAL = 28, 换为 GOAL = 37, 并把 TURNS = 12; 换为 TURNS = 16;，保留格式、现有棋盘、逻辑、埋点与所有其他文件。无需新增声明。请提交补丁并编译，不需要自动试玩。');
    const request=await turn(1,'approval');
    assert.equal(request.proposedChanges.length,1);
    const diff=request.proposedChanges[0];
    assert.equal(diff.path,src);assert.equal(diff.afterHash,sha(edited));
    assert(request.files.some(f=>f.path===src));assert.equal(snapshot(p.directory),original);
    await page.locator('[data-action=approve]').first().waitFor();await shot('approval');
    pass('关卡面板选中的文件随消息送达。只允许精确的 37 和 16 补丁，批准前磁盘未改变');
    await page.locator('[data-action=approve]').first().click();
    two=await turn(1,'completed');collect(two,'level');
    }
    assert(two.jobId&&two.checkpointId);assert.equal(fs.readFileSync(file,'utf8'),edited);
    const persisted=await current();
    assert.equal(persisted.id,sessionId);
    assert.equal(persisted.turns.length,2);
    assert.equal(persisted.turns[1].id,two.id);
    result.webSession=sha(sessionId).slice(0,16);
    // A read-only thread does not have prepare_image / prepare_audio.
    // Expanding its capabilities must open a fresh, isolated thread.
    assert.notEqual(result.turns[0].thread,result.turns[1].thread);
    assert.notEqual(result.turns[0].turn,result.turns[1].turn);
    assert.equal((await active()).jobs.find(v=>v.id===two.jobId).sourceHash,two.audit.sourceHash);
    await cards.nth(1).locator('summary').click();
    await cards.nth(1).locator('li').first().waitFor();await shot('level');
    pass('同一网页会话从只读切到审批时重建受限线程，编译和关卡校验对应同一份源码');
    await go('dist');
    await cards.nth(1).locator('summary').waitFor();
    assert.deepEqual((await current()).turns[1].audit,two.audit);
    const frame=id=>page.locator('iframe[data-job-id="'+id+'"][data-ready=true]').first();
    await frame(two.jobId).waitFor();
    const after=await verifyJelly(page,{frame:frame(two.jobId),goal:37,turns:16,dir:dest,prefix:'modified'});
    assert.equal(after.remaining,15);
    result.modified={goal:after.goal,turns:after.turns,remaining:after.remaining};
    pass('刷新后回执可读，游戏实际目标 37、步数 16，首次消除后剩余 15 步');
    await page.locator('[data-action=undo]').last().click();
    await page.locator('.pc-dialog .strong').last().click();
    await until(async()=>!!(await current()).turns[1].undone,'撤销');
    assert.equal(snapshot(p.directory),original);
    await cards.nth(1).locator('summary').filter({hasText:'已撤销'}).waitFor();
    assert.equal(await cards.nth(1).getAttribute('data-state'),'previous');
    await frame(job.id).waitFor();
    const back=await verifyJelly(page,{frame:frame(job.id),goal:28,turns:12,dir:dest,prefix:'restored'});
    assert.equal(back.remaining,11);
    result.restored={goal:back.goal,turns:back.turns,remaining:back.remaining,sourceHash:snapshot(p.directory)};
    await shot('restored');
    pass('撤销后核对原摘要和剩余 11 步，旧关卡回执标为已撤销');
    await page.setViewportSize({width:390,height:844});
    await cards.nth(1).locator('summary').click();
    await cards.nth(1).locator('li').first().waitFor();
    assert(await cards.nth(1).evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await shot('narrow');
    assert.deepEqual(result.errors,[]);pass('窄屏回执不产生横向溢出，无脚本异常');
  } catch(e){
    result.error=e.message.slice(0,400);save();await shot('failure').catch(()=>{});throw e;
  } finally{await browser.close();app.stop()}
}
run().catch(e=>{console.error(e.stack.slice(0,780));process.exitCode=1});
