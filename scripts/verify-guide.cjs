'use strict';
// Run from a distribution with dependencies installed. No service, model or workspace is needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const { unzipSync } = require('fflate');
const { openBrowser } = require('./browser.cjs');
const root = path.resolve(__dirname, '..');
const guide = pathToFileURL(path.join(root, 'docs/验收导航.html')).href;
const shots = path.join(root, '.local', 'guide');
const read = name => fs.readFileSync(path.join(root, name));
const record = name => JSON.parse(read('docs/evidence/' + name + '.json'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const errors = [];

async function verifyFiles(page) {
  const links = await page.evaluate(() => {
    const elements = [...document.querySelectorAll('[href],[src]')];
    return elements.map(node => {
      const raw = node.getAttribute('href') || node.getAttribute('src');
      return {
        raw, tag: node.localName, url: new URL(raw, document.baseURI).href,
        target: raw.startsWith('#') && !!document.getElementById(raw.slice(1)),
      };
    });
  });
  const files = new Set();
  const external = [];
  for (const { raw, tag, target, url } of links) {
    if (raw.startsWith('#')) {
      assert(target, '不存在的页内目标 ' + raw);
      continue;
    }
    if (!url.startsWith('file:')) {
      external.push([tag, url]);
      continue;
    }
    assert(!/^(?:[a-z]+:|[\\/])/i.test(raw), '本地文件应使用相对路径 ' + raw);
    const file = fileURLToPath(url);
    const name = path.relative(root, file).replaceAll('\\', '/');
    assert(/^(?:docs\/|portal\/brand\/|release\/|README\.md$)/.test(name), name);
    assert(fs.statSync(file).isFile() && fs.statSync(file).size > 0, name);
    if (name.endsWith('.json')) JSON.parse(read(name));
    files.add(name);
  }
  assert.deepEqual(external, [['a', 'http://127.0.0.1:4380/agent']]);
  assert.equal(await page.locator('a[target="_blank"]:not([rel~="noopener"])').count(), 0);
  assert.equal(await page.locator('a:not([href]):not(#open-original), img:not([alt])').count(), 0);
  assert.equal(await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map(node => node.id);
    return new Set(ids).size === ids.length;
  }), true);
  return files.size;
}

async function verifyContents(page) {
  const run = record('agent/three-turns');
  const [first, changed, next] = run.questions;
  const messages = await page.locator('.timeline li').allTextContents();
  assert(messages[0].includes(first.question));
  assert.equal(await page.locator('#message').textContent(), changed.question + '。');
  assert(messages[2].includes(next.question));
  const ids = await page.locator('.timeline h3 code').allTextContents();
  assert.deepEqual(ids, [changed.job, next.job, run.restored.preview]);
  assert.deepEqual(await page.locator('.jelly strong').allTextContents(),
    [changed.visible.remaining, next.visible.remaining, run.restored.remaining].map(n => '剩 ' + n + ' 步'));
  assert.equal(changed.playtest.endingReached, false);
  const studio = record('playtest/test-results').studio;
  assert.equal(studio.item.endingReached, true);
  const audio = record('agent-design/report').assets.find(asset => asset.name.endsWith('.wav'));
  for (const [key, reference] of [['short', changed.playtest], ['ending', studio.item], ['sound', audio]]) {
    const file = await page.locator('[data-view="' + key + '"]').getAttribute('href');
    assert.equal(sha(read('docs/' + file)), reference.sha256, file);
  }
  assert((await page.locator('#moon').textContent()).includes(record('moon/create').fix.job));
  const delivery = record('moon-delivery/results');
  const original = unzipSync(read('release/MoonHarbor-14-channels.zip'));
  assert.equal(delivery.cases.length, 14);
  for (const [index, format] of ['html', 'zip'].entries()) {
    const rows = delivery.cases.filter(item => item.format === format);
    assert.equal(await page.locator('.formats dt').nth(index).textContent(), format.toUpperCase() + ' × ' + rows.length);
    assert.equal(await page.locator('.formats dd').nth(index).textContent(), rows.map(item => item.name).join('、'));
    for (const entry of rows) assert.equal(sha(original['FULL/' + entry.file]), entry.sha256, entry.file);
  }
  const checks = await page.locator('.checks').textContent();
  for (const [key, suffix] of [['taps', ' 次点击'], ['sdkInstallCalls', ' 次 SDK 安装请求']]) {
    assert(checks.includes(delivery.cases.reduce((sum, entry) => sum + entry[key], 0) + suffix));
  }
  for (const entry of delivery.cases.filter(row => row.trackingEvents.length)) assert(checks.includes(entry.name));
  assert.equal(delivery.realStoreLinks, false);
  assert(checks.includes('已验证 0 / 14') && checks.includes('未向平台提交'));
  assert((await page.locator('.comparison>a').textContent()).includes(record('reference/pairs').length + ' 组'));
}

