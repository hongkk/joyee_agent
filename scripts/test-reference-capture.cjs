'use strict';

// Real offline smoke test. All output goes into a new local evidence folder.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { unzipSync, zipSync } = require('fflate');
const { PNG } = require('playwright-core/lib/utilsBundle');
const { root, sha } = require('../server/project.cjs');
const { captureHtml, captureBuild, captureBundle } = require('../server/reference-capture.cjs');
const { buildSource } = require('../server/reference-capture-source.cjs');
const { compareFrames } = require('../server/reference-compare.cjs');

const base = path.join(root, '.local', 'p0capture');
fs.mkdirSync(base, { recursive: true });
const out = fs.mkdtempSync(path.join(base, 'run-'));
console.log('Evidence', out);

function save(name, result) {
  const frames = result.frames.map(({ bytes, ...f }, i) => {
    const file = name + '-' + i + '.png';
    fs.writeFileSync(path.join(out, file), bytes);
    const { width, height } = PNG.sync.read(bytes);
    assert.equal(width, result.width);
    assert.equal(height, result.height);
    return { ...f, file, bytes: bytes.length, sha256: sha(bytes) };
  });
  fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify({ ...result, frames }, null, 2));
  console.log(name, frames.map(f => f.bytes), result.events.map(e => e.name), result.warnings);
  assert(frames.every(f => !f.uniform));
  assert(frames.length && new Set(frames.map(f => f.sha256)).size >= Math.min(2, frames.length),
    '缺少画面或各帧没有发生可见变化');
}

function pixel(frame, x, y) {
  const { width, data } = PNG.sync.read(frame.bytes);
  const offset = 4 * (y * width + x);
  return [...data.subarray(offset, offset + 3)];
}

const fixture = Buffer.from(`<!doctype html><meta charset="utf-8">
<style>body{margin:0;background:#181428;color:white;font:24px sans-serif}
button,div,a{display:grid;place-items:center;position:absolute;left:10%;width:80%;height:20%;font:inherit}
button{top:10%}div{top:40%;background:#4b5eca}a{top:75%;background:#1a3644;color:white}</style>
<button>Start</button><div>Slide</div><a download="never.txt" href="data:text/plain,never">Try</a>
<script>
let checks=0;
try { void parent.document; } catch { checks++; }
try { void localStorage; } catch { checks++; }
try { if (!navigator.serviceWorker) checks++; } catch { checks++; }
if (origin === 'null' && !navigator.onLine && !window.RTCPeerConnection && checks === 3)
  parent.postMessage({type:'playcraftTestIsolated'}, '*');
fetch('https://blocked.invalid/never').catch(() => {});
const slider = document.querySelector('div');
document.querySelector('button').onclick = () => document.body.style.background = '#256646';
slider.onpointerdown = e => slider.setPointerCapture(e.pointerId);
slider.onpointermove = e => {
  if(e.buttons) slider.style.background = e.clientX > innerWidth * .7 ? '#ffbe33' : '#955ece';
};
document.querySelector('a').onclick = () => window.open('https://blocked.invalid/store');
</script>`);

async function testFixture() {
  const result = await captureHtml(fixture, {
    width: 320, height: 480, times: [0, 650, 1250, 1850, 2450],
    actions: [
      { type: 'tap', x: .5, y: .2, atMs: 250 },
      { type: 'drag', x: .15, y: .5, toX: .85, toY: .5, atMs: 950, durationMs: 640 },
      { type: 'tap', x: .5, y: .85, atMs: 2050 },
    ],
  });
  save('fixture', result);
  const names = result.events.map(e => e.name);
  for (const name of ['playcraftTestIsolated', 'blocked:connect-src', 'open', 'download'])
    assert(names.includes(name), '未观察到 ' + name);
  assert.equal(names.filter(n => n === 'pointerup').length, 3);
  assert.deepEqual(pixel(result.frames[0], 0, 0), [24, 20, 40]);
  assert.deepEqual(pixel(result.frames[1], 0, 0), [37, 102, 70]);
  assert.deepEqual(pixel(result.frames[2], 70, 225), [149, 94, 206]);
  assert.deepEqual(pixel(result.frames[3], 70, 225), [255, 190, 51]);
}

async function testTouch() {
  const touch = Buffer.from(`<!doctype html><style>body{background:#153550;color:white;touch-action:none;
    margin:0;height:100vh;display:grid;place-items:center}</style><body>Touch
  <script>
    document.addEventListener('touchstart', e=>{
      if (e.isTrusted && navigator.maxTouchPoints) document.body.style.background = '#168357';
    });
    document.addEventListener('touchmove', e=>{
      if (e.isTrusted && e.touches[0].clientX > 180) document.body.style.background = '#ebba63';
    });
  </script></body>`);
  const result = await captureHtml(touch, {
    width: 240, height: 360, actions: [
      { type: 'tap', x: .4, y: .4, atMs: 200 },
      { type: 'drag', x: .2, y: .5, toX: .9, toY: .5, atMs: 1050, durationMs: 420 },
    ],
  });
  save('touch', result);
  assert.equal(result.pointerType, 'touch');
  assert.deepEqual(pixel(result.frames[0], 0, 0), [21, 53, 80]);
  assert.deepEqual(pixel(result.frames[1], 0, 0), [22, 131, 87]);
  assert.deepEqual(pixel(result.frames[2], 0, 0), [235, 186, 99]);
}

