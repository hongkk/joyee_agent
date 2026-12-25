'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { root, sha } = require('../server/project.cjs');
const { captureHtml, captureBuild, captureBundle } = require('../server/reference-capture.cjs');
const { buildSource, htmlSource, bundleSource } = require('../server/reference-capture-source.cjs');

const local = path.join(root, '.local', 'p0capture');
fs.mkdirSync(local, { recursive: true });
const fixture = () => fs.mkdtempSync(path.join(local, 'unit-'));
const html = Buffer.from('<h1>Capture</h1>');
const action = { type: 'tap', x: .5, y: .3, atMs: 100 };

test('reference capture validates byte input and takes a private copy', async () => {
  const input = new Uint8Array(html);
  const source = htmlSource(input);
  input.fill(0);
  assert.deepEqual(source.html, html);
  assert.equal(source.assets.size, 0);
  await assert.rejects(captureHtml('http://localhost/'), /非空字节/);
  await assert.rejects(captureHtml(Buffer.alloc(0)), /非空字节/);
  await assert.rejects(captureHtml(Buffer.alloc(32 * 1024 * 1024 + 1)), { status: 413 });
});

test('reference capture rejects invalid dimensions, times and oversized plans before launch', async () => {
  for (const options of [
    { width: 0 }, { height: 120.5 }, { width: 2160, height: 2160 },
    { times: [] }, { times: [-1, 3] }, { times: [100, 100] }, { times: [20, 10] },
    { times: [30001] }, { times: Array.from({ length: 17 }, (_,i) => i) },
    { width: 2000, height: 1900, times: Array.from({ length: 10 }, (_,i) => i) },
    { signal: {} }, { actions: Array(13).fill(action) }, { actions: {} },
  ]) {
    await assert.rejects(captureHtml(html, options), e => e.status === 400 || e.status === 413);
  }
});

test('reference capture accepts only finite normalized pointers in a bounded timeline', async () => {
  const drag = { ...action, type: 'drag', toX: .8, toY: .5 };
  for (const invalid of [
    { type: 'exec' }, { x: 1.1 }, { y: NaN }, { y: '1' }, { atMs: -1 },
    { atMs: 29999 }, { durationMs: 2001 }, { type: 'drag' },
    { ...drag, toX: -.01 }, { ...drag, durationMs: 79 },
  ]) {
    await assert.rejects(captureHtml(html, { actions: [{ ...action, ...invalid }] }), { status: 400 });
  }
  await assert.rejects(captureHtml(html, { actions: [action, drag] }), /互不重叠/);
  const signal = AbortSignal.abort();
  for (const actions of [[], undefined, [{ ...drag, atMs: 28000, durationMs: 2000 }]])
    await assert.rejects(captureHtml(html, { signal, actions }), { name: 'AbortError' });
  await assert.rejects(captureBuild('/invalid', { signal }), { name: 'AbortError' });
});

test('reference build reads only allowlisted static assets', () => {
  const dir = fixture();
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  fs.mkdirSync(path.join(dir, 'assets'));
  const script = path.join(dir, 'assets', '入口.js');
  fs.writeFileSync(script, 'void 0');
  for (const name of ['.local.json', 'extra.html', 'secret.env', 'file.zip', 'key.pem'])
    fs.writeFileSync(path.join(dir, name), 'excluded');
  const source = buildSource(dir);
  assert.deepEqual(source.html, html);
  assert.deepEqual([...source.assets.keys()], ['assets/入口.js']);
  assert.equal(source.assets.get('assets/入口.js').body.toString(), 'void 0');
});

test('reference capture never falls back to an unsandboxed browser when unavailable', async t => {
  const browser = require('../scripts/browser.cjs');
  const { chromium } = require('playwright-core');
  const pathMock = t.mock.method(browser, 'browserPath', () => undefined);
  const launch = t.mock.method(chromium, 'launch', async () => { throw new Error('private browser log'); });
  await assert.rejects(captureHtml(html), { status: 503, message: /未找到 Chrome/ });
  assert.equal(launch.mock.callCount(), 0);
  pathMock.mock.mockImplementation(() => 'chrome-fixture');
  await assert.rejects(captureHtml(html), { status: 503, message: /带沙盒/ });
  assert.equal(launch.mock.callCount(), 1);
  const [options] = launch.mock.calls[0].arguments;
  assert.equal(options.chromiumSandbox, true);
  assert.equal(options.headless, true);
  assert(options.args.includes('--mute-audio'));
  assert(!options.args.includes('--no-sandbox'));
});

