'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const base = path.resolve(__dirname, '../.local/playtest');
fs.mkdirSync(base, { recursive: true });
process.env.PLAYCRAFT_HOME = fs.mkdtempSync(path.join(base, 'unit-'));
const rt = require('../server/playtest.cjs');
const p = require('../server/project.cjs');
assert.equal(p.home, process.env.PLAYCRAFT_HOME);
const project = { id: p.shortId() };
const other = { id: p.shortId() };
const sample = { steps: [{ action: 'tap', x: 0, y: 1 }, { action: 'assert', event: 'CHALLENGE_STARTED' }] };

test('playtest checks replay actions, applies numeric defaults and retains no unrelated fields', () => {
  const plan = rt.normalizePlan({ extra: true, steps: [
    { action: 'tap', x: 0, y: 1, comment: 'drop' },
    { action: 'drag', x: 0, y: .2, x2: .95, y2: 1 },
    { action: 'press', key: 'ArrowDown' },
    { action: 'wait', ms: 45 },
    { action: 'assert', event: 'playcraftInit' },
    { action: 'snapshot' },
  ] });
  assert.deepEqual(plan, { width: 390, height: 844, dpr: 1, steps: [
    { action: 'tap', x: 0, y: 1, ms: 50 },
    { action: 'drag', x: 0, y: .2, x2: .95, y2: 1, ms: 350 },
    { action: 'press', key: 'ArrowDown', ms: 60 },
    { action: 'wait', ms: 45 },
    { action: 'assert', event: 'playcraftInit', ms: 2000 },
    { action: 'snapshot' },
  ] });
});

test('playtest rejects unsupported actions and points with 1-based step numbers', () => {
  for (const invalid of [
    { action:'text' }, { action:'press',key:'Tab' }, { action:'tap', x: -.1, y:.2 },
    { action:'tap', x:.4, y:1.1 }, { action:'tap', x:0, y:NaN },
    { action:'wait',ms:0 }, { action:'drag',x:0,y:0 }, { action:'assert',event:'' },
  ]) assert.throws(() => rt.normalizePlan({steps:[...sample.steps, invalid]}), /第 3 步/);
});

test('playtest limits duration, viewport, DPR and step volume', () => {
  for (const invalid of [
    {steps:[]}, {steps:new Array(241).fill({action:'wait',ms:1})},
    {steps:new Array(5).fill({action:'wait',ms:30000})}, {steps:new Array(13).fill({action:'snapshot'})},
    {...sample,dpr:4}, {...sample,width:10}, {...sample,width:2000,height:2000,dpr:2},
  ]) assert.throws(() => rt.normalizePlan(invalid), p.AppError);
});

test('SDK callback aliases require the right channel, source and event name', () => {
  const start = rt.expectation('onPlaycraftChallengeStart','applovin-2CLICK');
  const real = {source:'trackingEvent',name:'CHALLENGE_STARTED',channel:'AppLovin'};
  assert.deepEqual(rt.matchEvent([real],start),real);
  assert.equal(rt.matchEvent([{...real,source:'studioHost'}],start),undefined);
  assert.equal(rt.matchEvent([{...real,channel:'Mintegral'}],start),undefined);
  assert.equal(rt.matchEvent([{...real,name:'CTA_CLICKED'}],start),undefined);
  assert.equal(rt.matchEvent([{source:'studioHost',name:'install'}],rt.expectation('onPlaycraftInstall','applovin')),undefined);
  const progress=rt.expectation('onPlaycraftChallengeProgress','applovin');
  assert.equal(rt.matchEvent([real],progress),undefined);
  assert.equal(rt.matchEvent([{...real,name:'CHALLENGE_SOLVED'}],progress),undefined);
  assert.equal(rt.matchEvent([{...real,name:'CHALLENGE_PASS_25'}],progress).name,'CHALLENGE_PASS_25');
  assert.throws(()=>rt.expectation('onPlaycraftChallengeProgress','mintegral'),p.AppError);
  assert.throws(()=>rt.expectation('onPlaycraftChallengeSuccess','inmobi'),p.AppError);
  assert.throws(()=>rt.expectation('onPlaycraftChallengeFinish','inmobi'),p.AppError);
  assert.equal(rt.matchEvent([{...real,name:'install'}],rt.expectation('install','applovin')),undefined);
  const end = {...real,name:'ENDCARD_SHOWN'};
  assert.equal(rt.endingReached([end],'applovin-2CLICK'),true);
  assert.equal(rt.endingReached([end],'mintegral'),false);
  assert.equal(rt.endingReached([{...end,source:'studioHost'}],'applovin'),false);
  assert.equal(rt.endingReached([{...end,name:'action5',channel:'Mintegral'}],'mintegral'),true);
  assert.equal(rt.endingReached([{...end,name:'Gameplay_Complete',channel:'InMobi'}],'inmobi'),false);
  assert.equal(rt.endingReached([{source:'playcraftFinish',name:'playcraftFinish'}],'inmobi'),true);
});