async function testEdgeCases() {
  const summary = {};
  const dir = path.join(out, 'static');
  fs.mkdirSync(dir);
  const html = Buffer.from('<h1>Static</h1><script src="app.js"></script>');
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  const script = path.join(dir, 'app.js');
  fs.writeFileSync(script, `parent.postMessage({type:'playcraftStatic'}, '*');
    parent.postMessage({type:'captureHost',name:'pointerdown'}, '*');
    parent.postMessage({type:'trackingEvent',event:'pointerdown'}, '*');
    throw new Error("private-value-must-stay-in-frame");`);
  const result = await captureBuild(dir, { width: 240, height: 240, times: [0, 300], actions: [] });
  assert.deepEqual(result.actions, []);
  assert(result.events.some(e => e.name === 'playcraftStatic'));
  assert(!result.events.some(e => e.name === 'pointerdown'));
  assert(result.warnings.some(w => w.includes('相同')));
  assert(result.warnings.some(w => w.includes('运行错误')));
  assert(!JSON.stringify(result.warnings).includes('private-value'));
  summary.staticWarnings = result.warnings;
  fs.linkSync(script, path.join(dir, 'linked.js'));
  assert.throws(() => buildSource(dir), /链接/);
  summary.hardLinkRejected = true;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1200);
  try {
    const start = Date.now();
    await assert.rejects(captureHtml(fixture, { signal: ctrl.signal, actions: [], times: [0, 30000] }),
      { name: 'AbortError' });
    summary.cancelledInMs = Date.now() - start;
    assert(summary.cancelledInMs < 15000, '取消没有及时结束采集');
  } finally {
    clearTimeout(timer);
  }
  await assert.rejects(captureHtml(Buffer.from('<!doctype html><body></body>'), { actions: [], times: [0] }),
    { status: 409, message: /空白或单色/ });
  summary.blankRejected = true;
  fs.writeFileSync(path.join(out, 'edges.json'), JSON.stringify(summary, null, 2));
  console.log('edges', summary);
}

async function testPackages(zip) {
  const { unpackPackage } = require('../server/reference-package.cjs');
  const files = {
    'play/开始 试玩.html': Buffer.from(`<!doctype html><meta charset="utf-8">
      <link rel="stylesheet" href="./css/my style.css?v=1">
      <script type="module" src="./scripts/start.js?v=2"></script>
      <body><button>Tap</button></body>`),
    'play/css/my style.css': Buffer.from(`body{margin:0;background:#3762ae}
      button{position:fixed;inset:25%;border:0;background:#ebbe35}`),
    'play/scripts/start.js': Buffer.from(`import { key } from '../lib/module.mjs';
      const data = await fetch('/data/配色.json?cache=2').then(r => r.json());
      document.querySelector('button').onclick = () => {
        document.body.style.background = data[key];
        parent.postMessage({type:'playcraftRelative'}, '*');
      };`),
    'play/lib/module.mjs': Buffer.from("export const key = 'target';"),
    'play/data/配色.json': Buffer.from('{"target":"#40a759"}'),
  };
  const bundle = unpackPackage(zipSync(files));
  const opts = { width: 300, height: 400, actions: [{ type: 'tap', atMs: 350, x: .5, y: .5 }] };
  const result = await captureBundle(bundle, opts);
  save('package-relative', result);
  assert.equal(bundle.entry, '开始 试玩.html');
  assert.deepEqual(pixel(result.frames[0], 0, 0), [55, 98, 174]);
  assert.deepEqual(pixel(result.frames[1], 0, 0), [64, 167, 89]);
  assert(result.events.some(e => e.name === 'playcraftRelative'));
  assert(!result.warnings.some(w => /缺失|运行错误/.test(w)));

  const broken = unpackPackage(zipSync({
    'index.html': Buffer.from(`<h1>Missing</h1><script src="missing.js"></script><script src="bad.js"></script>
      <script>
        Promise.allSettled([fetch('/'), fetch('https://blocked.invalid/never'),
          fetch('file:///nonexistent-playcraft-capture-resource')]).then(statuses => {
          if (statuses.every(s => s.status === 'rejected')) parent.postMessage({type:'playcraftPackageDenied'}, '*');
        });
      </script>`),
    'bad.js': Buffer.from('const = 1'),
  }));
  const bad = await captureBundle(broken, { width: 300, height: 400, times: [0], actions: [] });
  save('package-broken', bad);
  assert(bad.warnings.some(w => w.includes('资源缺失')));
  assert(bad.warnings.some(w => w.includes('运行错误')));
  assert(bad.events.some(e => e.name === 'playcraftPackageDenied'));

  const channels = unzipSync(zip, { filter: f => /_(adikteev|google)\.zip$/.test(f.name) });
  for (const name of ['adikteev', 'google']) {
    const key = Object.keys(channels).find(k => k.endsWith('_' + name + '.zip'));
    assert(key, name + ' 测试包缺失');
    const source = unpackPackage(channels[key]);
    const game = await captureBundle(source, moon);
    checkMoon(name, game, false);
    if (name === 'adikteev') assert(source.files.has('creative.js') && source.files.has('style.css'));
    if (name === 'google') assert(game.events.some(e => e.name.startsWith('blocked:script-src')));
  }
}

