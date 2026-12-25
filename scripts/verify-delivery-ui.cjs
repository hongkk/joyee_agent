'use strict';
// Start the real local project API in a disposable home. The tiny host page
// supplies the documented portal mount contract until the main shell is open.
const path = require('node:path');
const fs = require('node:fs');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { unzipSync } = require('fflate');
const { openBrowser } = require('./browser.cjs');
const run = process.argv[2];
assert(/^run-[\w-]+$/.test(run), 'Pass a multi-channel run-XXXXXX from verify-delivery-build.cjs');
const base = path.resolve(__dirname, '../.local/delivery');
const prior = fs.realpathSync(path.join(base, run));
assert(prior.startsWith(fs.realpathSync(base) + path.sep));
const home = fs.mkdtempSync(path.join(base, 'ui-'));
process.env.PLAYCRAFT_HOME = home;
for (const name of ['studio.json', 'builds', 'projects', '.cache']) {
  fs.cpSync(path.join(prior, name), path.join(home, name), { recursive: true, filter: (file) => {
    assert(!fs.lstatSync(file).isSymbolicLink(), '测试缓存不允许符号链接');
    return true;
  } });
}
const p = require('../server/project.cjs');
const { createStudio } = require('../server/index.cjs');
const { engineKey, webDigest } = require('../server/engine.cjs');
const fixture = p.readJSON(p.stateFile);
const project = fixture.projects[0];
const job = fixture.jobs[0];
const hash = p.snapshot(p.dirOf(project.id));
const key = engineKey(hash, p.findCLI());
const entry = p.readJSON(path.join(p.cache, key + '.json'));
assert.equal(hash, job.sourceHash);
assert.equal(webDigest(path.join(p.cache, entry.dir)), entry.webHash);
const host = `<!doctype html><html lang="zh-CN" class="dark"><meta charset="utf-8">
  <link rel="stylesheet" href="/portal/shell.css">
  <style>main{background:radial-gradient(ellipse 78% 49% at 86% 2%,#2a344b,transparent),linear-gradient(#263244,#232e41);
  height:100vh!important;width:100vw;overflow:hidden}:root:not(.dark) main{background:white}</style>
  <link rel="stylesheet" href="/portal/delivery.css"><script src="/vendor/lucide.js"></script>
  <body><main></main><script type="module" src="/test-host.js"></script></body></html>`;
