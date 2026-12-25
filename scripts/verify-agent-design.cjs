'use strict';
// Live multi-tool case. Uses an isolated project. A replay reads a previous
// local test result, disables the model and only plays the compiled game.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
const replay=process.argv.find(a=>a.startsWith('--replay='))?.slice(9);
const baseDir=path.resolve(__dirname,'../.local');
fs.mkdirSync(baseDir,{recursive:true});
if(replay)assert.match(replay,/^design-batch-[a-zA-Z0-9_-]{6}$/);
else assert(process.argv.includes('--account'),'此项需要本机 Codex 登录和模型额度。请在确认后加 --account。');
const dir=replay?path.join(baseDir,replay):fs.mkdtempSync(path.join(baseDir,'design-batch-'));
assert.equal(fs.realpathSync.native(dir),dir);
const home=process.env.PLAYCRAFT_HOME=path.join(dir,'home');
const {sha,snapshot}=require('../server/project.cjs');
const {createStudio}=require('../server/index.cjs');
const {openBrowser}=require('./browser.cjs');
const {verifyJelly}=require('./qa-jelly.cjs');
const prompt='给当前果冻游戏加一个原创奖励徽章和首次触控提示音。请用 prepare_image 的 design 参数亲自设计一枚 192×192 的深紫底薄荷绿行星图标，带金色星环和高光，至少 6 个图层，name 为 mintplanet。用 prepare_audio 的 design 参数设计一段 0.85 秒的太空上升提示音，至少 4 个音符，name 为 orbitcue。两者都必须用自定义 design 对象。然后只改 assets/scripts/game/GameRoot.ts 保留原逻辑，把两件资源用到游戏里。在 uiRoot 下加一个同层级的图标节点（位置 -284, 510，约 104×104，放在现有玩法上方），用 resources.load(resource + "/texture", Texture2D) 和 SpriteFrame 显示。用 resources.load(resource, AudioClip) 和 AudioSource，在第一下 pointerdown 时播一次。资源路径请用两次工具返回的 resource 并保持为常量。保留所有原有玩法、埋点和入口。只提交这三个文件，网页会审批，不必再问。';
const log=path.join(dir,'report.json');
async function run(){
  console.log('专项工作区',path.basename(dir));
  const report=replay?JSON.parse(fs.readFileSync(log,'utf8')):{prompt,steps:[],errors:[]};
  if(replay){report.replay=true;report.errors=[];report.steps=report.steps.slice(0,3);delete report.error}
  const save=()=>fs.writeFileSync(log,JSON.stringify(report,null,2)+'\n');
  const pass=label=>{report.steps.push(label);save();console.log(label)};
  const app=createStudio({demo:false,agentOptions:replay?{file:null}:{}});
  await new Promise(r=>app.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+app.address().port+'/';
  async function api(route,body){
    const r=await fetch(base+'api/'+route,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
    const data=await r.json();assert(r.ok,data.error);return data;
  }
  const browser=await openBrowser(),page=await browser.newPage({viewport:{width:1920,height:1080}});
  page.on('pageerror',e=>report.errors.push(e.message.slice(0,140)));
  page.setDefaultTimeout(22000);
  const shot=name=>page.screenshot({path:path.join(dir,name+'.png')});
  async function until(read,timeout=390000){
    const end=Date.now()+timeout;
    while(Date.now()<end){const val=await read();if(val)return val;await wait(450)}
    throw Error('等待超时');
  }
  // Observe normal playback in the local test document. Keep WebAudio output
  // unmodified. Capture only duration, progress, and completion of our cue.
  await page.addInitScript(()=>{
    const observed=globalThis.playcraftAudioProbe=[];
    if(typeof AudioBufferSourceNode!=='function')return;
    const proto=AudioBufferSourceNode.prototype,orig=proto.start;
    proto.start=function(...args){
      const {buffer,context}=this;
      if(buffer&&Math.abs(buffer.duration-.85)<.035){
        const event={duration:buffer.duration,start:context.currentTime,rate:buffer.sampleRate,channels:buffer.numberOfChannels};
        observed.push(event);
        this.addEventListener('ended',()=>{event.end=context.currentTime;event.elapsed=event.end-event.start},{once:true});
      }
      return orig.apply(this,args);
    };
  });
  try{
    const p=replay?(await api('state')).projects[0]:(await api('projects',{name:'星环奖励联调',kind:'jelly',build:false})).project;
    assert.equal(path.dirname(p.directory),path.join(home,'projects'));
    const prefix='projects/'+p.id+'/';
    const agent=()=>api(prefix+'agent/state');
    const turn=async()=>{const s=await agent();return s.sessions[0]?.turns[0]};
    const rootFile='assets/scripts/game/GameRoot.ts';
    await page.goto(base+'agent?workspace='+p.id+'&view=dist');
    await page.locator('#chat-input').waitFor();
    if(!replay){
      const cli=await until(async()=>{const c=(await agent()).cli;return c&&!c.checking&&c},45000);
      assert(cli.installed&&cli.authenticated&&cli.models.length>0);
      report.cli={version:cli.version,models:cli.models.length};save();
      const button=page.locator('[aria-label="Agent 权限"]').first();
      if(!(await button.innerText()).includes('需要时确认')){
        await button.click();await page.getByText('需要时确认',{exact:true}).last().click();
      }
      await page.locator('#chat-input').fill(prompt);
      await page.locator('#chat-send[data-action=send]').click();
      const offered=await until(async()=>{const t=await turn();return t&&!['running','queued'].includes(t.status)&&t});
      assert.equal(offered.status,'approval',offered.error||offered.answer);assert(!offered.approval.questions);
      assert.equal(offered.proposedChanges.length,3);
      const paths=offered.proposedChanges.map(r=>r.path);
      assert(paths.includes(rootFile));
      assert(paths.some(n=>/^assets\/resources\/aigc\/images\/mintplanet-[0-9a-f]{10}\.png$/.test(n)));
      assert(paths.some(n=>/^assets\/resources\/aigc\/audio\/orbitcue-[0-9a-f]{10}\.wav$/.test(n)));
      assert.equal(snapshot(p.directory),p.sourceHash);
      assert.equal((await api('state')).jobs.length,0);
      const ui=page.locator('[data-action=approve]');await ui.waitFor();await shot('approval');
      pass('真实回合同时提议两件资源与 GameRoot.ts，确认前工作树和构建队列均未变化');
      await ui.click();
      const t=await until(async()=>{const v=await turn();return ['completed','failed','approval','cancelled'].includes(v.status)&&v});
      assert.equal(t.status,'completed',t.error||t.approval?.detail);
      report.turn={id:t.id,model:t.model,jobId:t.jobId,checkpoint:t.checkpointId,source:t.afterHash,answer:t.answer,
        changes:t.changes.map(c=>c.path),tools:t.activity.filter(a=>a.type==='tool').map(a=>({tool:a.tool,status:a.status}))};
      assert.equal(t.assets.length,2);
      assert.equal(t.afterHash,snapshot(p.directory));
      const source=fs.readFileSync(path.join(p.directory,rootFile),'utf8');
      const tasks=require('../server/media-store.cjs').load().tasks;
      report.assets=t.assets.map(item=>{
        const task=tasks.find(row=>row.id===item.taskId);
        assert(task?.drawing&&task.settings.engine==='codex-design');
        const bytes=fs.readFileSync(path.join(p.directory,item.path));
        assert.equal(sha(bytes),item.hash);
        assert(source.includes(item.resource),'源码必须引用已提交的资源');
        fs.writeFileSync(path.join(dir,path.basename(item.path)),bytes);
        const count=task.settings.layerCount||task.settings.noteCount;
        assert(count>=(item.kind==='image'?6:4));
        return {kind:item.kind,name:path.basename(item.path),sha256:item.hash,size:bytes.length,count};
      });
      fs.writeFileSync(path.join(dir,'GameRoot.ts'),source);
      pass('资源索引包含两份自定义设计，文件摘要一致，实际游戏入口引用两件资源');
      const j=(await api('state')).jobs.find(x=>x.id===t.jobId);
      assert.equal(j.status,'success');assert.equal(j.sourceHash,t.afterHash);
      pass('Cocos 编译成功，源文件和构建编号可追溯到同一次批准');
    }
    const frame=page.locator('iframe[data-job-id="'+report.turn.jobId+'"][data-ready=true]').first();
    await frame.waitFor();await wait(1400);await shot('game');
    const cue=async()=>Promise.all(page.frames().map(f=>f.evaluate(()=>globalThis.playcraftAudioProbe||[]).catch(()=>[]))).then(r=>r.flat());
    assert.equal((await cue()).length,0);
    const hud=await verifyJelly(page,{frame,goal:28,turns:12,dir,prefix:'reward'});
    report.play={goal:hud.goal,remaining:hud.remaining};
    assert.equal(hud.remaining,11);pass('真实游戏的首个触控前未播放奖励音，点击果冻后剩余 11 步');
    await wait(1400);report.play.cues=await cue();save();
    assert.equal(report.play.cues.length,1,'没有观测到唯一的奖励声音起播');
    assert(report.play.cues[0].elapsed>.7,'音频未自然播放至结尾');
    await frame.click({position:{x:30,y:100}});await wait(400);assert.equal((await cue()).length,1);
    pass('首击触发 WebAudio 并播放到结束，第二次触控没有重复播放');
    assert.deepEqual(report.errors,[]);assert.equal(snapshot(p.directory),report.turn.source);
    pass('网页与游戏均无脚本错误，实机触控后源码摘要未改变');
  }catch(e){report.error=e.message?.slice(0,400);save();await shot('failure').catch(()=>{});throw e}
  finally{await browser.close();app.stop()}
}
run().catch(e=>{console.error(e.stack.slice(0,550));process.exitCode=1});