const correct = Array.from({ length: 6 }, (_, i) => [i % 2 ? .75 : .25, .53]);
const gestures = [[.5, .76], [.75, .58], [.5, .82], [.5, .7], ...correct, [.5, .82], [.5, .7]];
const moon = {
  width: 375, height: 667,
  actions: gestures.map(([x,y], i) =>
    ({ type: 'tap', x, y, durationMs: 140, atMs: 300 + i * 800 })),
  // Keep the start, failure, first CTA, all six progress states and retry.
  times: [0, ...gestures.map((_, i) => 760 + i * 800).filter((_, i) => i !== 10)],
};

function checkMoon(name, result, sdk) {
  save(name, result);
  const events = result.events;
  assert(events.some(e => e.source === 'playcraftInit'));
  assert.equal(events.filter(e => e.name === 'pointerup').length, 12);
  assert.equal(events.filter(e => e.source === 'captureHost' && e.name === 'open').length, 2);
  const gold = (i, y) => {
    const [r,g,b] = pixel(result.frames[i], 125, y);
    return r > 211 && g > 149 && b < 214;
  };
  assert(gold(0, 507), '开始画面未就绪');
  assert(!gold(1, 507), '开始按钮仍然可见');
  assert(gold(2, 467), '失败后没有重试按钮');
  assert(!gold(4, 467), '重试后仍然显示结算');
  for (let count = 0; count <= 6; count++) {
    const { data, width } = PNG.sync.read(result.frames[4 + count].bytes);
    for (let i = 0; i < 6; i++) {
      const offset = (225 * width + 112 + 30 * i) * 4;
      const [r, g, b] = data.subarray(offset, offset + 3);
      assert.equal(r > 211 && g > 149 && b < 214, i < count, '第 ' + count + ' 盏灯的进度不符');
    }
  }
  assert(gold(10, 467), '胜利后没有重试按钮');
  assert(!gold(11, 467), '胜利后重试没有进入新一局');
  if (sdk) {
    const tracked = events.filter(e => e.source === 'trackingEvent').map(e => e.name);
    for (const name of ['CHALLENGE_STARTED', 'CHALLENGE_FAILED', 'CHALLENGE_SOLVED',
      'CHALLENGE_PASS_25', 'CHALLENGE_PASS_50', 'CHALLENGE_PASS_75'])
      assert(tracked.includes(name), '未观察到 ' + name);
    // adsdk 1.0.31 registers finish and retry via once(), install via on().
    for (const name of ['CHALLENGE_RETRY', 'ENDCARD_SHOWN'])
      assert.equal(tracked.filter(n => n === name).length, 1, name + ' 次数不符');
    assert.equal(tracked.filter(n => n === 'CTA_CLICKED').length, 2);
    assert.equal(events.filter(e => e.name === 'playcraftFinish').length, 4);
  }
}

async function main() {
  await testFixture();
  await testTouch();
  const zip = fs.readFileSync(path.join(root, 'release', 'MoonHarbor-14-channels.zip'));
  if (process.argv.includes('--packages')) await testPackages(zip);
  const files = unzipSync(zip, { filter: file => /_applovin\.html$/.test(file.name) });
  const html = Object.values(files)[0];
  assert(html, '测试包中没有 AppLovin HTML');
  const reference = await captureHtml(html, moon);
  checkMoon('release', reference, true);
  const report = {};
  for (const [flag, name] of [['--build-dir', 'manifest'], ['--cocos-root', 'web-mobile']]) {
    const i = process.argv.indexOf(flag);
    if (i < 0) continue;
    const dir = path.resolve(process.argv[i+1]);
    const rel = path.relative(path.join(root, '.local'), dir);
    assert(rel && !rel.startsWith('..') && !path.isAbsolute(rel), '测试仅接受 .local 下的自有构建副本。');
    const result = await captureBuild(dir, moon);
    checkMoon(name, result, name === 'manifest');
    if (name === 'manifest') assert(result.artifact?.sha256);
    const m = await compareFrames(reference.frames, result.frames);
    assert(m.usable && m.pairs.length === moon.times.length, '参考与构建采样点未全部配对');
    report[name] = { score: m.score, motionScore: m.motion.score, summary: m.summary,
      warnings: m.warnings, pairs: m.pairs.map(p => ({ atMs: p.atMs, score: p.score })) };
    fs.writeFileSync(path.join(out, 'comparison-' + name + '.png'), m.contactSheet);
  }
  if (Object.keys(report).length) fs.writeFileSync(path.join(out, 'comparison.json'), JSON.stringify(report, null, 2));
  if (process.argv.includes('--edge-cases')) await testEdgeCases();
  console.log('PASS', out);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
