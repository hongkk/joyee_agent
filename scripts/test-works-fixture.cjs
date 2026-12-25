'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { setTimeout: pause } = require('node:timers/promises');
const assert = require('node:assert/strict');
const { openBrowser } = require('./browser.cjs');

const { dir } = require('./test-works-output.cjs');
fs.mkdirSync(dir, { recursive: true });
const stable = process.argv.includes('--fixture');
const home = stable ? path.join(dir, 'fixture') : fs.mkdtempSync(path.join(dir, 'test-'));
process.env.PLAYCRAFT_HOME = home;
const { createStudio } = require('../server/index.cjs');
const { dirOf } = require('../server/project.cjs');

// The module harness substitutes only the shell layout and its event bus.
// Project state, compilations, SDK events and downloads all use createStudio.
function testShell() {
  const listeners = new Map();
  const on = (name, fn) => {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(fn);
    return () => listeners.get(name).delete(fn);
  };
  const emit = (name, value) => listeners.get(name)?.forEach(fn => fn(value));
  const esc = text => String(text ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const icon = (name, size = 16) => {
    const key = name.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join('');
    const svg = lucide.createElement(lucide.icons[key] || lucide.icons.Circle);
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    return svg.outerHTML;
  };
  const modal = ({ title, html, onMount }) => {
    const node = document.createElement('dialog');
    node.innerHTML = '<h3>' + esc(title) + '</h3>' + html + '<button>关闭</button>';
    const close = () => { node.close(); node.remove(); };
    node.lastElementChild.onclick = close;
    document.body.append(node);
    node.showModal();
    onMount?.(node, close);
    return close;
  };
  async function request(url, body) {
    const res = await fetch(url, body ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : {});
    const value = res.headers.get('content-type')?.includes('application/json') ? await res.json() : await res.text();
    if (!res.ok) throw new Error(value.error || String(res.status));
    return value;
  }
  const host = document.querySelector('main');
  let mounted;
  window.context = {
    on, emit, request, esc, icon, modal, confirm: () => Promise.resolve(true),
    toast(text) { document.querySelector('output').textContent = text; },
    get project() { return this.data.projects.find(p => p.id === this.id); },
    get jobs() { return this.data.jobs.filter(j => j.projectId === this.id); },
    api(op) { return '/api/projects/' + this.id + '/' + op; },
    async refresh() { this.data = await request('/api/state'); emit('state', this.data); },
    async build(mode = 'preview', settings) {
      const job = await request(this.api('build'), { mode, settings });
      await this.refresh();
      return job;
    },
    async open(view, detail = {}) {
      mounted?.destroy();
      Object.assign(this, { view, detail });
      host.replaceChildren();
      const { mount } = await import('/portal/works.js');
      mounted = mount(host, this);
    },
  };
}

const shellHtml = '<!doctype html><html lang="zh-CN" class="dark"><head><meta charset="utf-8">' +
  '<link rel="stylesheet" href="/portal/shell.css"><link rel="stylesheet" href="/portal/params.css">' +
  '<link rel="stylesheet" href="/portal/playtest.css">' +
  '<script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/examples/jsm/"}}</script>' +
  '<style>body{display:flex;margin:0}main{width:100vw;height:100dvh;background:var(--surface)}' +
  'dialog{background:#1e293b;color:#f8fafc;max-width:90%}output{display:none}</style>' +
  '<link rel="stylesheet" href="/portal/works.css"><script src="/vendor/lucide.js"></script></head>' +
  '<body class="pc-workspace"><main class="pc-works"></main><output></output><script src="/__works.js"></script></body></html>';

async function fixture(run) {
  const server = createStudio({ demo: false, agentOptions: { file: null } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const api = async (url, data) => {
    const res = await fetch(base + url, data ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    } : {});
    const text = await res.text();
    assert(res.ok, 'HTTP ' + res.status + ': ' + text.slice(0, 200));
    return JSON.parse(text);
  };
  const state = () => api('/api/state');
  let browser, page;
  try {
    const projects = (await state()).projects;
    const project = projects.find(p => p.kind === 'jelly' && p.name === '果冻消消乐') ||
      (await api('/api/projects', { name: '果冻消消乐', kind: 'jelly', build: false })).project;
    assert(dirOf(project.id).startsWith(home + path.sep));
    const op = name => '/api/projects/' + project.id + '/' + name;
    const untilJob = async (jobId, status = 'success') => {
      for (let i = 0; i < 480; i++) {
        const job = (await state()).jobs.find(j => j.id === jobId);
        if (['queued', 'running'].includes(job?.status)) {
          await new Promise(resolve => setTimeout(resolve, 500));
          continue;
        }
        assert.equal(job?.status, status, JSON.stringify({ stage: job?.stage, error: job?.error }));
        return job;
      }
      throw new Error('等待构建超时');
    };
    browser = await openBrowser();
    page = await browser.newPage({ viewport: { width: 840, height: 880 }, locale: 'zh-CN' });
    page.setDefaultTimeout(10000);
    const pageErrors = [], external = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    // Keep the panel harness under the same CSP as the real workspace.
    const portal = await fetch(base + '/agent');
    const policy = portal.headers.get('content-security-policy');
    await portal.body.cancel();
    assert.match(policy, /script-src 'self'/);
    assert(!policy.includes("'unsafe-eval'"));
    await page.context().route('**/*', route => {
      const url = route.request().url();
      if (url === base + '/__works') return route.fulfill({ contentType: 'text/html; charset=utf-8',
        headers: { 'Content-Security-Policy': policy }, body: shellHtml });
      if (url === base + '/__works.js') return route.fulfill({ contentType: 'application/javascript; charset=utf-8',
        body: '(' + testShell.toString() + ')();' });
      if (/^https?:/.test(url) && !url.startsWith(base + '/')) {
        external.push(url.split('?')[0].slice(0, 100));
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(base + '/__works');
    await page.evaluate(async id => { context.id = id; await context.refresh(); }, project.id);
    const screenshot = name => page.screenshot({ path: path.join(dir, name + '.png') });
    const navigate = (view, detail) => page.evaluate(([view, detail]) => context.open(view, detail), [view, detail]);
    const refresh = () => page.evaluate(() => context.refresh());
    // Poll from Node. Playwright 1.52 re-evaluates the predicate as a string
    // in page.waitForFunction on subsequent animation frames, blocked by CSP.
    const waitFor = async (predicate, arg) => {
      const deadline = performance.now() + 10000;
      do {
        if (await page.evaluate(predicate, arg)) return;
        await pause(50);
      } while (performance.now() < deadline);
      throw new Error('等待页面状态超时 · ' + predicate);
    };
    const ready = async (id, channel = 'applovin') => {
      const frame = page.locator('iframe[data-ready="true"][data-job-id="' + id + '"][data-channel="' + channel + '"]');
      await frame.waitFor({ timeout: 28000 });
      return frame;
    };
    await run({ browser, page, server, base, home, dir, state, api, op, untilJob, ready, waitFor,
      navigate, refresh, screenshot, project, projectDir: dirOf(project.id) });
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(external, []);
  } catch (error) {
    if (page && !page.isClosed()) {
      await page.screenshot({ path: path.join(dir, 'failure.png') }).catch(() => {});
      console.error((await page.locator('body').innerText()).slice(0, 850));
    }
    throw error;
  } finally {
    await browser?.close();
    server.stop();
  }
}
module.exports = { fixture };