async function checkWidth(page) {
  const dimensions = await page.evaluate(() => {
    const doc = document.documentElement;
    return [doc.scrollWidth, doc.clientWidth, ...[...document.querySelectorAll('nav a, .button')].filter(el => {
      const rect = el.getBoundingClientRect();
      return rect.right > doc.clientWidth + 1 || rect.left < 0 || rect.height < 36;
    }).map(el => el.textContent)];
  });
  assert.deepEqual(dimensions, [dimensions[1], dimensions[1]], '视口溢出或按钮受限 ' + dimensions);
}

async function shot(page, label, fullPage = false) {
  await page.screenshot({ path: path.join(shots, label + '.png'), fullPage });
}

async function checkCopy(page) {
  // Test both clipboard outcomes without reading or replacing the user's clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      async writeText(text) { window.copied = text; }
    } });
  });
  await page.locator('#copy-message').click();
  const prompt = await page.locator('#message').textContent();
  assert.equal(await page.evaluate(() => window.copied), prompt);
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw Error('denied'); }; });
  await page.locator('#copy-message').click();
  assert.equal(await page.evaluate(() => String(window.getSelection())), prompt);
  assert.match(await page.locator('#copy-tip').textContent(), /Ctrl\+C/);
}

async function checkViewer(page, label) {
  const links = await page.locator('a[data-view]').evaluateAll(items =>
    items.map(item => ({ group: item.dataset.view, title: item.title, href: item.href })));
  const groups = [...new Set(links.map(item => item.group))];
  for (const group of groups) {
    const items = links.filter(item => item.group === group);
    const first = page.locator('a[data-view="' + group + '"]').first();
    await first.click();
    await page.locator('#viewer[open]').waitFor();
    for (const [index, item] of items.entries()) {
      if (index > 0) await page.locator('#following').click();
      assert.equal(await page.locator('#viewer-title').textContent(), item.title);
      assert.equal(await page.locator('#open-original').getAttribute('href'), item.href);
      assert.equal(await page.locator('#pager').isVisible(), items.length > 1);
      if (item.href.endsWith('.png')) {
        const image = await page.locator('#stage img').evaluate(async img => {
          await img.decode();
          return [img.src, img.naturalWidth, img.naturalHeight];
        });
        const bytes = fs.readFileSync(fileURLToPath(item.href));
        assert.deepEqual(image, [item.href, bytes.readUInt32BE(16), bytes.readUInt32BE(20)]);
      } else {
        const player = page.locator('#stage audio, #stage video');
        await player.evaluate(el => {
          if (el.readyState >= 1) return;
          if (el.error) throw Error(el.error.message);
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error('媒体加载超时')), 7000);
            el.addEventListener('loadedmetadata', () => { clearTimeout(timer); resolve(); }, { once: true });
            el.addEventListener('error', () => reject(Error('媒体文件不可用')), { once: true });
          });
        });
        const media = await player.evaluate(el => [el.src, el.autoplay, el.paused, el.currentTime, el.controls]);
        assert.deepEqual(media, [item.href, false, true, 0, true]);
        await player.evaluate(async el => {
          el.muted = true;
          el.playbackRate = 4;
          await el.play();
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error('媒体播放超时')), 8000);
            el.addEventListener('ended', () => { clearTimeout(timer); resolve(); }, { once: true });
          });
        });
        assert(await player.evaluate(el => !el.error && el.ended && el.currentTime > 0));
        if (item.href.endsWith('.mp4')) assert(await player.evaluate(el => el.videoWidth > 0 && el.videoHeight > 0));
      }
      const visible = await page.locator('#viewer').evaluate(dialog => {
        const rect = dialog.getBoundingClientRect();
        return rect.x >= 0 && rect.y >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight &&
          dialog.scrollWidth <= dialog.clientWidth && dialog.scrollHeight <= dialog.clientHeight + 1;
      });
      assert(visible, label + ' 弹窗溢出 ' + item.title);
      if (group === 'ending' || (group === 'moon' && index === 3)) await shot(page, label + '-' + group);
    }
    if (items.length > 1) {
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.locator('#viewer-title').textContent(), items[0].title);
      await page.locator('#previous').click();
      assert.equal(await page.locator('#viewer-title').textContent(), items.at(-1).title);
      await page.keyboard.press('Escape');
    } else await page.locator('#close-viewer').click();
    await page.locator('#viewer').waitFor({ state: 'hidden' });
    await page.locator('#stage > *').waitFor({ state: 'detached' });
  }
  return links.length;
}

