'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { fixture } = require('./test-works-fixture.cjs');
const { tap } = require('./playtest.cjs');
const { verifyJelly } = require('./qa-jelly.cjs');
const { buildDir, snapshot, sha } = require('../server/project.cjs');
const { scan } = require('../server/engine.cjs');

async function run({ page, project, projectDir, home, dir, op, base, api, state, untilJob, ready,
  navigate, refresh, screenshot, waitFor }) {
  const q = selector => page.locator(selector);
  const hit = action => q('[data-wk=' + action + ']:visible').first().click();
  const checks = [];
  const pass = name => { checks.push(name); console.log('PASS', name); };
  const file = path.join(projectDir, 'assets', 'scripts', 'game', 'JellyBoard.ts');
  const source = fs.readFileSync(file, 'utf8');
  assert(file.startsWith(home + path.sep));
  assert.match(source, /GOAL = 28/);
  const initial = (await state()).jobs.find(j => j.id === project.previewId) ||
    await untilJob((await api(op('build'), { mode: 'preview' })).id);
  assert.equal(initial.sourceHash, snapshot(projectDir));
  await refresh();
  await navigate('dist');
  const first = await ready(initial.id);
  await first.evaluate(node => { node.dataset.marker = 'old'; });
  await page.waitForTimeout(450);
  await tap(page, first, 20);
  await page.waitForTimeout(650);
  await screenshot('before-change');
  try {
    const invalid = source.replace('sdk.playcraftChallengeStart()', 'void 0');
    fs.writeFileSync(file, invalid);
    const scanResult = scan(projectDir);
    assert(!scanResult.success, '无效测试用例未能触发真实埋点编译门槛');
    await refresh();
    assert.match(await q('.wk-notices').innerText(), /项目文件已修改/);
    await hit('build');
    await waitFor(() => context.jobs[0].status !== 'success');
    const failureId = await page.evaluate(() => context.jobs[0].id);
    const failed = await untilJob(failureId, 'failed');
    await refresh();
    await q('.wk-notice[role=alert]').waitFor();
    assert.equal(await first.getAttribute('data-marker'), 'old');
    assert.match(await q('.wk-notices').innerText(), /保留上次试玩/);
    await screenshot('failed-retained');
    pass('源码过期、真实构建失败与保留上次已操作的 iframe');

    const fixed = source.replace('GOAL = 28', 'GOAL = 35').replace('TURNS = 12', 'TURNS = 15');
    fs.writeFileSync(file, fixed);
    assert(scan(projectDir).success);
    await refresh();
    await hit('build');
    await waitFor(id => context.jobs[0].id !== id, failed.id);
    const newId = await page.evaluate(() => context.jobs[0].id);
    assert.equal(await first.getAttribute('data-marker'), 'old');
    await screenshot('updating-retained');
    const updated = await untilJob(newId);
    assert.equal(updated.sourceHash, snapshot(projectDir));
    assert.notEqual(updated.sourceHash, initial.sourceHash);
    const meta = updated.previews.find(v => v.id === 'applovin');
    const local = path.join(buildDir(updated.id), 'preview', meta.filename);
    assert(local.startsWith(home + path.sep));
    const bytes = fs.readFileSync(local);
    assert.equal(sha(bytes), meta.sha256);
    try {
      fs.writeFileSync(local, Buffer.from('损坏的新构建副本'));
      await refresh();
      await q('.wk-error').getByText(/已被更改/).first().waitFor();
      assert.equal(await first.getAttribute('data-marker'), 'old');
      assert.equal(await q('[data-version]').inputValue(), initial.id);
      const download = await q('.wk-art-version a[download]').getAttribute('href');
      assert.equal(new URL(download, base).searchParams.get('job'), initial.id);
      await screenshot('damaged-upgrade');
    } finally { fs.writeFileSync(local, bytes); }
    pass('新产物损坏时保留旧画面，下载、版本选择与来源保持一致');
    await hit('reload');
    const current = await ready(newId);
    await page.waitForTimeout(490);
    assert.equal(await first.count(), 0);
    assert.equal(await q('[data-version]').inputValue(), newId);
    await screenshot('new-preview');
    await hit('expand');
    const hud = await verifyJelly(page, { frame: current, goal: 35, turns: 15 });
    assert.equal(hud.remaining, 14);
    await hit('restore');
    await page.waitForTimeout(350);
    await screenshot('new-step');
    pass('修复为目标 35 和 15 步后，按新构建编号切版并真实点击');

    await q('[data-version]').selectOption(initial.id);
    await ready(initial.id);
    await q('.wk-art-version').getByText('历史版本', { exact: true }).waitFor();
    await screenshot('history-preview');
    await q('.wk-art-version [data-wk=latest]').click();
    const latest = await ready(newId);
    await latest.evaluate(node => { node.dataset.marker = 'latest'; });
    pass('历史版本、固定选择与查看最新');

    try {
      fs.writeFileSync(local, Buffer.from('损坏的临时测试副本'));
      const url = op('works/view?job=' + updated.id + '&channel=applovin');
      const bad = await fetch(base + url);
      assert.equal(bad.status, 409);
      assert.match(await bad.text(), /已被更改/);
      await hit('reload');
      await q('.wk-error').getByText(/已被更改/).first().waitFor();
      assert.equal(await latest.getAttribute('data-marker'), 'latest');
      await screenshot('damaged-retained');
    } finally { fs.writeFileSync(local, bytes); }
    await hit('reload');
    await q('iframe[data-marker=latest]').waitFor({ state: 'detached' });
    await ready(newId);
    pass('产物校验失败不覆盖当前画面，恢复字节后重试通过');

    await hit('build');
    await q('[data-wk=cancel]').waitFor();
    const cancelledId = await page.evaluate(() => context.jobs[0].id);
    await hit('cancel');
    await untilJob(cancelledId, 'cancelled');
    await refresh();
    assert.equal((await state()).projects.find(i => i.id === project.id).previewId, updated.id);
    assert.match(await q('.wk-notices').innerText(), /已取消/);
    assert.equal(await latest.count(), 1);
    await screenshot('cancelled');
    pass('取消运行中任务并保留最近成功版本');

    const other = (await api('/api/projects', { name: '隔离测试 ' + Date.now(), kind: 'jelly', build: false })).project;
    await page.evaluate(async id => { context.id = id; await context.refresh(); }, other.id);
    await navigate('preview');
    await q('.wk-placeholder h3').waitFor();
    assert.equal(await q('iframe').count(), 0);
    const badProject = await fetch(base + '/api/projects/' + other.id +
      '/works/view?job=' + updated.id + '&channel=applovin');
    assert.equal(badProject.status, 404);
    await page.evaluate(async id => { context.id = id; await context.refresh(); }, project.id);
    await navigate('preview');
    await ready(newId);
    pass('切项目不串画面与构建编号，切回恢复最新作品');

    const report = { projectId: project.id, checks, first: initial.id, failed: failed.id, failedReason: failed.error,
      latest: updated.id, sourceHash: updated.sourceHash, cancelled: cancelledId,
      goal: hud.goal, remaining: hud.remaining, readings: hud.readings };
    fs.writeFileSync(path.join(dir, 'versions-report.json'), JSON.stringify(report, null, 2) + '\n');
  } finally {
    if (process.argv.includes('--fixture')) fs.writeFileSync(file, source);
  }
}

fixture(run).catch(error => { console.error(error); process.exitCode = 1; });
