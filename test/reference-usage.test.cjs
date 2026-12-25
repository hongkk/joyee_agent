'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const local = path.resolve(__dirname, '../.local');
const output = path.join(local, 'p0compare', 'usage');
process.env.PLAYCRAFT_HOME = path.join(output, 'isolated');
const { captureBuild, captureHtml, captureBundle } = require('../server/reference-capture.cjs');
const { observeTextures } = require('../server/reference-usage.cjs');

const html = Buffer.from('<style>body{background:#135}h1{color:white}</style><h1>Ready</h1>' +
  '<script>setTimeout(()=>{document.body.style.background="#37c"},370)</script>');
const bundle = { entry: 'test.html', html, files: new Map() };
const options = { width: 360, height: 640, times: [0], actions: [] };

test('readiness and texture catalogs are validated before browser launch', async () => {
  for (const readyMs of [-1, 10001, 1.5, '30', NaN, null]) {
    await assert.rejects(captureHtml(html, { readyMs }), /等待时间/);
    await assert.rejects(captureBundle(bundle, { readyMs }), /等待时间/);
  }
  for (const readyMs of [0, 10000]) {
    await assert.rejects(captureHtml(html, { readyMs, signal: AbortSignal.abort() }), { name: 'AbortError' });
  }
  for (const bad of [null, {}, Array(1025), Array(3), [{}], [{ index: -1, stem: 'a' }], [{ stem: 'b', sha256: 1 }],
    [{ stem: 'a', index: 7 }, { stem: 'b', index: 7 }], [{ stem: 'a', sha256: 'bad' }]]) {
    await assert.rejects(captureBuild('/unused', { observeTextures: bad }), { status: 400 });
  }
});

const spriteType = { Type: { FILLED: 3 } };
function sprite(resource, { node = {}, component = {}, transform = {}, opacity, frame } = {}) {
  const spriteFrame = frame || { uuid: resource, texture: { name: 'texture' } };
  return {
    layer: 1, children: [], activeInHierarchy: true,
    worldMatrix: { m00: 1, m01: 0, m02: 0, m04: 0, m05: 1, m06: 0, m12: 40, m13: 50, m14: 0.5, ...transform },
    _uiProps: { uiTransformComp: { width: 12, height: 10, anchorX: .5, anchorY: .5 } },
    getComponent(type) {
      if (type === spriteType) return { spriteFrame, ...component };
      if (type === 'cc.UIOpacity' && opacity !== undefined) return { opacity };
    },
    ...node,
  };
}
function game(children, { camera = {}, rect = {}, hidden = false, missing = false } = {}) {
  const view = { width: 100, height: 100 };
  const canvas = { ...view, getBoundingClientRect: () => ({ ...view, left: 0, top: 0, right: 100, bottom: 100, ...rect }) };
  const render = { ...view, visibility: 1, worldToScreen: (out, input) => Object.assign(out, input), ...camera };
  const scene = { children, renderScene: { cameras: [render] } };
  const cc = { Sprite: spriteType, game: { canvas }, director: { getScene: () => scene },
    resources: { getAssetInfo: path => ({ path }) } };
  const context = { window: { cc: missing ? undefined : cc }, document: { querySelector: () => canvas },
    getComputedStyle: () => ({ opacity: hidden ? '0' : '1' }), innerWidth: 100, innerHeight: 100 };
  // Execute only the application's own observation function in a clean realm.
  return { evaluate(fn) { return require('node:vm').runInNewContext('(' + fn.toString() + ')()', context, { timeout: 400 }); } };
}
const rows = [
  { index: 0, key: 'textures/ui/hero/spriteFrame', sha256: 'a'.repeat(64) },
  { index: 8, path: 'assets/resources/textures/ui/copy.png', sha256: 'a'.repeat(64) },
  { index: 6, path: 'assets/resources/textures/ui/sign.png', sha256: 'b'.repeat(64) },
  { index: 10, stem: 'exit' },
];

test('visible SpriteFrames are deduplicated by resource and content over time, including runtime crops', async () => {
  const usage = observeTextures(rows);
  const hero = sprite('textures/ui/hero/spriteFrame');
  await usage.sample(game([hero, sprite('textures/ui/hero/spriteFrame')]), 0);
  const crop = sprite(null, { frame: { texture: {}, original: { _texture: { uuid: 'textures/ui/sign/texture' } } } });
  await usage.sample(game([sprite('textures/ui/copy/spriteFrame'), crop]), 200);
  const result = usage.result();
  assert.equal(result.observed, true);
  assert.deepEqual(result.indices, [0, 6]);
  assert.deepEqual(result.samples.map(s => s.indices), [[0], [0, 6]]);
  assert.deepEqual(result.samples.map(s => s.matchedSprites), [2, 2]);
  assert.deepEqual(result.samples[1].evidence, { bundle: 2, url: 0, name: 0 });
});

