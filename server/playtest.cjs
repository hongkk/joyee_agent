'use strict';

// This adapter lives inside the isolated preview only. The parent explicitly
// starts a capture, filters by iframe + token, and owns its in-memory plan.
function captureAdapter() {
  if (parent === window) return;
  const accepted = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Space', 'Escape', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);
  let session = '', pointer, start = 0;
  const round = n => Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000;
  const point = e => ({ x: round(e.clientX / innerWidth), y: round(e.clientY / innerHeight) });
  const time = () => Math.round(performance.now() - start);
  const send = data => parent.postMessage({ type: 'playtest-captured', session, ...data }, '*');
  addEventListener('message', event => {
    const d = event.data;
    if (event.source !== parent || d?.type !== 'playtest-capture' || !/^[a-z0-9-]{12,64}$/i.test(d.session)) return;
    if (d.start === true) {
      start = performance.now();
      pointer = null;
      session = d.session;
      send({ ready: true, width: innerWidth, height: innerHeight });
    } else if (d.session === session) {
      session = '';
      pointer = null;
    }
  });
  const input = e => e.target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName);
  addEventListener('pointerdown', e => {
    if (!session || !e.isTrusted || !e.isPrimary || e.button !== 0 || input(e)) return;
    pointer = { id: e.pointerId, ...point(e), at: time() };
  }, true);
  addEventListener('pointercancel', () => { pointer = null; }, true);
  addEventListener('pointerup', e => {
    if (!session || !e.isTrusted || !pointer || e.pointerId !== pointer.id) return;
    const { x, y, at } = pointer;
    pointer = null;
    const pos = point(e);
    const ms = Math.max(1, time() - at);
    const drag = Math.hypot((x - pos.x) * innerWidth, (y - pos.y) * innerHeight) > 6;
    send({ at, step: drag ? { action: 'drag', x, y, x2: pos.x, y2: pos.y, ms } : { action: 'tap', x, y, ms } });
  }, true);
  addEventListener('keydown', e => {
    if (!session || !e.isTrusted || e.isComposing || e.repeat || e.metaKey || e.altKey || e.ctrlKey || input(e)) return;
    if (accepted.has(e.code)) send({ at: time(), step: { action: 'press', key: e.code } });
  }, true);
}
function bridge() {
  return '<script>(' + captureAdapter.toString() + ')();</script>';
}

const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { setTimeout: wait } = require('node:timers/promises');
const { AppError, home, assert, shortId, readJSON, jsonWrite, sha } = require('./project.cjs');
const { render, csp } = require('./preview.cjs');
const { dragSamples, routeBrowser, observeInput, confirmInput, routeTiming } = require('./playtest-timing.cjs');

const ID = /^[a-f0-9]{12}$/;
const MAX_STEPS = 240;
const MAX_TIME = 120000;
const KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Space', 'Escape', 'KeyW', 'KeyA', 'KeyS', 'KeyD'];
const statuses = new Map();
const covers = new Map();
const terminal = new Set(['completed', 'failed', 'cancelled']);
// @playcraft/ads-tracking 1.2.2 README 65–90 and dist/index.js TRACKING_EVENTS.
// Accept a callback identifier only when its actual channel broadcast exists.
// A pointer action, a host install request or an unrelated network cannot match.
const TRACKING_CALLBACKS = {
  applovin: {
    onPlaycraftTrackingInit:['LOADING'], onPlaycraftTrackingLoading:['LOADED'],
    onPlaycraftTrackingLoaded:['DISPLAYED'], onPlaycraftChallengeStart:['CHALLENGE_STARTED'],
    onPlaycraftChallengeProgress:['CHALLENGE_PASS_25','CHALLENGE_PASS_50','CHALLENGE_PASS_75'],
    onPlaycraftChallengeSuccess:['CHALLENGE_SOLVED'], onPlaycraftChallengeFinish:['ENDCARD_SHOWN'],
    onPlaycraftInstall:['CTA_CLICKED'], onPlaycraftRetry:['CHALLENGE_RETRY'],
    onPlaycraftChallengeFailed:['CHALLENGE_FAILED'],
  },
  mintegral: {
    onPlaycraftTrackingInit:['action1'], onPlaycraftChallengeStart:['action2'],
    onPlaycraftChallengeSuccess:['action3'], onPlaycraftInstall:['action4'],
    onPlaycraftChallengeFinish:['action5'],
  },
  inmobi: {
    onPlaycraftTrackingInit:['Ad_Load_Start'], onPlaycraftTrackingLoading:['Ad_Viewable'],
    onPlaycraftChallengeStart:['First_Engagement'], onPlaycraftInstall:['DSP_Click'],
    // Gameplay_Complete is emitted by both Success and Finish. It cannot
    // prove which of those calls ran. An explicit raw event can still be used.
  },
};
const channelEvents = new Set([...Object.values(TRACKING_CALLBACKS)
  .flatMap(map => Object.values(map).flat()), 'Gameplay_Complete']);
function expectation(event, channel) {
  const id = channel.toLowerCase().split('-')[0];
  if (event.startsWith('onPlaycraft')) {
    const map = Object.hasOwn(TRACKING_CALLBACKS, id) ? TRACKING_CALLBACKS[id] : null;
    assert(map && Object.hasOwn(map, event), `当前渠道无法从事件中单独确认 ${event}，请检查实际广播名。`, 409);
    return { requested:event, names:map[event], channel:id, source:'trackingEvent' };
  }
  if (channelEvents.has(event)) return { requested:event, names:[event], channel:id, source:'trackingEvent' };
  const source = /^playcraft[A-Za-z0-9_]+$/.test(event) ? event :
    ['loaded','install','close','error'].includes(event) ? 'studioHost' : null;
  return { requested:event, names:[event], channel:null, source };
}
function matchEvent(events, spec) {
  return events.find(e => spec.names.includes(e.name) && (!spec.source || e.source === spec.source)
    && (!spec.channel || e.channel?.toLowerCase() === spec.channel));
}
function endingReached(events, channel) {
  if (matchEvent(events, expectation('playcraftFinish',channel))) return true;
  const id = channel.toLowerCase().split('-')[0];
  if (!Object.hasOwn(TRACKING_CALLBACKS, id) || !TRACKING_CALLBACKS[id].onPlaycraftChallengeFinish) return false;
  return !!matchEvent(events, expectation('onPlaycraftChallengeFinish',channel));
}

