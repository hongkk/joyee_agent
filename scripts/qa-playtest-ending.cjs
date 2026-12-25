'use strict';
// End-to-end recording of the supplied Jelly release. Clear the original
// groups top to bottom so random pieces falling into the top cannot move the
// unplayed groups. Do not read or alter the engine, random seed or score.
const { fixture } = require('./qa-playtest-fixture.cjs');
const { project, job, home } = fixture();
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openBrowser } = require('./browser.cjs');
const { position } = require('./playtest.cjs');
const { measureJellyScreenshot } = require('./qa-jelly.cjs');
const { sha } = require('../server/project.cjs');
const rt = require('../server/playtest.cjs');

function buildPlan(channel) {
  const width=390, height=844;
  const {x,y,d}=position(width,height);
  const steps=[];
  const event = name=>steps.push({action:'assert',event:name,ms:1800});
  const tap = (x,y,ms=760)=>steps.push({action:'tap',x:x/width,y:y/height},{action:'wait',ms});
  event('playcraftInit');
  // Pick cells outside the eventual CTA and retry rectangles. The board can
  // finish early if several new random pieces join the original group.
  for (const i of [0,2,3,10,12,17,26,29,24]) {
    tap(x+(i%6+.5)*d,y+(Math.floor(i/6)+.5)*d);
    if (i===0) event('onPlaycraftChallengeStart');
  }
  event('onPlaycraftChallengeSuccess');
  event('onPlaycraftChallengeFinish');
  steps.push({action:'snapshot'});
  const factor = Math.min(width/720,height/930,1.3*Math.max(width,height)/1440);
  tap(width/2,height/2+factor*105,330);
  event('onPlaycraftInstall');
  event('install');
  tap(width/2,height/2+factor*220,600);
  if (channel==='applovin') event('onPlaycraftRetry');
  steps.push({action:'snapshot'});
  return {width,height,dpr:1,steps};
}
async function verify(channel) {
  const plan=buildPlan(channel);
  const row=await rt.run({project,job,channel,record:true,plan});
  const report=rt.readReport(project.id,row.id);
  const directory=path.join(home,'playtest',project.id,row.id);
  console.log(channel,row.id,row.status,row.steps,row.error||report.video?.durationMs);
  assert.ok(row.ok,row.error);
  assert.equal(row.sha256,sha(fs.readFileSync(path.join(directory,'playtest.mp4'))));
  for (const pass of [report.dryRun,report]) {
    assert.equal(pass.steps.passed,plan.steps.length);
    assert.ok(pass.endingReached);
    const matches=pass.trace.filter(t=>t.observed?.source==='trackingEvent').map(t=>t.observed.name);
    assert.deepEqual(matches,channel==='applovin'
      ? ['CHALLENGE_STARTED','CHALLENGE_SOLVED','ENDCARD_SHOWN','CTA_CLICKED','CHALLENGE_RETRY']
      : ['action2','action3','action5','action4']);
    const host=pass.trace.find(t=>t.observed?.name==='install');
    assert.equal(host.observed.source,'studioHost');
    assert.equal(pass.events.filter(e=>e.source==='studioHost' && e.name==='install').length,1);
    assert.equal(pass.events.filter(e=>['CTA_CLICKED','action4'].includes(e.name)).length,1);
  }
  const shots=report.trace.filter(t=>t.snapshot).map(t=>t.snapshot);
  assert.equal(shots.length,2);
  const browser=await openBrowser();
  try {
    const page=await browser.newPage({offline:true});
    const readings=[];
    for (const [i,shot] of shots.entries()) {
      const bytes=fs.readFileSync(path.join(directory,shot.name));
      assert.equal(sha(bytes),shot.sha256);
      const data=await measureJellyScreenshot(page,bytes,i?'goal':'result');
      console.log(channel,shot.name,data.text,data.score);
      assert.ok(data.confident,JSON.stringify(data));
      assert.equal(data.value,i?28:'win');
      readings.push(data);
    }
    return {...row,artifactHash:report.artifactHash,events:report.events,video:report.video,
      plan:report.plan,dryRun:{steps:report.dryRun.steps,endingReached:report.dryRun.endingReached,events:report.dryRun.events},
      keyframes:shots,readings};
  } finally { await browser.close(); }
}
(async()=>{
  console.log('Isolated complete-game recordings:',home);
  const report=[];
  for (const channel of ['applovin','mintegral']) {
    report.push(await verify(channel));
    fs.writeFileSync(path.join(home,'ending.json'),JSON.stringify(report,null,2));
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
