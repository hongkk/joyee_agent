'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { fixture } = require('./test-works-fixture.cjs');
const { sha, snapshot } = require('../server/project.cjs');

async function run({ page, project, projectDir, dir, home, api, op, base, navigate, screenshot, waitFor }) {
  const q = selector => page.locator(selector);
  const click = id => q('[data-wk=' + id + ']:visible').first().click();
  const checks = [];
  const pass = title => { checks.push(title); console.log('PASS', title); };
  const dist = path.join(projectDir, 'dist');
  assert(dist.startsWith(home + path.sep));
  assert(!fs.existsSync(dist), '此测试需要全新隔离工作区');
  const sourceHash = snapshot(projectDir);
  await page.setViewportSize({ width: 960, height: 1202 });
  await navigate('dist', { collection: true });
  await q('.wk-art-empty p').waitFor();
  const geometry = await q('.wk-art-collectionHeading,.wk-art-search,.wk-art-filterSelect,.wk-art-createAction button,.wk-art-empty')
    .evaluateAll(nodes => nodes.map(n => [n.className, n.offsetLeft, n.offsetTop, n.offsetWidth, n.offsetHeight]));
  await screenshot('empty');
  assert.deepEqual(geometry.map(e => e.slice(1)), [
    [0,0,960,50], [16,50,928,34], [16,92,108,34], [132,92,220,34], [360,92,148,34],
    [16,138,130,32], [16,190,928,240],
  ]);
  pass('原站 960 × 1202 产物空面板几何');
  await navigate('preview');
  await page.setViewportSize({ width: 630, height: 1202 });
  await q('.wk-placeholder').waitFor();
  await screenshot('empty-preview');
  assert.equal(await q('.wk-placeholder h3').innerText(), '预览你的作品');
  pass('参数页右侧空预览状态');

  fs.mkdirSync(path.join(dist, 'media'), { recursive: true });
  const write = (name, value) => fs.writeFileSync(path.join(dist, name), value);
  write('hello.txt', '作品初版\n<p>作为文本显示</p>');
  write('media/静态图片.png', Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aMj0AAAAASUVORK5CYII=', 'base64'));
  write('media/test.bin', Buffer.from([0,1,3,2]));
  write('.ignored.txt', 'hidden');
  write('linked.txt', 'isolated test link');
  fs.linkSync(path.join(dist, 'linked.txt'), path.join(dist, 'media', 'linked-copy.txt'));
  write('interactive.html', '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
    '<button id="counter">0</button><script>const n=document.querySelector("button");' +
    'n.textContent=localStorage.getItem("test-counter")||"0";n.onclick=()=>{n.textContent=+n.textContent+1;' +
    'localStorage.setItem("test-counter",n.textContent)}</script></body></html>');
  const first = await api(op('works/inventory'), {});
  assert.equal(first.skipped, 3);
  assert.equal(first.items.length, 4);
  assert.equal(snapshot(projectDir), sourceHash);
  const txt = first.items.find(i => i.name === 'hello.txt');
  const firstVersion = txt.versions[0];
  const unique = await api(op('works/inventory'), {});
  assert.deepEqual(unique.items, first.items);
  assert(first.items.every(item => item.versions.length === 1));
  pass('dist 安全发现、忽略隐藏资源与硬链接、快照去重和项目摘要不变');
  await page.setViewportSize({ width: 760, height: 870 });
  await navigate('dist', { collection: true });
  await q('.wk-art-card').first().waitFor();
  assert.equal(await q('.wk-art-card').count(), 4);
  await q('[data-directory]').selectOption('dist/media');
  assert.equal(await q('.wk-art-card').count(), 2);
  await q('[data-type]').selectOption('image');
  await q('[type=search]').fill('media 图片');
  assert.equal(await q('.wk-art-card').count(), 1);
  await q('.wk-art-card').click();
  await waitFor(() => document.querySelector('.wk-art-preview img')?.naturalWidth === 1);
  await click('back');
  await click('clear-filters');
  await q('[data-sort]').selectOption('sizeDesc');
  await screenshot('artifacts');
  pass('图片真实渲染、目录类型与多词组合筛选');

  await q('[title="dist/hello.txt"]').click();
  await q('.wk-art-text').getByText('作品初版', { exact: false }).waitFor();
  assert.equal(await q('.wk-art-text p').count(), 0);
  write('hello.txt', '作品第二版');
  await click('refresh');
  await waitFor(() => document.querySelector('[data-version]')?.options.length === 2);
  assert.equal(await q('[data-version]').inputValue(), firstVersion.id);
  await click('latest');
  await q('.wk-art-text').getByText('作品第二版').waitFor();
  await q('[data-version]').selectOption(firstVersion.id);
  await q('.wk-art-text').getByText('作品初版', { exact: false }).waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), q('.wk-art-version a[download]').click()]);
  assert.equal(sha(fs.readFileSync(await download.path())), firstVersion.sha256);
  await screenshot('historical-file');
  pass('旧版本保持、查看最新、回看与校验下载原始字节');

  await navigate('dist', { path: 'dist/interactive.html' });
  const iframe = q('iframe[data-ready=true]');
  await iframe.waitFor();
  const counter = page.frameLocator('iframe[data-ready=true]').locator('#counter');
  await counter.click();
  await waitFor(() => Object.keys(localStorage).some(k => k.endsWith(':test-counter') && localStorage[k] === '1'));
  await click('reload');
  await q('iframe[data-ready=false]').waitFor({ state: 'detached' });
  assert.equal(await counter.innerText(), '1');
  await screenshot('html-preview');
  pass('单文件 HTML 隔离试玩及刷新后保留构建内存档');

  // A single triangle, a short silent PCM track and a locally encoded colour
  // swatch exercise the real model/media components without any network input.
  write('media/sample.obj', 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
  const audio = Buffer.alloc(44 + 1600);
  audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(8000, 24); audio.writeUInt32LE(16000, 28); audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34); audio.write('data', 36); audio.writeUInt32LE(1600, 40);
  write('media/sample.wav', audio);
  const ffmpeg = process.env.FFMPEG_PATH && path.isAbsolute(process.env.FFMPEG_PATH) ? process.env.FFMPEG_PATH : 'ffmpeg';
  const video = require('node:child_process').execFileSync(ffmpeg, [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x6a7bf3:s=160x90:r=8:d=1',
    '-an', '-c:v', 'libvpx-vp9', '-threads', '1', '-f', 'webm', 'pipe:1',
  ], { windowsHide: true, timeout: 15000 });
  assert(video.length > 250, '没有编码出可用的测试视频');
  write('media/sample.webm', video);
  const discovered = await api(op('works/inventory'), {});
  const clip = discovered.items.find(i => i.name === 'sample.webm').versions[0];
  const part = range => fetch(base + op('works/artifact?id=' + clip.id), { headers: { Range: range } });
  for (const [header, bytes] of [
    ['bytes=0-49', video.subarray(0, 50)],
    ['bytes=200-', video.subarray(200)],
    ['bytes=-20', video.subarray(-20)],
  ]) {
    const response = await part(header);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('accept-ranges'), 'bytes');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
  assert.equal((await part('bytes=300-200')).status, 416);
  assert.equal((await part('bytes=invalid')).status, 416);
  assert.equal((await part('bytes=-')).status, 416);
  pass('媒体分段读取、尾部定位与越界请求拒绝');
  for (const [ext, element] of [['wav', 'audio'], ['webm', 'video']]) {
    await navigate('dist', { path: 'dist/media/sample.' + ext });
    await q('.wk-art-preview ' + element).waitFor();
    await waitFor(name => document.querySelector(name)?.readyState >= 1, element);
    assert(await q(element).evaluate(async media => {
      media.muted = true;
      await media.play();
      media.pause();
      return media.paused && !media.error;
    }));
  }
  pass('WAV 与 WebM 实际解码、播放暂停');
  await navigate('dist', { path: 'dist/media/sample.obj' });
  await q('.wk-art-preview .pp-canvas canvas').waitFor();
  await screenshot('model');
  pass('dist 模型内嵌 Three.js 渲染');

  const other = (await api('/api/projects', { name: '另一个工程', kind: 'jelly', build: false })).project;
  const review = await fetch(base + '/api/projects/' + other.id + '/works/artifact?id=' + firstVersion.id);
  assert.equal(review.status, 404);
  const own = await fetch(base + op('works/artifact?id=' + firstVersion.id));
  assert(own.ok && own.headers.get('content-type').startsWith('text/plain'));
  const blob = path.join(home, '.works', project.id, firstVersion.sha256);
  assert(blob.startsWith(home + path.sep));
  const bytes = fs.readFileSync(blob);
  try {
    await navigate('dist', { path: txt.path, sha256: firstVersion.sha256 });
    await q('.wk-art-text').getByText('作品初版', { exact: false }).waitFor();
    fs.writeFileSync(blob, '内容已变更');
    assert.equal((await fetch(base + op('works/artifact?id=' + firstVersion.id))).status, 409);
    let downloads = 0;
    const count = () => downloads++;
    page.on('download', count);
    await q('.wk-art-version a[download]').click();
    await q('output').filter({ hasText: '产物校验失败' }).waitFor({ state: 'attached' });
    page.off('download', count);
    assert.equal(downloads, 0, '摘要不符必须给出错误，不能将错误体保存为原文件');
    pass('摘要校验失败时提示下载错误，不向用户写入损坏的文件');
  } finally { fs.writeFileSync(blob, bytes); }
  assert.equal(snapshot(projectDir), sourceHash);
  pass('版本归属、跨工程隔离及文件变更校验');
  fs.writeFileSync(path.join(dir, 'artifacts-report.json'), JSON.stringify({
    projectId: project.id, checks, geometry, inventory: first,
  }, null, 2) + '\n');
}

fixture(run).catch(error => { console.error(error); process.exitCode = 1; });