// Only numeric input and named actions cross the HTTP/agent boundary.
// The runner has no script, arbitrary selector, URL, executable or path parameter.
function normalizePlan(input) {
  assert(input && typeof input === 'object' && !Array.isArray(input), '试玩计划必须是 JSON 对象');
  const { width = 390, height = 844, dpr = 1 } = input;
  assert([width, height].every(n => Number.isInteger(n) && n >= 100 && n <= 2160), '宽高应为 100 至 2160 的整数');
  assert([1, 2, 3].includes(dpr) && width * height * dpr * dpr <= 4_200_000, 'DPR 应为 1、2 或 3，渲染尺寸不超过 420 万像素');
  assert(Array.isArray(input.steps) && input.steps.length && input.steps.length <= MAX_STEPS, '试玩计划需要 1 至 240 步');
  let budget = 0;
  const steps = input.steps.map((s, i) => {
    const check = (valid, msg) => assert(valid, `第 ${i + 1} 步 · ${msg}`);
    check(s && typeof s === 'object' && !Array.isArray(s), '请输入一个动作对象');
    const action = s.action;
    const duration = (n, max = 30000) => {
      check(Number.isInteger(n) && n >= 1 && n <= max, `时长 ms 应为 1 至 ${max} 的整数`);
      budget += n;
      return n;
    };
    const coord = name => {
      const n = s[name];
      check(Number.isFinite(n) && n >= 0 && n <= 1, `${name} 应为 0 到 1 的相对坐标`);
      return n;
    };
    switch (action) {
      case 'tap': return { action, x: coord('x'), y: coord('y'), ms: duration(s.ms ?? 50, 5000) };
      case 'drag': return { action, x: coord('x'), y: coord('y'), x2: coord('x2'), y2: coord('y2'), ms: duration(s.ms ?? 350, 5000) };
      case 'wait': return { action, ms: duration(s.ms) };
      case 'press':
        check(KEYS.includes(s.key), '仅支持方向键、Enter、Space、Escape、KeyW/A/S/D');
        return { action, key: s.key, ms: duration(s.ms ?? 60, 5000) };
      case 'assert':
        check(typeof s.event === 'string' && /^[\w:.-]{1,80}$/.test(s.event), '请填写要验证的 SDK 或宿主事件名');
        return { action, event: s.event, ms: duration(s.ms ?? 2000, 10000) };
      case 'snapshot':
        check(input.steps.slice(0, i).filter(x => x.action === 'snapshot').length < 12, '单次最多 12 张关键帧');
        return { action };
      default: check(false, '只支持 tap、drag、press、wait、assert、snapshot 动作');
    }
  });
  assert(budget <= MAX_TIME, '预估时长超过 120 秒，请拆分计划或缩短等待');
  return { width, height, dpr, steps };
}