const hostScript = `
  import {mount} from '/portal/delivery.js';
  const root=document.querySelector('main'),events=[];
  const listeners=new Set();
  const request=async(url,body)=>{
    const response=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    const value=(response.headers.get('content-type')||'').includes('application/json')?await response.json():await response.text();
    if(!response.ok)throw Error(value.error || '网络请求失败');
    return value;
  };
  let instance=null;
  const ctx=window.ctx={
    request, events, data:await request('/api/state'), hidden:false,
    get project(){return this.data.projects[0]},
    get jobs(){return this.hidden?[]:this.data.jobs},
    esc(value){return String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')},
    icon(name,size){const obj=lucide.icons[name.split('-').map((s)=>s[0].toUpperCase()+s.slice(1)).join('')];
      if(!obj)throw Error(name); const e=lucide.createElement(obj);e.setAttribute('width',size);e.setAttribute('height',size);return e.outerHTML},
    api(op){return '/api/projects/'+this.project.id+'/'+op},
    async refresh(){this.data=await request('/api/state');listeners.forEach(fn=>fn(this.data))},
    async build(mode,settings){const j=await request(this.api('build'),{mode,settings});await this.refresh();return j},
    on(event,fn){listeners.add(fn);return ()=>listeners.delete(fn)},
    emit(key,value){events.push({key,value})},toast(message){events.push({message})},
    open(view,detail){events.push({view,detail});if(['export','batch-export'].includes(view))window.show(view,detail)},
  };
  window.show=(view,detail={},empty=false)=>{instance?.destroy();ctx.view=view;ctx.detail=detail;ctx.hidden=empty;instance=mount(root,ctx)};
  window.showTabs=async()=>{
    instance?.destroy();
    document.documentElement.classList.add('dark');
    root.outerHTML='<div id="studio"><div class="pc-inner"><div id="conversation"></div><div id="splitter"></div>'+
      '<section id="inspector"><header id="tabs"></header><div id="tool-content"></div></section></div></div>';
    const ui=await import('/portal/ui.js');
    const {inspector}=await import('/portal/panels.js');
    Object.assign(ctx,{icon:ui.icon,esc:ui.esc,request:ui.request,narrow:false});
    const tabs=ctx.panels=inspector(ctx);
    ctx.open=(view,detail)=>tabs.reveal(view,detail);
    await tabs.start('batch-export');
  };
  show('export',{},true);
`;
const steps = [];
const comparisons = {};
const app = createStudio({ demo: false, agentOptions: { file: null } });
const errors = [];
async function main() {
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const origin = 'http://127.0.0.1:' + app.address().port;
  const browser = await openBrowser();
  console.log('UI HOME', home);
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 1202 } });
    page.setDefaultTimeout(7000);
    // Apply the running portal's policy to the fixture, including its ban on inline JS and eval.
    const shell = await page.request.get(origin + '/agent', { maxRedirects: 0 });
    assert.equal(shell.status(), 200);
    const csp = shell.headers()['content-security-policy'];
    assert(csp?.includes("script-src 'self'") && !csp.includes("'unsafe-eval'"));
    await page.addInitScript(() => {
      window.policyViolations = [];
      document.addEventListener('securitypolicyviolation', e => window.policyViolations.push(e.violatedDirective));
    });
    page.on('pageerror', (e) => { errors.push(e.message); console.error('Error:', e.message); });
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url === origin + '/test-host') return route.fulfill({
        contentType: 'text/html;charset=UTF-8', headers: { 'Content-Security-Policy': csp }, body: host,
      });
      if (url === origin + '/test-host.js') return route.fulfill({ contentType: 'application/javascript;charset=UTF-8', body: hostScript });
      if (url.startsWith(origin + '/')) return route.continue();
      errors.push('unexpected request'); return route.abort();
    });
    const click = (selector) => page.locator(selector).first().click();
    const action = (key) => click('[data-action="' + key + '"]');
    const shot = async (name) => {
      await page.evaluate(() => document.fonts.ready);
      const bytes = await page.screenshot({ path: path.join(home, name + '.png') });
      const ref = path.join(base, '../reference', name + '.jpg');
      if (['delivery', 'batch'].includes(name) && fs.existsSync(ref)) {
        comparisons[name] = await page.evaluate(async ([ref, local]) => {
          const read = async (encoded, x, y) => {
            const bytes = Uint8Array.from(atob(encoded), (s) => s.charCodeAt(0));
            const bmp = await createImageBitmap(new Blob([bytes]));
            const canvas = document.createElement('canvas');
            canvas.width = bmp.width; canvas.height = bmp.height;
            const g = canvas.getContext('2d'); g.drawImage(bmp, 0, 0);
            return g.getImageData(x, y, 960, 1202).data;
          };
          // Captured reference contains the surrounding tab bar. Compare
          // only the panel body, x=8..967, y=52..1253 at scale factor 1.
          const [a, b] = await Promise.all([read(ref, 8, 52), read(local, 0, 0)]);
          let sum = 0, changed = 0;
          for (let k = 0; k < a.length; k += 4) {
            const error = (Math.abs(a[k]-b[k])+Math.abs(a[k+1]-b[k+1])+Math.abs(a[k+2]-b[k+2]))/3;
            sum += error;
            if (error > 32) changed++;
          }
          return { width: 960, height: 1202, meanAbsoluteRGBError: +(sum/(960*1202)).toFixed(3),
            percentOver32: +(100*changed/(960*1202)).toFixed(3) };
        }, [fs.readFileSync(ref).toString('base64'), bytes.toString('base64')]);
      }
      steps.push(name);
      console.log(name);
    };
    try {
      await page.goto(origin + '/test-host');
      await page.locator('.dl-empty-mark').waitFor();
      await shot('delivery');
      await page.evaluate(() => show('batch-export'));
      await page.locator('.dl-config').waitFor();
      assert.equal(await page.locator('[data-action=channel]').count(), 14);
      assert.match(await page.locator('.dl-batch-total').innerText(), /112/);
      await shot('batch');
      await action('clear');
      assert(await page.locator('button[type=submit]').isDisabled());
      await action('select-all');
      await action('clear-conditions');
      await action('redirect');
      const condition = page.locator('[name=conditionValue]');
      await condition.fill('21');
      await condition.press('Enter');
      assert.match(await page.locator('.dl-form-error').innerText(), /1–20/);
      await page.locator('[name=kind]').selectOption('shots');
      await condition.fill('2'); await action('add');
      await condition.fill('2'); await action('add');
      assert.equal(await page.locator('[data-action=remove]').count(), 1);
      await page.locator('[name=kind]').selectOption('seconds');
      await condition.fill('601'); await action('add');
      assert.match(await page.locator('.dl-form-error').innerText(), /600/);
      await condition.fill('30'); await action('add');
      await action('clear');
      await click('[data-key=applovin]');
      await click('[data-key=google]');
      assert.match(await page.locator('.dl-batch-total').innerText(), /6 个产物/);
      await page.setViewportSize({ width: 390, height: 760 });
      await shot('batch-mobile');
      assert(await page.locator('.dl-config').evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
      await click('.dl-batch-view [type=submit]');
      await page.locator('dialog.dl-builder').waitFor();
      await shot('confirm-mobile');
      assert(await page.locator('dialog.dl-builder').evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
      await page.setViewportSize({ width: 1200, height: 920 });
      await shot('confirm');
      if (await page.locator('[name=compressionMode]').count()) {
        await page.locator('[name=compressionMode]').selectOption('none');
        assert(await page.locator('[name=quality]').isDisabled());
        await page.locator('[name=compressionMode]').selectOption('custom');
        await page.locator('[name=imageQuality]').fill('85');
        await page.locator('[name=imageQuality]').blur();
        assert.equal(await page.locator('[name=quality]').inputValue(), '85');
      }
      await click('dialog [data-action=spec][data-key=adikteev]');
      assert.match(await page.locator('.dl-spec-line').innerText(), /ZIP/);
      await shot('spec-adikteev');
      await page.keyboard.press('Escape');
      await click('dialog [data-action=plan]');
      await page.locator('.dl-estimate table').waitFor();
      assert.equal(await page.locator('.dl-estimate tbody tr').count(), 2);
      await page.locator('input[name=version]').fill('X');
      await click('dialog [type=submit]');
      assert.match(await page.locator('dialog .dl-form-error').innerText(), /版本号/);
      await page.locator('input[name=version]').fill('2.0.1');
      await page.locator('input[name=android]').fill('https://example.invalid/no-store');
      await click('dialog [type=submit]');
      await page.locator('dialog .dl-form-error:not([hidden])').waitFor();
      assert.match(await page.locator('dialog .dl-form-error').innerText(), /Google Play/);
      await page.locator('input[name=android]').fill('https://play.google.com/store/apps/details?id=com.example.studio');
      await page.locator('input[name=ios]').fill('https://apps.apple.com/app/id123456789');
      await page.locator('input[name=rememberStoreLinks]').uncheck();
      await page.locator('input[name=buildName]').fill('ui-check');
      await click('dialog [type=submit]');
      await page.locator('.dl-record').first().waitFor();
      const newId = await page.evaluate(() => ctx.jobs[0].id);
      assert.notEqual(newId, job.id);
      const deadline = Date.now() + 45000;
      while (Date.now() < deadline) {
        const state = await page.evaluate(async () => {
          await ctx.refresh();
          return ctx.jobs[0].status;
        });
        if (!['queued', 'running'].includes(state)) break;
        await page.waitForTimeout(300);
      }
      const latest = await page.evaluate(() => ({ project: ctx.project, job: ctx.jobs[0] }));
      assert.equal(latest.job.status, 'success', latest.job.error);
      assert(latest.job.reused);
      assert.equal(latest.job.artifacts.length, 6);
      if (latest.job.settings.compressImages) assert.equal(latest.job.settings.imageQuality, 85);
      assert.notEqual(latest.job.settings.android, latest.project.settings.android);
      assert.equal(p.snapshot(path.join(p.buildDir(newId), 'source')), latest.job.sourceHash);
      await page.locator('.dl-report .dl-rules').first().waitFor();
      await shot('records');

      await page.locator('[name=item-channel]').selectOption('google');
      await page.locator('[name=item-version]').selectOption('2SHOTS');
      await page.locator('.dl-report .dl-rules').first().waitFor();
      await action('validate');
      // Validation clears the old report synchronously and restores it alongside the success toast.
      await page.locator('.dl-report .dl-rules').first().waitFor();
      assert(await page.evaluate(() => ctx.events.some((e) => e.message?.includes('重新读取'))));
      await action('fix');
      assert((await page.evaluate(() => ctx.events.find((e) => e.key === 'compose').value.text)).includes('redirect.policy'));
      await action('preview');
      await action('tracking');
      assert(await page.evaluate(() => ctx.events.some((e) => e.view === 'tracking' && e.detail.channel === 'google-2SHOTS')));
      await action('log');
      await page.locator('.dl-log pre').filter({ hasText: '导出完成' }).waitFor();
      await shot('detail');
      await action('log');
      const call = async (url) => {
        const response = await fetch(origin + url, { signal: AbortSignal.timeout(15000) });
        assert.equal(response.status, 200, url);
        return Buffer.from(await response.arrayBuffer());
      };
      const download = async (selector) => {
        const [transfer] = await Promise.all([
          page.waitForEvent('download', { timeout: 15000 }),
          page.locator(selector).first().click(),
        ]);
        const chunks = [];
        for await (const chunk of await transfer.createReadStream()) chunks.push(chunk);
        assert.equal(await transfer.failure(), null);
        return Buffer.concat(chunks);
      };
      const batch = unzipSync(await download('a[href*="delivery/batch"]'));
      assert.equal(Object.keys(batch).length, 7);
      for (const item of latest.job.artifacts)
        assert.equal(p.sha(batch[item.redirectVersion + '/' + item.filename]), item.sha256);
      if (job.artifacts.length === 112) {
        const complete = unzipSync(await download('[data-job="' + job.id + '"] a[href*="delivery/batch"]'));
        assert.equal(Object.keys(complete).length, 113);
        for (const item of job.artifacts)
          assert.equal(p.sha(complete[item.redirectVersion + '/' + item.filename]), item.sha256);
        steps.push('112-artifact-archive');
      }
      const raw = await download('.dl-product a[href*="download/"]');
      assert(unzipSync(raw)['index.html']);
      const doc = JSON.parse((await download('.dl-product a[href*="delivery/report"]')).toString());
      steps.push('browser-download-batch-raw-report');
      assert.equal(doc.artifactId, 'google-2SHOTS');
      assert.equal(p.sha(raw), doc.report.artifact.sha256);
      assert((await call('/api/jobs/' + newId + '/view/google-2SHOTS')).includes('data-playcraft-version="2SHOTS"'));
      await page.locator('[name=history-channel]').selectOption('snapchat');
      if (!job.settings.channels.includes('snapchat')) await page.locator('.dl-empty-mark').waitFor();
      await page.locator('[name=history-channel]').selectOption('google');
      assert(await page.locator('.dl-record').count() >= 1);
      await page.evaluate(() => show('export', { configure: true, settings: { channels: ['google'], version: '1.1.0',
        ios: '', android: '', compress: true, obfuscate: false } }));
      await page.locator('dialog.dl-builder').waitFor();
      assert.equal(await page.locator('input[name=platform]:checked').count(), 1);
      await click('dialog [data-action=select-all]');
      assert.equal(await page.locator('input[name=platform]:checked').count(), 14);
      await click('dialog [data-action=clear]');
      assert(await page.locator('dialog [type=submit]').isDisabled());
      await page.locator('[name=platform][value=bigo]').check();
      await page.locator('details.dl-options summary').click();
      await page.locator('input[name=compress]').uncheck();
      await page.locator('input[name=obfuscate]').check();
      await page.keyboard.press('Escape');
      await page.evaluate(() => show('batch-export'));
      await action('records');
      await action('refresh');
      await page.locator('.dl-record').first().waitFor();
      await page.evaluate(() => document.documentElement.classList.remove('dark'));
      await shot('records-light');
      await page.evaluate(() => show('batch-export'));
      await click('.dl-batch-view [type=submit]');
      await click('dialog [type=submit]');
      await action('cancel');
      const timeout = Date.now() + 12000;
      while (Date.now() < timeout) {
        const status = await page.evaluate(async () => { await ctx.refresh(); return ctx.jobs[0]?.status; });
        if (status === 'cancelled') break;
        await page.waitForTimeout(200);
      }
      assert.equal(await page.evaluate(() => ctx.jobs[0]?.status), 'cancelled');
      steps.push('cancel-from-record');
      await page.evaluate(() => show('export', { jobId: ctx.jobs[1].id, configure: true }));
      await page.locator('.dl-builder').waitFor();
      if (await page.locator('dialog [data-action=channel]').count()) await click('dialog [type=submit]');
      assert.equal(await page.locator('[name=buildName]').inputValue(), 'ui-check');
      await page.keyboard.press('Escape');
      steps.push('restore-settings');
      await page.setViewportSize({ width: 1320, height: 860 });
      await page.evaluate(() => showTabs());
      await page.locator('#tool-content .dl-config').waitFor();
      await click('[data-show=export]');
      await page.locator('#tool-content .dl-record').first().waitFor();
      await click('[data-show=batch-export]');
      await page.locator('#tool-content .dl-config').waitFor();
      await action('records');
      await page.locator('#tool-content .dl-record').first().waitFor();
      await page.evaluate(() => ctx.open('export', { configure: true }));
      await page.locator('#tool-content dialog [name=buildName]').waitFor();
      assert.equal(await page.locator('dialog [name=platform]').count(), 14);
      await page.keyboard.press('Escape');
      steps.push('production-tabs-and-single-export');
      assert.deepEqual(await page.evaluate(() => window.policyViolations), []);
      steps.push('portal-csp');
      assert.deepEqual(errors, []);
      p.jsonWrite(path.join(home, 'result.json'), { steps, checkedJob: newId, errors, comparisons });
      console.log('Verified API, UI, snapshot, validation, 6 files, streamed ZIP, log and navigation');
    } catch (e) {
      await page.screenshot({ path: path.join(home, 'error.png') });
      throw e;
    }
  } finally { await browser.close(); }
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => app.stop());
