'use strict';
// Local playback only. Playwright fulfills every file from the zip in memory,
// rejects remote destinations, and uses the real SDK and visible board.
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { openBrowser } = require('./browser.cjs');
const { tap, pixels, play } = require('./playtest.cjs');
const run = process.argv[2];
assert(/^(run|ui)-[a-zA-Z0-9_-]+$/.test(run), 'Specify a verify-delivery-build or verify-delivery-ui scratch run');
const base = path.resolve(__dirname, '..', '.local', 'delivery');
const home = fs.realpathSync(path.join(base, run));
assert(home.startsWith(fs.realpathSync(base) + path.sep));
process.env.PLAYCRAFT_HOME = home;
const p = require('../server/project.cjs');
const { getFile } = require('../server/pack.cjs');
const { parts } = require('../server/delivery-variants.cjs');
const { render, csp } = require('../server/preview.cjs');
const job = p.readJSON(p.stateFile).jobs.find((j) => j.status === 'success' && j.mode === 'export');
const origin = 'http://127.0.0.1:24826';
const parent = '<!DOCTYPE html><meta charset="utf-8"><style>body{margin:0}iframe{display:block;border:none;width:390px;height:760px}</style>' +
  '<script>window.events=[];window.onmessage=e=>window.events.push(e.data)</script>' +
  '<iframe sandbox="allow-scripts" src="/package/index.html"></iframe>';
const preview = process.argv.includes('--preview');
const rawVariants = process.argv.includes('--raw-variants');
const out = path.join(home, preview ? 'preview' : 'raw');
const filter = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7).split(',');
const channelFilter = process.argv.find((arg) => arg.startsWith('--channels='))?.slice(11).split(',');
fs.mkdirSync(out, { recursive: true });