function target(project, job, channel) {
  assert(typeof project?.id === 'string' && ID.test(project.id), '无效工程编号');
  assert(job?.projectId === project.id && typeof job.id === 'string' && ID.test(job.id), '找不到此工程的构建', 404);
  assert(job.status === 'success', '请选择构建成功的预览', 409);
  const choices = [...(job.artifacts || []), ...(job.previews || [])];
  const selected = channel || choices.find(c => c.id === 'applovin')?.id || choices[0]?.id;
  const match = choices.find(c => c.id === selected);
  assert(match && typeof selected === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(selected), '该构建没有此渠道的成品', 404);
  return match;
}
function exportSpec(request, source) {
  assert(request && typeof request === 'object' && !Array.isArray(request), '视频参数格式不正确');
  const { quality = '720p', frameRate = 30, duration = 10, renderMode = 'offline' } = request;
  assert(['offline','realtime'].includes(renderMode), '请选择逐帧渲染或实时采样');
  assert(['360p','480p','720p','1080p','1440p','2160p'].includes(quality), '不支持的清晰度');
  assert([30, 60].includes(frameRate), '帧率仅支持 30 或 60 FPS');
  assert(Number.isInteger(duration) && duration >= 5 && duration <= 60, '录制时长必须在 5–60 秒之间');
  const short = parseInt(quality, 10);
  const factor = short / Math.min(source.width, source.height);
  const width = 2 * Math.round(source.width * factor / 2);
  const height = 2 * Math.round(source.height * factor / 2);
  assert(Math.max(width, height) <= 7680 && width * height <= 12000000,
    '输出比例过长，请调整计划的宽高比或降低清晰度。');
  return { quality, frameRate, duration, width, height, renderMode };
}
function folder(projectId, runId) {
  assert(typeof projectId === 'string' && ID.test(projectId), '无效工程编号');
  const parts = ['playtest', projectId];
  if (runId !== undefined) {
    assert(typeof runId === 'string' && ID.test(runId), '无效试玩编号');
    parts.push(runId);
  }
  let parent = home;
  for (const name of parts) {
    parent = path.join(parent, name);
    if (!fs.existsSync(parent)) {
      assert(name !== runId, '找不到这次试玩', 404);
      fs.mkdirSync(parent);
    }
    const stat = fs.lstatSync(parent);
    assert(stat.isDirectory() && !stat.isSymbolicLink(), '试玩文件夹不能是链接');
  }
  return parent;
}
function isFile(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return false;
  assert(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, '无效的试玩文件', 409);
  return true;
}
function getPlan(projectId) {
  const file = path.join(folder(projectId), 'plan.json');
  return isFile(file) ? normalizePlan(readJSON(file)) : null;
}
function putPlan(projectId, plan) {
  plan = normalizePlan(plan);
  jsonWrite(path.join(folder(projectId), 'plan.json'), plan);
  return plan;
}
// A report is a historical record. Recheck local files when loading it so a
// moved or replaced recording cannot remain available in the artifact list.
// Return the current availability without changing the report on disk.
function availableOutput(report, file, digest, bytes) {
  try {
    if (!digest || !isFile(file)) return false;
    const st = fs.statSync(file);
    if (!st.size || (bytes !== undefined && st.size !== bytes)) return false;
    if (Math.max(st.mtimeMs,st.ctimeMs) < report.finished) return true;
    return sha(fs.readFileSync(file)) === digest;
  } catch {
    return false;
  }
}
function readReport(projectId, id) {
  const dir = folder(projectId, id);
  const file = path.join(dir, 'report.json');
  const pending = path.join(dir, 'pending.json');
  const complete = isFile(file);
  assert(complete || (isFile(pending) && publicStatus(projectId)?.id !== id), '未找到试玩报告', 404);
  const report = readJSON(complete ? file : pending);
  assert(report.projectId === projectId && report.id === id, '试玩报告不属于此工程', 409);
  if (!complete) {
    report.ok = false;
    report.status = 'failed';
    report.error = '上一次试玩未完整保存，可能因服务退出而中断。请重新试跑。';
  }
  if (report.coverHash && !availableOutput(report, path.join(dir,'cover.jpg'), report.coverHash)) delete report.coverHash;
  if (report.ok && (report.mode === 'record' || report.video) &&
      !availableOutput(report, path.join(dir,'playtest.mp4'), report.video?.sha256, report.video?.bytes)) {
    report.ok = false;
    report.status = 'failed';
    report.error = '本地录像已丢失、已改变或无法读取，请重新录制。';
    report.recordingUnavailable = true;
  }
  return report;
}
function summary(report) {
  const { id, projectId, jobId, channel, created, mode, status, ok, endingReached, steps, durationMs, viewport, error, video, coverHash } = report;
  const base = `/api/projects/${projectId}/playtest/runs/${id}/`;
  return {
    id, jobId, channel, created, mode, status, ok, endingReached, steps, durationMs, viewport, error,
    reportUrl: base + 'report.json', recordingSpec: report.recordingSpec,
    ...(coverHash ? { coverUrl: base + 'cover.jpg' } : {}),
    ...(ok && video ? { url: base + 'playtest.mp4', sha256: video.sha256, bytes: video.bytes } : {}),
  };
}
function listRuns(projectId) {
  const all = [];
  for (const item of fs.readdirSync(folder(projectId), { withFileTypes: true })) {
    if (!item.isDirectory() || !ID.test(item.name)) continue;
    try {
      all.push(summary(readReport(projectId, item.name)));
    } catch {
      // An in-progress capture or incomplete write is never a valid artifact.
    }
  }
  return all.sort((a, b) => b.created - a.created);
}
function publicStatus(projectId) {
  const task = statuses.get(projectId);
  return task?.progress || null;
}
function ensureOpen(signal) {
  if (signal?.aborted) throw new AppError('试玩已取消', 409);
}

// A small browser pool avoids repeated launches for multiple simultaneous
// cover requests. Each operation gets an isolated profile, memory and page.
let occupied = 0;
const waiting = [];
async function withBrowser(callback, signal, dpr = 1, route = false) {
  ensureOpen(signal);
  if (occupied >= 2) {
    assert(waiting.length < 24, '试玩浏览器繁忙，请稍后重试', 429);
    await new Promise((resolve, reject) => {
      const abort = () => {
        const i = waiting.indexOf(start);
        if (i >= 0) waiting.splice(i, 1);
        reject(new AppError('试玩已取消', 409));
      };
      const start = () => {
        signal?.removeEventListener('abort', abort);
        resolve();
      };
      waiting.push(start);
      signal?.addEventListener('abort', abort, { once: true });
    });
  } else {
    occupied++;
  }
  let browser;
  const abort = () => { browser?.close().catch(() => {}); };
  try {
    ensureOpen(signal);
    browser = route ? await routeBrowser(dpr) : await require('../scripts/browser.cjs').openBrowser({ dpr });
    ensureOpen(signal);
    signal?.addEventListener('abort', abort, { once: true });
    return await callback(browser);
  } finally {
    signal?.removeEventListener('abort', abort);
    await browser?.close().catch(() => {});
    const next = waiting.shift();
    if (next) next();
    else occupied--;
  }
}

