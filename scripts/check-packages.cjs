'use strict';
const http = require('node:http');
const fs = require('node:fs'),
  path = require('node:path');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { getFile, entries } = require('../server/pack.cjs');
const { buildDir, readJSON } = require('../server/project.cjs');
const { tap, pixels } = require('./playtest.cjs');

// Exercise exact exported bytes. A blank parent only records SDK messages.
// No calls to ad services or real app stores are needed or permitted.
async function verifyPackages(browser, job, dir) {
  const contents = new Map(
    job.artifacts.map((item) => {
      const { data } = getFile(job, item.id);
      return [item.id, entries(data, item.format)];
    })
  );
  const server = http
    .createServer((req, res) => {
      const name = req.url.split('/').at(-1);
      if (!contents.has(name)) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.setHeader('Content-Type', 'text/html;charset=utf-8');
      if (req.url.startsWith('/payload/')) return res.end(contents.get(name));
      res.end(
        '<!doctype html><meta charset="utf-8"><style>body{margin:0}iframe{display:block;border:none;width:390px;height:760px}</style><script>window.events=[];window.onmessage=e=>window.events.push(e.data)</script><iframe sandbox="allow-scripts" src="/payload/' +
          name +
          '"></iframe>'
      );
    })
    .listen(0, '127.0.0.1');
  await once(server, 'listening');
  const root = 'http://127.0.0.1:' + server.address().port;
  const results = [];
  try {
    for (const artifact of job.artifacts) {
      const issues = [];
      const page = await browser.newPage({ viewport: { width: 390, height: 760 } });
      const id = artifact.id;
      page.on('pageerror', (e) => issues.push(e.message));
      await page.route('**/*', (route) => {
        const url = route.request().url();
        if (
          url === root + '/' + id ||
          url === root + '/payload/' + id ||
          url.startsWith('blob:') ||
          url.startsWith('data:')
        )
          return route.continue();
        if (url.endsWith('/mraid.js') || url.endsWith('/exitapi.js'))
          return route.fulfill({ contentType: 'text/javascript', body: '' });
        return route.abort();
      });
      try {
        await page.goto(root + '/' + id);
        await page.waitForFunction(() => window.events.some((e) => e.type === 'playcraftInit'), null, {
          timeout: 12500,
        });
        await page.waitForTimeout(680);
        const frame = page.locator('iframe');
        const first = (await pixels(page, frame)).join('');
        assert.ok(first.startsWith('002113022144314442'), id + ' 游戏首屏未显示正确棋盘 ' + first);
        if (dir) await page.screenshot({ path: path.join(dir, id + '-raw.png') });
        await tap(page, frame, 20);
        await page.waitForTimeout(850);
        const next = (await pixels(page, frame)).join('');
        assert.notEqual(next, first, id + ' 点击后画面无变化');
        const events = await page.evaluate(() =>
          window.events.filter((e) => e.type === 'trackingEvent').map((e) => e.event)
        );
        if (id === 'applovin') assert.ok(events.includes('CHALLENGE_STARTED'));
        if (id === 'mintegral') assert.ok(events.includes('action2'));
        assert.deepEqual(issues, []);
        results.push({
          channel: id,
          bytes: artifact.bytes,
          sha256: artifact.sha256,
          init: true,
          board: true,
          interaction: true,
          events,
        });
        console.log(id, artifact.bytes, 'B', '✓ init, rendered board, click', events.join(','));
      } catch (e) {
        console.error(id, 'errors', issues);
        if (dir) await page.screenshot({ path: path.join(dir, id + '-error.png') });
        throw e;
      } finally {
        await page.close();
      }
    }
  } finally {
    server.close();
  }
  return results;
}
module.exports = { verifyPackages };
if (require.main === module) {
  (async () => {
    const project = require('../server/project.cjs');
    const jobId =
      process.argv[2] ||
      readJSON(project.stateFile).jobs.find((j) => j.status === 'success' && j.mode === 'export')?.id;
    const job = { ...readJSON(path.join(buildDir(jobId), 'manifest.json')), id: jobId, status: 'success' };
    const browser = await require('./browser.cjs').openBrowser();
    try {
      fs.mkdirSync('.local', { recursive: true });
      const report = await verifyPackages(browser, job, '.local');
      fs.writeFileSync('.local/checked-' + jobId + '.json', JSON.stringify(report, null, 2));
    } finally {
      await browser.close();
    }
  })().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
