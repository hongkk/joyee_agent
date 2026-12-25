'use strict';
// Run the live portal against one fresh, isolated local project. Neither the
// acceptance workspace nor its cache, sessions or database are imported.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { unzipSync } = require('fflate');
const { openBrowser } = require('./browser.cjs');
const root = path.resolve(__dirname, '..');
const staging = path.join(root, '.local', 'moon-delivery');
const acceptance = path.join(root, '.local', 'acceptance');
const published = path.join(root, 'docs', 'evidence', 'moon-delivery');
const release = path.join(root, 'release');
const expected = '82e93232421a01e65aa0de928f86386bcb1516436b984f37cfca6d1d6f90c531';
const packageIdentity = { name: 'moon-harbor', uuid: '4dd9d7b3-aa61-4a5d-89e8-30ec18c17b14' };
const project = { id: 'ad0014000002', name: '月港点灯', kind: 'starter' };
const resume = process.argv.find((v) => v.startsWith('--verify='))?.slice(9);
const names = { channels: 'MoonHarbor-14-channels.zip', source: 'MoonHarbor-Cocos-source.zip' };
if (resume) assert(/^run-[\w-]+$/.test(resume));
fs.mkdirSync(staging, { recursive: true });
assert(!fs.lstatSync(staging).isSymbolicLink());
const home = resume ? fs.realpathSync(path.join(staging, resume)) : fs.mkdtempSync(path.join(staging, 'run-'));
assert(fs.realpathSync(home).startsWith(fs.realpathSync(staging) + path.sep));
process.env.PLAYCRAFT_HOME = home;
const p = require('../server/project.cjs');
const { createStudio } = require('../server/index.cjs');
const { checkPackage } = require('../server/delivery-checks.cjs');
const { parts, readPage, unpack } = require('../server/delivery-variants.cjs');
const { webDigest, engineKey } = require('../server/engine.cjs');
const source = p.dirOf(project.id);
const work = (file) => path.join(home, file);
const read = (file) => fs.readFileSync(work(file));
const readJob = () => p.readJSON(p.stateFile).jobs.find((job) => job.projectId === project.id && job.mode === 'export');
const sensitive = new Set();
function checkOriginal() {
  const builds = path.join(acceptance, 'builds');
  const found = fs.readdirSync(builds).filter((id) => /^[a-f0-9]{12}$/.test(id)).map((id) => {
    const file = path.join(builds, id, 'manifest.json');
    if (!fs.existsSync(file) || fs.lstatSync(file).isSymbolicLink()) return null;
    const manifest = p.readJSON(file);
    if (manifest.mode === 'preview' && manifest.sourceHash === expected && manifest.jobId === id) return manifest;
  }).filter(Boolean);
  assert(found.length, '未找到月港点灯第二版的原始构建快照');
  const original = found[0];
  assert(/^[0-9a-f]{12}$/.test(original.projectId));
  const current = path.join(acceptance, 'projects', original.projectId);
  const snapshot = path.join(builds, original.jobId, 'source');
  assert.equal(p.snapshot(snapshot), expected);
  assert.equal(p.snapshot(current), expected);
  const pkg = p.readJSON(path.join(snapshot, 'package.json'));
  assert.equal(pkg.name, 'playable-' + original.projectId);
  sensitive.add(original.projectId);
  sensitive.add(original.jobId);
  sensitive.add(pkg.uuid);
  assert.equal(p.walk(snapshot).length, 75);
  assert(fs.readFileSync(path.join(snapshot, 'assets/scripts/game/MoonHarbor.ts'), 'utf8')
    .includes('sdk.recordPlaycraftChallengeProgress(Math.floor(this.count * 100 / 6))'));
  return snapshot;
}
function clean(file, data) {
  const text = Buffer.from(data).toString('utf8');
  assert(!/[a-z]:[\\/]+(?:Users|codex_proj)[\\/]|session_[a-f0-9]{24,}/i.test(text), '请检查本机路径或会话标识 ' + file);
  assert(![...sensitive].some((v) => text.includes(v)), '请检查原工作区标识 ' + file);
}
function seed(snapshot) {
  const db = p.initialize();
  assert.equal(p.snapshot(snapshot, source), expected);
  const file = path.join(source, 'package.json');
  p.jsonWrite(file, { ...p.readJSON(file), ...packageIdentity });
  db.projects.push({ ...project, created: Date.now(), settings: p.settings(), previewId: null });
  p.jsonWrite(p.stateFile, db);
}
function checkSource(snapshot, archive) {
  const files = p.walk(snapshot);
  assert.deepEqual(p.walk(source), files);
  const zip = archive && unzipSync(archive);
  if (zip) assert.deepEqual(Object.keys(zip).sort(), files.slice().sort());
  for (const file of files) {
    const bytes = fs.readFileSync(path.join(source, file));
    const prior = fs.readFileSync(path.join(snapshot, file));
    clean(file, bytes);
    if (file === 'package.json') {
      assert.deepEqual(JSON.parse(bytes), { ...JSON.parse(prior), ...packageIdentity });
    } else assert.equal(p.sha(bytes), p.sha(prior), file);
    if (zip) assert.equal(p.sha(zip[file]), p.sha(bytes), file);
  }
  return p.snapshot(source);
}
async function download(page, selector, target) {
  const [item] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }),
    page.locator(selector).first().click()]);
  await item.saveAs(work(target));
  assert.equal(await item.failure(), null);
  console.log('Browser downloaded', target, read(target).length);
}
async function throughPortal(browser, snapshot, hash) {
  const app = createStudio({ demo: false });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const origin = 'http://127.0.0.1:' + app.address().port;
  const page = await browser.newPage({ viewport: { width: 1856, height: 1080 }, acceptDownloads: true });
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 140)));
  await page.route('**/*', (r) => r.request().url().startsWith(origin + '/') ? r.continue() : r.abort());
  const click = (s) => page.locator(s).first().click();
  const shot = (name) => page.locator('#inspector').screenshot({ path: work(name + '.png') });
  try {
    await page.goto(origin + '/agent?workspace=' + project.id + '&view=batch-export');
    await page.locator('#tabs [data-show=batch-export]').first().waitFor();
    await click('#tabs [data-show=batch-export]');
    await page.locator('.dl-batch-total').waitFor();
    assert.match(await page.locator('.dl-batch-total').innerText(), /112/);
    await click('.dl-config [data-action=clear-conditions]');
    await click('.dl-config [data-action=redirect]');
    assert.match(await page.locator('.dl-batch-total').innerText(), /14 个产物/);
    await shot('channels');
    await click('.dl-batch-view [type=submit]');
    await page.locator('dialog [name=buildName]').fill('MoonHarbor');
    await page.locator('dialog [name=version]').fill('1.0.0');
    await page.locator('dialog [name=rememberStoreLinks]').uncheck();
    await page.locator('dialog.dl-builder').screenshot({ path: work('options.png') });
    await click('dialog.dl-builder [type=submit]');
    await page.locator('.dl-record').first().waitFor();
    const end = Date.now() + 17 * 60000;
    let last;
    while (Date.now() < end) {
      const job = readJob();
      if (!job) { await page.waitForTimeout(250); continue; }
      const status = [job.status, job.stage, job.progress].join(' ');
      if (last !== status) console.log(status);
      last = status;
      if (!['queued', 'running'].includes(job.status)) break;
      await page.waitForTimeout(1200);
    }
    const job = readJob();
    assert.equal(job.status, 'success', job.error || '导出失败');
    assert.equal(job.sourceHash, hash);
    assert.equal(job.artifacts.length, 14);
    assert(!job.reused && !job.partial);
    await page.locator('.dl-report .dl-rules').first().waitFor();
    await shot('delivery');
    await download(page, '.dl-record a[href*="delivery/batch"]', names.channels);
    await click('#tabs [data-pc=new-tab]');
    await click('[data-value=settings]');
    await download(page, '[data-link=backup]', names.source);
    assert.equal(checkSource(snapshot, read(names.source)), hash);
    assert.deepEqual(errors, []);
    p.jsonWrite(work('portal.json'), { exported: 14, fullCompile: true, downloaded: Object.values(names), errors });
  } catch (error) {
    await page.screenshot({ path: work('failure.png') }).catch(() => {});
    throw error;
  } finally { await page.close(); app.stop(); }
}