// All requests are fulfilled in memory. Both the captured page and its
// descendants are isolated from the studio, host filesystem and ad networks.
function hostAdapter() {
  const log = window.qa = { events: [], errors: [], since: performance.now() };
  addEventListener('message', ({ source, data }) => {
    if (source !== document.querySelector('iframe')?.contentWindow || !data) return;
    if (data.type === 'studioHost' && data.name === 'error') {
      if (log.errors.length < 4) log.errors.push(String(data.detail || '运行时错误').slice(0, 180));
      return;
    }
    const name = data.type === 'trackingEvent' ? data.event
      : data.type === 'studioHost' ? data.name
      : /^playcraft[A-Za-z0-9_]+$/.test(data.type) ? data.type : null;
    if (typeof name === 'string' && /^[\w:.-]{1,80}$/.test(name) && log.events.length < 512) {
      const channel = data.type === 'trackingEvent' && typeof data.channel === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(data.channel)
        ? data.channel : undefined;
      log.events.push({ name, at: Math.round(performance.now() - log.since), source: data.type, channel });
    }
  });
}
function viewSpec(plan) {
  return { width: plan.width, height: plan.height, dpr: plan.dpr };
}
async function openPreview(browser, html, plan, offline = false, route = false) {
  const { width, height, dpr } = plan;
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: dpr,
    acceptDownloads: false, permissions: [], serviceWorkers: 'block', offline: true,
  });
  if (route) await context.addInitScript(observeInput, randomUUID());
  const page = await context.newPage();
  if (offline) await page.clock.install();
  const outer = 'http://playcraft.invalid/';
  const frame = outer + 'game';
  let main = false, game = false;
  const parent = `<!doctype html><meta charset="utf-8"><style>body{margin:0;overflow:hidden}iframe{display:block;border:none;width:100vw;height:100vh}</style><script>(${hostAdapter.toString()})()</script><iframe sandbox="allow-scripts" src="/game"></iframe>`;
  await context.route('**/*', route => {
    const req = route.request(), url = req.url();
    if (req.isNavigationRequest() && url === outer && !main) {
      main = true;
      return route.fulfill({ contentType: 'text/html;charset=utf-8', body: parent });
    }
    if (req.isNavigationRequest() && url === frame && !game) {
      game = true;
      return route.fulfill({ contentType: 'text/html;charset=utf-8', body: html, headers: { 'Content-Security-Policy': csp } });
    }
    return route.abort();
  });
  await context.routeWebSocket('**/*', socket => socket.close());
  page.setDefaultTimeout(7000);
  page.on('dialog', dialog => dialog.dismiss().catch(() => {}));
  try {
    await page.goto(outer, { timeout: 20000 });
    await page.waitForFunction(() => {
      const q = window.qa;
      return q.errors.length || q.events.some(e => e.source === 'playcraftInit' && e.name === 'playcraftInit');
    }, null, { timeout: 15000 });
  } catch {
    throw new AppError('游戏启动超时，未收到 playcraftInit。请先检查构建和预览。', 409);
  }
  const child = page.frames().find(f => f.url() === frame);
  assert(child, '没有载入隔离预览', 409);
  // The SDK's init message can precede Cocos actually attaching touch
  // handlers. Let the frame paint at least four times, then settle.
  await Promise.all([
    page.waitForTimeout(950),
    child.waitForFunction(() => {
      window.__pcPreviewFrameCount = (window.__pcPreviewFrameCount || 0) + 1;
      return window.__pcPreviewFrameCount >= 4;
    }, null, { polling: 'raf', timeout: 6500 }),
  ]);
  const init = await observe(page);
  assert(!init.errors.length, '游戏启动出错：' + init.errors[0], 409);
  const frameSize = await child.evaluate(() => {
    const canvas = document.querySelector('#GameCanvas') || document.querySelector('canvas');
    const rect = canvas?.getBoundingClientRect();
    return { frameWidth: innerWidth, frameHeight: innerHeight, dpr: devicePixelRatio,
      canvasWidth: canvas?.width || 0, canvasHeight: canvas?.height || 0,
      canvasRect: rect && { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
  });
  // Cocos can rescale its own document when emulating retina devices. Pointer
  // coordinates belong to the parent CSS viewport, never the backing buffer.
  const viewport = { ...page.viewportSize(), ...frameSize };
  if (!route) await resetTimeline(page);
  return { page, child, viewport };
}
async function resetTimeline(page) {
  const before = performance.now();
  await page.evaluate(() => {
    const log = window.qa;
    const ms = Math.round(performance.now() - log.since);
    log.events.forEach(e => { e.at -= ms; });
    log.since += ms;
  });
  return (before + performance.now()) / 2;
}
async function observe(page) {
  return page.evaluate(() => ({ events: window.qa.events, errors: window.qa.errors,
    input: window.routeInput && { count: window.routeInput.length, pair: window.routeInput.slice(-2) } }));
}
async function photo(page) {
  return page.screenshot({ type: 'jpeg', quality: 88, scale: 'css', timeout: 6500 });
}
async function cover({ project, job, channel, width, height }) {
  const item = target(project, job, channel);
  const plan = normalizePlan({ width, height, steps: [{ action: 'wait', ms: 1 }] });
  const key = sha([job.id, item.id, item.sha256, plan.width, plan.height].join('|'));
  const dest = path.join(folder(project.id), 'cover-' + key + '.jpg');
  if (isFile(dest)) return fs.readFileSync(dest);
  if (covers.has(dest)) return covers.get(dest);
  const work = withBrowser(async browser => {
    const { page } = await openPreview(browser, render(job, item.id), plan);
    const data = await photo(page);
    const tmp = dest + '.' + shortId() + '.tmp';
    fs.writeFileSync(tmp, data, { flag: 'wx' });
    fs.renameSync(tmp, dest);
    return data;
  });
  covers.set(dest, work);
  try { return await work; }
  finally { covers.delete(dest); }
}

function position(viewport, x, y) {
  return [
    Math.min(viewport.width - 1, Math.round(viewport.width * x)),
    Math.min(viewport.height - 1, Math.round(viewport.height * y)),
  ];
}
async function preparePointer(page, s, viewport, signal) {
  // Let the opaque frame finish hit testing before mouse down. Absolute
  // routes can use the last part of the preceding pause for this work.
  await page.mouse.move(...position(viewport, s.x, s.y));
  await wait(viewport.dpr > 1 ? 85 : 20, undefined, { signal });
}
async function step(page, s, viewport, signal, timeline, channel, entry, prepared) {
  const delay = ms => timeline ? timeline.advance(ms) : wait(ms, undefined, { signal });
  const now = () => timeline ? timeline.elapsed() : performance.now();
  switch (s.action) {
    case 'wait': return delay(s.ms);
    case 'tap': {
      if (!prepared) await preparePointer(page, s, viewport, signal);
      await page.mouse.down();
      await delay(s.ms);
      return page.mouse.up();
    }
    case 'press':
      await page.locator('iframe').focus();
      await page.keyboard.down(s.key);
      await delay(s.ms);
      return page.keyboard.up(s.key);
    case 'drag': {
      const [x, y] = position(viewport, s.x, s.y);
      const [x2, y2] = position(viewport, s.x2, s.y2);
      if (!prepared) await preparePointer(page, s, viewport, signal);
      await page.mouse.down();
      entry.samples = await dragSamples(s.ms, now, delay, f => {
        ensureOpen(signal);
        return page.mouse.move(x + (x2 - x) * f, y + (y2 - y) * f);
      });
      return page.mouse.up();
    }
    case 'assert': {
      const spec = expectation(s.event, channel);
      entry.assertion = spec;
      const end = now() + s.ms;
      while (true) {
        ensureOpen(signal);
        const match = matchEvent((await observe(page)).events, spec);
        if (match) {
          entry.observed = match;
          return;
        }
        if (now() >= end) {
          const detail = spec.requested === 'onPlaycraftChallengeProgress'
            ? '，AppLovin 仅在 25%、50%、75% 里程碑广播进度' : '';
          throw new AppError(`未在 ${s.ms} ms 内观察到 ${spec.names.join(' / ')}${detail}`, 409);
        }
        await delay(Math.max(1, Math.min(50, end - now())));
      }
    }
  }
}

// Capture the isolated game viewport, never the physical monitor or microphone.
// Duplicate a frame only when sampling lags. Record measured and encoded rates
// separately so a smooth timebase cannot mask a slow game or host.
async function recorder(page, dir, signal, spec, onFrame) {
  const fps = spec?.frameRate ?? 30;
  const offline = spec?.renderMode === 'offline';
  const { width, height } = page.viewportSize();
  // The Chromium session belongs to this new, offline game context only.
  // The compositor supplies new frames without blocking page input.
  const session = offline ? null : await page.context().newCDPSession(page);
  let latest = null, previous = null, received = 0, consumed = 0;
  session?.on('Page.screencastFrame', ({ data, sessionId }) => {
    session.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    latest = data;
    received++;
  });
  await session?.send('Page.startScreencast', {
    format: 'jpeg', quality: 88, maxWidth: width, maxHeight: height, everyNthFrame: 1,
  });
  if (offline) await page.clock.pauseAt(Date.now() + 100);
  const filename = path.join(dir, 'playtest.mp4');
  const highRes = width * height > 2200000;
  const binary = process.env.FFMPEG_PATH && path.isAbsolute(process.env.FFMPEG_PATH)
    ? process.env.FFMPEG_PATH : 'ffmpeg';
  const proc = spawn(binary, [
    '-hide_banner', '-loglevel', 'error', '-n', '-f', 'image2pipe', '-vcodec', 'mjpeg',
    '-framerate', String(fps), '-i', 'pipe:0', '-an', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p',
    '-c:v', 'libx264', '-crf', '22', '-preset', highRes ? 'ultrafast' : 'veryfast',
    '-threads', highRes ? '4' : '2', '-movflags', '+faststart', filename,
  ], { windowsHide: true, shell: false, stdio: ['pipe', 'ignore', 'ignore'] });
  let error, stopped = false, count = 0, samples = 0, extra = 0;
  const closed = new Promise(resolve => {
    proc.on('error', () => { error = new AppError('无法启动 FFmpeg，请安装支持 H.264 的 FFmpeg 或配置 FFMPEG_PATH。', 503); });
    proc.on('close', code => {
      if (code !== 0) error ||= new AppError('FFmpeg 编码失败，请检查 H.264 编码支持和可用磁盘空间。', 503);
      resolve();
    });
    proc.stdin.on('error', () => { error ||= new AppError('FFmpeg 中断了视频输入', 503); });
  });
  const stop = () => {
    stopped = true;
    proc.stdin.destroy();
    if (proc.exitCode === null) proc.kill();
  };
  signal?.addEventListener('abort', stop, { once: true });
  const start = performance.now();
  function write(frame) {
    if (count > (MAX_TIME / 1000 + 70) * fps || proc.stdin.writableLength > 96 * 1024 * 1024) {
      throw new AppError('视频处理速度过慢，请缩短计划或降低分辨率。', 409);
    }
    proc.stdin.write(frame);
    count++;
  }
  function sample() {
    if (stopped || error || !latest) return;
    try {
      const target = Math.max(1, Math.round((performance.now() - start) * fps / 1000));
      if (count >= target) return;
      const fresh = consumed !== received;
      const frame = fresh ? Buffer.from(latest, 'base64') : previous;
      while (count < target - 1) { write(previous || frame); extra++; }
      write(frame);
      if (fresh) samples++; else extra++;
      consumed = received;
      previous = frame;
    } catch (e) { error ||= e; }
  }
  const tick = offline ? null : setInterval(sample, 12);
  let simulated = 0, lastNotice = -Infinity;
  async function advance(ms) {
    const end = simulated + Math.round(ms);
    while (Math.round((count + 1) * 1000 / fps) <= end) {
      ensureOpen(signal);
      if (error) throw error;
      const time = Math.round((count + 1) * 1000 / fps);
      if (time > simulated) await page.clock.runFor(time - simulated);
      simulated = time;
      const frame = await page.screenshot({ type:'jpeg', quality:90, scale:'css', timeout:15000 });
      write(frame);
      received++;
      samples++;
      if (performance.now() - lastNotice > 500) {
        lastNotice = performance.now();
        onFrame?.(count, lastNotice - start);
      }
    }
    if (end > simulated) await page.clock.runFor(end - simulated);
    simulated = end;
  }
  return {
    advance,
    elapsed: () => offline ? simulated : performance.now() - start,
    check() { if (error) throw error; },
    async finish(discard = false) {
      clearInterval(tick);
      if (!offline && !discard) sample();
      stopped = true;
      if (discard) stop();
      try {
        if (session) {
          await session.send('Page.stopScreencast').catch(() => {});
          await session.detach().catch(() => {});
        }
        if (!discard && !proc.stdin.destroyed) proc.stdin.end();
        const timer = setTimeout(stop, 18000);
        await closed;
        clearTimeout(timer);
        ensureOpen(signal);
        if (discard) return;
        if (error) throw error;
        assert(samples > 0 && isFile(filename), '没有捕获到有效画面', 409);
        const data = fs.readFileSync(filename);
        assert(data.length > 32 && data.toString('ascii', 4, 8) === 'ftyp', '视频未能完整保存', 409);
        const wallTimeMs = Math.round(performance.now() - start);
        return { relativePath: 'dist/recordings/playtest.mp4', bytes: data.length, sha256: sha(data),
          durationMs: Math.round(1000 * count / fps), fps, samples, received, duplicatedFrames: extra,
          renderMode: offline ? 'offline' : 'realtime', wallTimeMs,
          captureFps: Math.round((offline ? samples * 1000 / wallTimeMs : samples / count * fps) * 10) / 10, audio: false };
      } finally {
        signal?.removeEventListener('abort', stop);
      }
    },
  };
}

function safeError(e) {
  if (e instanceof AppError) return e.message;
  if (/CHROME_PATH|Executable doesn't exist|Failed to launch browser|playwright-core/.test(e.message || '')) {
    return '无法启动浏览器，请检查 Chrome、Edge、CHROME_PATH 及 playwright-core 安装。';
  }
  if (/ENOSPC/.test(e.message || '')) return '磁盘空间不足，无法保存试玩结果';
  if (/Timeout|timed out/.test(e.message || '')) return '读取游戏画面超时，请检查预览或降低分辨率。';
  return '本机试玩失败，请检查游戏预览是否可用并重试。';
}
async function play(browser, html, report, data, dir, { notify, signal, record, preliminary }) {
  const spec = report.recordingSpec;
  const offline = record && spec?.renderMode === 'offline';
  const plan = spec ? { ...report.plan, width:spec.width, height:spec.height, dpr:1 } : report.plan;
  notify('preparing', record ? '正在重新载入游戏，准备录制' : '正在载入隔离游戏');
  const { page, viewport } = await openPreview(browser, html, plan, offline, report.syncActions);
  let video;
  data.viewport = viewport;
  data.trace = [];
  data.events = [];
  data.steps = { passed: 0, total: plan.steps.length };
  data.endingReached = false;
  let started = performance.now();
  const now = () => offline && video ? video.elapsed() : Math.round(performance.now() - started);
  const status = record ? 'recording' : 'running';
  try {
    ensureOpen(signal);
    if (!report.coverHash) {
      const first = await photo(page);
      fs.writeFileSync(path.join(dir, 'cover.jpg'), first, { flag: 'wx' });
      report.coverHash = sha(first);
    }
    // Cover generation is setup, not a scheduled game action. Align the
    // browser and runner after it, including a route that starts at zero.
    if (report.syncActions) started = await resetTimeline(page);
    if (record) video = await recorder(page, dir, signal, spec, (frames, wallMs) => {
      const total = spec.duration * spec.frameRate;
      const left = Math.ceil(Math.max(0, total - frames) * wallMs / frames / 1000);
      const label = left ? ` · 预计还需 ${left} 秒` : '';
      notify('recording', `逐帧渲染 · ${frames} / ${Math.max(total, frames)} 帧${label}`, data.steps.passed, {
        elapsedMs: Math.round(frames * 1000 / spec.frameRate), targetMs: spec.duration * 1000,
      });
    });
    let scheduled = 0, expectedInputs = 0, prepared;
    for (const [i, action] of plan.steps.entries()) {
      const number = i + 1;
      ensureOpen(signal);
      video?.check();
      assert(now() <= MAX_TIME + 50000, '试玩已超时，请缩短计划。', 409);
      notify(status, `${record ? '录制' : '试跑'}第 ${number} / ${plan.steps.length} 步 · ${action.action}`, i);
      const entry = { step: number, action: action.action, at: now(), passed: false };
      if (report.syncActions) entry.scheduledAt = scheduled;
      data.trace.push(entry);
      try {
        if (action.action === 'snapshot') {
          const name = `step-${number}.jpg`;
          const shot = await photo(page);
          if (preliminary) entry.observedHash = sha(shot);
          else {
            fs.writeFileSync(path.join(dir, name), shot, { flag: 'wx' });
            entry.snapshot = { name, sha256: sha(shot) };
          }
        } else if (report.syncActions && action.action === 'wait') {
          // A route uses absolute times. Do not accumulate the overhead of
          // previous screenshots, hit tests and mouse events in each wait.
          const until = scheduled + action.ms;
          const next = plan.steps[i+1];
          if (next && ['tap', 'drag'].includes(next.action)) {
            const lead = viewport.dpr > 1 ? 180 : 110;
            if (until - now() > lead) await wait(until - now() - lead, undefined, { signal });
            await preparePointer(page, next, viewport, signal);
            prepared = next;
          }
          if (until > now()) await wait(until - now(), undefined, { signal });
        } else {
          await step(page, action, viewport, signal, offline ? video : null, report.channel, entry, prepared === action);
        }
        scheduled += action.ms || 0;
        const { events, errors, input } = await observe(page);
        data.events = events;
        assert(!errors.length, '游戏运行错误：' + errors[0], 409);
        if (report.syncActions && ['tap', 'drag'].includes(action.action)) {
          expectedInputs += 2;
          let receipt = input;
          if (receipt.count < expectedInputs) {
            await page.waitForFunction(n => window.routeInput.length >= n, expectedInputs,
              { polling: 16, timeout: 750 }).catch(() => {});
            receipt = (await observe(page)).input;
          }
          confirmInput(entry, receipt, expectedInputs);
        }
        entry.passed = true;
        data.steps.passed++;
      } catch (e) {
        ensureOpen(signal);
        entry.error = safeError(e);
        throw new AppError(`第 ${number} 步失败 · ${entry.error}`, 409);
      } finally {
        if (entry.end == null) entry.end = now();
        else entry.completedAt = now();
      }
    }
    if (offline) {
      await video.advance(Math.max(0, spec.duration * 1000 - video.elapsed()));
    } else if (record && spec) {
      while (video.elapsed() < spec.duration * 1000) {
        ensureOpen(signal);
        video.check();
        const remaining = spec.duration * 1000 - video.elapsed();
        notify(status, `正在录制 ${spec.quality} · 已录 ${Math.floor(video.elapsed()/1000)} / ${spec.duration} 秒`,
          plan.steps.length, { elapsedMs: Math.round(video.elapsed()), targetMs: spec.duration * 1000 });
        await wait(Math.min(500, Math.max(1, Math.ceil(remaining))), undefined, { signal });
      }
    } else {
      await wait(record ? 600 : 200, undefined, { signal });
    }
    if (video) {
      notify('encoding', '正在保存 MP4 文件', plan.steps.length);
      const output = video;
      video = null;
      const encoded = await output.finish();
      report.video = {
        ...encoded, width: Math.ceil(plan.width / 2) * 2, height: Math.ceil(plan.height / 2) * 2,
      };
    }
    const after = await observe(page);
    data.events = after.events;
    assert(!after.errors.length, '游戏运行错误：' + after.errors[0], 409);
    data.ok = true;
  } finally {
    if (report.syncActions) data.timing = routeTiming(data.trace, plan);
    data.gameplayMs = offline && data.video ? data.video.durationMs : now();
    if (video) await video.finish(true).catch(() => {});
    const last = await observe(page).catch(() => null);
    if (last) data.events = last.events;
    data.endingReached = endingReached(data.events, report.channel);
    data.durationMs = data.video?.durationMs || data.gameplayMs;
    await page.context().close().catch(() => {});
  }
}

function run({ project, job, channel, plan, record = false, savePlan = true, onUpdate, signal, video, syncActions = false }) {
  const item = target(project, job, channel);
  const projectId = project.id;
  assert(!statuses.get(projectId)?.controller, '本工程正在试玩，请等待完成或取消', 409);
  assert(typeof record === 'boolean', '录制选项无效');
  ensureOpen(signal);
  plan = normalizePlan(plan || getPlan(projectId));
  const spec = video == null ? null : exportSpec(video, plan);
  assert(!spec || record, '导出视频必须选择录制');
  const id = shortId();
  const root = folder(projectId);
  const dir = path.join(root, id);
  fs.mkdirSync(dir);
  if (savePlan) putPlan(projectId, plan);
  const report = {
    schemaVersion: 'playcraft.playtest-cli.v1', command: 'playtest run', mode: record ? 'record' : 'dry-run',
    implementation: 'playcraft-local', id, projectId, jobId: job.id, channel: item.id, created: Date.now(),
    sourceHash: job.sourceHash, artifactHash: item.sha256, plan, recordingSpec: spec, ok: false, endingReached: false,
    steps: { passed: 0, total: plan.steps.length }, viewport: viewSpec(plan), durationMs: 0,
  };
  if (syncActions && !record) report.syncActions = true;
  const task = { controller: new AbortController() };
  statuses.set(projectId, task);
  const abort = () => task.controller?.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const local = task.controller.signal;
  const notify = (status, detail, passed = 0, timing = {}) => {
    report.status = status;
    task.progress = { id, jobId: job.id, channel: item.id, status, detail, passed,
      total: plan.steps.length, created: report.created, mode: report.mode, ...timing };
    try { onUpdate?.({ ...task.progress }); } catch { /* Subscriber errors must not change task outcome. */ }
  };
  notify('checking', '计划已校验，等待本机浏览器');
  const pending = path.join(dir, 'pending.json');
  return (async () => {
    try {
      jsonWrite(pending, report);
      const html = render(job, item.id);
      await withBrowser(async browser => {
        const options = { notify, signal: local };
        if (record) {
          report.dryRun = { ok: false };
          await play(browser, html, report, report.dryRun, dir, { ...options, preliminary: true, record: false });
          ensureOpen(local);
        }
        await play(browser, html, report, report, dir, { ...options, record });
      }, local, spec ? 1 : plan.dpr, report.syncActions);
      ensureOpen(local);
      report.ok = !record || !!report.video;
      report.status = 'completed';
    } catch (e) {
      if (record && report.dryRun?.steps && !report.dryRun.ok) {
        const { steps, viewport, endingReached, durationMs } = report.dryRun;
        Object.assign(report, { steps, viewport, endingReached, durationMs });
      }
      report.status = local.aborted ? 'cancelled' : 'failed';
      report.ok = false;
      report.error = local.aborted ? '试玩已取消' : safeError(e);
    }
    try {
      report.finished = Date.now();
      jsonWrite(path.join(dir, 'report.json'), report);
      if (isFile(pending)) fs.unlinkSync(pending);
      notify(report.status, report.error || (record ? '视频已保存' : '试跑完成'), report.steps.passed);
      return summary(report);
    } catch {
      notify('failed', '无法保存试玩报告，请检查可用空间和文件夹权限', report.steps.passed);
      throw new AppError(task.progress.detail, 500);
    } finally {
      signal?.removeEventListener('abort', abort);
      task.controller = null;
    }
  })();
}
function cancel(projectId, id) {
  const task = statuses.get(projectId);
  assert(task?.progress.id === id && task.controller && !terminal.has(task.progress.status), '找不到进行中的试玩', 409);
  task.controller.abort();
  return task.progress;
}
function hasRunningTask() {
  return Array.from(statuses.values()).some(task => !!task.controller);
}
function shutdown() {
  for (const task of statuses.values()) task.controller?.abort();
}
function snapshotBytes(projectId, id, number, jobId) {
  assert(Number.isInteger(number) && number >= 1 && number <= MAX_STEPS, '无效的试玩步骤');
  const report = readReport(projectId, id);
  assert(report.jobId === jobId, '快照不属于本次构建', 403);
  const name = 'step-' + number + '.jpg';
  const expected = report.trace?.find(t => t.step === number && t.snapshot?.name === name)?.snapshot?.sha256;
  const file = path.join(folder(projectId, id), name);
  assert(expected && isFile(file) && fs.statSync(file).size <= 5*1024*1024, '未找到对应的试玩快照', 404);
  const data = fs.readFileSync(file);
  assert(sha(data) === expected && data.subarray(0,3).toString('hex') === 'ffd8ff','试玩快照已改变。',409);
  return data;
}
function media(ctx, id, name) {
  const report = readReport(ctx.project.id, id);
  if (name === 'report.json') return ctx.json(report);
  const video = name === 'playtest.mp4';
  if (video && report.recordingUnavailable) throw new AppError(report.error, 409);
  const expected = video ? report.ok && report.video?.sha256
    : name === 'cover.jpg' ? report.coverHash
    : report.trace?.find(t => t.snapshot?.name === name)?.snapshot?.sha256;
  const file = path.join(folder(ctx.project.id, id), name);
  assert(expected && isFile(file), '找不到这份试玩文件', 404);
  const data = fs.readFileSync(file);
  assert(expected === sha(data), '试玩文件已改变，请重新录制。', 409);
  if (ctx.url.searchParams.has('download')) return ctx.download(id + '-' + name, data);
  if (!video) return ctx.send('image/jpeg', data);
  const headers = { 'Accept-Ranges': 'bytes', 'Content-Length': String(data.length) };
  const range = ctx.req.headers.range;
  if (!range) return ctx.send('video/mp4', data, 200, headers);
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  const start = match?.[1] ? Number(match[1]) : Math.max(0, data.length - Number(match?.[2]));
  const end = match?.[1] && match[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1;
  if (!match || !Number.isSafeInteger(start) || start > end || start >= data.length) {
    return ctx.send('video/mp4', Buffer.alloc(0), 416, { 'Content-Range': 'bytes */' + data.length });
  }
  return ctx.send('video/mp4', data.subarray(start, end + 1), 206, {
    ...headers, 'Content-Range': 'bytes ' + start + '-' + end + '/' + data.length,
    'Content-Length': String(end - start + 1),
  });
}
async function handle(ctx) {
  const { req, op, project, url, data, json } = ctx;
  const projectId = project.id;
  const find = id => data.jobs.find(j => j.id === (id || project.previewId) && j.projectId === projectId);
  if (req.method === 'GET') {
    if (op === 'list') return json({ runs: listRuns(projectId), active: publicStatus(projectId) });
    if (op === 'state') return json({ active: publicStatus(projectId) });
    if (op === 'plan') return json({ plan: getPlan(projectId) });
    if (op === 'cover') {
      const job = find(url.searchParams.get('job'));
      const channel = url.searchParams.get('channel');
      const data = await cover({ project, job, channel });
      return ctx.send('image/jpeg', data);
    }
    const m = /^runs\/([a-f0-9]{12})\/(report\.json|cover\.jpg|playtest\.mp4|step-\d{1,3}\.jpg)$/.exec(op);
    if (m) return media(ctx, m[1], m[2]);
  }
  if (req.method === 'POST') {
    const args = await ctx.body(65536);
    if (op === 'check') return json({ ok: true, plan: normalizePlan(args.plan) });
    if (op === 'plan') return json({ plan: putPlan(projectId, args.plan) });
    if (op === 'cancel') return json({ active: cancel(projectId, args.id) });
    if (op === 'run' || op === 'export') {
      const exporting = op === 'export';
      const promise = run({ project, job: find(args.jobId), channel: args.channel, plan: args.plan,
        record: exporting || args.record, video: exporting ? args.video || {} : null,
        savePlan: !exporting || args.savePlan !== false });
      promise.catch(() => {}); // Progress includes the error even if its file cannot be persisted.
      return json({ active: publicStatus(projectId) }, 202);
    }
  }
  throw new AppError('找不到对应的试玩操作', 404);
}
module.exports = { bridge, normalizePlan, expectation, matchEvent, endingReached, exportSpec, getPlan, putPlan, listRuns, readReport, snapshotBytes, run, cancel, publicStatus, hasRunningTask, shutdown, cover, handle };
