'use strict';
// A browser-only fixture, independent of project storage and the Studio server.
const { openBrowser } = require('./browser.cjs');
const { compareFrames } = require('../server/reference-compare.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('playwright-core/lib/utilsBundle');
const out = path.resolve(__dirname, '../.local/p0compare');
const scene = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<style>
*{box-sizing:border-box}body{margin:0;background:#122644;color:#f6fbfa;font:17px 'Microsoft YaHei',sans-serif}
main{height:640px;padding:35px 25px;background:linear-gradient(150deg,#192b50,#0e1a32);text-align:center}
h1{font-size:32px;margin:15px 0 5px}small{color:#95d9ef;letter-spacing:3px}
.track{height:305px;background:#0b192d;border:2px solid #2d597c;border-radius:28px;position:relative;margin:36px auto}
.track i,.track span{position:absolute;width:48px;height:48px;border-radius:50%;transform:translate(-50%,-50%)}
.track i{border:2px dashed #70c4c6}.track span{background:#ffbc48;box-shadow:0 0 0 9px #ffbc4820,inset 0 -9px #ea8434}
button{background:#7af3ce;color:#091f39;border:none;border-radius:16px;width:100%;height:65px;font:bold 24px 'Microsoft YaHei',sans-serif}
output{display:block;margin:12px auto;color:#e5ebff}
</style>
<main><small>ORBIT RELAY</small><h1>轨道接力</h1>
<div class="track"><i></i><i></i><i></i><span></span></div>
<button>前进</button><output></output></main>
<script>
const points=[[22,74],[76,54],[37,22]];
function place(node,i){node.style.left=points[i][0]+'%';node.style.top=points[i][1]+'%'}
document.querySelectorAll('i').forEach(place);
let stage=0;
function draw(){
  place(document.querySelector('span'),stage);
  document.querySelector('output').textContent='抵达第 '+(stage+1)+' 站 · 共 3 站';
  if(stage===2)document.querySelector('button').textContent='已抵达';
}
document.querySelector('button').onclick=()=>{
  if(!window.frozen)stage=Math.min(stage+1,2);
  draw();
};
draw();
</script></html>`;

function save(name, data) {
  fs.writeFileSync(path.join(out, name), data);
  return name;
}

async function capture(browser, name, deviceScaleFactor, frozen = false) {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 }, deviceScaleFactor });
  try {
    await page.route('**/*', route => route.abort());
    await page.setContent(scene);
    await page.evaluate(value => { window.frozen = value; }, frozen);
    const frames = [];
    for (let i = 0; i < 3; i++) {
      if (i) await page.locator('button').click({ timeout: 5000 });
      const bytes = await page.screenshot({ type: 'png', animations: 'disabled' });
      assert.equal(bytes.readUInt32BE(16), 360 * deviceScaleFactor);
      save(name + '-' + i + '.png', bytes);
      frames.push({ atMs: i * 750, bytes });
    }
    assert.match(await page.locator('output').textContent(), frozen ? /第 1 站/ : /第 3 站/);
    return frames;
  } finally {
    await page.close();
  }
}

const jelly = (...states) => states.map((name, i) => ({
  atMs: i * 750, bytes: fs.readFileSync(path.resolve(__dirname, '../docs/evidence/playtest/jelly-' + name + '.png')),
}));

async function report(name, reference, actual) {
  const { contactSheet, pairs, ...details } = await compareFrames(reference, actual);
  if (contactSheet) {
    const png = PNG.sync.read(contactSheet);
    assert.ok(png.width <= 976 && png.height <= 1948);
    details.contactSheet = save(name + '.png', contactSheet);
  }
  details.pairs = pairs.map(({ heatmap, ...pair }) => {
    PNG.sync.read(heatmap);
    return { ...pair, heatmap: save(name + '-' + pair.atMs + '-diff.png', heatmap) };
  });
  console.log(name, details.score, details.usable, details.summary);
  return details;
}

async function pipeline() {
  process.env.PLAYCRAFT_HOME = path.join(out, 'isolated');
  const { captureHtml, captureBuild } = require('../server/reference-capture.cjs');
  const { analyzeMedia } = require('../server/reference-media.cjs');
  const options = { width: 360, height: 640, times: [0, 750, 1500],
    actions: [250, 980].map(atMs => ({ type: 'tap', atMs, x: 0.5, y: 0.77 })) };
  const reference = await captureHtml(Buffer.from(scene), options);
  const runs = {};
  for (const name of ['frozen', 'working']) {
    const dir = path.join(out, 'build-' + name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), name === 'working' ? scene :
      scene.replace('let stage=0;', 'let stage=0;window.frozen=true;'));
    const actual = await captureBuild(dir, options);
    runs[name] = await report('html-' + name, reference.frames, actual.frames);
    runs[name].events = actual.events;
    runs[name].captureWarnings = actual.warnings;
  }
  const image = await analyzeMedia(reference.frames[0].bytes, { name: 'orbit.png' });
  runs.image = await report('image', image.frames, [reference.frames[0]]);
  const media = fs.readFileSync(path.resolve(__dirname, '../docs/evidence/playtest/jelly-ending.mp4'));
  const video = await analyzeMedia(media, { name: 'jelly-ending.mp4', times: [1000, 8054, 9993] });
  runs.video = await report('video', video.frames, video.frames.map(({ atMs }) => ({ atMs, bytes: video.frames[0].bytes })));
  save('pipeline.json', JSON.stringify({ options, runs }, null, 2) + '\n');
  for (const run of [runs.frozen, runs.working]) {
    assert.equal(run.events.filter(e => e.name === 'click' && e.source === 'captureHost').length, 2);
  }
  assert.equal(runs.frozen.motion.score, 0);
  assert.ok(runs.working.motion.score >= 99);
  assert.equal(runs.frozen.requiresReview, true);
  assert.equal(runs.working.requiresReview, false);
  assert.ok(runs.working.score > runs.frozen.score);
  assert.equal(runs.image.score, 100);
  assert.equal(runs.video.pairs.length, 3);
  assert.equal(runs.video.motion.score, 0);
  console.log('4 组跨模块验证通过', path.join(out, 'pipeline.json'));
}

async function main() {
  fs.mkdirSync(out, { recursive: true });
  save('scene.html', scene);
  if (process.argv.includes('--pipeline')) return pipeline();
  const browser = await openBrowser();
  let ref, high, frozen;
  try {
    ref = await capture(browser, 'orbit-reference', 1);
    high = await capture(browser, 'orbit-high', 2);
    frozen = await capture(browser, 'orbit-frozen', 1, true);
  } finally {
    await browser.close();
  }
  const jellyRef = jelly('before', 'after', 'win');
  const results = {
    identical: await report('identical', ref, ref),
    doubleResolution: await report('double-resolution', ref, high),
    stopped: await report('stopped', ref, frozen),
    missing: await report('missing', ref, [high[0], high[2]]),
    ending: await report('ending', jellyRef, jelly('before', 'after', 'loss')),
    repeated: await report('repeated', jellyRef, jelly('before', 'before', 'before')),
  };
  save('report.json', JSON.stringify({
    note: '时间戳为测试计划采样点。接触图每行依次为参考、作品、热图。果冻使用仓库已有的离线试玩截图。',
    results,
  }, null, 2) + '\n');
  assert.equal(results.identical.score, 100);
  assert.ok(results.doubleResolution.score > 85);
  assert.equal(results.stopped.motion.score, 0);
  assert.ok(results.stopped.score < results.doubleResolution.score);
  assert.equal(results.missing.usable, false);
  assert.equal(results.missing.motion.transitions.length, 0);
  assert.ok(results.ending.pairs.at(-1).local);
  assert.match(results.ending.summary, /局部差异/);
  assert.equal(results.repeated.motion.score, 0);
  console.log('6 组验证通过', path.join(out, 'report.json'));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
