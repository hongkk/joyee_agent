'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const assert = require('node:assert/strict');
const { unzipSync } = require('fflate');
const { openBrowser } = require('./browser.cjs');
const { verifyEvents } = require('./check-events.cjs');
const { tap } = require('./playtest.cjs');
const scratch = path.resolve(__dirname, '../.local');
fs.mkdirSync(scratch, { recursive: true });
const isolated = fs.mkdtempSync(path.join(scratch, 'browser-'));
process.env.PLAYCRAFT_HOME = isolated;
const { verifyPackages } = require('./check-packages.cjs');
const { createStudio } = require('../server/index.cjs');
const { sha, dirOf, snapshot, environment, buildDir } = require('../server/project.cjs');
const { getFile, entries } = require('../server/pack.cjs');
const evidence = path.join(isolated, 'evidence');
fs.mkdirSync(evidence);
const result = { environment: environment(), steps: [] };
const app = createStudio();
let base;
async function call(route, payload) {
  const r = await fetch(
    base + route,
    payload === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }
  );
  const value = await r.json();
  if (!r.ok) throw new Error(value.error);
  return value;
}
async function wait(jobId, expected = 'success') {
  const start = Date.now();
  while (Date.now() - start < 780000) {
    const state = await call('/api/state?brief=1');
    const j = state.jobs.find((j) => j.id === jobId);
    if (!j) throw new Error('missing build ' + jobId);
    if (!['running', 'queued'].includes(j.status)) {
      assert.equal(j.status, expected, (j.error || 'Build state ' + j.status) + ' · ' + buildDir(j.id));
      if (expected === 'success') assert.ok(j.report.success);
      return j;
    }
    await delay(500);
  }
  throw new Error('timeout waiting for ' + jobId);
}
function step(text) {
  result.steps.push(text);
  console.log('✓ ' + text);
}
async function run() {
  assert.equal(require('../server/project.cjs').home, isolated);
  await once(app.listen(0, '127.0.0.1'), 'listening');
  base = 'http://127.0.0.1:' + app.address().port;
  console.log('Scratch workspace:', isolated);
  const start = await call('/api/state');
  assert.equal(start.projects.length, 1);
  assert.equal(start.jobs.length, 1);
  const p = start.projects[0],
    root = '/api/projects/' + p.id + '/';
  const first = await wait(start.jobs[0].id);
  assert.equal(first.reused, false);
  assert.equal(first.sourceHash, p.sourceHash);
  assert.equal(snapshot(dirOf(p.id)), p.sourceHash);
  step('cold start, full Cocos compile, original source unchanged');
  const browser = await openBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const pageErrors = [];
  const q = (s) => page.locator(s).first();
  const click = (s) => q(s).click({ timeout: 7000 });
  const show = (s, timeout = 12000) => q(s).waitFor({ timeout });
  const action = (s) => click('[data-action="' + s + '"]');
  const nav = (s) => click('#nav [data-page="' + s + '"]');
  const snap = (name) => page.screenshot({ path: path.join(evidence, name + '.png') });
  const download = async (s) => {
    const event = page.waitForEvent('download', { timeout: 10000 });
    await click(s);
    const output = await event;
    return fs.readFileSync(await output.path());
  };
  page.on('pageerror', (e) => {
    pageErrors.push(e.message);
    console.error(e.message);
  });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base + '/') || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    pageErrors.push('Nonlocal request: ' + u.slice(0, 180));
    return route.abort();
  });
  try {
    await page.goto(base + '/classic/');
    await show('.status.green');
    await delay(450);
    await snap('desktop');
    result.events = await verifyEvents(page, evidence);
    step('two real SDK event sequences, end cards, CTA interception and retry');
    await action('landscape');
    await delay(650);
    await tap(page, q('#screen iframe'), 20);
    await page.getByText('CHALLENGE_STARTED', { exact: true }).waitFor({ timeout: 6000 });
    await snap('landscape');
    await action('portrait');
    await delay(460);
    step('landscape rendering and actual input');
    await nav('files');
    await show('#tree .selected');
    await q('#filter').fill('GameRoot.ts');
    await click('button[data-file="assets/scripts/game/GameRoot.ts"]');
    await page.locator('#source .raw').filter({ hasText: 'class GameRoot' }).waitFor({ timeout: 5000 });
    const archive = unzipSync(await download('#srcZip'));
    assert.ok(archive['assets/scripts/game/GameRoot.ts']);
    assert.ok(archive['assets/scripts/game/JellyBoard.ts.meta']);
    assert.ok(!Object.keys(archive).some((x) => x.startsWith('temp/') || x.startsWith('node_modules/')));
    step('file search, read-only source view, clean source zip download');
    await nav('preview');
    await action('export');
    await action('exportTest');
    await show('dialog.result[open]', 80000);
    await snap('packages');
    const exported = (await call('/api/state')).jobs[0];
    assert.ok(exported.reused);
    assert.equal(exported.artifacts.length, 6);
    const bulk = unzipSync(await download('dialog a[href$="all.zip"]'));
    assert.equal(Object.keys(bulk).length, 7);
    assert.equal(JSON.parse(Buffer.from(bulk['checks.json']).toString()).sourceHash, p.sourceHash);
    for (const item of exported.artifacts) assert.equal(sha(bulk[item.filename]), item.sha256);
    const one = await download('dialog .artifact a');
    assert.equal(sha(one), exported.artifacts[0].sha256);
    await click('dialog [data-action=close]');
    await nav('history');
    await click('.job [data-action=log]');
    await show('#logs');
    await page.locator('#logs').filter({ hasText: '导出完成' }).waitFor({ timeout: 6000 });
    await click('dialog [data-action=close]');
    await click('.job [data-action=result]');
    await show('dialog.result[open]');
    await click('dialog [data-action=close]');
    step('cache reuse, six channels, download checksums, history, logs');
    result.packages = await verifyPackages(browser, exported, evidence);
    step('all six actual files booted and responded to a click offline');
    await nav('preview');
    await action('all');
    assert.equal(await q('#export').isDisabled(), true);
    await click('label.channel:has([value=google])');
    await click('#compress');
    await click('#obfuscate');
    await q('#version').fill('2.0.7');
    await action('stores');
    await q('#android').fill('https://play.google.com/store/apps/details?id=com.example.jellytest');
    await q('#ios').fill('https://apps.apple.com/app/id0000000246');
    await click('button[form=storesForm]');
    await page.waitForSelector('#dialog[open]', { state: 'hidden' });
    await action('export');
    await show('dialog.result[open]', 90000);
    const second = (await call('/api/state')).jobs[0];
    assert.ok(second.reused);
    assert.equal(second.artifacts.length, 1);
    assert.equal(second.settings.version, '2.0.7');
    assert.equal(second.settings.compress, false);
    assert.equal(second.settings.obfuscate, true);
    const html = entries(getFile(second, 'google').data, 'zip');
    assert.ok(html.includes(second.settings.android));
    assert.ok(html.includes(second.settings.ios));
    assert.ok(!html.includes('simulateHost'));
    await click('dialog [data-action=close]');
    await verifyPackages(browser, second, evidence);
    step('single channel, real URL injection, switched off compression, enabled obfuscation');
    await action('new');
    await q('#projectName').fill('极简工程');
    await click('label:has(input[value=starter])');
    await click('button[form=projectForm]');
    await page.locator('#project b').filter({ hasText: '极简工程' }).waitFor({ timeout: 10000 });
    const state = await call('/api/state'),
      starter = state.projects[0];
    assert.equal(starter.kind, 'starter');
    assert.equal(state.projects.length, 2);
    const queued = await call(root + 'build', { mode: 'preview' });
    assert.equal(queued.status, 'queued');
    await call('/api/jobs/' + queued.id + '/cancel', {});
    await wait(queued.id, 'cancelled');
    await wait(state.jobs[0].id);
    await show('.status.green');
    await delay(1850);
    await snap('starter');
    assert.equal(starter.sourceHash, snapshot(dirOf(starter.id)));
    step('new starter project created in UI, queue cancellation, cold compilation and launch');
    await action('projects');
    await click('[data-action=chooseProject][data-id="' + p.id + '"]');
    await show('.status.green');
    const source = path.join(dirOf(p.id), 'assets/scripts/game/JellyBoard.ts');
    const backup = fs.readFileSync(source, 'utf8');
    try {
      fs.writeFileSync(source, backup.replace('sdk.playcraftRecordSuccess()', 'void 0'));
      const task = await call(root + 'build', { mode: 'preview' });
      await wait(task.id, 'failed');
      const failedState = await call('/api/state');
      const after = failedState.projects.find((pr) => pr.id === p.id);
      assert.equal(after.previewId, second.id);
      assert.equal(failedState.jobs[0].report.success, false);
      assert.ok((await fetch(base + '/api/jobs/' + second.id + '/view/applovin')).ok);
    } finally {
      fs.writeFileSync(source, backup);
    }
    step('missing required event blocks compilation, last good preview still available');
    const stopped = await call(root + 'build', { mode: 'preview' });
    await delay(550);
    await call('/api/jobs/' + stopped.id + '/cancel', {});
    await wait(stopped.id, 'cancelled');
    assert.equal(snapshot(dirOf(p.id)), p.sourceHash);
    step('running build cancellation does not change source');
    await page.reload();
    await show('.status.green');
    for (const [w, h] of [
      [1440, 900],
      [1366, 768],
      [1024, 720],
      [390, 844],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      await delay(270);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (w < 760) {
        await click('.mobileSettings');
        await show('#export');
        await click('#closeSide');
      } else
        assert.ok(await page.locator('#inspectorBody').evaluate((e) => e.scrollHeight - e.clientHeight < 3));
      const rect = await page.locator('#device').boundingBox();
      assert.ok(rect.x >= 0 && rect.y >= 0 && rect.y + rect.height <= h && rect.x + rect.width <= w);
      if (w === 390) await snap('mobile');
    }
    assert.deepEqual(pageErrors, []);
    step('responsive desktop, short-screen and mobile layouts without page errors');
  } catch (e) {
    await snap('failed');
    throw e;
  } finally {
    await browser.close();
  }
}
run()
  .then(() => {
    result.success = true;
    console.log('Smoke checks completed');
  })
  .catch((e) => {
    result.success = false;
    result.error = e.message;
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.writeFileSync(path.join(evidence, 'report.json'), JSON.stringify(result, null, 2));
    app.stop();
  });
