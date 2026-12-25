'use strict';
// Browser tests of the works panel with the real local service, SDK and Cocos.
// All project writes happen in a fresh .local/works/test-* by default.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { fixture } = require('./test-works-fixture.cjs');
const { play, button } = require('./playtest.cjs');
const { sha } = require('../server/project.cjs');

async function run({ browser, page, project, projectDir, dir, api, op, state, untilJob, ready, navigate,
  refresh, screenshot, base, waitFor }) {
  const q = selector => page.locator(selector);
  const wait = ms => page.waitForTimeout(ms);
  const hit = (id, target = page) => target.locator('[data-wk="' + id + '"]:visible').first().click();
  const checks = [];
  const pass = title => { checks.push(title); console.log('PASS', title); };
  const save = (name, value) => fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(value, null, 2) + '\n');
  const download = async run => {
    const [file] = await Promise.all([page.waitForEvent('download'), run()]);
    assert.equal(await file.failure(), null);
    return fs.readFileSync(await file.path());
  };

  let preview = (await state()).jobs.find(job => job.id === project.previewId);
  if (!preview) {
    await navigate('dist');
    await q('.wk-art-empty p').waitFor();
    assert.equal(await q('.wk-art-empty p').innerText(), '还没有产物');
    await hit('generate');
    await waitFor(() => context.jobs.some(j => j.mode === 'preview'));
    const id = await page.evaluate(() => context.jobs[0].id);
    await screenshot('generating');
    preview = await untilJob(id);
    await refresh();
    await ready(preview.id);
    pass('从空工程生成真实 Cocos 预览');
  }
  assert(preview?.status === 'success' && preview?.projectId === project.id);
  await navigate('preview');
  const frame = await ready(preview.id);
  await wait(600);
  assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(await frame.getAttribute('referrerpolicy'), 'no-referrer');
  await screenshot('preview');
  pass('通过 SDK 初始化切入真实独立试玩');

  const unit = await page.evaluate(async () => {
    const { frameLayout, rotate, selectDevice, initialDevice, dimension } = await import('/portal/works/viewport.js');
    const { diagnostics, applyStorage, frameName } = await import('/portal/works/events.js');
    const { filterAndSort } = await import('/portal/works/catalog.js');
    const current = initialDevice();
    const layout = frameLayout(current, 490, 1000);
    const portrait = frameLayout(current, 245, 500);
    const landscape = frameLayout(rotate(current), 1000, 490);
    const size = selectDevice('1920x1080', current);
    const desktop = frameLayout(size, 960, 540);
    const diag = (seq, id, events = [{ type: 'fps', fps: 59 }]) =>
      ({ __playcraft: 'diagnostics', v: 1, pageId: id, seq, events });
    const first = diagnostics(null, diag(1, 'a'));
    let latest = first;
    for (let i = 2; i <= 105; i++) latest = diagnostics(latest, diag(i, 'a'));
    const storage = { type: 'playcraft:preview-storage', area: 'local', op: 'set', key: 'slot', value: 'test-1' };
    const isolated = applyStorage('a', storage) && frameName('a').includes('test-1') &&
      !frameName('b').includes('test-1') && !applyStorage('a', { ...storage, value: 'z'.repeat(1_000_000) }) &&
      applyStorage('a', { ...storage, op: 'clear' }) && !frameName('a').includes('test-1');
    const files = [10, 2, 3].map(n => ({
      id: String(n), name: 'clip' + n, path: 'dist/media/clip' + n, directory: 'dist/media',
      versions: [{ size: n === 3 ? undefined : n }], kind: 'image', updatedAt: n,
    }));
    const matches = (sort, query = '') => filterAndSort(files,
      { query, sort, kind: 'all', directory: 'all' }).map(i => i.id).join(',');
    return {
      layout: [layout.width, layout.height, layout.outerHeight, layout.status],
      min: [portrait.width, portrait.height, portrait.scale],
      landscape: [landscape.width, landscape.height, landscape.outerHeight],
      desktop: [desktop.width, desktop.height, desktop.phone],
      turn: JSON.stringify(rotate(rotate(size))) === JSON.stringify(size),
      badDimensions: ['0', '99', '4097', '20.0', '1e3', '', ' 200'].every(n => !dimension(n)),
      goodDimensions: [100, 400, 4096].every(n => dimension(String(n)) === n),
      isolated, stale: !diagnostics(first, diag(1, 'a')), cap: latest.events.length,
      next: diagnostics(first, diag(0, 'b')).events.length,
      rejected: !diagnostics(first, diag(3, 'a', Array(21).fill({ type: 'fps' }))) &&
        !diagnostics(first, diag(3, 'a', [{ type: 'unknown' }])),
      ordered: ['nameAsc','nameDesc','sizeAsc','sizeDesc','updatedAsc','updatedDesc'].map(sort => matches(sort)),
      tokens: matches('nameAsc', 'media Clip1'),
    };
  });
  assert.deepEqual(unit, {
    layout: [454, 889, 1000, 75], min: [375, 734, 0.5], landscape: [964, 404, 490],
    desktop: [960, 540, false], turn: true, badDimensions: true, goodDimensions: true, isolated: true,
    stale: true, cap: 100, next: 1, rejected: true,
    ordered: ['2,3,10','10,3,2','2,10,3','10,2,3','2,3,10','10,3,2'], tokens: '10',
  });
  save('rules', unit);
  pass('原站视口、诊断去重、隔离存储、数字排序和多词筛选规则');

  const size = q('[data-size]');
  for (const value of ['375x667','390x844','430x932','768x1024','1280x720','1366x768','1920x1080']) {
    await size.selectOption(value);
    const display = await q('[data-preview-shell]').getAttribute('data-preview-shell');
    assert.equal(display, ['375x667','390x844','430x932'].includes(value) ? 'phone' : 'none');
    await hit('rotate');
    assert.equal(await size.inputValue(), value);
    await hit('rotate');
  }
  await size.selectOption('custom');
  await q('[name=width]').fill('99');
  await q('[name=height]').fill('4100');
  await q('.wk-custom button').click();
  await q('.wk-custom [role=alert]').waitFor();
  await q('[name=width]').fill('550');
  await q('[name=height]').fill('800');
  await q('.wk-custom button').click();
  await hit('rotate');
  assert.equal(await q('[name=width]').inputValue(), '800');
  assert.equal(await q('[name=height]').inputValue(), '550');
  await screenshot('custom');
  await hit('expand');
  await q('[role=dialog]').waitFor();
  await screenshot('expanded');
  await page.keyboard.press('Escape');
  await q('[role=dialog]').waitFor({ state: 'detached' });
  await size.selectOption('device');
  await hit('rotate');
  assert.equal(await q('[data-preview-shell]').getAttribute('data-orientation'), 'portrait');
  pass('七档参考尺寸、旋转、自定义校验、放大与收起');

  await q('.wk-diagnostics summary').click();
  await q('.wk-report li').first().waitFor();
  const diagnostics = JSON.parse(await download(() => hit('download-report')));
  assert(diagnostics.events.some(e => e.type === 'navigation'));
  assert(!diagnostics.events.some(e => e.type === 'error'));
  await browser.contexts()[0].grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  await hit('copy-report');
  const payload = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  assert.equal(payload.pageId, diagnostics.pageId);
  await hit('clear-report');
  assert.match(await q('.wk-report').innerText(), /还没有运行时诊断事件/);
  const html = await download(() => q('.wk-context a[download]').click());
  const original = [...preview.previews, ...preview.artifacts].find(i => i.id === 'applovin');
  assert.equal(sha(html), original.sha256);
  assert(!html.includes('playcraft:preview-storage'));
  await hit('copy');
  const href = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(href, base + await frame.getAttribute('src'));
  const response = await fetch(href);
  assert(response.ok && response.headers.get('content-security-policy').includes('sandbox allow-scripts'));
  assert((await response.text()).includes('playcraft:preview-storage'));
  const [tab] = await Promise.all([page.context().waitForEvent('page'), hit('open')]);
  await tab.waitForURL(href);
  await tab.close();
  await q('.wk-diagnostics summary').click();
  save('diagnostics', diagnostics);
  pass('真实运行时诊断、下载、复制、清空和本机分享，下载字节未注入诊断');

  const language = q('[aria-label="预览语言"]');
  await language.selectOption('en');
  await page.waitForSelector('iframe[data-ready=true][src*="lng=en"]');
  assert.equal(await page.evaluate(() => localStorage.getItem('pc:language:' + context.id)), 'en');
  await hit('reload');
  await page.waitForSelector('iframe[data-ready=false]', { state: 'detached' });
  assert.equal(await language.inputValue(), 'en');
  await language.selectOption('');
  await page.waitForSelector('iframe[data-ready=true]:not([src*="lng="])');
  pass('语言参数、刷新重载与项目偏好');

  await navigate('tracking');
  const logs = [];
  const listen = msg => {
    if (/^track(?:Applovin|Mintegral)Event/.test(msg.text())) logs.push(msg.text());
  };
  page.on('console', listen);
  const reports = {};
  for (const host of ['applovin', 'mintegral']) {
    const isApp = host === 'applovin';
    if (!isApp) await q('.wk-tracker [data-host]').selectOption(host);
    const game = await ready(preview.id, host);
    const events = () => q('.wk-event code').allTextContents().then(a => a.reverse());
    const start = isApp ? ['LOADING', 'LOADED', 'DISPLAYED'] : ['action1'];
    await q('[data-event="' + start.at(-1) + '"]').waitFor();
    assert.deepEqual(await events(), start);
    await q('.wk-checks summary').click();
    assert.match(await q('.wk-checks summary').innerText(), /6\/6/);
    await q('.wk-checks summary').click();
    await wait(460);
    await screenshot('tracking-' + host);
    const end = isApp ? 'ENDCARD_SHOWN' : ' 5';
    await play(page, { frame: game, finished: () => logs.some(e => e.endsWith(end)) });
    await wait(500);
    await button(page, game);
    await q(isApp ? '[data-event=CTA_CLICKED]' : '[data-event=action4]').waitFor();
    const expected = isApp ? [
      ...start, 'CHALLENGE_STARTED', 'CHALLENGE_PASS_25', 'CHALLENGE_PASS_50', 'CHALLENGE_PASS_75',
      'CHALLENGE_SOLVED', 'ENDCARD_SHOWN', 'CTA_CLICKED',
    ] : ['action1','action2','action3','action5','action4'];
    assert.deepEqual(await events(), expected);
    await screenshot('cta-' + host);
    await button(page, game, true);
    if (isApp) await q('[data-event=CHALLENGE_RETRY]').waitFor();
    const report = JSON.parse(await download(() => hit('save-events')));
    assert.equal(report.host, host);
    assert.equal(report.job, preview.id);
    assert.equal(report.channelIngestion, 'unverified');
    assert(report.currentSourceScan?.success && report.injection.tracking && report.injection.sdk);
    assert(report.hostEvents.some(e => e.name === 'install'));
    reports[host] = report;
    await hit('clear-events');
    assert.deepEqual(await events(), []);
    pass(host + ' 屏幕识别、真实点击到成功、安装拦截、重试、事件报告');
  }
  page.off('console', listen);
  save('events', reports);

  await navigate('history', { jobId: preview.id });
  const job = q('[data-id="' + preview.id + '"]');
  await job.waitFor();
  await q('[data-status]').selectOption('failed');
  assert.equal(await job.count(), 0);
  await q('[data-status]').selectOption('success');
  await q('[aria-label=搜索构建记录]').fill(preview.id);
  assert.equal(await q('.wk-job').count(), 1);
  await screenshot('history');
  await hit('log', job);
  await q('.wk-log pre').filter({ hasText: /编译完成|导出完成/ }).waitFor();
  const log = await download(() => q('.wk-log a[download]').click());
  assert(log.toString().includes('Cocos'));
  await q('dialog>button').click();
  const record = JSON.parse(await download(() => job.locator('a[href$="/report"]').click()));
  assert.equal(record.id, preview.id);
  const raw = await download(() => job.locator('[data-channel=applovin] a[download]').click());
  assert.equal(sha(raw), original.sha256);
  pass('任务筛选、日志与报告下载、成品 SHA-256 校验');

  await navigate('dist');
  await ready(preview.id);
  await screenshot('dist-preview');
  await hit('back');
  await q('[data-wk=select]').first().waitFor();
  await q('[data-type]').selectOption('image');
  assert.match(await q('.wk-art-empty p').innerText(), /没有符合/);
  await hit('clear-filters');
  await q('[data-wk=select][data-value=preview]').click();
  await ready(preview.id);
  await page.evaluate(() => { context.maximized = true; context.emit('layout'); });
  await screenshot('dist-wide');
  assert(await q('nav').isVisible());
  await page.evaluate(() => { context.maximized = false; context.emit('layout'); });
  assert(!await q('nav').isVisible());
  await q('.wk-source summary').click();
  assert((await q('.wk-source').innerText()).includes(preview.id));
  pass('产物主入口、列表、筛选、来源与最大化联动');

  for (const width of [1080, 790, 570, 340]) {
    await page.setViewportSize({ width, height: 750 });
    await navigate('tracking');
    await ready(preview.id);
    await wait(220);
    const bodyRect = await q('.wk-layout').boundingBox();
    for (const sel of ['.wk-player', '.wk-drawer', '.wk-stage', 'iframe[data-ready=true]']) {
      const bounds = await q(sel).boundingBox();
      assert(bounds && bounds.width > 50 && bounds.height > 50);
      assert(bounds.x + bounds.width <= bodyRect.width + 1, sel + ' 水平溢出');
      assert(bounds.y + bounds.height <= bodyRect.height + 1, sel + ' 垂直溢出');
    }
    await screenshot('width-' + width);
  }
  pass('1080、790、570、340 像素面板下的可用区域与溢出检查');
  save('browser-report', { projectId: project.id, previewId: preview.id, checks });
}

if (require.main === module) fixture(run).catch(error => { console.error(error); process.exitCode = 1; });