test('reference build favors verified previews and blocks traversal or a changed artifact', () => {
  const dir = fixture();
  fs.mkdirSync(path.join(dir, 'preview'));
  fs.mkdirSync(path.join(dir, 'files'));
  const file = path.join(dir, 'preview', 'local.html');
  fs.writeFileSync(file, html);
  const exported = Buffer.from('<h1>Export</h1>');
  fs.writeFileSync(path.join(dir, 'files', 'full.html'), exported);
  const artifact = { id: 'applovin', format: 'html', filename: 'full.html', sha256: sha(exported) };
  const preview = { ...artifact, filename: 'local.html', sha256: sha(html), bytes: html.length };
  const write = previews => fs.writeFileSync(path.join(dir, 'manifest.json'),
    JSON.stringify({ previews, artifacts: [artifact] }));
  write([]);
  assert.deepEqual(buildSource(dir).html, exported);
  write([preview]);
  assert.deepEqual(buildSource(dir).html, html);
  assert.equal(buildSource(dir).artifact.sha256, sha(html));
  fs.writeFileSync(file, Buffer.from('<h1>Changed</h1>'));
  assert.throws(() => buildSource(dir), /摘要/);
  for (const filename of ['../files/full.html', 'file://file.html', '..\\file.html', 'x.html:part.html']) {
    write([{ ...preview, filename }]);
    assert.throws(() => buildSource(dir), /文件名/);
  }
  write([{ ...preview, sha256: null }]);
  assert.throws(() => buildSource(dir), /摘要/);
});

test('reference build rejects remote roots, malformed manifests and missing index files', async () => {
  for (const bad of ['https://blocked.invalid', 'file:///a', 'relative', '//blocked.invalid/f', null])
    await assert.rejects(captureBuild(bad), /绝对目录/);
  const dir = fixture();
  await assert.rejects(captureBuild(dir), { status: 409 });
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  fs.writeFileSync(path.join(dir, 'manifest.json'), '{');
  await assert.rejects(captureBuild(dir), { status: 409 });
});

test('reference bundle snapshots in-memory files, skips audio and accepts empty CSS', () => {
  const js = Buffer.from('void 1');
  const files = new Map([
    ['lib/启动 脚本.js', js], ['lib/blank.css', Buffer.alloc(0)],
    ['sample.wav', Buffer.alloc(0)], ['private.pem', Buffer.from('unused')],
  ]);
  const copy = bundleSource({ entry: '启动.htm', html, files, warnings: ['警告', '警告'] });
  js.fill(0);
  files.clear();
  assert.equal(copy.entry, '启动.htm');
  assert.equal(copy.assets.size, 2);
  assert.equal(copy.assets.get('lib/启动 脚本.js').body.toString(), 'void 1');
  assert.equal(copy.assets.get('lib/blank.css').body.length, 0);
  assert.equal(copy.warnings.filter(w => w === '警告').length, 1);
  assert(copy.warnings.some(w => w.includes('音频')));
});

test('reference bundle rejects untrusted file names and malformed maps before launch', async () => {
  const entry = 'index.html';
  for (const key of ['../bad.js', './bad.js', '%2e%2e/x', '/root.js', 'http://host/x.js',
    'lib//x.js', 'C:\\dir\\x.js', 'second.htm', 'lib/test.js#foo', 'test.js?x',
    'other/.env', 'node_modules/x.js', 'lib/x\0.js', 'x/'.repeat(13) + 'x.js']) {
    await assert.rejects(captureBundle({ html, entry, files: new Map([[key, html]]) }), /资源路径无效/);
  }
  for (const name of ['example.js', '../index.html', 'dir/index.html', 'file:///data.html', '']) {
    await assert.rejects(captureBundle({ html, entry: name, files: new Map() }), /入口无效/);
  }
  await assert.rejects(captureBundle({ html, entry, files: [] }), /资源包/);
  await assert.rejects(captureBundle({ html, entry, files: new Map([['app.js', 'x']]) }), /字节数据/);
  await assert.rejects(captureBundle({ html, entry, files: new Map() }, { times: [-1] }), /时间/);
  await assert.rejects(captureBundle({ html, entry, files: new Map() },
    { signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('reference bundle bounds file count, per-file and total expanded size', () => {
  const make = files => () => bundleSource({ html, entry: 'index.html', files: new Map(files) });
  assert.throws(make(Array.from({ length: 512 }, (_,i) => [i + '.js', html])), { status: 413 });
  const bytes = Buffer.alloc(32 * 1024 * 1024 + 1);
  assert.throws(make([['test.bin', bytes]]), { status: 413 });
  const full = bytes.subarray(1);
  assert.throws(make([['1.wav', full], ['2.wav', full], ['3.wav', full]]), { status: 413 });
});
