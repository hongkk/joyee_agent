'use strict';
// Standalone browser regression. Use a disposable loopback studio and a
// deterministic question to exercise the task UI without starting Codex.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { openBrowser } = require('../scripts/browser.cjs');
const tmp = path.resolve(__dirname, '../.local/runtime');
const output = path.resolve(__dirname, '../docs/evidence/workfiles');
fs.mkdirSync(tmp, { recursive: true });
fs.mkdirSync(output, { recursive: true });
const home = fs.mkdtempSync(path.join(tmp, 'browser-'));
process.env.PLAYCRAFT_HOME = home;
const { createStudio } = require('../server/index.cjs');
const P = require('../server/project.cjs');
assert.equal(P.home, home);
const runtime = {
  status: () => ({ models: [] }),
  async inspect() {}, release() {}, stop() {},
  async run() { return { text: JSON.stringify({ answer: '', question: '希望先检查哪一关？' }) }; },
};

// An optional previously accepted preview is copied into this temporary studio.
// Only the selected build's verified source and single playable are copied.
function previewFixture() {
  const input = process.env.PLAYCRAFT_QA_HOME, id = process.env.PLAYCRAFT_QA_BUILD;
  if (!input || !id) return null;
  assert.match(id, /^[a-f0-9]{12}$/);
  const db = P.readJSON(path.join(input, 'studio.json'));
  const job = db.jobs.find(item => item.id === id && item.status === 'success');
  const asset = job?.previews?.find(item => item.id === 'applovin' && item.format === 'html');
  assert.ok(asset);
  assert.match(asset.filename, /^[a-zA-Z0-9_.-]+\.html$/);
  const source = path.join(input, 'builds', id);
  const target = P.dirOf(job.projectId);
  assert.equal(P.snapshot(path.join(source, 'source'), target), job.sourceHash);
  const bytes = fs.readFileSync(path.join(source, 'preview', asset.filename));
  assert.equal(P.sha(bytes), asset.sha256);
  const folder = path.join(P.buildDir(id), 'preview');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, asset.filename), bytes, { flag: 'wx' });
  const local = P.initialize();
  local.projects.push({ id: job.projectId, kind: 'jelly', name: '果冻预览验证', created: job.created,
    settings: P.settings(), previewId: id });
  local.jobs.push({ id, projectId: job.projectId, status: 'success', sourceHash: job.sourceHash,
    previews: [asset], mode: job.mode, settings: P.settings(), artifacts: [], created: job.created });
  P.jsonWrite(P.stateFile, local);
  return { projectId: job.projectId, jobId: id, sourceHash: job.sourceHash, assetHash: asset.sha256 };
}

