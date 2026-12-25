'use strict';
// Mount the production works/preview + playtest modules in a test-only page.
// All project APIs, frames, game bytes, actions and downloads use the real server.
const path = require('node:path');
const fs = require('node:fs');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { fixture } = require('./qa-playtest-fixture.cjs');
const { project, job, home } = fixture();
const { createStudio } = require('../server/index.cjs');
const { openBrowser } = require('./browser.cjs');
const { sha } = require('../server/project.cjs');
const html = [
  '<!doctype html><html lang="zh" class="dark"><meta charset="utf-8"><title>PlayCraft · 试玩录像 QA</title>',
  '<link rel="stylesheet" href="/portal/works.css"><link rel="stylesheet" href="/portal/playtest.css">',
  '<script src="/vendor/lucide.js"></script><style>',
  'body{height:100vh;background:#0f172a;margin:0;font:14px "Microsoft Yahei",sans-serif;color:#cbd5e1}',
  'main{height:100%;min-height:0}button,input,textarea,select{font:inherit;color:inherit}',
  'button{color:inherit;cursor:pointer;padding:0;border:none;background:none} *{box-sizing:border-box}',
  '</style><body><main class="pc-works"></main></body></html>',
].join('');
async function mount() {
  const { mount } = await import('/portal/works.js');
  async function request(path, body) {
    const r = await fetch(path, body !== undefined
      ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }
      : undefined);
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    return data;
  }
  const data = await request('/api/state');
  const project = data.projects[0];
  window.test = mount(document.querySelector('main'), {
    data, project, jobs: data.jobs, view: 'preview', detail: { playtest: true },
    api: op => '/api/projects/' + project.id + '/' + op, request,
    esc: s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    icon(name, size) {
      const key = name.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join('');
      const svg = lucide.createElement(lucide.icons[key] || lucide.icons.Circle);
      svg.setAttribute('width',size);
      svg.setAttribute('height',size);
      return svg.outerHTML;
    },
    on: () => () => {}, emit: (event, data) => { if (event === 'compose') window.compose = data; },
    toast: message => { throw new Error(message); }, confirm: async () => true,
    open: (view, detail) => { window.selected = {view,detail}; },
  });
}
async function verify() {
  const app = createStudio({ demo: false });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const base = 'http://127.0.0.1:' + app.address().port;
  const browser = await openBrowser();
  const page = await browser.newPage({ viewport: {width: 1080, height: 770} });
  const errors = [];
  const shot = name => page.screenshot({ path:path.join(home, name + '.png') });
  const q = name => page.locator('[data-pt="' + name + '"]');
  const click = name => q(name).click();
  const api = base + '/api/projects/' + project.id + '/playtest/';
  const panel = page.locator('.pc-playtest');
  const report = [];
  console.log('Independent browser test:', home);
  try {
    page.setDefaultTimeout(12000);
    page.on('pageerror', e => { errors.push(e.message); console.log(e.message); });
    await page.route(base + '/qa-preview', route => route.fulfill({contentType:'text/html;charset=utf-8',body:html}));
    await page.goto(base + '/qa-preview');
    await page.evaluate(mount);
    await q('capture').waitFor();
    await shot('start');
    await click('assistant');
    assert.match(await page.evaluate(() => window.compose.text), /试玩/);
    await click('capture');
    await panel.getByText('正在采集操作').waitFor();
    const frame = page.locator('iframe').first();
    const box = await frame.boundingBox();
    await page.mouse.click(box.x + 0.428 * box.width, box.y + 0.56 * box.height);
    await page.waitForTimeout(510);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('KeyQ');
    await page.mouse.move(box.x + .24 * box.width, box.y + .83 * box.height);
    await page.mouse.down();
    await page.mouse.move(box.x + .68 * box.width, box.y + .86 * box.height, {steps:5});
    await page.mouse.up();
    await page.waitForTimeout(160);
    await shot('capture');
    await click('stop-capture');
    await click('save');
    await panel.getByText(/已保存 ·/).waitFor();
    const plan = (await (await fetch(api + 'plan')).json()).plan;
    assert.ok(plan.steps.some(step => step.action === 'tap'));
    assert.ok(plan.steps.some(step => step.action === 'drag'));
    assert.ok(plan.steps.some(step => step.action === 'press' && step.key === 'ArrowRight'));
    assert.ok(!plan.steps.some(step => step.key === 'KeyQ'));
    report.push({ check:'trusted capture and save', plan });
    const [planDownload] = await Promise.all([page.waitForEvent('download'), click('download')]);
    const saved = path.join(home, 'plan.json');
    await planDownload.saveAs(saved);
    assert.deepEqual(JSON.parse(fs.readFileSync(saved,'utf8')),plan);
    await click('clear');
    const [fileChooser] = await Promise.all([page.waitForEvent('filechooser'), click('import')]);
    await fileChooser.setFiles(saved);
    await panel.getByText(/已导入/).waitFor();
    await click('add');
    await click('up');
    await click('down');
    await click('duplicate');
    await click('remove');
    await click('restore');
    await panel.getByText(/已恢复/).waitFor();
    report.push({ check:'plan JSON download, import, add, reorder, duplicate, delete, restore' });
    await click('mode');
    const edit = page.getByRole('textbox', {name: '试玩计划 JSON'});
    await edit.fill('{');
    await click('check');
    await panel.getByText(/JSON 格式错误/).waitFor();
    const checkedPlan = { ...plan, steps: [...plan.steps,{action:'assert',event:'CHALLENGE_STARTED'},{action:'snapshot'}] };
    await edit.fill(JSON.stringify(checkedPlan));
    await click('mode');
    let interruptedStatus = false, interruptedList = false;
    await page.route(api+'state', route => {
      if (interruptedStatus) return route.continue();
      interruptedStatus = true;
      return route.abort();
    });
    await page.route(api+'list', route => {
      if (interruptedList) return route.continue();
      interruptedList = true;
      return route.abort();
    });
    await click('record');
    await panel.locator('.pt-progress').waitFor();
    await panel.getByText(/正在重连/).waitFor();
    await shot('running');
    await panel.locator('.pt-report').waitFor({timeout: 65000});
    assert.ok(interruptedStatus && interruptedList);
    report.push({check:'resume after interrupted state and history requests, no duplicate submission'});
    await shot('report');
    const video = panel.locator('video');
    await video.waitFor();
    await video.evaluate(async v => {v.muted = true; await v.play();});
    await page.waitForFunction(() => document.querySelector('video')?.currentTime > .05);
    const [download] = await Promise.all([page.waitForEvent('download'), panel.locator('a[download][href*="mp4"]').click()]);
    const file = path.join(home, 'download.mp4');
    await download.saveAs(file);
    const {runs} = await (await fetch(api + 'list')).json();
    assert.equal(runs.length, 1);
    const result = runs[0];
    assert.equal(result.jobId, job.id);
    assert.ok(result.ok);
    assert.equal(result.sha256,sha(fs.readFileSync(file)));
    const rangeResponse = await fetch(base + result.url, { headers: { Range:'bytes=0-31' } });
    assert.equal(rangeResponse.status, 206);
    assert.equal((await rangeResponse.arrayBuffer()).byteLength,32);
    await click('dist');
    assert.equal(await page.evaluate(() => window.selected.detail.recordingId), result.id);
    report.push({ check:'MP4, playback, download, byte ranges, open artifact', result });
    await click('reuse');
    await click('run');
    await click('cancel');
    await panel.locator('.pt-report').waitFor({timeout:25000});
    assert.match(await panel.innerText(), /已取消/);
    report.push({check:'cancel the new run from the progress panel'});
    await click('all');
    await shot('history');
    await click('plan-tab');
    await click('mode');
    await edit.fill(JSON.stringify({ ...plan, steps: [{action:'assert',event:'NEVER_OBSERVED',ms:150}] }));
    await click('mode');
    await click('run');
    await panel.locator('.pt-report .pt-error').first().waitFor({timeout:30000});
    await click('reuse');
    await panel.getByText(/已定位第 1 步/).waitFor();
    assert.equal(await panel.locator('[data-field=event]').inputValue(),'NEVER_OBSERVED');
    await click('mode');
    await edit.fill(JSON.stringify({...checkedPlan,width:844,height:390}));
    await click('export-video');
    const dimensions = panel.locator('.pt-video-preview');
    await dimensions.waitFor();
    assert.match(await dimensions.innerText(),/1558 × 720/);
    await panel.locator('[name=usePlan]').uncheck();
    assert.match(await dimensions.innerText(),/720 × 1280/);
    await panel.getByRole('button',{name:'取消',exact:true}).click();
    await edit.fill(JSON.stringify(checkedPlan));
    await click('mode');
    report.push({check:'failed event is localized and original step can be edited'});
    await click('export-video');
    const dialog = page.getByRole('dialog',{name:'导出视频'});
    await dialog.locator('[name=duration]').fill('5');
    await dialog.locator('[name=quality]').selectOption('360p');
    await shot('video-dialog');
    await page.evaluate(()=>document.documentElement.classList.remove('dark'));
    await shot('video-dialog-light');
    await page.evaluate(()=>document.documentElement.classList.add('dark'));
    await dialog.getByRole('button',{name:'开始录制'}).click();
    await panel.locator('.pt-report video').waitFor({timeout:75000});
    await shot('video-complete');
    const exported = (await (await fetch(api + 'list')).json()).runs[0];
    assert.equal(exported.recordingSpec.quality,'360p');
    assert.ok(exported.durationMs >= 4990 && exported.ok);
    assert.deepEqual(exported.steps,{passed:checkedPlan.steps.length,total:checkedPlan.steps.length});
    report.push({check:'export video dialog', exported});
    await click('plan-tab');
    for (const width of [790, 500, 340]) {
      await page.setViewportSize({width, height:750});
      await page.waitForTimeout(300);
      const bounds = await panel.evaluate(el => ({
        available: el.clientWidth, actual: el.scrollWidth, height: el.clientHeight,
        body: document.body.scrollWidth, inner: el.querySelector('.pt-scroll').scrollWidth,
        top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom,
      }));
      await shot('width-' + width);
      assert.ok(bounds.body <= width && bounds.actual <= bounds.available + 1 && bounds.inner <= bounds.available + 1, JSON.stringify(bounds));
      assert.ok(bounds.top >= 0 && bounds.bottom <= 751 && bounds.height > 0, JSON.stringify(bounds));
      report.push({ check:'responsive', width, bounds });
    }
    await page.evaluate(() => window.test.destroy());
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(home, 'browser.json'), JSON.stringify({report,errors},null,2));
    console.log('Passed', report);
  } catch (e) {
    await shot('failure').catch(()=>{});
    console.error('Panel:', (await panel.textContent({timeout:1000}).catch(()=>''))?.slice(0,400));
    throw e;
  } finally {
    await browser.close();
    app.stop();
  }
}
verify().catch(e => {console.error(e); process.exitCode=1;});
