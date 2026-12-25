'use strict';
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { fixture } = require('./qa-playtest-fixture.cjs');
const { project, job, home, state } = fixture();
const rt = require('../server/playtest.cjs');
const { sha, dirOf } = require('../server/project.cjs');
const runtime = require('../server/runtime.cjs');

async function verify() {
  const plan = {
    width: 390, height: 844, steps: [
      { action: 'assert', event: 'playcraftInit' },
      { action: 'tap', x: 0.428, y: 0.56 },
      { action: 'wait', ms: 520 },
      { action: 'assert', event: 'CHALLENGE_STARTED' },
      { action: 'snapshot' },
      { action: 'wait', ms: 290 },
    ],
  };
  console.log('Independent smoke project', home);
  const result = await rt.run({ project, job, plan, record: true, onUpdate: e => console.log(e.detail) });
  console.log(result);
  const report = rt.readReport(project.id, result.id);
  if (!result.ok) console.log(report);
  assert.equal(result.ok, true);
  assert.equal(result.endingReached, false);
  assert.equal(report.dryRun.steps.passed, 6);
  assert.equal(report.steps.passed, 6);
  assert.ok(report.events.some(e => e.name === 'CHALLENGE_STARTED'));
  const directory = path.join(home, 'playtest', project.id, result.id);
  const media = path.join(directory, 'playtest.mp4');
  const temporary = path.join(directory,'moved-for-qa.mp4');
  assert.equal(result.sha256, sha(fs.readFileSync(media)));
  fs.renameSync(media,temporary);
  let missingRecording;
  try {
    missingRecording = rt.listRuns(project.id).find(row => row.id === result.id);
    assert.equal(missingRecording.ok,false);
    assert.equal(missingRecording.url,undefined);
    assert.match(missingRecording.error,/已丢失/);
  } finally {
    fs.renameSync(temporary,media);
  }
  const restored = rt.listRuns(project.id).find(row => row.id === result.id);
  assert.equal(restored.url,result.url);
  assert.equal(restored.sha256,result.sha256);
  assert.equal(report.trace[4].snapshot.sha256, sha(fs.readFileSync(path.join(directory, 'step-5.jpg'))));
  const broken = structuredClone(plan);
  broken.steps[3] = { action: 'assert', event: 'NEVER_OBSERVED', ms: 200 };
  const fail = await rt.run({ project, job, plan: broken, record: true, savePlan: false });
  assert.equal(fail.ok, false);
  assert.equal(fail.steps.passed, 3);
  assert.match(fail.error, /第 4 步失败/);
  assert.ok(!fail.url);
  const query = (op,id) => runtime.handle({
    project,data:state,dir:dirOf(project.id),req:{method:'GET'},op,json:row=>row,
    url:new URL('http://localhost/?id='+encodeURIComponent(id || '')),
  });
  const task = (await query('tasks')).items.find(t=>t.source==='playtest' && t.runId===fail.id);
  assert.ok(task && task.status==='failed');
  const taskEvents = (await query('task',task.id)).events;
  assert.deepEqual(taskEvents.map(row=>row.status),['completed','completed','completed','failed']);
  assert.match(taskEvents[3].detail,/NEVER_OBSERVED/);
  assert.deepEqual(rt.getPlan(project.id), rt.normalizePlan(plan));
  const [a, b] = await Promise.all([rt.cover({project,job}), rt.cover({project,job})]);
  assert.ok(a.length > 3000);
  assert.deepEqual(a, b);
  const cancel = await rt.run({ project, job, plan, onUpdate(e) {
    if (e.status === 'running') {
      assert.throws(()=>rt.run({project,job,plan}), /正在试玩/);
      rt.cancel(project.id, e.id);
    }
  }});
  assert.equal(cancel.status, 'cancelled');
  const ffmpeg = process.env.FFMPEG_PATH;
  process.env.FFMPEG_PATH = path.join(home,'missing-local-ffmpeg.exe');
  try {
    const missing = await rt.run({project,job,plan,record:true});
    assert.ok(!missing.url && !missing.ok);
    assert.match(missing.error, /FFmpeg/);
  } finally {
    if (ffmpeg) process.env.FFMPEG_PATH = ffmpeg;
    else delete process.env.FFMPEG_PATH;
  }
  const runs = rt.listRuns(project.id);
  assert.equal(runs.length, 4);
  assert.equal(runs.filter(r => r.url).length, 1);
  fs.writeFileSync(path.join(home, 'results.json'), JSON.stringify({runs,coverBytes:a.length,missingRecording,restored:restored.sha256,taskEvents}, null, 2));
  console.log('Verified dry-run, MP4, SDK event, snapshot, failure at step 4, cached cover and cancellation');
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
