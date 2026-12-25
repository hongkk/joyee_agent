
'use strict';
// Real browser + Git + Cocos. --account additionally submits only the bundled
// original, silent test fixture via the local signed-in Codex CLI.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {once}=require('node:events');
const {setTimeout:wait}=require('node:timers/promises');
const scratch=path.resolve(__dirname,'../.local/p0-reference');
fs.mkdirSync(scratch,{recursive:true});
const real=process.argv.includes('--account');
const prior=process.argv.find(a=>a.startsWith('--replay='))?.split('=')[1];
assert([real,!!prior,process.argv.includes('--controlled')].filter(Boolean).length===1,'请选择 --account、--controlled 或 --replay=run-XXXXXX');
if(prior)assert(/^run-[a-zA-Z0-9_-]{6}$/.test(prior));
const dest=fs.mkdtempSync(path.join(scratch,'run-'));
const out=name=>path.join(dest,name);
process.env.PLAYCRAFT_HOME=out('home');
if(prior){
  const original=path.join(scratch,prior,'home');
  assert.equal(fs.realpathSync.native(original),original);
  fs.cpSync(original,process.env.PLAYCRAFT_HOME,{recursive:true,errorOnExist:true,force:false});
}
const {createStudio}=require('../server/index.cjs');
const P=require('../server/project.cjs'),{openBrowser}=require('./browser.cjs');
const {captureBuild}=require('../server/reference-capture.cjs');
const {samples,markVideo,captureOptions}=require('./reference-samples.cjs');
const kind=process.argv.find(a=>a.startsWith('--kind='))?.split('=')[1]||'html';
assert(['html','video','image'].includes(kind));
const infer=kind==='video'&&process.argv.includes('--infer');
const {makeReferenceSamples}=require('./test-reference-media.cjs');
const result={source:real?'account':prior?'replay':'controlled',kind,prior,checks:[],errors:[],warnings:[],calls:[]};
const save=()=>fs.writeFileSync(out('result.json'),JSON.stringify(result,null,2)+'\n');
const check=(label,data)=>{result.checks.push({label,data});console.log('OK',label,JSON.stringify(data)?.slice(0,170)||'');save()};
async function until(fn,label,timeout=75000){
  const stop=Date.now()+timeout;
  do{const value=await fn();if(value)return value;await wait(300)}while(Date.now()<stop);
  throw Error('等待超时 '+label);
}
const active=t=>['queued','running','approval','building'].includes(t?.status);
const fixture={
  status:()=>({installed:true,authenticated:true,models:[{id:'controlled-reference',image:true}]}),
  async inspect(){return this.status()},stop(){},release(){},
  async run({input,tools,onEvent,callTool,schema}){
    assert(!prior);
    const n=result.calls.length+1;
    const parts=input(n===1);
    const text=parts[0].text;
    assert.match(text,/"referenceData"/);
    assert(parts.filter(a=>a.type==='image').length>=(kind==='html'?4:1));
    assert(tools.find(t=>t.name==='read_reference'));
    const primaryId=/"primaryId":"([0-9a-f]{12})"/.exec(text)[1];
    const manifest=JSON.parse(await callTool('read_reference',{id:primaryId}));
    if(kind==='html'){
      const code=JSON.parse(await callTool('read_reference',{id:primaryId,search:'phase'}));
      assert(code.found.some(x=>x.fragment.includes('aim')));
    }
    if(n===2){
      assert.match(text,/latestComparison/);assert.match(text,/差异热图/);
    }
    assert(n<=2);
    assert.equal(!!schema.properties.referenceActions,infer&&n===1);
    if(infer&&n===1)assert.match(text,/inferVideoActions/);
    result.calls.push({n,primaryId,frameCount:parts.length-1,kind:manifest.kind,feedback:text.includes('latestComparison')});
    onEvent({type:'thread',threadId:'controlled-p0',model:'controlled-reference'});
    onEvent({type:'turn',turnId:'controlled-p0-'+n});
    return {text:JSON.stringify({answer:'受控测试补丁 '+n,question:'',build:true,playtest:[],
      ...(infer&&n===1?{referenceActions:[{type:'tap',atMs:200,x:.4,y:.64,toX:0,toY:0,durationMs:0},
        {type:'drag',atMs:520,x:.6,y:.52,toX:.3,toY:.44,durationMs:160}]}:{}),
      changes:[{path:'assets/scripts/game/JellyBoard.ts',before:n===1?'GOAL = 28,':'TURNS = 12;',after:n===1?'GOAL = 35,':'TURNS = 17;'}]})};
  }
};
async function run(){
  console.log('参考链路',dest,result.source);
  const app=createStudio({demo:false,agentOptions:real?{}:{runtime:fixture}});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const site='http://127.0.0.1:'+app.address().port;
  const browser=await openBrowser();
  const page=await browser.newPage({viewport:{width:1710,height:980},locale:'zh-CN'});
  page.setDefaultTimeout(30000);
  const shot=(name,el=page)=>el.screenshot({path:out(name+'.png'),animations:'disabled'});
  page.on('pageerror',e=>result.errors.push(e.message.slice(0,220)));
  page.on('console',row=>{if(row.type()==='error')result.warnings.push(row.text().slice(0,150))});
  async function api(name,body){
    const r=await fetch(site+'/api/'+name,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
    const j=await r.json();
    assert(r.ok,j.error);return j;
  }
  try{
    const p=prior?(await api('state')).projects[0]:(await api('projects',{name:'参考验证 · 暮色信标',kind:real?'starter':'jelly',build:false})).project;
    const base='projects/'+p.id+'/';
    const state=()=>api(base+'agent/state');
    const latest=async()=> (await state()).sessions[0]?.turns.at(-1);
    const pageUrl=site+'/agent?workspace='+p.id+'&view=dist';
    await page.goto(pageUrl);await page.locator('#chat-input').waitFor();
    check('独立工作区打开',{id:p.id,kind:p.kind});
    if(!prior){
      const files=[await samples(dest,kind)];
      fs.writeFileSync(out(files[0].name),files[0].buffer);
      if(!real&&kind==='html'){
        const {png,webm}=makeReferenceSamples();
        files.push({name:'colors.png',mimeType:'image/png',buffer:png},{name:'move.webm',mimeType:'video/webm',buffer:webm});
      }
      await page.locator('input[data-upload]').setInputFiles(files);
      await until(async()=>{
        const err=page.locator('.chat-notices [role=alert]');
        if(await err.count())throw Error(await err.first().innerText());
        return (await page.locator('.rf-chip').count())===files.length;
      },'参考卡片',130000);
      const list=(await api(base+'references/list')).items;
      const ref=list.find(r=>r.kind===kind);
      assert.equal(list.length,files.length);
      assert(ref.frames.length>=(kind==='image'?1:4),JSON.stringify(ref.warnings));
      assert((kind!=='html'||ref.actions.length===3)&&ref.sectionCount>0);
      check('上传解析与真实参考帧',list.map(r=>({id:r.id,kind:r.kind,frames:r.frames.length,sections:r.sectionCount})));
      await page.locator('.rf-chip [data-action=reference-edit]').first().click();
      await page.locator('[data-target]').fill('99');
      await page.locator('[data-round="1"]').click();
      if(kind==='video'&&!infer)await markVideo(page);
      if(infer)assert(await page.locator('[data-infer]').isChecked());
      await page.locator('.rf-options').first().evaluate(el=>{el.scrollTop=0});
      await shot('reference');
      await page.locator('[data-rf=save]').click();
      await page.locator('[data-rf=save]').waitFor({state:'hidden'});
      await page.reload();
      await page.locator('.rf-chip').first().waitFor();
      assert.equal(await page.locator('.rf-chip').count(),files.length);
      check('刷新保留主参考与采样计划',ref.id);
      const prompt=real?kind==='html'?
        '这是我自己编写的 HTML 小游戏。请先用 read_reference 查看游戏交互逻辑，并结合所附画面，在当前空白 Cocos 工程里完整重建。尽量还原布局、文案、配色和输入区域。要能开始、成功、失败、重试、下载。保留 SDK，使用 Cocos 原生节点绘制，不要嵌入 HTML、使用截图或加入声音。请直接实施并编译，自动对比由工作台按时间轴完成。':
        '请在当前空白 Cocos 工程里重建我原创的'+(kind==='video'?infer?'无声试玩录像。请根据视频自己推断各种状态与操作，给出可用于复测的操作时间轴。':'无声试玩录像，按提供的时间帧和点击位置推断状态。':'游戏首屏图片，按画面推断布局。点击开始后，中间出现三盏灯，金灯获胜，红灯失败。')+
        '尽量还原布局、文案、配色和操作区域。要能开始、成功、失败、重试和下载。重试直接回选灯，底部独立下载按钮。保留 SDK，使用 Cocos 原生节点绘制，不要把整张图或视频当游戏，不加声音。请直接实施并编译，自动对比由工作台完成。':
        '读取三类参考素材，用受控补丁检验两次编译、试玩反馈和提交关联。';
      const input=page.locator('#chat-input');
      await input.fill(prompt);
      const send=page.locator('#chat-send[data-action=send]');
      await until(()=>send.isEnabled(),'CLI 可用',90000);
      await shot('draft');
      await send.click();
      const t=await until(latest,'回合创建');
      assert.equal(t.references.length,files.length);
      assert.equal(t.referenceOptions.target,99);
      assert.equal(t.referenceOptions.iterations,1);
      check('按素材编号发送',{id:t.id,mode:t.mode});
    }
    let progression='';
    const t=await until(async()=>{
      const turn=await latest();
      const tag=turn?.activity.map(a=>a.type+'.'+a.status).join('-');
      if(tag!==progression){
        progression=tag;
        const row=turn?.activity.at(-1);
        console.log(new Date().toISOString(),turn?.status,row?.title,row?.detail?.slice(0,100));
      }
      if(turn?.status==='approval')throw Error('意外审批 '+turn.approval.title);
      return turn&&!active(turn)&&turn;
    },'参考生成、编译与自动迭代',real?1800000:600000);
    const log=await api('state');
    const jobs=log.jobs.filter(j=>t.jobIds.includes(j.id));
    Object.assign(result,{model:t.model,turnId:t.id,origin:p.kind,mode:t.mode,cliTurns:t.codexTurnIds.length,
      status:t.status,error:t.error,warning:t.warning,answer:t.answer,referenceOptions:t.referenceOptions,tools:t.activity.filter(a=>a.tool).map(a=>a.tool),
      changes:t.changes.map(c=>c.path),references:t.references.map(r=>({kind:r.kind,id:r.id,name:r.name,frames:r.frames.length})),
      comparisons:t.comparisons,git:t.git,jobs:jobs.map(j=>({id:j.id,sourceHash:j.sourceHash,gitCommit:j.gitCommit,
      gitTurnCommit:j.gitTurnCommit,status:j.status})),state:t.comparisonState,activity:t.activity.map(a=>({title:a.title,status:a.status}))});
    save();
    assert.equal(t.status,'completed',t.error);
    assert(t.changes.length&&t.git?.status==='committed',JSON.stringify(t.git));
    assert.equal(jobs[0].gitCommit,t.git.id);
    assert(jobs.every(j=>j.gitTurnCommit===t.git.id));
    assert(t.comparisons?.length,t.warning||'未对比');
    assert(t.comparisons.every(r=>r.usable&&r.pairs.length===t.referenceOptions.times.length),JSON.stringify(t.comparisons.map(c=>c.warnings)));
    if(!real&&!prior)assert.equal(t.comparisons.length,2);
    if(infer){
      assert.equal(t.referenceOptions.actionSource,'model');
      assert(t.referenceOptions.actions.length>0);
      if(!real&&!prior)assert.equal(t.referenceOptions.actions.length,2);
      assert(t.comparisons.every(c=>c.actions.length===t.referenceOptions.actions.length));
      check('从模型获取时间轴，所有版本沿用相同操作',t.referenceOptions.actions);
    }
    check('真实构建与 Git 关联',{jobs:t.jobIds,git:t.git.id,changes:result.changes});
    for(const [i,c] of t.comparisons.entries()){
      if(c.contactSheetUrl){
        const res=await fetch(site+c.contactSheetUrl);
        assert(res.ok);
        fs.writeFileSync(out('compare-'+(i+1)+'.png'),Buffer.from(await res.arrayBuffer()));
      }
    }
    check('保存对比结果',t.comparisons.map(c=>({job:c.jobId,score:c.score,pairs:c.pairs.length,motion:c.motion?.score})));
    await page.reload();
    await page.locator('.rf-result').waitFor();
    await shot('chat');
    await page.locator('.rf-result').last().click();
    await page.locator('.rf-buttons').waitFor();
    await wait(600);await shot('compare-dialog');
    await page.keyboard.press('Escape');
    if(p.kind==='starter'){
      const play=await captureBuild(P.buildDir(t.jobId),captureOptions,
        kind==='image'?require('./reference-samples.cjs').chooseLamp:undefined);
      for(const [i,frame] of play.frames.entries())fs.writeFileSync(out('step-'+i+'.png'),frame.bytes);
      const events=play.events.map(e=>e.name);
      result.gameplay={events,actions:play.actions,warnings:play.warnings};save();
      for(const name of ['CHALLENGE_STARTED','CHALLENGE_SOLVED','CHALLENGE_FAILED','CHALLENGE_RETRY','CTA_CLICKED']){
        assert(events.includes(name),'未检测到 '+name+' · '+events.join(','));
      }
      check('独立试玩胜负、重试、下载事件',events.filter(e=>/^(?:CHALLENGE|CTA|ENDCARD)/.test(e)));
    }
    await page.goto(pageUrl.replace('view=dist','view=history'));
    await page.locator('.wk-history').waitFor();
    for(const [i,report] of t.comparisons.entries()){
      const item=page.locator('.wk-job[data-id="'+report.jobId+'"]');
      await item.locator('[data-wk=compare]').click();
      const dialog=page.locator('.rf-dialog');
      await dialog.locator('[data-version][aria-pressed=true]').waitFor();
      assert.equal(await dialog.locator('[data-version][aria-pressed=true]').getAttribute('data-version'),String(i));
      assert((await dialog.locator('.rf-line').innerText()).includes(report.jobId));
      await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
      assert.equal(await item.locator('[data-wk=conversation]').count(),1);
      assert.equal(await item.locator('[data-wk=commit]').count(),1);
    }
    await shot('history');
    check('构建历史逐条定位对应对比，保留提交和对话入口');
    if(process.argv.includes('--fork')){
      assert(prior,'另存工程验收应使用隔离的历史回放');
      const best=t.comparisons.reduce((x,y)=>x.score>y.score?x:y);
      const baseJob=jobs.find(row=>row.id===best.jobId);
      const item=page.locator('.wk-job[data-id="'+best.jobId+'"]');
      await item.locator('[data-wk=compare]').click();
      assert.match(await page.locator('[data-version][aria-pressed=true]').innerText(),/最高/);
      await shot('highest');
      await page.locator('[data-build-play]').click();
      await page.locator('iframe[data-job-id="'+best.jobId+'"][data-ready=true]').first().waitFor();
      assert.equal((await api('state')).projects[0].previewId,p.previewId);
      check('可直接试玩最高分版本，保留原工程的当前预览');
      await page.goto(pageUrl.replace('view=dist','view=history'));
      await item.locator('[data-wk=compare]').click();
      await page.locator('[data-build-copy]').click();
      await page.locator('.pc-shell-form [data-pc="close"]').last().click();
      assert.equal((await api('state')).projects.length,1);
      await page.locator('[data-build-copy]').click();
      await page.locator('.pc-shell-form .strong').last().click();
      const copy=await until(async()=>(await api('state')).projects.find(x=>x.id!==p.id),'创建副本',30000);
      const copied=await until(async()=>(await api('state')).jobs.find(j=>j.projectId===copy.id&&!['queued','running'].includes(j.status)),'副本重新编译',200000);
      assert.equal(copied.status,'success',copied.error);
      assert.equal(copied.sourceHash,baseJob.sourceHash);
      const git=await api('projects/'+copy.id+'/workfiles/git/status');
      assert(git.initialized);assert.equal(git.head,copied.gitCommit);assert.notEqual(git.head,t.git.id);
      const original=(await api('state')).projects.find(x=>x.id===p.id);
      assert.equal(original.sourceHash,p.sourceHash);assert.equal(original.previewId,p.previewId);
      await page.locator('iframe[data-job-id="'+copied.id+'"][data-ready=true]').first().waitFor();
      await shot('forked');
      check('取消不创建，确认后副本编译和独立 Git 初始提交与所选源码一致',
        {from:baseJob.id,to:copied.id,sourceHash:copied.sourceHash,commit:git.head});
    }
    assert.deepEqual(result.errors,[]);
    check('页面无脚本报错');
    console.log('完成',dest);
  }catch(e){result.failure=e.message;save();await shot('failed').catch(()=>{});throw e}
  finally{await browser.close();app.stop()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
