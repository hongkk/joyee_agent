'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const base = path.resolve(__dirname,'../.local/p0media');
fs.mkdirSync(base,{recursive:true});
process.env.PLAYCRAFT_HOME = fs.mkdtempSync(path.join(base,'unit-'));
const { analyzeMedia } = require('../server/reference-media.cjs');
const visual = require('../server/reference-media-visual.cjs');
const { makeReferenceSamples } = require('../scripts/test-reference-media.cjs');
const { png,webm } = makeReferenceSamples();

test('reference files reject empty, oversized, active and spoofed inputs before opening a browser', async () => {
  await assert.rejects(analyzeMedia(Buffer.alloc(0)),{status:400});
  await assert.rejects(analyzeMedia(Buffer.alloc(100_000_001)),{status:413});
  for (const [bytes,options] of [
    [Buffer.from('<svg onload="alert(1)"></svg>'),{mime:'image/png'}],
    [Buffer.from('<script>throw 1</script>'),{name:'sample.mp4'}],
    [png,{name:'sample.jpg'}], [png,{mime:'video/mp4'}],
    [webm,{name:'sample.html'}], [webm,{mime:'text/html'}],
  ]) await assert.rejects(analyzeMedia(bytes,options), {status:415});
});

test('invalid millisecond lists and nonzero image positions fail before decoding', async () => {
  for (const times of [false,1,'1',[-1],[1.5],[NaN],[Infinity],['2'],[null],[180001],new Array(3),Array(13).fill(0)]) {
    await assert.rejects(analyzeMedia(webm,{times}),{status:400});
  }
  await assert.rejects(analyzeMedia(png,{times:[1]}),{status:400});
});

test('a header-only MediaRecorder result reports missing frames before browser launch', async () => {
  const headerOnly = Buffer.concat([webm.subarray(0,36),Buffer.alloc(74)]);
  await assert.rejects(analyzeMedia(headerOnly,{name:'recorded.webm'}),{status:422,message:/未找到视频帧/});
});

test('cancellation works without a browser for valid files and accepted MIME aliases', async () => {
  const signal = AbortSignal.abort();
  const aborted = {name:'AbortError',status:499};
  await assert.rejects(analyzeMedia(webm,{name:'jump.WEBM',mime:'video/webm; codecs=vp8',signal}),aborted);
  await assert.rejects(analyzeMedia(new Uint8Array(png),{mime:'application/octet-stream',signal}),aborted);
  await assert.rejects(analyzeMedia(png,{name:'jump.PNG',times:[0],signal}),aborted);
});

test('adaptive schedules cover the whole clip, bound cost and retain a large change', () => {
  for (const duration of [1,3,10,500,999,4000,15000,90100,180000]) {
    const {times,count} = visual.schedule(duration);
    assert.equal(times[0],0);
    assert.equal(times.at(-1),duration);
    assert.ok(times.length <= 49 && count <= 12 && count >= Math.min(4,duration));
    assert.ok(times.every((t,i) => Number.isInteger(t) && (!i || times[i-1] < t)));
    const cut = times[Math.floor(times.length / 3)];
    const picked = visual.select(times.map(atMs => ({atMs,change:{
      score:atMs === cut ? .8 : .01, possibleCut:atMs === cut,
    }})),count).map(s => s.atMs);
    assert.equal(picked.length,count);
    assert.equal(picked[0],0);
    assert.equal(picked.at(-1),duration);
    assert.ok(picked.includes(cut));
  }
});

function patch(x, y, color = 'ffce67ff') {
  const width = visual.gridWidth;
  const data = Buffer.alloc(width * visual.gridHeight * 4,Buffer.from('143560ff','hex'));
  for (let r=y;r<y+10;r++) {
    const i = (r*width + x) * 4;
    data.fill(Buffer.from(color,'hex'),i,i+40);
  }
  return data;
}

test('visible color clusters and shifts distinguish a moving accent from a scene change', () => {
  const a = patch(2,31), b = patch(34,15,'ffce68ff');
  const first = visual.describe(a), second = visual.describe(b);
  assert.equal(first.composition.detail,'左下');
  assert.deepEqual(visual.combinedPalette([first,second]),['#143560','#FFCE67']);
  const delta = visual.difference(a,b);
  assert.ok(!delta.possibleCut && delta.changedPct > 5 && delta.changedPct < 8);
  const shift = visual.motion(first.colors,second.colors);
  assert.equal(shift.color,'#FFCE67');
  assert.ok(shift.dxPct > 40 && shift.dyPct < -30);
  assert.equal(visual.difference(a,a).changedPct,0);
  assert.equal(visual.motion(first.colors,first.colors),null);
  assert.equal(visual.difference(a,Buffer.alloc(a.length,255)).possibleCut,true);
});

test('fully transparent pixels are excluded from colors and opacity', () => {
  const result = visual.describe(Buffer.alloc(visual.gridWidth * visual.gridHeight * 4));
  assert.deepEqual(result.palette,[]);
  assert.equal(result.composition.opacity,0);
  assert.deepEqual(result.composition.bands,['透明','透明','透明']);
});