// Exercise the shell's real resize handle so the panel occupies the same
// 960 CSS pixels as the reference. Compare only the visible task body.
async function compareTasks(browser, page, pane) {
  const ref = path.resolve(output, '../reference/tasks.jpg');
  if (!fs.existsSync(ref)) return { status: 'blocked', reason: '缺少原站任务截图' };
  const original = fs.readFileSync(ref);
  const previous = page.viewportSize();
  const viewport = { width: 2552, height: 1274 };
  await page.setViewportSize(viewport);
  const split = page.locator('#splitter');
  const handle = await split.boundingBox();
  const frame = await page.locator('.pc-inner').boundingBox();
  const target = frame.x + frame.width - 960;
  await page.mouse.move(handle.x, handle.y + 210);
  await page.mouse.down();
  await page.mouse.move(target, handle.y + 210, { steps: 5 });
  await page.mouse.up();
  await page.mouse.move(3, 3);
  await page.evaluate(() => document.fonts.ready);
  const box = await pane.boundingBox();
  assert.ok(Math.abs(box.width - 960) < 1 && box.height >= 1203, JSON.stringify(box));
  const clip = { x: Math.round(box.x), y: Math.round(box.y), width: 960, height: 1203 };
  const local = await page.screenshot({ path: path.join(output, 'runtime-tasks-reference.png'), clip, animations: 'disabled' });
  const geometry = await pane.evaluate(el => {
    const pos = el.getBoundingClientRect();
    return Object.fromEntries(['.rt-head', '.rt-filters button', '.rt-empty>svg', '.rt-empty h3', '.rt-empty .rt-line']
      .map(selector => {
        const box = el.querySelector(selector).getBoundingClientRect();
        return [selector, [box.x - pos.x, box.y - pos.y, box.width, box.height].map(Math.round)];
      }));
  });
  await page.mouse.dblclick(target, handle.y + 220);
  await page.setViewportSize(previous);
  const anchors = { '.rt-head': [0, 0, 960, 109], '.rt-filters button': [16, 64, 66, 32],
    '.rt-empty>svg': [468, 173, 24, 24], '.rt-empty .rt-line': [380, 267, 200, 32] };
  for (const [selector, ref] of Object.entries(anchors)) {
    const found = geometry[selector];
    assert.ok(found.every((n, i) => Math.abs(n - ref[i]) <= 2), selector + ' ' + found);
  }
  const comparison = await browser.newPage({ viewport: { width: 1980, height: 1283 }, locale: 'zh-CN' });
  try {
    await comparison.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
      <style>body{margin:0;display:flex;gap:20px;padding:0 20px;background:#101521;color:#f1f5f9;font:16px/60px "Microsoft YaHei",sans-serif}
      figure{margin:0}span{float:right;color:#94a3b8;font:14px/60px Consolas,monospace}div{width:960px;height:1203px;overflow:hidden}
      img{display:block}#source{margin:-52px 0 0 -8px}</style>
      <figure><span>960 × 1203</span>PlayCraft 原站　任务空状态<div><img id="source" src="data:image/jpeg;base64,${original.toString('base64')}"></div></figure>
      <figure><span>960 × 1203</span>本机实现　任务空状态<div><img src="data:image/png;base64,${local.toString('base64')}"></div></figure></html>`);
    const metrics = await comparison.evaluate(async () => {
      const images = Array.from(document.images);
      await Promise.all(images.map(i => i.decode()));
      const canvas = document.createElement('canvas');
      canvas.width = 960; canvas.height = 1203;
      const c = canvas.getContext('2d', { willReadFrequently: true });
      const [a, b] = images.map((image, i) => {
        c.drawImage(image, i ? 0 : -8, i ? 0 : -52);
        return c.getImageData(0, 0, 960, 1203).data;
      });
      function region(x, y, width, height) {
        let sum = 0, count = 0;
        for (let line = y; line < y + height; line++) for (let col = x; col < x + width; col++) {
          const offset = (line * 960 + col) * 4;
          const dr = Math.abs(a[offset] - b[offset]), dg = Math.abs(a[offset + 1] - b[offset + 1]);
          const db = Math.abs(a[offset + 2] - b[offset + 2]);
          sum += dr + dg + db;
          if (Math.max(dr, dg, db) > 16) count++;
        }
        return { x, y, width, height, pixels: width * height, pixelsAnyChannelOver16: count,
          meanAbsoluteRgbDelta: +(sum / (3 * width * height)).toFixed(3) };
      }
      return { dims: images.map(i => [i.naturalWidth, i.naturalHeight]), panel: region(0, 0, 960, 1203),
        header: region(0, 0, 430, 115), empty: region(270, 150, 420, 170) };
    });
    assert.deepEqual(metrics.dims, [[980, 1274], [960, 1203]]);
    await comparison.screenshot({ path: path.join(output, 'compare-runtime-tasks.png') });
    return { status: 'measured', viewport, clip, anchors, geometry, ...metrics };
  } finally { await comparison.close(); }
}

async function qa() {
  const preview = previewFixture();
  const studio = createStudio({ demo: false, agentOptions: { runtime } });
  let browser;
  try {
    studio.listen(0, '127.0.0.1');
    await once(studio, 'listening');
    const origin = 'http://127.0.0.1:' + studio.address().port;
    async function post(url, body) {
      const result = await fetch(origin + url, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const payload = await result.json();
      assert.equal(result.ok, true, payload.error);
      return payload;
    }
    const { project } = await post('/api/projects', { name: '果冻消消乐', kind: 'jelly', build: false });
    const route = '/api/projects/' + project.id + '/';
    browser = await openBrowser();
    const page = await browser.newPage({ viewport: { width: 1680, height: 980 }, locale: 'zh-CN' });
    page.setDefaultTimeout(15000);
    const errors = [], checks = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === origin || ['data:', 'blob:'].includes(url.protocol) ? route.continue() : route.abort();
    });
    const panel = page.locator('#inspector');
    const pane = page.locator('.pc-runtime');
    const control = (action, value) => pane.locator('[data-rt="' + action + '"]' +
      (value === undefined ? '' : '[data-value="' + value + '"]'));
    const shot = async name => {
      await page.mouse.move(2, 2);
      await page.evaluate(() => document.fonts.ready);
      await panel.screenshot({ path: path.join(output, 'runtime-' + name + '.png'), animations: 'disabled' });
      const dimensions = await pane.evaluate(el => ({ width: el.clientWidth, height: el.clientHeight, scroll: el.scrollWidth }));
      assert.ok(dimensions.width > 0 && dimensions.height > 0 && dimensions.scroll <= dimensions.width + 1, JSON.stringify(dimensions));
      checks.push({ name, ...dimensions });
    };
    const openTab = async view => {
      await page.locator('#tabs [data-pc="new-tab"]').click();
      await page.locator('.pc-popup [data-value="' + view + '"]').click();
      await page.locator('.pc-runtime[data-view="' + view + '"]').waitFor();
    };
    const url = origin + '/agent?workspace=' + project.id + '&view=tasks';
    await page.goto(url);
    await pane.getByText('当前没有任务', { exact: true }).waitFor();
    assert.equal(await pane.locator('.rt-filters button').count(), 5);
    await shot('tasks-empty');
    const visual = await compareTasks(browser, page, pane);
    await post(route + 'media/local', { kind: 'image', prompt: '任务显示测试', error: '离线生成器不可用' });
    await post(route + 'agent/turn', { message: '检查关卡设置', mode: 'read' });
    await control('refresh').click();
    await pane.getByText('等待确认', { exact: true }).waitFor();
    await control('filter', 'failed').click();
    assert.equal(await pane.locator('.rt-open-task').count(), 1);
    await pane.locator('.rt-open-task').click();
    await control('copy-id').waitFor();
    await control('filter', 'all').click();
    await shot('tasks');
    await control('stop').click();
    await page.locator('.pc-glass .pc-btn.strong').click();
    await pane.getByText('已取消', { exact: true }).waitFor();

    await openTab('terminal');
    const input = pane.getByRole('textbox', { name: '终端命令' });
    const run = async command => {
      await input.fill(command);
      await input.press('Enter');
      await pane.locator('.rt-command input:not([readonly])').waitFor();
      assert.equal(await input.inputValue(), '');
    };
    await run('status'); await run('cd assets/scripts/game'); await run('ls');
    await pane.locator('pre').filter({ hasText: 'JellyBoard.ts' }).waitFor();
    await run('doctor');
    await shot('terminal');
    await input.press('ArrowUp');
    assert.equal(await input.inputValue(), 'doctor');
    await input.fill('sta'); await input.press('Tab');
    for (let i = 0; i < 40 && await input.inputValue() !== 'status'; i++) await page.waitForTimeout(25);
    assert.equal(await input.inputValue(), 'status');
    await control('new-tab').click();
    await run('pwd');
    assert.equal(await pane.locator('pre').first().textContent(), '/');
    await pane.getByRole('tab', { name: '终端 2' }).dblclick();
    const rename = pane.getByRole('textbox', { name: '重命名终端' });
    await rename.fill('诊断'); await rename.press('Enter');
    await pane.getByRole('tab', { name: '诊断' }).waitFor();
    await control('close', '2').click();
    assert.match(await pane.locator('.rt-term-prefix').innerText(), /assets\/scripts\/game/);
    await run('unknown');
    await pane.locator('.rt-term-error').waitFor();
    await control('clear').click();
    assert.equal(await pane.locator('.rt-term-row').count(), 0);

    await openTab('desktop');
    await control('folder', 'assets').waitFor();
    await shot('desktop');
    await control('folder', 'assets').click();
    await control('folder', 'assets/scripts').click();
    await control('folder', 'assets/scripts/game').click();
    await control('file', 'assets/scripts/game/JellyBoard.ts').waitFor();
    await control('parent').click();
    await control('folder', 'assets/scripts/game').waitFor();
    await control('maximize').click();
    await pane.locator('.rt-window.rt-max').waitFor();
    await control('maximize').click();
    await pane.locator('.rt-apps [data-value=environment]').click();
    await pane.getByText('Node.js', { exact: true }).waitFor();
    await pane.locator('.rt-apps [data-value=preview]').click();
    await control('build').waitFor();
    await control('release').click();
    await control('reopen').waitFor();
    assert.equal(await pane.locator('iframe').count(), 0);
    await control('reopen').click();
    await pane.locator('.rt-apps [data-value=folder]').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    if (!(await pane.isVisible())) {
      const menu = page.locator('#conversation [data-action="new-tab"]').first();
      await menu.click();
      await page.locator('.pc-popup [data-value="desktop"]').click();
    }
    await pane.locator('.rt-explorer').waitFor();
    await shot('desktop-mobile');
    await openTab('tasks');
    await pane.getByText('已取消', { exact: true }).waitFor();
    await shot('tasks-mobile');
    await openTab('terminal');
    await run('help');
    await pane.locator('pre').filter({ hasText: 'build preview' }).waitFor();
    await shot('terminal-mobile');
    assert.equal(P.snapshot(P.dirOf(project.id)), project.sourceHash);
    if (preview) {
      await page.setViewportSize({ width: 1680, height: 980 });
      await page.goto(origin + '/agent?workspace=' + preview.projectId + '&view=desktop');
      await pane.locator('.rt-explorer').waitFor();
      await page.evaluate(() => {
        window.runtimeEvents = [];
        window.addEventListener('message', ({ source, data }) => {
          if (source !== document.querySelector('.rt-game iframe')?.contentWindow) return;
          if (data?.type === 'trackingEvent') window.runtimeEvents.push({ event: data.event, channel: data.channel });
          if (data?.type === 'studioHost' && data.name === 'error') window.runtimeEvents.push({ error: data.detail });
        });
      });
      const events = async () => page.evaluate(() => window.runtimeEvents);
      await pane.locator('.rt-apps [data-value=preview]').click();
      const frame = pane.locator('.rt-game iframe');
      await frame.waitFor();
      assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
      await control('maximize').click();
      const canvas = page.frameLocator('.rt-game iframe').locator('canvas').first();
      await canvas.waitFor();
      for (let i = 0; i < 100 && !(await events()).some(e => e.event === 'DISPLAYED'); i++) await page.waitForTimeout(150);
      await page.waitForTimeout(750);
      const rect = await canvas.boundingBox();
      assert.ok(rect?.height > 240 && rect.width > 100);
      await page.mouse.click(rect.x + rect.width * 0.428, rect.y + rect.height * 0.56);
      await page.waitForTimeout(800);
      preview.events = await events();
      await shot('preview');
      assert.ok(preview.events.some(e => e.event === 'CHALLENGE_STARTED'), JSON.stringify(preview.events));
      assert.ok(!preview.events.some(e => e.error));
      const file = 'assets/scripts/game/JellyBoard.ts';
      const endpoint = '/api/projects/' + preview.projectId + '/workfiles/';
      const original = await (await fetch(origin + endpoint + 'file?path=' + file)).json();
      const changed = await post(endpoint + 'write', { path: file, content: original.content + '\n// temporary preview check\n', etag: original.etag });
      await control('refresh').click();
      await pane.getByText('源码已更新，请重新编译', { exact: true }).waitFor();
      assert.equal(await pane.locator('iframe').count(), 0);
      await post(endpoint + 'write', { path: file, content: original.content, etag: changed.etag });
      await control('refresh').click();
      await pane.locator('iframe').waitFor();
      preview.stalePreviewHidden = true;
      await control('release').click();
      assert.equal(await pane.locator('iframe').count(), 0);
      const folder = path.join(P.buildDir(preview.jobId), 'preview');
      assert.equal(path.dirname(path.dirname(path.dirname(folder))), home);
      const entries = fs.readdirSync(folder);
      assert.equal(entries.length, 1);
      const copiedFile = path.join(folder, entries[0]);
      const bytes = fs.readFileSync(copiedFile);
      assert.equal(P.sha(bytes), preview.assetHash);
      fs.appendFileSync(copiedFile, '\n');
      await control('reopen').click();
      await pane.getByText('试玩文件校验失败，请重新编译', { exact: true }).waitFor();
      assert.equal(await pane.locator('iframe').count(), 0);
      preview.changedAssetHidden = true;
      fs.writeFileSync(copiedFile, bytes);
      await control('refresh').click();
      await pane.locator('iframe').waitFor();
      await control('release').click();
      assert.equal(P.sha(fs.readFileSync(copiedFile)), preview.assetHash);
      assert.equal(P.snapshot(P.dirOf(preview.projectId)), preview.sourceHash);
    }
    assert.deepEqual(errors, []);
    const report = { date: new Date().toISOString(), browser: browser.version(), checks, errors, preview, visual,
      fixture: '服务仅监听本机，使用真实临时模板。对话待确认和素材失败为受控测试输入。' };
    fs.writeFileSync(path.join(output, 'runtime-browser.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report));
  } finally {
    await browser?.close();
    if (studio.listening) {
      const closed = once(studio, 'close'); studio.stop(); await closed;
    }
    assert.equal(path.dirname(home), tmp);
    assert.match(path.basename(home), /^browser-[A-Za-z0-9_-]{6}$/);
    assert.equal(fs.lstatSync(home).isSymbolicLink(), false);
    fs.rmSync(home, { recursive: true, maxRetries: 3 });
  }
}
qa().catch(error => { console.error(error); process.exitCode = 1; });
