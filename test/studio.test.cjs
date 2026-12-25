'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path'),
  { once } = require('node:events');
const { unzipSync } = require('fflate');
const local = path.resolve(__dirname, '../.local');
fs.mkdirSync(local, { recursive: true });
process.env.PLAYCRAFT_HOME = fs.mkdtempSync(path.join(local, 'unit-'));
const p = require('../server/project.cjs');
const { scan, webDigest } = require('../server/engine.cjs');
const { build, getFile, unpack, entries, inspect } = require('../server/pack.cjs');
const { prepare, csp } = require('../server/preview.cjs');
const { createStudio } = require('../server/index.cjs');
const { groups } = require('../scripts/playtest.cjs');
let app, url;
const get = (route, opts = {}) => fetch(url + route, opts);
const post = (r, v, headers = {}) =>
  get(r, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(v),
  });
before(async () => {
  app = createStudio({ demo: false }).listen(0, '127.0.0.1');
  await once(app, 'listening');
  url = 'http://127.0.0.1:' + app.address().port;
});
after(async () => {
  const done = once(app, 'close');
  app.stop();
  await done;
  // Only the test directory created by mkdtempSync belongs to this invocation.
  if (path.dirname(p.home) === local && /^unit-[a-zA-Z0-9_-]+$/.test(path.basename(p.home)))
    fs.rmSync(p.home, { recursive: true, force: true });
});
test('engine packages and platform declarations are pinned', () => {
  const env = p.environment();
  assert.equal(env.devkit, '1.0.36');
  assert.equal(env.adsdk, '1.0.31');
  assert.equal(env['ads-tracking'], '1.2.2');
  assert.equal(p.channelList.length, 6);
  assert.deepEqual(
    p.channelList.filter((x) => x.format === 'zip').map((c) => c.id),
    ['google', 'mintegral', 'liftoff']
  );
});
test('names, IDs, channels and store links are validated before use', () => {
  for (const bad of ['', '/test', '..\\p', '\0', 'a'.repeat(41)]) assert.throws(() => p.title(bad));
  assert.equal(p.title(' 游戏 A '), '游戏 A');
  assert.throws(() => p.dirOf('../assets'));
  assert.throws(() => p.buildDir('invalid'));
  for (const args of [
    { channels: [] },
    { channels: ['none'] },
    { version: 'test' },
    { version: '1.0.2.3' },
    { compress: 1 },
    { ios: 'https://test.invalid/app/id123' },
    { android: 'https://play.google.com.invalid/store/apps/details?id=x' },
  ])
    assert.throws(() => p.settings(args));
  const s = p.settings({
    channels: ['google', 'google'],
    version: '1.2.3',
    ios: 'https://apps.apple.com/us/app/id1234',
    android: 'https://play.google.com/store/apps/details?id=com.example.test',
  });
  assert.deepEqual(s.channels, ['google']);
  assert.equal(s.version, '1.2.3');
});
test('starter and playable create isolated Cocos projects with stable source snapshots', () => {
  const projects = ['jelly', 'starter'].map((kind) => p.makeProject('本地 ' + kind, kind));
  const dirs = projects.map((x) => p.dirOf(x.id));
  assert.notEqual(
    p.readJSON(path.join(dirs[0], 'package.json')).uuid,
    p.readJSON(path.join(dirs[1], 'package.json')).uuid
  );
  for (const dir of dirs) {
    const scanResult = scan(dir);
    assert.ok(scanResult.success);
    assert.equal(scanResult.methods.filter((x) => x.required && x.found).length, 6);
    assert.ok(fs.existsSync(path.join(dir, 'assets/scenes/Game.scene')));
  }
  const expected = p.snapshot(dirs[0]);
  const copy = path.join(p.home, 'copy');
  assert.equal(p.snapshot(dirs[0], copy), expected);
  assert.equal(p.snapshot(copy), expected);
  fs.mkdirSync(path.join(copy, 'temp'));
  fs.writeFileSync(path.join(copy, 'temp/tool.txt'), 'cache');
  fs.writeFileSync(path.join(copy, '.env'), 'placeholder');
  fs.writeFileSync(path.join(copy, 'assets/.env.local'), 'placeholder');
  assert.equal(p.snapshot(copy), expected);
  const zip = unzipSync(p.snapshot(copy, null, true));
  assert.ok(zip['assets/scripts/game/GameRoot.ts']);
  assert.ok(zip['assets/scripts/game/JellyBoard.ts.meta']);
  assert.ok(!Object.keys(zip).some((k) => k.includes('.env') || k.startsWith('temp/')));
  fs.appendFileSync(path.join(copy, 'assets/scripts/game/GameRoot.ts'), '\n// changed\n');
  assert.notEqual(p.snapshot(copy), expected);
  assert.equal(p.snapshot(dirs[0]), expected);
  assert.throws(() => p.sourceText(projects[0].id, '../studio.json'));
  assert.throws(() => p.sourceText(projects[0].id, 'assets/../package.json'));
  assert.ok(p.sourceText(projects[0].id, 'package.json').includes('@playcraft/adsdk'));
});
test('Devkit flags missing gameplay calls and skips compilation on failure', async () => {
  const pr = p.makeProject('缺失埋点', 'jelly'),
    dir = p.dirOf(pr.id);
  const board = path.join(dir, 'assets/scripts/game/JellyBoard.ts');
  fs.writeFileSync(board, fs.readFileSync(board, 'utf8').replace('sdk.playcraftRecordSuccess()', 'void 0'));
  const report = scan(dir);
  assert.equal(report.success, false);
  assert.ok(report.methods.find((r) => r.method === 'onPlaycraftChallengeSuccess' && !r.found));
  if (p.findCLI())
    await assert.rejects(
      build(
        { id: p.shortId(), projectId: pr.id, mode: 'preview', settings: pr.settings },
        { progress() {}, log() {} }
      ),
      /playcraft|埋点/i
    );
});
test('package check rejects a wrong payload, altered files, or missing zip index', () => {
  const dir = p.buildDir(p.shortId());
  fs.mkdirSync(dir);
  fs.mkdirSync(path.join(dir, 'files'));
  const name = 'channel.html',
    file = path.join(dir, 'files', name);
  const raw =
    '<head></head><script>window.AD_NETWORK="applovin";window.AD_PROTOCOL="mraid"</script> @playcraft/adsdk @playcraft/ads-tracking GameCanvas';
  fs.writeFileSync(file, raw);
  const meta = inspect(file, p.channelList[0], false);
  const job = { id: path.basename(dir), status: 'success', artifacts: [meta] };
  assert.equal(getFile(job, meta.id).data.toString(), raw);
  assert.throws(() => getFile(job, 'google'));
  assert.throws(() => inspect(file, p.channelList[2], false));
  fs.appendFileSync(file, 'changed');
  assert.throws(() => getFile(job, 'applovin'), /更改/);
  assert.throws(() => unpack(raw, true));
  assert.throws(() => entries(require('fflate').zipSync({ 'wrong.txt': Buffer.from('x') }), 'zip'));
});
test('compiled resource digest detects an altered asset or a missing bundle', () => {
  const staging = path.join(p.home, 'digest'),
    web = path.join(staging, 'build/web-mobile');
  for (const file of [
    'index.html',
    'src/settings.json',
    'assets/main/index.js',
    'src/chunks/bundle.js',
    'cocos-js/cc.js',
    'assets/a.dat',
  ]) {
    const full = path.join(web, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, file);
  }
  const before = webDigest(staging);
  fs.appendFileSync(path.join(web, 'assets/a.dat'), 'changed');
  assert.notEqual(webDigest(staging), before);
  fs.unlinkSync(path.join(web, 'assets/main/index.js'));
  assert.throws(() => webDigest(staging), /缺少/);
});
test('preview-only sandbox does not grant site access or change packaged content', () => {
  const raw = '<html><head><script src="mraid.js"></script></head><body>game</body></html>';
  const page = prepare(raw);
  assert.doesNotMatch(page, /src="mraid\.js"/);
  assert.match(page, /simulateHost/);
  assert.doesNotMatch(page, /trackingEvent/);
  assert.match(raw, /mraid\.js/);
  assert.match(csp, /sandbox allow-scripts;/);
  assert.doesNotMatch(csp, /allow-same-origin|allow-popups/);
});
test('project API persists settings, sources and tree, without automatic builds during this test', async () => {
  assert.equal((await get('/api/health')).status, 200);
  assert.equal((await get('/')).status, 200);
  const r = await post('/api/projects', { name: '集成测试', kind: 'jelly', build: false });
  assert.equal(r.status, 201);
  const { project } = await r.json(),
    root = '/api/projects/' + project.id + '/';
  assert.equal((await post('/api/projects', { name: '集成测试', kind: 'starter' })).status, 409);
  assert.equal((await post(root + 'rename', { name: '改名测试' })).status, 200);
  assert.equal(
    (await post(root + 'settings', { ...project.settings, version: '2.1.3', channels: ['google'] })).status,
    200
  );
  assert.equal((await post(root + 'build', { mode: 'unknown' })).status, 400);
  const result = await (await get('/api/state')).json();
  assert.equal(result.projects[0].name, '改名测试');
  assert.equal(result.projects[0].settings.version, '2.1.3');
  assert.deepEqual(p.readJSON(p.stateFile).projects[0].settings.channels, ['google']);
  const list = await (await get(root + 'files')).json();
  assert.ok(list.files.some((f) => f.name === 'assets/scripts/game/JellyBoard.ts'));
  assert.equal((await get(root + 'files?path=..%2Fstudio.json')).status, 404);
  const zip = unzipSync(new Uint8Array(await (await get(root + 'source.zip')).arrayBuffer()));
  assert.ok(zip['assets/scenes/Game.scene']);
  assert.ok((await (await get(root + 'tracking')).json()).success);
});
test('HTTP rejects nonlocal requests, wrong request types and missing resources', async () => {
  const route = '/api/projects';
  assert.equal((await post(route, {}, { origin: 'https://other.invalid' })).status, 403);
  assert.equal((await post(route, {}, { origin: 'null' })).status, 403);
  assert.equal((await post(route, { text: 'a'.repeat(32000) })).status, 413);
  assert.equal((await post(route, {}, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await get('/api/other')).status, 404);
  assert.equal((await get('/server/index.cjs')).status, 404);
  assert.equal((await get('/workspace/studio.json')).status, 404);
  assert.equal((await get('/api/jobs/aaaaaaabcdef/log')).status, 404);
});
test('on restart only unfinished builds are marked interrupted', () => {
  const state = p.readJSON(p.stateFile);
  const statuses = ['running', 'queued', 'success', 'failed', 'cancelled'];
  p.jsonWrite(p.stateFile, { ...state, jobs: statuses.map((status) => ({ id: p.shortId(), status })) });
  assert.deepEqual(
    p.initialize().jobs.map((j) => j.status),
    ['failed', 'failed', 'success', 'failed', 'cancelled']
  );
  p.jsonWrite(p.stateFile, state);
});
test('the visual click tester never treats cells on adjacent row edges as neighbors', () => {
  const colors = Array.from({ length: 36 }, (_, i) => i);
  colors[5] = colors[6];
  colors[18] = colors[12];
  colors[13] = colors[12];
  assert.deepEqual(
    groups(colors)[0].sort((a, b) => a - b),
    [12, 13, 18]
  );
  assert.equal(groups(colors).length, 1);
});