async function checkDownloads(page) {
  const items = await page.locator('a[download]').all();
  const verified = new Set();
  assert.equal(items.length, 4);
  for (const item of items) {
    const file = fileURLToPath(await item.evaluate(el => el.href));
    const [download] = await Promise.all([page.waitForEvent('download'), item.click()]);
    assert.equal(download.suggestedFilename(), path.basename(file));
    assert.equal(await download.failure(), null);
    assert.equal(sha(fs.readFileSync(await download.path())), sha(fs.readFileSync(file)));
    verified.add(download.url());
  }
  assert.equal(verified.size, 4);
  return verified;
}

async function verifyViewport(browser, label, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, offline: true });
  context.setDefaultTimeout(9000);
  await context.route(/^https?:/i, route => route.abort());
  context.on('request', request => {
    if (!request.url().startsWith('file:')) errors.push('非文件请求 ' + request.url());
  });
  const aborted = [];
  context.on('requestfailed', request => {
    // Chromium may cancel the navigation when handing a ZIP to the download manager.
    // Only accept a cancellation after verifying the bytes of the corresponding download.
    if (request.isNavigationRequest() && request.failure()?.errorText === 'net::ERR_ABORTED') {
      aborted.push(request.url());
    } else errors.push(request.url() + ' ' + request.failure()?.errorText);
  });
  context.on('page', page => {
    page.on('pageerror', err => errors.push(err.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  });
  try {
    const page = await context.newPage();
    await page.goto(guide);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map(async img => {
        img.loading = 'eager';
        await img.decode();
      }));
    });
    assert.deepEqual(errors, []);
    assert.equal(await page.locator('video, audio, iframe').count(), 0);
    await checkWidth(page);
    const files = await verifyFiles(page);
    await verifyContents(page);
    await shot(page, label);
    await shot(page, label + '-full', true);
    await checkCopy(page);
    for (const chapter of ['chat', 'moon', 'delivery', 'index', 'start']) {
      await page.locator('nav a[href="#' + chapter + '"]').click();
      await page.locator('nav a[aria-current][href="#' + chapter + '"]').waitFor();
      const visible = await page.locator('#' + chapter + ' :is(h1,h2)').evaluate(heading => {
        const rect = heading.getBoundingClientRect();
        return rect.y >= document.querySelector('header').getBoundingClientRect().bottom && rect.bottom <= innerHeight;
      });
      assert(visible, chapter + ' 被导航栏遮挡');
      if (chapter !== 'start') await shot(page, label + '-' + chapter + '-section');
    }
    const previews = await checkViewer(page, label);
    const verified = await checkDownloads(page);
    const [comparison] = await Promise.all([context.waitForEvent('page'), page.locator('.compare').click()]);
    await comparison.locator('main[data-loaded="home-hq"]').waitFor();
    await comparison.locator('#next').click();
    await comparison.locator('main[data-loaded="project-menu"]').waitFor();
    await comparison.close();
    if (label === 'desktop') {
      for (const width of [1366, 1024, 901, 768, 731, 640, 360, 320]) {
        await page.setViewportSize({ width, height: 720 });
        await checkWidth(page);
      }
    }
    for (const url of aborted) assert(verified.delete(url), '导航意外中止 ' + url);
    assert.deepEqual(errors, []);
    console.log(label, width + '×' + height, files + ' 个文件，' + previews + ' 项预览，4 个下载校验通过。');
  } finally {
    await context.close();
  }
}

async function main() {
  fs.mkdirSync(shots, { recursive: true });
  const browser = await openBrowser({ showScrollbars: true });
  try {
    await verifyViewport(browser, 'desktop', 1440, 900);
    await verifyViewport(browser, 'narrow', 390, 844);
    assert.deepEqual(errors, []);
    console.log('离线验收导航及对照入口可用。无联网请求或页面错误，截图仅写入 .local/guide/。');
  } finally {
    await browser.close();
  }
}

main().catch(err => {
  console.error(err.stack);
  if (errors.length) console.error(errors.slice(0, 8));
  process.exitCode = 1;
});
