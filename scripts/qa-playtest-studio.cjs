'use strict';
// Full integration: actual /agent shell, chat composer, preview diagnostics,
// project service and artifact panel. This test leaves the CLI deliberately
// unavailable so no model requests or account access are necessary.
const path = require('node:path');
const fs = require('node:fs');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { fixture } = require('./qa-playtest-fixture.cjs');
const { project, job, home } = fixture();
const { createStudio } = require('../server/index.cjs');
const { openBrowser } = require('./browser.cjs');
const { verifyJelly, measureJellyScreenshot } = require('./qa-jelly.cjs');
const { sha } = require('../server/project.cjs');
const ending = process.argv[2] === 'ending';

async function verify() {
  const app = createStudio({demo:false,agentOptions:{file:null}});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  const base = 'http://127.0.0.1:' + app.address().port;
  const url = base + '/agent?workspace=' + project.id + '&view=preview';
  const errors = [];
  const blocked = [];
  const browser = await openBrowser();
  const page = await browser.newPage({viewport:{width:1500,height:940}});
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message.slice(0,300)));
  page.on('response',response=>{
    if (response.status()>=400) blocked.push([new URL(response.url()).pathname, response.status()]);
  });
  const frame = page.locator('#tool-content iframe:visible').first();
  const panel = page.locator('.pc-playtest');
  const decoded = [];
  let endAt;
  async function seek(video,time) {
    await video.evaluate(async (el,t)=>{
      el.muted=true;
      el.pause();
      if (el.readyState < 1) await new Promise(resolve=>el.addEventListener('loadedmetadata',resolve,{once:true}));
      el.currentTime=t;
    },time);
    for(let n=0;n<80;n++) {
      if (await video.evaluate(v=>!v.seeking && v.readyState>=2)) return;
      await page.waitForTimeout(100);
    }
    throw new Error('不能定位到视频关键帧');
  }
  async function decode(video,time,kind,expected) {
    await seek(video,time);
    const png = await video.evaluate(el=>{
      const output = document.createElement('canvas');
      output.width=el.videoWidth;
      output.height=el.videoHeight;
      output.getContext('2d').drawImage(el,0,0);
      return output.toDataURL('image/png').split(',')[1];
    });
    const data=await measureJellyScreenshot(page,Buffer.from(png,'base64'),kind);
    assert.ok(data.confident && data.value===expected,JSON.stringify(data));
    decoded.push({time,...data});
  }
  const click = name => panel.locator('[data-pt="'+name+'"]').click();
  const shot = name => page.screenshot({path:path.join(home,name+'.png')});
  const details = page.locator('.wk-diagnostics');
  async function openDrawer() {
    if (await panel.isVisible()) return;
    if (!await details.evaluate(el=>el.open)) await details.locator('summary').click();
    await details.locator('[data-wk="record"]').click();
    await panel.waitFor();
  }
  console.log('Full UI evidence:',home);
  try {
    await page.goto(url);
    await frame.waitFor({timeout:20000});
    const hud = await verifyJelly(page,{frame,goal:28,turns:12,dir:home,prefix:'fresh'});
    await openDrawer();
    await click('assistant');
    const input=page.locator('#chat-input');
    await input.waitFor();
    for (let n=0;n<30 && !(await input.inputValue()).includes('试玩计划');n++) await page.waitForTimeout(100);
    assert.match(await input.inputValue(),/试玩计划/);
    if (ending) {
      const [files] = await Promise.all([page.waitForEvent('filechooser'),click('import')]);
      await files.setFiles(path.resolve(__dirname,'../docs/evidence/playtest/plan-applovin.json'));
      await panel.getByText(/已导入 31 步/).waitFor();
    } else await click('jelly');
    await shot('studio-plan');
    await click('record');
    await panel.locator('.pt-progress').waitFor();
    await page.reload();
    await frame.waitFor();
    await openDrawer();
    await click('history-tab');
    const run=panel.locator('.pt-runs button').first();
    await run.waitFor({timeout:ending?90000:45000});
    await run.click();
    await panel.locator('video').waitFor();
    const videos = await (await fetch(base+'/api/projects/'+project.id+'/playtest/list')).json();
    const item = videos.runs[0];
    assert.equal(videos.runs.length,1);
    assert.equal(item.jobId,job.id);
    assert.ok(item.ok && item.url && item.sha256);
    assert.equal(item.endingReached,ending);
    assert.deepEqual(item.steps,ending?{passed:31,total:31}:{passed:6,total:6});
    if (ending) {
      const persisted = await (await fetch(base+item.reportUrl)).json();
      for (const pass of [persisted.dryRun,persisted]) {
        assert.ok(pass.endingReached);
        assert.equal(pass.events.filter(e=>e.source==='studioHost' && e.name==='install').length,1);
        assert.ok(pass.events.some(e=>e.source==='trackingEvent' && e.name==='CHALLENGE_RETRY'));
      }
      endAt=persisted.trace.find(t=>t.snapshot).at/1000;
      await seek(panel.locator('video'),endAt);
      await panel.locator('.pt-facts').scrollIntoViewIfNeeded();
    }
    await shot('studio-recording');
    await click('dist');
    const video = page.locator('.wk-art-display video.wk-art-media');
    await video.waitFor();
    const src=await video.getAttribute('src');
    assert.equal(new URL(src,base).pathname,item.url);
    await video.evaluate(async v=>{v.muted=true;await v.play();});
    for(let n=0;n<50 && !(await video.evaluate(v=>v.currentTime>.1));n++) await page.waitForTimeout(100);
    assert.ok(await video.evaluate(v=>v.currentTime>.1), '产物视频没有开始播放');
    if (ending) {
      await decode(video,item.durationMs/1000-.14,'goal',28);
      await decode(video,endAt,'result','win');
    }
    await shot('studio-artifact');
    const media = Buffer.from(await (await fetch(base+item.url)).arrayBuffer());
    assert.equal(sha(media),item.sha256);
    assert.deepEqual(errors,[]);
    const report={hud:{goal:hud.goal,remaining:hud.remaining},item,errors,blocked,decoded};
    fs.writeFileSync(path.join(home,'studio-qa.json'),JSON.stringify(report,null,2));
    console.log('Passed real /agent, compose, replay, reload, artifact playback and digest',report);
  } catch(e) {
    await shot('studio-failure').catch(()=>{});
    console.error('state',errors,blocked,(await page.locator('body').innerText().catch(()=>''))?.slice(-500));
    throw e;
  } finally {
    await browser.close();
    app.stop();
  }
}
verify().catch(e=>{console.error(e);process.exitCode=1;});