test('disabled, transparent, unprojected, out-of-view and zero-fill Sprites never count', async () => {
  const usage = observeTextures(rows);
  const key = 'textures/ui/hero/spriteFrame';
  const hidden = [
    { node: { activeInHierarchy: false } }, { node: { active: false } }, { node: { isValid: false } },
    { node: { scale: { x: 0, y: 1 } } }, { node: { opacity: 0 } }, { opacity: 0 },
    { component: { color: { a: 0 } } }, { component: { enabled: false } }, { component: { enabledInHierarchy: false } },
    { component: { type: 3, fillRange: 0 } }, { node: { layer: 2 } }, { transform: { m12: -14 } },
    { transform: { m13: 108 } }, { transform: { m14: 1.4 } }, { transform: { m00: 0 } },
    { frame: { uuid: key, texture: null } }, { frame: { uuid: key, texture: { isValid: false } } },
    { node: { active: false, children: [sprite(key)] } }, { opacity: 0, node: { children: [sprite(key)] } },
  ].map(o => sprite(key, o));
  await usage.sample(game(hidden), 0);
  await usage.sample(game([sprite(key)], { camera: { enabled: false } }), 50);
  await usage.sample(game([sprite(key)], { camera: { viewport: { x: .5, y: 0, width: .5, height: 1 } } }), 100);
  await usage.sample(game([sprite(key)], { rect: { left: -60, right: 40 } }), 150);
  assert.equal(usage.result().observed, false);
  assert.ok(usage.result().samples.every(s => s.visibleSprites === 0));
  // Keep a partially visible mirrored Sprite whose centre is outside the screen.
  await usage.sample(game([sprite(key, { transform: { m00: -1, m12: -2 } })]), 200);
  assert.deepEqual(usage.result().indices, [0]);
});

test('URL and unique sprite names work, conflicting resource paths and ambiguous basenames do not', async () => {
  const usage = observeTextures([...rows, { index: 12, key: 'textures/another/hero/spriteFrame' }]);
  const records = [
    sprite(null, { frame: { name: 'hero', texture: {} } }),
    sprite(null, { frame: { name: 'sign', uuid: 'textures/another/sign/spriteFrame', texture: {} } }),
    sprite(null, { frame: { name: 'sign', texture: { nativeUrl: '/textures/another/sign.png' } } }),
  ];
  await usage.sample(game(records), 0);
  assert.equal(usage.result().observed, false);
  assert.match(usage.result().reason, /未能唯一匹配/);
  await usage.sample(game([
    sprite(null, { frame: { name: 'exit', texture: {} } }),
    sprite(null, { frame: { texture: { image: { nativeUrl: 'https://local.invalid/assets/resources/textures/ui/sign.png?v=123' } } } }),
  ]), 50);
  assert.deepEqual(usage.result().indices, [6, 10]);
  assert.deepEqual(usage.result().samples[1].evidence, { bundle: 0, url: 1, name: 1 });
  await usage.sample(game([sprite('textures/ui/exit/spriteFrame')]), 100, 115);
  assert.deepEqual(usage.result().samples[2].indices, [10]);
  assert.equal(usage.result().samples[2].actualAtMs, 115);
});

test('missing or hidden canvas, unsupported game and evaluation failures give unknown without disclosing page text', async () => {
  const usage = observeTextures(rows);
  await usage.sample(game([], { missing: true }), 0);
  await usage.sample(game([], { hidden: true }), 100);
  await usage.sample({ evaluate() { throw new Error('private mock message'); } }, 200);
  await usage.sample({ evaluate() { return { status: 'private mock message' }; } }, 300);
  const result = usage.result();
  assert.equal(result.observed, false);
  assert.equal(result.partial, true);
  assert.deepEqual(result.indices, []);
  assert.match(result.reason, /未知/);
  assert.doesNotMatch(JSON.stringify(result), /private mock/);
  assert.deepEqual(result.samples.map(s => s.status), ['no-scene', 'hidden', 'unknown', 'unknown']);
});

