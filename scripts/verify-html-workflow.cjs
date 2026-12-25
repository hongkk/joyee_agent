'use strict';
// Isolated browser exercise. Only --account sends the indicated reference to
// the local signed-in Codex CLI. It neither targets nor changes a live studio.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {once}=require('node:events');
const {setTimeout:wait}=require('node:timers/promises');
const args=process.argv.slice(2);
const flag=k=>args.find(x=>x.startsWith('--'+k+'='))?.split('=').slice(1).join('=');
const sample=flag('file');
const account=args.includes('--account'),inspect=args.includes('--inspect'),controlled=args.includes('--controlled');
assert(sample&&/\.(html?|zip)$/i.test(sample)&&[account,inspect,controlled].filter(Boolean).length===1,
  '使用 --file=本机授权材料 和 --inspect、--account 或 --controlled 之一。只有 --account 使用账号额度。');
const dest=fs.mkdtempSync(path.resolve(__dirname,'../.local/html-'));
const out=s=>path.join(dest,s);
process.env.PLAYCRAFT_HOME=out('home');
const {createStudio}=require('../server/index.cjs');
const {openBrowser}=require('./browser.cjs');
const P=require('../server/project.cjs');
const report={version:require('../package.json').version,mode:account?'account':inspect?'inspect':'controlled',tests:[],errors:[]};
const json=()=>fs.writeFileSync(out('result.json'),JSON.stringify(report,null,2));
function pass(name,detail){report.tests.push({name,detail});console.log(new Date().toISOString(),name,JSON.stringify(detail||{}).slice(0,160));json()}
async function until(read,timeout=100000){
  const end=Date.now()+timeout;
  for(;;){
    const val=await read();if(val)return val;
    assert(Date.now()<end,'等待超时。');
    await wait(900);
  }
}
const runtime={
  status:()=>({installed:true,authenticated:true,models:[{id:'controlled-images',image:true}]}),
  async inspect(){return this.status()},stop(){},release(){},
  async run({input,tools,callTool}){
    if(inspect)throw new Error('只检查上传时不应调用模型');
    const parts=input(true),prompt=parts[0].text;
    const id=report.ref.id;
    if(report.registered){
      assert(prompt.includes('routeResults')&&prompt.includes('整局验收未通过'));
      const proof=await callTool('read_reference_route',{id,route:0});
      assert(!JSON.parse(proof.text).ok&&proof.pictures.length===4);
      assert.deepEqual(JSON.parse(proof.text).frames.map(f=>f.subject),['original','build','original','build']);
      assert.deepEqual(proof.pictures.map(f=>f.subarray(0,3).toString('hex')),['89504e','ffd8ff','89504e','ffd8ff']);
      report.feedback=true;
      pass('失败原因和两组原件及作品快照返回下一轮，沿用固定目标',{frames:proof.pictures.length});
      return {text:JSON.stringify({answer:'已依据离线反馈尝试调整，仍需复核。',changes:[
        {path:'assets/scripts/game/Sheet.ts',before:'  art(parent,0,-155,160,270,270);',after:'  art(parent,0,-153,160,270,270);'}
      ],
      build:true,playtest:[],question:''})};
    }
    assert(prompt.includes('批量')&&prompt.includes('SKILL/SKILL.md'));
    assert(!prompt.includes('用 Cocos Graphics、Label'));
    pass('受控回调收到原图索引、技能和指引',{images:parts.length-1,tools:tools.map(t=>t.name)});
    const mods=JSON.parse(await callTool('read_reference_module',{id})).modules;
    const main=JSON.parse(await callTool('read_reference_module',{id,section:mods[0].section}));
    assert(main.text.length>0);
    const page=await callTool('list_reference_textures',{id,offset:0});
    const data=JSON.parse(page.text);
    assert(data.textures.length&&page.pictures.length);
    const kit=JSON.parse(await callTool('prepare_reference_textures',{id}));
    if(report.ref.soundCount)assert.equal(kit.sounds.length,report.ref.soundCount);
    let action=report.ref.actions[0]||{type:'tap',x:.5,y:.5,atMs:530};
    const probe=await callTool('survey_reference',{id,width:450,height:800,actions:[action],times:[0,2120,3700],useForComparison:true});
    assert(probe.pictures.length>=2);
    pass('受控工具回传可阅读的原件操作截图',{pictures:probe.pictures.length,main:main.name});
    const row={goal:'progress',width:450,height:800,readyMs:2800,untilMs:4000,
      actions:[{...action,atMs:480}],snapshots:[1500,3800]};
    if(row.actions[0].type==='tap')delete row.actions[0].durationMs;
    const planned=JSON.parse(await callTool('prepare_reference_routes',{id,routes:[row]}));
    assert.deepEqual(planned.goals,['进度']);
    report.registered=true;
    const root='assets/scripts/game/GameRoot.ts';
    const before='  private startGame(): void {';
    const after='  private startGame(): void {\n    if (this.uiRoot) { void testOriginal(this.uiRoot); sdk.playcraftInteractive(); return; }';
    const code=[
      "import { Node } from 'cc';",
      "import { loadArt, art } from '"+kit.helper+"';",
      "export async function testOriginal(parent: Node) {",
      "  await loadArt([0,1,2,3]);",
      ...Array.from({length:4},(_,i)=>'  art(parent,'+i+','+(i%2===0?-155:155)+','+(i<2?160:-160)+',270,270);'),
      "}"
    ].join('\n');
    return {text:JSON.stringify({answer:'隔离纹理验收，四张贴图。',changes:[
      {path:root,before:"import { sdk }",after:"import { testOriginal } from './Sheet';\nimport { sdk }"},
      {path:root,before,after},{path:'assets/scripts/game/Sheet.ts',before:'',after:code}
    ],build:true,playtest:[],question:''})};
  }
};
async function run(){
  console.log('独立验收目录',path.basename(dest),report.mode);
  const app=createStudio({demo:false,agentOptions:account?{}:{runtime}});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const site='http://127.0.0.1:'+app.address().port;
  let browser,page,watch;
  const shot=async n=>page.screenshot({path:out(n+'.png'),animations:'disabled',timeout:14000});
  async function api(k,body){
    const r=await fetch(site+'/api/'+k,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
    const j=await r.json();assert(r.ok,j.error);return j;
  }
  try{
    const kind=flag('kind')||'starter';
    const p=(await api('projects',{name:'独立测试 · 原图与玩法',kind,build:false})).project;
    const b='projects/'+p.id+'/';
    report.projectId=p.id;
    browser=await openBrowser();
    page=await browser.newPage({viewport:{width:1680,height:960},locale:'zh-CN'});
    page.on('pageerror',e=>report.errors.push(e.message.slice(0,240)));
    await page.goto(site+'/agent?workspace='+p.id+'&view=dist');
    await page.locator('#chat-input').waitFor();
    await page.locator('input[data-upload]').setInputFiles(path.resolve(sample));
    await until(async()=>{
      const err=page.locator('.chat-notices [role=alert]');
      if(await err.count())throw Error(await err.first().innerText());
      return (await page.locator('.rf-chip').count())===1;
    },180000);
    const list=await api(b+'references/list');
    const ref=await api(b+'references/detail?id='+list.items[0].id);
    const r=ref.replica;
    assert.ok(r?.textureCount>0&&r?.moduleCount>0,JSON.stringify(ref.warnings));
    assert.equal(ref.textures.length,r.textureCount);
    assert(ref.frames.length>0);
    report.ref={id:ref.id,kind:r.format,source:P.sha(fs.readFileSync(sample)),textures:r.textureCount,soundCount:r.soundCount,
      moduleCount:r.moduleCount,sceneCount:r.sceneCount,actions:ref.actions,frames:ref.frames.length,wide:r.survey?.length||0,clips:r.clips?.length};
    pass('通过真实对话附件上传并解析',report.ref);
    for(const t of ref.textures){
      const f=await fetch(site+t.url);
      assert.equal(f.status,200);assert.equal(f.headers.get('content-type'),t.mime);
      assert.equal(P.sha(Buffer.from(await f.arrayBuffer())),t.sha256);
    }
    pass('逐张核对纹理字节与内容类型',{count:ref.textures.length});
    await page.locator('.rf-chip [data-action=reference-edit]').first().click();
    if(controlled)await page.locator('[data-round="1"]').click();
    if(r.soundCount){
      const check=page.locator('[data-reuse-sounds]');
      assert(await check.isChecked());
      if(controlled){
        await check.uncheck();
        await page.locator('[data-reuse-mode=never]').click();
        assert(await check.isDisabled());
        await page.locator('[data-reuse-mode=auto]').click();
        assert(!await check.isChecked());
        await check.check();
      }
    }
    if(controlled&&r.textureCount&&ref.frames.length)assert(await page.locator('[data-record-replica]').isChecked());
    await shot('reference');
    await page.locator('[data-rf=save]').click();
    await page.locator('[data-rf=save]').waitFor({state:'hidden'});
    if(inspect)return;
    const msg=flag('message')||'帮我复刻这个可玩广告';
    const latest=async()=> (await api(b+'agent/state')).sessions[0]?.turns.at(-1);
    await page.locator('#chat-input').fill(msg);
    const send=page.locator('#chat-send[data-action=send]');
    await until(()=>send.isEnabled(),90000);
    await shot('draft');
    await send.click();
    let prev='';
    const t=await until(async()=>{
      const t=await latest();
      if(!t)return;
      const a=t.activity.at(-1);
      const key=[t.status,a?.id,a?.status,a?.characters,t.jobId].join('/');
      if(prev!==key){
        prev=key;
        console.log(new Date().toISOString(),t.status,a?.title,(a?.detail||'').slice(0,140));
      }
      assert.notEqual(t.status,'approval','需要人工确认，请查阅当前请求');
      if(['completed','failed','cancelled'].includes(t.status))return t;
    },3600000);
    Object.assign(report,{model:t.model,effort:t.effort,accountCalls:t.codexTurnIds?.length,
      status:t.status,turnId:t.id,warning:t.warning,error:t.error,answer:t.answer,
      replica:t.replica,git:t.git,comparison:t.comparisonState,builds:t.jobIds,
      scores:t.comparisons?.map(c=>({score:c.score,reason:c.reviewReasons,views:c.views,usage:c.usageCount})),
      tools:t.activity.map(a=>a.tool).filter(Boolean)});
    await shot('turn');
    json();
    assert.equal(t.status,'completed',t.error);
    assert.equal(t.replica.importedCount,ref.textures.length);
    assert.equal(t.replica.importedSounds,t.replica.requestedSounds);
    if(t.replica.importedSounds){
      for(const clip of ref.sounds){
        assert.equal(P.sha(fs.readFileSync(path.join(P.dirOf(p.id),clip.path))),clip.sha256);
        assert.equal(JSON.parse(fs.readFileSync(path.join(P.dirOf(p.id),clip.path+'.meta'))).importer,'audio-clip');
      }
      pass('核对导入音频字节与 AudioClip 元数据',{count:t.replica.importedSounds});
    }
    assert(t.replica.readModules.length>0);
    assert.equal(t.git.status,'committed');
    assert(t.comparisons?.length);
    assert(t.replica.usedCount>=2,'未观测到足够的真实原图纹理');
    if(controlled){
      assert(report.feedback);
      const rr=t.comparisons.map(c=>c.routeReport);
      assert.equal(rr.length,2);
      assert(rr.every(r=>!r.ok&&r.origin==='model'&&r.results[0].snapshots.length===2));
      assert.equal(rr[0].routeHash,rr[1].routeHash);
      assert(rr[0].results[0].baselineId&&Number.isFinite(rr[0].results[0].score));
      assert.equal(rr[0].results[0].baselineId,rr[1].results[0].baselineId);
      assert.notEqual(rr[0].jobId,rr[1].jobId);
      assert.equal(rr[1].jobId,t.jobId);
      const rows=(await api(b+'references/routes?id='+ref.id)).items;
      assert.deepEqual(rows,[rr[1],rr[0]]);
      pass('进度目标未完成，两次真实构建均检出，记录不可换题',{reports:rows.length});
      assert.equal(t.replica.usedCount,4);assert.equal(t.comparisonState,'review');
      assert(t.playtest?.ok,t.playtest?.error||'未返回最终作品的手势录像');
      const clip=await fetch(site+t.playtest.url);
      const bytes=Buffer.from(await clip.arrayBuffer());
      assert(clip.ok&&P.sha(bytes)===t.playtest.sha256);
      pass('同一手势录制最终作品，核对 MP4',{steps:t.playtest.steps,bytes:bytes.length});
    }
    const state=await api('state');
    const job=state.jobs.find(j=>j.id===t.jobId);
    assert.equal(job.status,'success');
    assert.equal(job.gitCommit,t.git.id);
    assert.equal(job.sourceHash,P.snapshot(P.dirOf(p.id)));
    pass('提交、源码和最终构建一致',{commit:t.git.id,job:t.jobId});
    const key=t.replica.receipt?.sha256;
    assert(key,'未找到本轮执行记录');
    const receipt=await fetch(site+'/api/'+b+'references/receipt?id='+t.id+'&sha256='+key);
    assert(receipt.ok&&/attachment/i.test(receipt.headers.get('content-disposition')));
    const archive=Buffer.from(await receipt.arrayBuffer());
    assert.equal(P.sha(archive),key);
    const files=require('fflate').unzipSync(archive);
    const read=k=>JSON.parse(Buffer.from(files[k]).toString());
    assert.equal(read('playcraft.config.json').gitCommit,t.git.id);
    assert.equal(read('.playcraft/acceptance/result.json').usageCount,t.replica.usedCount);
    assert.equal(read('.playcraft/source/textures.json').length,ref.textures.length);
    if(controlled){
      assert.deepEqual(read('.playcraft/playtest/routes.json'),t.replica.routes);
      assert.deepEqual(read('.playcraft/acceptance/routes-2.json'),t.comparisons[1].routeReport);
      assert(read('.playcraft/playtest/plan.json').steps.some(s=>s.action==='drag'||s.action==='tap'));
      assert.equal(read('.playcraft/playtest/recording.json').id,t.playtest.id);
    }
    if(ref.sounds?.length)assert.equal(read('.playcraft/source/audio.json').imported,t.replica.importedSounds);
    assert(files['AGENTS.md']&&files['.playcraft/skills/playable-template-guard/SKILL.md']);
    assert(!Object.keys(files).some(n=>/\.(html?|js|png|zip)$/.test(n)));
    fs.writeFileSync(out('receipt.zip'),archive);
    pass('回合执行记录下载、完整性、技能与构建核验',{bytes:archive.length,files:Object.keys(files).length});
    const related=await api(b+'references/history?id='+ref.id);
    assert(related.items.some(x=>x.subject==='build'&&x.jobId===job.id&&x.referenceId===ref.id&&x.id===t.comparisons.at(-1).id));
    assert.deepEqual(report.errors,[]);
    pass('网页完成，实际可见纹理与验收结果',{observed:t.replica.usedCount,state:t.replica.state,score:t.comparisons.at(-1)?.score});
  }catch(e){
    report.failure=String(e.message).slice(0,400);
    if(page)await shot('failure').catch(()=>{});
    throw e;
  }finally{
    json();await browser?.close().catch(()=>{});app.stop();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