test('video export preserves aspect ratio and checks duration, resolution and frame rate', () => {
  const source = {width:360, height:640};
  assert.deepEqual(rt.exportSpec({}, source), {quality:'720p', frameRate:30,duration:10,width:720,height:1280,renderMode:'offline'});
  assert.equal(rt.exportSpec({quality:'2160p',frameRate:60,duration:60},source).height,3840);
  assert.equal(rt.exportSpec({quality:'480p'}, {width:640,height:360}).width,854);
  for (const invalid of [{duration:4},{duration:61},{quality:'8k'},{frameRate:90},{renderMode:'other'}]) {
    assert.throws(() => rt.exportSpec(invalid, source), p.AppError);
  }
});

test('playtest persists one independent draft per project and never changes a source snapshot', () => {
  assert.equal(rt.getPlan(project.id), null);
  rt.putPlan(project.id, sample);
  assert.deepEqual(rt.getPlan(project.id), rt.normalizePlan(sample));
  assert.equal(rt.getPlan(other.id), null);
  assert.equal(fs.existsSync(p.dirOf(project.id)), false);
  assert.throws(() => rt.getPlan('missing'), p.AppError);
  assert.throws(() => rt.readReport(project.id, 'missing'), p.AppError);
});

test('playtest requires a successful build of the selected project and channel', async () => {
  const job = { id:p.shortId(), projectId:project.id, status:'success', artifacts:[{id:'applovin'}] };
  assert.throws(() => rt.run({project:other,job,plan:sample}), /找不到/);
  assert.throws(() => rt.run({project,job:{...job,status:'running'},plan:sample}), /构建成功/);
  assert.throws(() => rt.run({project,job,channel:'google',plan:sample}), /渠道/);
  assert.throws(() => rt.run({project,job,plan:sample,record:'yes'}), p.AppError);
  const ctrl = new AbortController();
  ctrl.abort();
  assert.throws(() => rt.run({project,job,plan:sample,signal:ctrl.signal}), /取消/);
  await assert.rejects(() => rt.cover({project:other,job}), /找不到/);
  await assert.rejects(() => require('../scripts/browser.cjs').openBrowser({dpr:4}), /DPR/);
});

test('playtest incomplete writes after shutdown become retryable failures, never completed videos', () => {
  const id = p.shortId();
  const dir = path.join(p.home, 'playtest', project.id, id);
  fs.mkdirSync(dir, {recursive:true});
  p.jsonWrite(path.join(dir,'pending.json'), {
    id, projectId:project.id, mode:'record', ok:false, steps:{passed:0,total:2}, created:Date.now(),
  });
  assert.equal(rt.listRuns(project.id).find(r=>r.id===id).status, 'failed');
  assert.equal(rt.listRuns(project.id).find(r=>r.id===id).url, undefined);
  assert.match(rt.readReport(project.id,id).error, /中断/);
  assert.throws(()=>rt.readReport(other.id,id), p.AppError);
});

test('playtest media is project-bound, hash checked, and supports byte ranges', async () => {
  const id = p.shortId();
  const dir = path.join(p.home, 'playtest', project.id, id);
  fs.mkdirSync(dir, {recursive:true});
  const bytes = Buffer.from('unit-test-media-container');
  const media = path.join(dir, 'playtest.mp4');
  fs.writeFileSync(media, bytes);
  p.jsonWrite(path.join(dir,'report.json'), {
    id, projectId:project.id, ok:true, mode:'record', video:{sha256:p.sha(bytes),bytes:bytes.length}, created:Date.now(),
  });
  function read(range, owner = project) {
    return rt.handle({req:{method:'GET',headers:{range}},op:'runs/'+id+'/playtest.mp4',
      project:owner,url:new URL('http://localhost/'),send:(mime,data,status,headers)=>({mime,data,status,headers})});
  }
  assert.deepEqual((await read('bytes=1-3')).data, bytes.subarray(1,4));
  assert.deepEqual((await read('bytes=-4')).data, bytes.subarray(-4));
  assert.equal((await read('bytes=5-')).status,206);
  assert.equal((await read('bytes=9999-')).status,416);
  await assert.rejects(()=>read(null,other), p.AppError);
  const current = () => rt.listRuns(project.id).find(r=>r.id===id);
  assert.ok(current().url);
  fs.writeFileSync(media, Buffer.alloc(bytes.length, 70));
  assert.equal(current().url,undefined);
  assert.equal(current().ok,false);
  assert.equal(current().status,'failed');
  await assert.rejects(()=>read(), /已改变/);
  fs.renameSync(media, path.join(dir,'moved.mp4'));
  assert.match(current().error,/已丢失/);
  assert.equal(current().url,undefined);
  fs.writeFileSync(media, bytes);
  assert.ok(current().ok && current().url);
  assert.deepEqual((await read('bytes=0-1')).data,bytes.subarray(0,2));
});

test('playtest missing output is surfaced as a failed report, never a URL', async () => {
  const job = { id:p.shortId(), projectId:project.id, status:'success', artifacts:[{id:'applovin', filename:'sample.html'}] };
  const updates = [];
  const result = await rt.run({project,job,plan:sample,record:true,onUpdate:s=>updates.push(s)});
  assert.equal(result.status,'failed');
  assert.ok(!result.url && !result.ok);
  assert.equal(updates[0].status,'checking');
  assert.equal(updates.at(-1).status,'failed');
  assert.ok(rt.readReport(project.id,result.id).error);
});
