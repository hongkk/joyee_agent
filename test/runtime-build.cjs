'use strict';
// Opt-in real compiler run, kept outside the fast *.test.cjs suite.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { openBrowser } = require('../scripts/browser.cjs');
const tmp = path.resolve(__dirname, '../.local/runtime');
const output = path.resolve(__dirname, '../docs/evidence/workfiles');
fs.mkdirSync(tmp, { recursive: true });
fs.mkdirSync(output, { recursive: true });
const home = fs.mkdtempSync(path.join(tmp, 'build-'));
process.env.PLAYCRAFT_HOME = home;
const P = require('../server/project.cjs');
const { createStudio } = require('../server/index.cjs');
assert.equal(P.home, home);

async function verify() {
  // No session or model is involved in terminal commands.
  const runtime = { status: () => ({}), async inspect() {}, stop() {}, release() {} };
  const server = createStudio({ demo: false, agentOptions: { runtime } });
  const report = { date: new Date().toISOString(), environment: P.environment(), commands: [], errors: [] };
  let browser, finished = false;
  try {
    assert.ok(report.environment.installed, '需先配置本机 Cocos 编译环境');
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const request = async (url, body) => {
      const res = await fetch(base + url, body === undefined ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const value = await res.json();
      assert.ok(res.ok, value.error);
      return value;
    };
    const { project } = await request('/api/projects', { name: '终端构建验收', kind: 'jelly', build: false });
    const route = '/api/projects/' + project.id + '/';
    await request(route + 'settings', { ...project.settings, channels: ['applovin'] });
    browser = await openBrowser();
    report.browser = browser.version();
    const page = await browser.newPage({ viewport: { width: 1720, height: 980 }, locale: 'zh-CN' });
    page.setDefaultTimeout(26000);
    page.on('pageerror', e => report.errors.push(e.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === base || ['data:', 'blob:'].includes(url.protocol) ? route.continue() : route.abort();
    });
    await page.goto(base + '/agent?workspace=' + project.id + '&view=terminal');
    const pane = page.locator('.pc-runtime');
    async function submit(command) {
      const input = pane.getByRole('textbox', { name: '终端命令' });
      await input.fill(command);
      const received = page.waitForResponse(r => r.url() === base + route + 'runtime/command');
      await input.press('Enter');
      const res = await received, value = await res.json();
      assert.ok(res.ok(), value.error);
      await pane.locator('.rt-command input:not([readonly])').waitFor();
      return value;
    }
    for (const mode of ['preview', 'export']) {
      const command = 'build ' + mode;
      if (mode === 'export') await page.locator('#tabs [data-show=terminal]').click();
      const dispatched = await submit(command);
      const id = dispatched.jobId;
      assert.match(id, /^[a-f0-9]{12}$/);
      await pane.locator('[data-rt=link]').last().click();
      const row = pane.locator('[id="workspace-task-build:' + id + '"]');
      await row.waitFor();
      const deadline = Date.now() + 360000;
      const phases = [];
      let task;
      do {
        task = (await request(route + 'runtime/task?id=build:' + id)).item;
        if (phases.at(-1) !== task.detail) {
          phases.push(task.detail); console.log(command, task.status, task.detail);
        }
        if (!task.active) break;
        await wait(900);
      } while (Date.now() < deadline);
      assert.equal(task.status, 'completed', task.error || task.status);
      const state = await request('/api/state?brief');
      const job = state.jobs.find(j => j.id === id && j.projectId === project.id);
      assert.equal(job.sourceHash, project.sourceHash);
      assert.equal(job.mode, mode);
      await pane.locator('[data-rt=refresh]').click();
      await row.locator('[data-status=completed]').waitFor();
      const details = { command, jobId: id, status: task.status, sourceHash: job.sourceHash, phases,
        durationMs: job.ended - job.started, reused: !!job.reused };
      if (mode === 'preview') {
        assert.ok(job.previews?.length > 0);
        details.channels = job.previews.map(p => p.id);
      } else {
        const artifact = job.artifacts.find(a => a.id === 'applovin');
        const file = await fetch(base + '/api/jobs/' + id + '/download/applovin');
        assert.equal(file.status, 200);
        const bytes = Buffer.from(await file.arrayBuffer());
        assert.equal(P.sha(bytes), artifact.sha256);
        assert.equal(bytes.length, artifact.bytes);
        details.download = { channel: 'applovin', sha256: artifact.sha256, bytes: bytes.length };
        await row.locator('.rt-open-task').click();
        await page.mouse.move(1, 1);
        await page.locator('#inspector').screenshot({ path: path.join(output, 'runtime-build.png'), animations: 'disabled' });
        await page.locator('#tabs [data-show=terminal]').click();
        const log = await submit('log ' + id);
        assert.match(log.output, /导出完成/);
        details.logVerified = true;
      }
      report.commands.push(details);
    }
    const tasks = await request(route + 'runtime/tasks');
    assert.equal(tasks.items.filter(t => t.source === 'build' && t.status === 'completed').length, 2);
    assert.equal(P.snapshot(P.dirOf(project.id)), project.sourceHash);
    assert.deepEqual(report.errors, []);
    fs.writeFileSync(path.join(output, 'runtime-build.json'), JSON.stringify(report, null, 2) + '\n');
    finished = true;
    console.log('真实预览、单渠道导出及下载哈希一致');
  } finally {
    await browser?.close();
    if (server.listening) {
      const closed = once(server, 'close'); server.stop(); await closed;
    }
    if (finished) {
      assert.equal(path.dirname(home), tmp);
      assert.match(path.basename(home), /^build-[a-zA-Z0-9_-]{6}$/);
      assert.equal(fs.lstatSync(home).isSymbolicLink(), false);
      fs.rmSync(home, { recursive: true, maxRetries: 4 });
    } else {
      console.error('保留本次临时目录供排查', home);
    }
  }
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