async function check(browser, item) {
  const page = await browser.newPage({ viewport: { width: 390, height: 760 } });
  const row = { id: item.id, sha256: item.sha256, errors: [], blocked: [], events: [] };
  page.on('pageerror', (error) => row.errors.push(error.message.slice(0, 220)));
  page.on('console', (msg) => {
    const text = msg.text();
    if (text.includes('[SDK] playcraftInstall() called')) row.sdkInstallRequested = true;
    if (msg.type() === 'error' && !text.startsWith('Failed to load resource'))
      (row.console ||= []).push(text.slice(0, 200));
  });
  const files = preview ? { 'index.html': Buffer.from(render(job, item.id)) }
    : parts(getFile(job, item.id).data, item.format);
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: parent });
    if (url.startsWith(origin + '/package/')) {
      const name = url.slice((origin + '/package/').length);
      if (Object.hasOwn(files, name)) {
        const type = name.endsWith('.js') ? 'application/javascript' : name.endsWith('.css') ? 'text/css'
          : name.endsWith('.json') ? 'application/json' : 'text/html';
        return route.fulfill({ contentType: type + ';charset=UTF-8', body: Buffer.from(files[name]),
          headers: preview ? { 'Content-Security-Policy': csp } : {} });
      }
    }
    if (url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    if (row.blocked.length < 12) row.blocked.push(new URL(url).pathname.slice(0, 120));
    if (url.endsWith('/mraid.js') || url.endsWith('/exitapi.js'))
      return route.fulfill({ contentType: 'text/javascript', body: '' });
    return route.abort();
  });
  const readEvents = () => page.evaluate(() => window.events.filter((e) => e?.type === 'trackingEvent').map((e) => e.event));
  const installed = () => page.evaluate(() => window.events.some((e) => e?.type === 'studioHost' && e.name === 'install'));
  const isVariant = item.redirectVersion !== 'FULL';
  try {
    await page.goto(origin + '/');
    await page.waitForFunction(() => window.events.some((e) => e?.type === 'playcraftInit'), null, { timeout: 12500 });
    row.init = true;
    const frame = page.locator('iframe');
    await page.waitForTimeout(780);
    const first = (await pixels(page, frame)).join('');
    assert(first.startsWith('002113022144314442'), item.id + ' 首屏异常 ' + first);
    row.board = true;
    await page.screenshot({ path: path.join(out, item.id + '.png') });
    if (isVariant && !preview && rawVariants) {
      // Exact files, no host shim. The sandbox bars navigation. Observe
      // either a board change or the real SDK handling the first CTA tap.
      await tap(page, frame, 20);
      await page.waitForTimeout(650);
      const next = (await pixels(page, frame)).join('');
      assert(next !== first || row.sdkInstallRequested, '点击没有改变画面或触发 SDK');
      row.interaction = true;
    } else if (isVariant) {
      assert(preview, '条件跳转测试必须用本机预览拦截商店请求');
      assert(!await installed());
      if (item.redirectVersion === 'REDIRECT') {
        let gameEnded = false;
        page.on('console', (m) => { if (m.text().includes('Sent playcraftFinish')) gameEnded = true; });
        await play(page, { frame, finished: () => gameEnded });
        if (['applovin', 'unity', 'ironsource', 'mintegral', 'adikteev'].includes(item.channel)) {
          await page.waitForTimeout(1400);
          assert(!await installed(), '此渠道禁用自动跳转');
          row.autoBlocked = true;
        }
      } else if (/^\d+SHOTS?$/.test(item.redirectVersion)) {
        const shots = Number.parseInt(item.redirectVersion, 10);
        for (let n = 0; n < shots; n++) {
          await page.mouse.move(192, 372);
          await page.mouse.down();
          await page.waitForTimeout(300);
          assert(!await installed(), '长按期间不应跳转');
          await page.mouse.up();
          if (n + 1 < shots) {
            await page.waitForTimeout(320);
            assert(!await installed(), '不足指定次数不应跳转');
          }
        }
      } else {
        const clickCount = Number(/^(\d+)CLICKS?$/.exec(item.redirectVersion)?.[1]);
        for (let n = 1; n < clickCount; n++) {
          // Repeated trusted pointer presses, without fabricating an SDK event.
          await tap(page, frame, 20);
          await page.waitForTimeout(175);
          assert(!await installed(), '达到指定点击次数前不应跳转');
        }
        const seconds = Number(/^(\d+)S$/.exec(item.redirectVersion)?.[1]);
        if (seconds) {
          if (seconds > 2) {
            await tap(page, frame, 20);
            await page.waitForTimeout(500);
            assert(!await installed(), '达到时长前不应跳转');
          }
          await page.waitForTimeout(seconds * 1000 + 150);
          assert(!await installed(), '达到指定时长后应等下一次点击');
        }
        await tap(page, frame, 20);
        if (['1S', '1CLICK'].includes(item.redirectVersion) && ['applovin', 'unity'].includes(item.channel)) {
          await page.waitForTimeout(620);
          assert(!await installed(), '首次点击保护');
          row.firstTapProtected = true;
          await tap(page, frame, 20);
        }
      }
      if (!row.autoBlocked) {
        await page.waitForFunction(() => window.events.some((e) => e?.type === 'studioHost' && e.name === 'install'),
          null, { timeout: 3500 });
        row.installIntercepted = true;
      }
    } else {
      await tap(page, frame, 20);
      await page.waitForTimeout(760);
      assert.notEqual((await pixels(page, frame)).join(''), first, '点击后画面无变化');
      assert(!await installed(), 'FULL 意外触发安装');
      row.interaction = true;
      row.events = await readEvents();
      if (item.id === 'applovin') assert(row.events.includes('CHALLENGE_STARTED'));
      if (item.id === 'mintegral') assert(row.events.includes('action2'));
    }
    assert.deepEqual(row.errors, []);
    assert(!row.blocked.some((url) => url.startsWith('/package/') &&
      !/^\/package\/(?:mraid\.js|\$P_[A-Z_]+|\$HTML_ESC_CLICK_URL)$/.test(url)),
      item.id + ' 包内存在缺失资源 ' + row.blocked.join(', '));
    row.pass = true;
  } catch (error) {
    row.pass = false;
    row.reason = error.message.slice(0, 300);
    await page.screenshot({ path: path.join(out, item.id + '-error.png') }).catch(() => {});
  } finally {
    await page.close();
  }
  console.log(item.id, row.pass ? 'OK' : 'FAIL ' + row.reason, row.events, row.errors);
  return row;
}
async function main() {
  const browser = await openBrowser();
  const results = [];
  try {
    const workers = Number(process.argv.find((arg) => arg.startsWith('--workers='))?.slice(10) || 1);
    assert(Number.isInteger(workers) && workers >= 1 && workers <= 5, '并发页数仅支持 1–5');
    const queue = job.artifacts.filter((item) => (preview || rawVariants || item.redirectVersion === 'FULL') &&
      (!filter || filter.includes(item.id)) && (!channelFilter || channelFilter.includes(item.channel)));
    let index = 0;
    const next = async () => {
      while (index < queue.length) {
        const n = index++;
        results[n] = await check(browser, queue[n]);
        p.jsonWrite(path.join(out, filter || channelFilter ? 'filtered.json' : 'checks.json'), results.filter(Boolean));
      }
    };
    await Promise.all(Array.from({ length: workers }, next));
  } finally {
    await browser.close();
  }
  assert(results.length > 0 && results.every((r) => r.pass), '请检查 ' + out);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