// The parent observes only postMessage, console events and pixels. No
// instrumentation is inserted into the downloaded game or its SDK.
const origin = 'http://127.0.0.1:23914';
const host = '<!doctype html><style>body{margin:0}iframe{display:block;width:375px;height:667px;border:0}</style>' +
  '<script>window.observed=[];window.onmessage=e=>{if(e.source!==document.querySelector("iframe").contentWindow)return;' +
  'const d=e.data;if(d?.type==="trackingEvent")observed.push(d.event);' +
  'else if(["playcraftInit","playcraftFinish"].includes(d?.type))observed.push(d.type)}</script>' +
  '<iframe sandbox="allow-scripts" src="/app/index.html"></iframe>';
async function play(browser, id, files) {
  // A sandboxed, opaque-origin iframe cannot register service workers.
  // Playwright's serviceWorkers override itself triggers a DOM exception there.
  const page = await browser.newPage({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 1 });
  const errors = [];
  const calls = [];
  const blocked = new Set();
  let sdkCalls = 0;
  let suppressed = 0;
  let taps = 0;
  const folder = work(id);
  fs.mkdirSync(folder, { recursive: true });
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 120)));
  page.on('popup', (win) => { errors.push('不应打开弹窗'); win.close(); });
  page.on('console', (entry) => {
    const message = entry.text();
    if (message.includes('[SDK] playcraftInstall() called')) sdkCalls++;
    if (message.includes('Blocked opening') && message.includes('allow-popups')) suppressed++;
    else if (entry.type() === 'error' && !message.startsWith('Failed to load resource')) calls.push(message.slice(0, 120));
  });
  const frames = [];
  await page.route('**/*', (r) => {
    const url = r.request().url();
    if (url === origin + '/') return r.fulfill({ contentType: 'text/html', body: host });
    if (url.startsWith(origin + '/app/')) {
      const file = url.slice((origin + '/app/').length);
      if (Object.hasOwn(files, file)) {
        const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
        return r.fulfill({ contentType: type[path.extname(file)] + '; charset=utf-8', body: Buffer.from(files[file]) });
      }
    }
    if (url.startsWith('data:') || url.startsWith('blob:')) return r.continue();
    const sdk = url.match(/\/(mraid|exitapi|playable-sdk|bgy-mraid-sdk)\.js(?:[?#].*)?$/);
    const macro = new URL(url).pathname.match(/^\/app\/(\$(?:P_[A-Z_]+|HTML_ESC_CLICK_URL))$/);
    if (!sdk && !macro && process.argv.includes('--trace-requests'))
      console.log('Blocked', r.request().resourceType(), new URL(url).hostname, new URL(url).pathname.slice(0, 80));
    blocked.add(sdk ? sdk[1] : macro ? macro[1] : 'other');
    return sdk ? r.fulfill({ contentType: 'text/javascript', body: '' }) : r.abort();
  });
  const observed = () => page.evaluate(() => [...window.observed]);
  const tap = async (x, y) => {
    await page.mouse.move(375 * x, 667 * y, { steps: 3 });
    await page.mouse.down();
    await page.waitForTimeout(160);
    await page.mouse.up();
    await page.waitForTimeout(320);
    taps++;
  };
  async function view(name, count, button) {
    const image = await page.screenshot({ path: path.join(folder, name + '.png') });
    const sample = await page.evaluate(async (data) => {
      const bytes = Uint8Array.from(atob(data), (s) => s.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes]));
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      function lit(x, y) {
        const colors = ctx.getImageData(Math.floor(x) - 2, y - 2, 5, 5).data;
        let gold = 0;
        for (let i = 0; i < colors.length; i += 4)
          if (colors[i] > 211 && colors[i + 1] > 149 && colors[i + 2] < 214) gold++;
        return gold >= 12;
      }
      return {
        meter: Array.from({ length: 6 }, (_, n) => +lit(112.5 + n * 30, 225)).join(''),
        start: lit(125, 507), retry: lit(125, 467),
      };
    }, image.toString('base64'));
    if (count !== null) assert.equal(sample.meter, '1'.repeat(count) + '0'.repeat(6 - count), id + ' ' + name);
    assert.equal(sample.start, button === 'start', id + ' ' + name + ' 开始按钮');
    assert.equal(sample.retry, button === 'retry', id + ' ' + name + ' 再试按钮');
    frames.push({ name, ...sample });
  }
  try {
    await page.goto(origin + '/');
    await page.waitForFunction(() => window.observed.includes('playcraftInit'), null, { timeout: 18000 });
    await page.waitForTimeout(1050);
    await view('home', null, 'start');
    await tap(.5, .76);
    await view('start', 0);
    await tap(.75, .58);
    await view('loss', 0, 'retry');
    // SDK 1.0.31 posts a generic finish message in both RecordFailed/Success
    // and Finish, but emits distinct tracking events for result and end card.
    assert.equal((await observed()).filter((e) => e === 'playcraftFinish').length, 2);
    assert.equal(sdkCalls, 0);
    await tap(.5, .82);
    assert(sdkCalls > 0, '失败后的下载按钮无响应');
    const afterLoss = sdkCalls;
    await tap(.5, .7);
    await view('retry', 0);
    for (let i = 1; i <= 6; i++) {
      await tap(i % 2 ? .25 : .75, .53);
      await view('tower-' + i, i, i === 6 ? 'retry' : undefined);
    }
    assert.equal((await observed()).filter((e) => e === 'playcraftFinish').length, 4);
    assert.equal(sdkCalls, afterLoss);
    await tap(.5, .82);
    assert(sdkCalls > afterLoss, '胜利后的下载按钮无响应');
    await tap(.5, .7);
    await view('again', 0);
    const events = await observed();
    if (id === 'applovin') {
      for (const key of ['CHALLENGE_STARTED', 'CHALLENGE_FAILED', 'CHALLENGE_RETRY', 'CHALLENGE_SOLVED',
        'CHALLENGE_PASS_25', 'CHALLENGE_PASS_50', 'CHALLENGE_PASS_75', 'ENDCARD_SHOWN', 'CTA_CLICKED'])
        assert(events.includes(key), 'AppLovin 未观察到事件 ' + key);
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(calls, []);
    assert(!blocked.has('other'), id + ' 包内存在未提供的资源');
    return { initialized: true, taps, progress: frames.filter((s) => s.name.startsWith('tower-')).map((s) => s.meter),
      failedAndRetried: true, wonAndRetried: true, sdkInstallCalls: sdkCalls, blockedPopups: suppressed,
      hostScriptRequestsIsolated: [...blocked], trackingEvents: events.filter((s) => !s.startsWith('playcraft')),
      roundsCompleted: 2, finishMessages: events.filter((s) => s === 'playcraftFinish').length, pageErrors: errors };
  } catch (error) {
    p.jsonWrite(path.join(folder, 'debug.json'), { errors, calls, events: await observed(), frames, sdkCalls });
    throw error;
  } finally { await page.close(); }
}

async function verify(browser, snapshot, hash) {
  const job = readJob();
  assert(job && job.status === 'success' && !job.reused);
  const web = p.readJSON(path.join(p.cache, engineKey(hash, p.findCLI()) + '.json'));
  assert.equal(web.sourceHash, hash);
  assert(/^engine-[\w-]+$/.test(web.dir));
  assert.equal(webDigest(path.join(p.cache, web.dir)), web.webHash);
  assert.equal(job.sourceHash, hash);
  assert.equal(p.snapshot(path.join(p.buildDir(job.id), 'source')), hash);
  assert.equal(checkSource(snapshot, read(names.source)), hash);
  const batch = unzipSync(read(names.channels));
  assert.equal(Object.keys(batch).length, 15);
  clean('checks.json', batch['checks.json']);
  const manifest = JSON.parse(Buffer.from(batch['checks.json']));
  assert.equal(manifest.sourceHash, hash);
  assert.equal(manifest.artifacts.length, 14);
  assert.deepEqual(manifest.artifacts, job.artifacts);
  assert.deepEqual(manifest.artifacts.map((a) => a.id).sort(), p.deliveryChannels.map((c) => c.id).sort());
  assert.equal(manifest.artifacts.filter((x) => x.format === 'html').length, 4);
  assert.equal(manifest.artifacts.filter((x) => x.format === 'zip').length, 10);
  assert(manifest.tracking.success);
  const required = manifest.tracking.methods.filter((m) => m.required);
  assert(required.length >= 6 && required.every((m) => m.found));
  const report = {
    generatedAt: new Date().toISOString(),
    browser: browser.version(), environment: p.environment(),
    portal: p.readJSON(work('portal.json')),
    originalSourceHash: expected, exportedSourceHash: hash, webMobileHash: web.webHash,
    sourceEntries: p.walk(snapshot).length, metadataChanged: ['package.json:name', 'package.json:uuid'],
    packages: Object.values(names).map((filename) => ({ filename, bytes: read(filename).length, sha256: p.sha(read(filename)) })),
    trackingSource: { required: required.map((m) => m.method), scannedFiles: manifest.tracking.stats.scannedFiles },
    scope: 'Raw package bytes via in-memory Chromium routes. External ad host scripts stubbed empty. Store navigation blocked. No ad platform submissions.',
    realStoreLinks: false, cases: [],
  };
  const requested = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7);
  if (requested) assert(manifest.artifacts.some((a) => a.id === requested));
  for (const item of manifest.artifacts) {
    if (requested && item.id !== requested) continue;
    assert.equal(item.redirectVersion, 'FULL');
    const channel = p.deliveryChannels.find((c) => c.id === item.id);
    const data = Buffer.from(batch['FULL/' + item.filename]);
    assert.equal(p.sha(data), item.sha256);
    const staticReport = checkPackage(data, channel, item, job.settings, job.report);
    assert.equal(staticReport.summary.errorCount, 0);
    const warnings = staticReport.results.filter((c) => c.status === 'warning').map((c) => c.ruleId);
    assert.deepEqual(warnings, ['links.example']);
    const files = parts(data, item.format);
    for (const [name, bytes] of Object.entries(files)) clean(name, bytes);
    const html = unpack(readPage(files), item.compressed);
    clean(item.id, html);
    assert(!html.includes('data-playcraft-version="'));
    const raw = await play(browser, item.id, files);
    report.cases.push({
      id: item.id, name: channel.name, network: channel.network, format: item.format, bytes: data.length,
      file: item.filename, sha256: item.sha256, expandedBytes: staticReport.artifact.expandedBytes,
      checks: staticReport.summary, warnings, ...raw,
    });
    console.log('PASS', item.id, item.format, raw.taps, raw.trackingEvents.join(' '));
    p.jsonWrite(work(requested ? 'diagnostic.json' : 'results.json'), report);
  }
  if (requested) return;
  assert.equal(report.cases.length, 14);
  assert.equal(checkOriginal(), snapshot);
  assert.equal(checkSource(snapshot, read(names.source)), hash);
  clean('results.json', read('results.json'));
  fs.mkdirSync(published, { recursive: true });
  fs.mkdirSync(release, { recursive: true });
  for (const file of Object.values(names)) {
    const to = path.join(release, file);
    if (fs.existsSync(to)) {
      const stat = fs.lstatSync(to);
      assert(stat.isFile() && stat.nlink === 1, '已有文件类型不正确');
    }
    fs.copyFileSync(work(file), to);
    assert.equal(p.sha(fs.readFileSync(to)), p.sha(read(file)));
  }
  for (const file of ['results.json', 'options.png', 'delivery.png', 'channels.png'])
    fs.copyFileSync(work(file), path.join(published, file));
  for (const frame of ['home', 'loss', 'retry', 'tower-3', 'tower-6', 'again'])
    fs.copyFileSync(work('applovin/' + frame + '.png'), path.join(published, frame + '.png'));
  console.log('Published exact browser downloads', report.packages);
}


