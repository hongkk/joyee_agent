
'use strict';
// Exercise each skill's primary action from the real portal with a private
// workspace. No Codex turn, remote provider, or existing project is used.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {execFileSync}=require('node:child_process');
const base=path.resolve(__dirname,'../.local/skills');
fs.mkdirSync(base,{recursive:true});
const temp=fs.mkdtempSync(path.join(base,'workflows-'));
process.env.PLAYCRAFT_HOME=temp;
const {createStudio}=require('../server/index.cjs');
const {openBrowser}=require('../scripts/browser.cjs');
const catalog=require('./catalog.json');
async function main() {
  const app=createStudio({demo:false});
  app.listen(0,'127.0.0.1');
  let browser,source;
  const steps=[],errors=[],posted=[];
  try{
    await once(app,'listening');
    const origin='http://127.0.0.1:'+app.address().port;
    const api=async(url,data)=>{
      const r=await fetch(origin+url,data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{});
      const value=await r.json();assert.ok(r.ok,url+' '+value.error);
      return value;
    };
    const create=async name=>(await api('/api/projects',{name,kind:'jelly',build:false})).project;
    const project=await create('技能入口验收'),other=await create('果冻参考工程');
    const root='/api/projects/'+project.id+'/';
    const url=origin+'/agent?workspace='+project.id+'&environment=local&view=skills';
    let list=await api(root+'skills/list');
    const change=async data=>{
      list=await api(root+'skills/update',{...data,expectedLockHash:list.lockHash,expectedDeclarationHash:list.declarationHash,
        expectedSettingsHash:list.settingsHash});
    };
    const names=list.available.map(r=>r.id);
    await change({action:'import-builtins',names});
    for(const entryKey of names)await change({action:'set-enabled',entryKey,enabled:true});
    assert.equal(list.skills.filter(r=>r.enabled).length,20);
    const file=path.join(temp,'input.webm');
    const encoder=process.env.FFMPEG_PATH&&path.isAbsolute(process.env.FFMPEG_PATH)?process.env.FFMPEG_PATH:'ffmpeg';
    execFileSync(encoder,['-v','error','-f','lavfi','-i','testsrc2=size=160x96:rate=15:duration=1.6',
      '-an','-c:v','libvpx-vp9','-g','4','-threads','1',file],{windowsHide:true,timeout:20000});
    const video={name:'input.webm',mimeType:'video/webm',buffer:fs.readFileSync(file)};
    browser=await openBrowser();
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(r.method()==='POST')posted.push(new URL(r.url()).pathname)});
    page.on('response',r=>{if(r.status()>=400&&r.url().startsWith(origin))errors.push(r.status()+' '+new URL(r.url()).pathname)});
    page.setDefaultTimeout(9000);
    const module=view=>page.locator('.pc-module[data-view="'+view+'"]');
    const modal=page.locator('.pc-skills-dialog[open]').last();
    const chat=page.locator('#conversation');
    const response=(route,timeout=18000)=>page.waitForResponse(r=>r.url()===origin+root+route&&r.request().method()==='POST',{timeout});
    const ordered=[...catalog].sort((a,b)=>{
      const order=['audio','image','sprite','model','library','pipeline','guard','i18n','export','references','convert',
        'environment','recommend','video','compare','playtest','density','adaptation'];
      return order.indexOf(a.action)-order.indexOf(b.action);
    });
    const requested=new Set(process.argv.slice(2));
    for(const s of ordered){
      const {id,action}=s;
      if(requested.size&&!requested.has(action)&&!(action==='pipeline'&&['playtest','density','adaptation','export'].some(a=>requested.has(a))))continue;
      try{
        await page.goto(url);
        await module('skills').locator('article[data-id="'+id+'"] .sk-skill-name').click();
        await modal.locator('.sk-md').waitFor();
        const command=modal.locator('[data-action="command"]');
        const step=async()=>{
          if(action==='export'){
            const analysis=response('skills/inspect');
            await modal.locator('[data-action=inspect]').click();
            const body=await(await analysis).json();
            assert.ok(body.current);
            const {previews,channels}=body.details;
            assert.ok(previews.length>=2&&previews.every(p=>p.sameSource&&p.bytes>0&&p.kind==='预览'));
            assert.equal(channels.length,0);
            await modal.locator('tbody tr').filter({hasText:'applovin'}).first().waitFor();
            await modal.locator('[data-close]').click();
            await command.click();
            await module('export').locator('button:visible').first().waitFor();
            return {opened:'export',preview:previews.map(f=>({id:f.id,bytes:f.bytes})),deliveries:channels.length};
          }
          if(action==='pipeline'){
            const build=response('build');
            await command.click();
            const job=await(await build).json();
            await module('preview').waitFor();
            for(let i=0;i<120;i++){
              const latest=(await api('/api/state?brief')).jobs.find(j=>j.id===job.id);
              if(latest.status==='success'){
                assert.ok(latest.previews?.length||latest.artifacts?.length);
                return {buildId:job.id,status:latest.status,files:(latest.previews||latest.artifacts).map(f=>f.filename)};
              }
              if(latest.error)throw Error(latest.error);
              await delay(1000);
            }
            throw Error('预览编译超时');
          }
          await command.click();
          if(['audio','image','model','sprite'].includes(action)){
            const studio=page.locator('.pm-studio');
            await studio.locator('[name=prompt]').waitFor();
            assert.equal(await studio.locator('[name=provider]').inputValue(),'local');
            await studio.locator('[name=prompt]').fill(({audio:'清脆的金币音效',image:'蓝色水晶',model:'金币',sprite:'金币星星和灯笼'})[action]);
            if(id==='playcraft-model-adaptation')await studio.locator('[name=scale]').fill('0.5');
            const sent=response('media/local');
            await studio.locator('[data-act=generate]').first().click();
            const saved=(await(await sent).json()).items;
            assert.ok(saved.length>0&&saved.every(f=>f.size>0));
            const bytes=await(await fetch(origin+root+'media/file?id='+saved[0].id)).arrayBuffer();
            assert.equal(bytes.byteLength,saved[0].size);
            if(action==='image')source=saved[0];
            return {provider:'local',saved:saved.length,firstFile:saved[0].name,bytes:bytes.byteLength};
          }
          if(action==='library'){
            assert.ok(source,'素材库用例需要先生成图片');
            const picker=page.locator('.pm-picker');
            await picker.locator('.pm-card[data-id="'+source.id+'"] [data-act=select]').check();
            await picker.locator('[data-act=import]').click();
            const imported=response('media/import');
            await page.locator('[data-act=accept]').last().click();
            const paths=(await(await imported).json()).files.map(f=>f.path);
            assert.equal(paths.length,1);
            await picker.waitFor({state:'hidden'});
            return {imported:paths};
          }
          if(['references','convert'].includes(action)){
            await page.locator('.pg-card-face[data-key="'+other.id+'"]').hover();
            await page.locator('[data-pg=pick][data-key="'+other.id+'"]').click();
            const form=page.locator('form.pg-form').last();
            await form.locator('[name=include]').check();
            const target='assets/scripts/game/GameRoot.ts';
            await form.locator('[name=file][value="'+target+'"]').check();
            await form.getByRole('button',{name:'引用到对话'}).click();
            await chat.locator('.chat-chip').getByText(s.title,{exact:true}).waitFor();
            await chat.locator('.chat-upload [title="GameRoot.ts"]').waitFor();
            if(id==='playcraft-remix-references')await page.screenshot({path:path.join(temp,'reference.png')});
            assert.match(await chat.locator('#chat-input').inputValue(),/果冻参考工程/);
            await chat.locator('.chat-upload [data-action=remove-upload]').click();
            await chat.locator('.chat-upload [title="GameRoot.ts"]').waitFor({state:'detached'});
            return {reference:target,skill:s.title,submitted:false};
          }
          if(action==='recommend'){
            await modal.locator('input').fill('为试玩广告加入背景音乐');
            await modal.locator('[data-action=search]').click();
            await modal.locator('[data-action=choose][data-id=playcraft-audio-generation]').click();
            await chat.locator('.chat-chip').getByText('音频设计与生成',{exact:true}).waitFor();
            return {recommendation:'playcraft-audio-generation'};
          }
          if(action==='video'||action==='compare'){
            await modal.locator('[data-a]').setInputFiles(video);
            if(action==='compare')await modal.locator('[data-b]').setInputFiles(video);
            await modal.locator('[data-action=analyze]').click();
            await modal.locator('tbody tr').first().waitFor();
            const samples=await modal.locator('tbody tr').count();
            assert.equal(samples,8);
            await modal.locator('[data-action=attach]').click();
            await chat.locator('.chat-chip').getByText(s.title,{exact:true}).waitFor();
            return {samples,attached:true};
          }
          if(['density','adaptation','playtest'].includes(action)){
            const preview=module('preview');
            await preview.locator('.pt-size').waitFor();
            if(action==='playtest'){
              await preview.locator('[data-pt=jelly]').click();
              const started=response('playtest/run');
              await preview.locator('[data-pt=record]').click();
              const runId=(await(await started).json()).active.id;
              for(let attempt=0;attempt<150;attempt++){
                const {runs}=await api(root+'playtest/list');
                const run=runs.find(r=>r.id===runId);
                if(!run){await delay(1000);continue}
                assert.ok(run.ok,run.error);
                assert.equal(run.steps.passed,run.steps.total);
                assert.ok(run.steps.passed>3);
                const {details}=await api(root+'skills/inspect',{id});
                const saved=details.runs.find(r=>r.id===runId);
                assert.ok(saved&&saved.url);
                const download=await fetch(origin+saved.url);
                assert.ok(download.ok);
                const bytes=Buffer.from(await download.arrayBuffer());
                assert.equal(bytes.subarray(4,8).toString(),'ftyp');
                assert.equal(saved.bytes,bytes.length);
                assert.equal(createHash('sha256').update(bytes).digest('hex'),saved.sha256);
                const report=await api(run.reportUrl);
                assert.ok(report.dryRun?.ok);
                const events=report.events.map(e=>e.name);
                assert.ok(events.includes('CHALLENGE_STARTED')||events.includes('action2'));
                return {runId,dryRun:report.dryRun.ok,steps:run.steps,endingReached:!!run.endingReached,
                  events:[...new Set(events)],bytes:saved.bytes,sha256:saved.sha256};
              }
              throw Error('录制超时');
            }
            return {controls:'playtest viewport'};
          }
          if(action==='i18n'){
            await module('files').locator('.monaco-editor .view-line').filter({hasText:'loading_title'}).first().waitFor();
            return {opened:'src/theme/i18n.runtime.json5',key:'loading_title'};
          }
          if(action==='environment'){
            await page.locator('.pc-shell-form').getByText('@playcraft/devkit',{exact:true}).waitFor();
            return {opened:'environment'};
          }
          if(action==='guard'&&!requested.size){
            const tracking=module('tracking');
            await tracking.getByText(/源码检查.*6\/6/).first().waitFor();
            await tracking.getByText(/DISPLAYED/).first().waitFor();
            return {opened:'tracking',required:6,observed:'DISPLAYED'};
          }
          const v=({guard:'tracking'})[action];
          assert.ok(v,'缺少测试 '+action);
          await module(v).waitFor();
          await module(v).locator('button:visible').first().waitFor();
          assert.ok((await module(v).innerText()).trim().length>10);
          return {opened:v};
        };
        const evidence=await step();
        steps.push({id,action,evidence});
        console.log('OK',id,JSON.stringify(evidence));
      }catch(e){
        const display=(await page.locator('body').innerText().catch(()=>'')).slice(-560);
        await page.screenshot({path:path.join(temp,id+'.png')}).catch(()=>{});
        console.log('FAILED',id,e.message.slice(0,560),display);
        errors.push(id+' '+e.message.slice(0,240));
      }
    }
    assert.ok(!posted.some(p=>p.endsWith('/agent/turn')||p.endsWith('/media/generate')));
    const results={steps,errors,modelRequests:0,remoteMediaRequests:0};
    fs.writeFileSync(path.join(temp,'report.json'),JSON.stringify(results,null,2));
    assert.deepEqual(errors,[]);
    if(!requested.size){
      assert.equal(steps.length,20);
      fs.writeFileSync(path.join(base,'workflows.json'),JSON.stringify(results,null,2));
      fs.copyFileSync(path.join(temp,'reference.png'),path.join(base,'skills-reference.png'));
    }
  }finally{console.log(temp);await browser?.close();app.stop()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