// Opt-in integration checks use existing isolated test builds. No Studio
// instance or project changes are required to run these captures.
if (process.argv.includes('--browser')) {
  fs.mkdirSync(output, { recursive: true });
  const read = (...segments) => JSON.parse(fs.readFileSync(path.join(local, ...segments), 'utf8'));
  function save(label, result, textures) {
    const { textureUsage: usage, warnings, frames } = result;
    frames.forEach(f => fs.writeFileSync(path.join(output, label + '-' + f.atMs + '.png'), f.bytes));
    const keys = usage.indices.map(i => textures[i].key);
    assert.deepEqual(usage.samples.map(s => [s.atMs, s.actualAtMs]), frames.map(f => [f.atMs, f.actualAtMs]));
    const report = { usage, keys, warnings, events: result.events, actions: result.actions,
      times: frames.map(f => [f.atMs, f.actualAtMs]) };
    fs.writeFileSync(path.join(output, label + '.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(label, usage.reason, usage.samples.map(s => [s.atMs, s.visibleSprites, s.matchedSprites, s.indices.length]));
    return keys;
  }
  test('real isolated Cocos build loads 131 resources but uses only four on visible Sprites', async () => {
    const base = 'rescue-assets/cc-dSoGka', atlas = read(base, 'report.json');
    assert.equal(atlas.applovin.loaded.length, 131);
    assert.match(atlas.job, /^[a-f0-9]{12}$/);
    const textures = read('rescue-assets/plan/manifest.json').textures.map((row, index) => ({ ...row, index }));
    const result = await captureBuild(path.join(local, base, 'builds', atlas.job), {
      width: 430, height: 810, times: [0, 750, 1500], actions: [], readyMs: 3000, observeTextures: textures,
    });
    const keys = save('atlas', result, textures);
    const expected = ['sprite-e6f614dade', 'sprite-565ce48ac2', 'itempiece_1_1', 'frame-hand'];
    assert.deepEqual(keys.sort(), expected.map(stem => 'textures/ref-8901130b/' + stem + '/spriteFrame').sort());
    assert.equal(result.textureUsage.observed, true);
    assert.equal(result.textureUsage.samples.length, 3);
  });
  test('current rescue build uses a union of independent on-screen textures', async () => {
    const { id } = read('rescue-game/latest.json');
    assert.match(id, /^[a-f0-9]{12}$/);
    const textures = read('rescue-game/project/src/rescue/inputs.json').textures.map((row, index) => ({
      index, stem: row.key, path: row.path, key: 'textures/rescue/' + row.key + '/spriteFrame', sha256: row.sha256,
    }));
    const dir = path.join(local, 'rescue-game/project/assets/resources/textures/rescue');
    for (const file of fs.readdirSync(dir).sort()) {
      if (!/^(mother|child)(-[a-z]+)?-\d+\.png$/.test(file)) continue;
      const stem = file.slice(0, -4);
      if (textures.some(t => t.stem === stem)) continue;
      textures.push({ index: textures.length, stem, key: 'textures/rescue/' + stem + '/spriteFrame',
        path: 'assets/resources/textures/rescue/' + file,
        sha256: require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex') });
    }
    const result = await captureBuild(path.join(local, 'rescue-game/sandbox/builds', id), {
      ...options, times: [0, 500, 1200, 2100, 3500], readyMs: 3200, observeTextures: textures,
      actions: [{type: 'drag', x: 292/360, y: 333/640, toX: 217/360, toY: 333/640, atMs: 720, durationMs: 310}],
    });
    const keys = save('rescue-' + id, result, textures);
    assert.equal(result.textureUsage.observed, true);
    assert.ok(keys.includes('textures/rescue/logo/spriteFrame'));
    assert.ok(keys.includes('textures/rescue/castle/spriteFrame'));
    assert.ok(keys.some(key => key.includes('/mother-')));
    assert.ok(keys.some(key => key.includes('/child-')));
    assert.ok(keys.length > result.textureUsage.samples[0].indices.length);
    assert.ok(!keys.includes('textures/rescue/fail/spriteFrame'));
    assert.ok(!keys.includes('textures/rescue/door/spriteFrame'));
    assert.ok(result.events.some(e => e.name === 'pointerdown'));
    assert.ok(result.events.some(e => e.name === 'CHALLENGE_STARTED'));
    assert.equal(new Set(keys).size, keys.length);
  });
  test('explicit minimum wait works in isolated HTML and bundle frames', async () => {
    const { PNG } = require('playwright-core/lib/utilsBundle');
    for (const run of [o => captureHtml(html, o), o => captureBundle(bundle, o)]) {
      const start = performance.now();
      const result = await run({ ...options, readyMs: 520 });
      const elapsed = performance.now() - start;
      assert.ok(elapsed >= 520);
      assert.equal(result.textureUsage, undefined);
      const bytes = PNG.sync.read(result.frames[0].bytes).data;
      assert.deepEqual([...bytes.subarray(0, 4)], [51, 119, 204, 255]);
    }
  });
}
