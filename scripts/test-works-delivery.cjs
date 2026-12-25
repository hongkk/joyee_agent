'use strict';
// Cross-panel checks with real Devkit output, SDK host events and MP4 playback.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { unzipSync } = require('fflate');
const { fixture } = require('./test-works-fixture.cjs');
const { tap } = require('./playtest.cjs');
const { sha, buildDir } = require('../server/project.cjs');
const { collectOutputs, getFile } = require('../server/pack.cjs');
const { deliveryChannels, itemId, versions } = require('../server/delivery-channels.cjs');

async function run({ page, project, home, dir, api, op, state, untilJob, ready, navigate, refresh, screenshot, waitFor }) {
  const q = s => page.locator(s);
  const wait = ms => page.waitForTimeout(ms);
  const checks = [];
  const pass = title => { checks.push(title); console.log('PASS', title); };
  const download = async selector => {
    const [file] = await Promise.all([page.waitForEvent('download'), q(selector).click()]);
    assert.equal(await file.failure(), null);
    return fs.readFileSync(await file.path());
  };
  const settings = { ...project.settings, channels: ['applovin', 'mintegral', 'inmobi'],
    compress: true, obfuscate: false, redirectSelection: { clicks: [1] } };
  let job = (await state()).jobs.find(j => j.projectId === project.id && j.status === 'success' &&
    j.mode === 'export' && j.artifacts?.some(a => a.id === 'inmobi-1CLICK'));
  if (!job) job = await untilJob((await api(op('build'), { mode: 'export', settings })).id);
  assert.deepEqual(job.artifacts.map(a => a.id).sort(), settings.channels.flatMap(c => [c, c + '-1CLICK']).sort());
  await refresh();
  await navigate('dist', { collection: true });
  await q('.wk-art-card').first().waitFor();
  await q('[data-type]').selectOption('delivery');
  assert.equal(await q('.wk-art-card').count(), 6);
  await screenshot('channels');
  pass('三个渠道各两个版本的真实产物进入集合，按渠道包筛选');

  const variant = job.artifacts.find(a => a.id === 'applovin-1CLICK');
  await q('[data-value="delivery-applovin-1CLICK"]').click();
  const app = await ready(job.id, variant.id);
  await wait(550);
  await tap(page, app, 20);
  assert.equal(sha(await download('.wk-art-version a[download]')), variant.sha256);
  await screenshot('one-click');
  pass('从产物卡片启动 1CLICK 版本，下载摘要与打包结果相符');

  await navigate('tracking', { jobId: job.id, channel: 'inmobi' });
  const inMobi = await ready(job.id, 'inmobi');
  await q('[data-event="Ad_Viewable"]').waitFor();
  await wait(500);
  await tap(page, inMobi, 20);
  await q('[data-event="First_Engagement"]').waitFor();
  const events = (await q('.wk-event code').allTextContents()).reverse();
  assert.deepEqual(events.slice(0, 3), ['Ad_Load_Start', 'Ad_Viewable', 'First_Engagement']);
  await screenshot('tracking-inmobi');
  pass('InMobi 的真实 SDK 在首屏和点击后产生三个事件');

  await navigate('history', { jobId: job.id });
  const row = '.wk-job[data-id="' + job.id + '"]';
  const files = unzipSync(await download(row + ' a[href$="all.zip"]'));
  const contents = JSON.parse(Buffer.from(files['checks.json']).toString('utf8'));
  assert.equal(contents.id, job.id);
  for (const item of job.artifacts) assert.equal(sha(files[item.filename]), item.sha256);
  assert.equal(Object.keys(files).length, 7);
  await q(row + ' [data-channel="mintegral-1CLICK"] [data-wk=dist]').click();
  await ready(job.id, 'mintegral-1CLICK');
  pass('历史导出 ZIP 含六份原始产物与 checks.json，明细跳转对应版本');

  const plan = { width: 390, height: 844, dpr: 1, steps: [
    { action: 'wait', ms: 350 }, { action: 'tap', x: 0.43, y: 0.56, ms: 50 },
    { action: 'wait', ms: 600 }, { action: 'assert', event: 'CHALLENGE_STARTED', ms: 3000 },
    { action: 'snapshot' },
  ] };
  await navigate('preview', { playtest: true, jobId: job.id, channel: 'applovin', plan });
  await ready(job.id);
  await q('.pc-playtest button').first().waitFor();
  const { active } = await api(op('playtest/run'), {
    record: true, jobId: job.id, channel: 'applovin', plan,
  });
  let recording;
  for (let n = 0; n < 200 && !recording; n++) {
    await wait(500);
    const data = await api(op('playtest/list'));
    recording = data.runs.find(r => r.id === active.id);
    if (data.active?.status === 'failed') throw new Error(data.active.detail);
  }
  assert(recording?.ok && recording.url, recording?.error || '缺少录制文件');
  pass('试玩录像面板加载，服务端实机试跑、事件断言和 MP4 录制成功');

  await navigate('dist', { recordingId: recording.id, sha256: recording.sha256 });
  const video = q('video.wk-art-media');
  await video.waitFor();
  await video.evaluate(node => node.play());
  await waitFor(() => document.querySelector('video')?.currentTime > 0);
  const size = await video.evaluate(node => [node.videoWidth, node.videoHeight]);
  assert.deepEqual(size, [390, 844]);
  assert.equal(sha(await download('.wk-art-version a[download]')), recording.sha256);
  await screenshot('recording');
  await q('[data-wk=back]').first().click();
  await q('[data-type]').selectOption('video');
  await waitFor(() => document.querySelector('.wk-art-thumbnailImage')?.naturalWidth > 0);
  assert.equal(await q('.wk-art-card').count(), 1);
  await screenshot('recording-card');
  pass('录屏详情按编号与摘要定位，MP4 回放、原件下载和封面可用');

  // Controlled fault test of the collection + history UI boundary only.
  // Recheck the real outputs while one file in this isolated test project
  // is damaged. Do not overwrite server state or claim a Devkit outage.
  const damaged = job.artifacts.find(a => a.id === 'mintegral-1CLICK');
  const file = path.join(buildDir(job.id), 'files', damaged.filename);
  assert(file.startsWith(home + path.sep));
  const original = fs.readFileSync(file);
  let partial;
  try {
    fs.writeFileSync(file, '损坏的临时测试副本');
    partial = await collectOutputs(
      deliveryChannels.filter(channel => settings.channels.includes(channel.id)),
      versions(job.settings.redirectSelection),
      channel => version => getFile(job, itemId(channel.id, version)).meta,
      () => {}, () => {},
    );
  } finally { fs.writeFileSync(file, original); }
  assert(partial.partial && partial.artifacts.length === 5);
  assert.deepEqual(partial.failures.map(f => f.id), [damaged.id]);
  await page.evaluate(([id, result]) => {
    Object.assign(context.jobs.find(j => j.id === id), result);
  }, [job.id, partial]);
  await navigate('history', { jobId: job.id });
  await q('[data-status]').selectOption('partial');
  await q(row + ' .wk-partial summary').click();
  assert.match(await q(row + ' .wk-partial').innerText(), /mintegral-1CLICK/);
  await q(row + ' [data-wk=retry]').click();
  const target = await page.evaluate(() => ({ view: context.view, detail: context.detail }));
  assert.equal(target.view, 'export');
  assert(target.detail.configure);
  assert.deepEqual(target.detail.settings.channels, ['mintegral']);
  assert.equal(sha(fs.readFileSync(file)), damaged.sha256);
  pass('故障注入测试中仅一项验包失败，构建记录筛选和重试仅指向失败渠道');
  fs.writeFileSync(path.join(dir, 'delivery-report.json'), JSON.stringify({
    project: project.id, job: job.id, checks, events,
    injectedFailure: { id: damaged.id, retryChannels: target.detail.settings.channels },
    recording: { id: recording.id, size,
      bytes: recording.bytes, sha256: recording.sha256, steps: recording.steps },
    files: job.artifacts.map(({ id, bytes, sha256 }) => ({ id, bytes, sha256 })),
  }, null, 2) + '\n');
}
fixture(run).catch(error => { console.error(error); process.exitCode = 1; });