// This check works with the distributed ZIP and report, even when the
// original private acceptance directory is not available.
async function reimport(browser) {
  const file = path.join(release, names.source);
  const bytes = fs.readFileSync(file);
  const results = p.readJSON(path.join(published, 'results.json'));
  assert.equal(p.sha(bytes), results.packages.find((x) => x.filename === names.source).sha256);
  const files = unzipSync(bytes);
  const db = p.initialize();
  const start = p.makeProject('导入测试', 'starter');
  db.projects.push(start);
  p.jsonWrite(p.stateFile, db);
  const app = createStudio({ demo: false });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const local = 'http://127.0.0.1:' + app.address().port;
  const page = await browser.newPage({ viewport: { width: 1780, height: 1060 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message.slice(0, 130)));
  await page.route('**/*', (r) => r.request().url().startsWith(local + '/') ? r.continue() : r.abort());
  try {
    await page.goto(local + '/agent?workspace=' + start.id + '&view=batch-export');
    await page.locator('#chat-input').waitFor();
    await page.locator('[data-pc=projects]').first().click();
    await page.locator('[data-value=new]').first().click();
    const form = page.locator('#project-form');
    await form.locator('[name=name]').fill('月港点灯 · 源码导入');
    await form.locator('[name=source][value=repo]').check();
    await form.locator('[name=original]').selectOption('zip');
    await form.locator('[name=zip]').setInputFiles(file);
    await page.locator('.pc-create-dialog').screenshot({ path: work('import.png') });
    const response = page.waitForResponse((r) => r.url().endsWith('/importer/zip'), { timeout: 25000 });
    await form.locator('[type=submit]').click();
    const reply = await response;
    const out = await reply.json();
    assert.equal(reply.status(), 201, out.error);
    await form.waitFor({ state: 'hidden' });
    assert.notEqual(out.project.id, start.id);
    const folder = p.dirOf(out.project.id);
    assert.equal(p.readJSON(p.stateFile).jobs.length, 0, '导入不应自动执行新项目');
    const checked = [];
    for (const name of p.walk(folder)) {
      if (!files[name]) continue;
      if (p.sha(fs.readFileSync(path.join(folder, name))) === p.sha(files[name])) checked.push(name);
    }
    for (const filename of ['GameRoot.ts', 'MoonHarbor.ts']) {
      const rel = 'assets/scripts/game/' + filename;
      assert(out.imported.includes(rel) && checked.includes(rel), rel);
    }
    assert.deepEqual(errors, []);
    const details = { sourceArchive: p.sha(bytes), imported: out.imported, skipped: out.skipped.length,
      identicalFiles: checked.length, gameCodeVerified: true, automaticBuilds: 0, errors };
    p.jsonWrite(path.join(published, 'import.json'), details);
    fs.copyFileSync(work('import.png'), path.join(published, 'import.png'));
    console.log('Portal source import verified', details);
  } catch (error) {
    await page.screenshot({ path: work('failure.png') }).catch(() => {});
    throw error;
  } finally { await page.close(); app.stop(); }
}

// Replay the distributed artifacts without the acceptance project, its
// installation-specific engine cache or a second build. All files stay in memory.
async function replayRelease() {
  const evidence = p.readJSON(path.join(published, 'results.json'));
  const archive = (key) => {
    const name = names[key];
    const data = fs.readFileSync(path.join(release, name));
    const item = evidence.packages.find((x) => x.filename === name);
    assert.equal(data.length, item.bytes);
    assert.equal(p.sha(data), item.sha256, name);
    return unzipSync(data);
  };
  const sourceFiles = archive('source');
  assert.equal(Object.keys(sourceFiles).length, evidence.sourceEntries);
  const hash = require('node:crypto').createHash('sha256');
  // The source exporter emits entries in the same order as its tree walk.
  for (const [file, bytes] of Object.entries(sourceFiles)) {
    hash.update(file + '\0' + bytes.length + '\0').update(bytes);
  }
  assert.equal(hash.digest('hex'), evidence.exportedSourceHash);
  const batch = archive('channels');
  const manifest = JSON.parse(Buffer.from(batch['checks.json']));
  assert.equal(manifest.sourceHash, evidence.exportedSourceHash);
  assert.deepEqual(manifest.artifacts.map((x) => x.id).sort(), p.deliveryChannels.map((x) => x.id).sort());
  const filter = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7);
  if (filter) assert(p.deliveryChannels.some((c) => c.id === filter), '未知渠道');
  const browser = process.argv.includes('--static') ? null : await openBrowser();
  const tested = [];
  try {
    for (const item of manifest.artifacts) {
      const channel = p.deliveryChannels.find((x) => x.id === item.id);
      const original = evidence.cases.find((x) => x.id === item.id);
      const data = Buffer.from(batch['FULL/' + item.filename]);
      assert.equal(p.sha(data), original.sha256);
      const checks = checkPackage(data, channel, item, manifest.settings, manifest.tracking);
      assert.equal(checks.summary.errorCount, 0);
      if (!browser || (filter && item.id !== filter)) continue;
      const current = await play(browser, channel.id, parts(data, item.format));
      assert.deepEqual(current.progress, original.progress);
      assert.equal(current.sdkInstallCalls, original.sdkInstallCalls);
      assert.equal(current.finishMessages, original.finishMessages);
      tested.push({ id: channel.id, ...current });
      p.jsonWrite(work('replay.json'), tested);
      console.log('Replayed', channel.id);
    }
  } finally { if (browser) await browser.close(); }
  console.log('Verified source ZIP, 14 package hashes and formats. Replayed', tested.length, 'channel(s).');
}

async function main() {
  console.log('Independent workspace', path.basename(home));
  if (process.argv.includes('--release')) {
    assert(!resume, '成品复测需要全新临时目录');
    return replayRelease();
  }
  if (process.argv.includes('--import')) {
    assert(!resume, '导入验证必须使用全新工作区');
    const browser = await openBrowser();
    try { await reimport(browser); } finally { await browser.close(); }
    return;
  }
  const snapshot = checkOriginal();
  if (!resume) seed(snapshot);
  const hash = checkSource(snapshot);
  console.log('Source checked', expected, '=>', hash);
  const browser = await openBrowser();
  try {
    if (!resume) await throughPortal(browser, snapshot, hash);
    if (!process.argv.includes('--download-only')) await verify(browser, snapshot, hash);
  } finally { await browser.close(); }
}
main().catch((error) => { console.error(String(error.stack || error).slice(0, 1450)); process.exitCode = 1; });
