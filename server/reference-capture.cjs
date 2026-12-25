'use strict';

const { performance } = require('node:perf_hooks');
const { randomUUID } = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');
const { chromium } = require('playwright-core');
const { PNG } = require('playwright-core/lib/utilsBundle');
const { AppError, assert } = require('./project.cjs');
const browserTools = require('../scripts/browser.cjs');
const { htmlSource, buildSource, bundleSource } = require('./reference-capture-source.cjs');
const { observeTextures } = require('./reference-usage.cjs');

const host = 'https://playcraft-capture.invalid/';
const example = [
  { type: 'tap', x: .5, y: .76, atMs: 350 },
  { type: 'tap', x: .5, y: .5, atMs: 1150 },
  { type: 'drag', x: .28, y: .55, toX: .72, toY: .5, atMs: 2000 },
];

function normalize(options, journey = false) {
  const maxMs = journey ? 95000 : 30000;
  const maxActions = journey ? 60 : 12;
  assert(options && typeof options === 'object' && !Array.isArray(options), '采集设置必须是对象。');
  const { width = 390, height = 844, signal, readyMs = 0 } = options;
  assert(Number.isInteger(readyMs) && readyMs >= 0 && readyMs <= 10000, '启动等待时间必须是 0 至 10000 的整数毫秒。');
  assert([width, height].every(n => Number.isInteger(n) && n >= 100 && n <= 2160) &&
    width * height <= 4200000, '宽高应为 100 至 2160 的整数，单帧最多 420 万像素。');
  assert(signal === undefined || signal instanceof AbortSignal, '无效的取消信号。');
  let { times, actions } = options;
  if (times !== undefined) {
    assert(Array.isArray(times) && times.length && times.length <= 16, '需要 1 至 16 个采集时间点。');
    times = [...times];
    assert(times.every((t, i) => Number.isInteger(t) && t >= 0 && t <= maxMs && (!i || times[i-1] < t)),
      '采集时间应为 0 至 ' + maxMs + ' 毫秒的递增整数。');
  }
  if (actions === undefined)
    actions = example.filter(a => !times || a.atMs + (a.type === 'tap' ? 110 : 350) < times.at(-1));
  assert(Array.isArray(actions) && actions.length <= maxActions, '采集动作最多 ' + maxActions + ' 个。');
  let end = 0;
  actions = [...actions].map((a, i) => {
    assert(a && (a.type === 'tap' || a.type === 'drag'), '仅支持 tap 和 drag 采集动作。');
    const drag = a.type === 'drag';
    const point = drag ? { x: a.x, y: a.y, toX: a.toX, toY: a.toY } : { x: a.x, y: a.y };
    assert(Object.values(point).every(n => Number.isFinite(n) && n >= 0 && n <= 1),
      '第 ' + (i + 1) + ' 个采集动作需要 0 至 1 的相对坐标。');
    const { atMs = end + 350, durationMs = drag ? 350 : 110 } = a;
    assert(Number.isInteger(durationMs) && durationMs >= (drag ? 80 : 1) && durationMs <= 2000,
      '点击时长应为 1 至 2000 毫秒，拖动应为 80 至 2000 毫秒。');
    assert(Number.isInteger(atMs) && atMs >= end && atMs + durationMs <= maxMs,
      '采集动作应按先后顺序排列、互不重叠，并在 ' + maxMs + ' 毫秒内结束。');
    end = atMs + durationMs;
    return { type: a.type, ...point, atMs, durationMs };
  });
  if (!times) {
    times = actions.length ? [0, ...actions.map((a, i) =>
      Math.min(a.atMs + a.durationMs + 320, actions[i + 1]?.atMs ?? maxMs))] : [0, 750, 1800];
  }
  assert(width * height * times.length <= 32000000, '本次采集总计超过 3200 万像素，请减少帧数或分辨率。', 413);
  return { width, height, actions, times, signal, readyMs, duration: Math.max(times.at(-1), end) };
}

// The host accepts a small vocabulary of observations. It never acts on a
// message, accepts arbitrary page text, or exposes a Node binding to the game.
function observeGame(token) {
  if (parent === window) {
    const log = window.captureLog = { events: [], since: performance.now() };
    addEventListener('message', ({ data, source }) => {
      if (log.events.length >= 256 || source !== document.querySelector('iframe')?.contentWindow ||
          !data || typeof data.type !== 'string') return;
      let name;
      if (data.type === 'trackingEvent') {
        name = data.event;
        if (typeof name !== 'string' || /^(?:pointer\w*|click|open|link|download|blocked:.*)$/.test(name)) return;
      }
      else if (data.type === 'captureHost' && data.token === token) name = data.name;
      else if (/^playcraft\w{1,60}$/.test(data.type)) name = data.type;
      if (typeof name !== 'string' || !/^[\w:.-]{1,80}$/.test(name)) return;
      const channel = typeof data.channel === 'string' && /^[\w-]{1,40}$/.test(data.channel) ?
        data.channel : undefined;
      log.events.push({ name, source: data.type, channel, atMs: Math.round(performance.now() - log.since) });
    });
    return;
  }
  const send = name => parent.postMessage({ type: 'captureHost', token, name }, '*');
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click']) {
    addEventListener(type, e => {
      if (!e.isTrusted) return;
      send(type);
    }, true);
  }
  addEventListener('click', e => {
    const link = e.composedPath().find(n => n instanceof HTMLAnchorElement || n instanceof HTMLAreaElement);
    if (link && (link.hasAttribute('href') || link.hasAttribute('download'))) {
      e.preventDefault();
      send(link.hasAttribute('download') ? 'download' : 'link');
    }
  }, true);
  addEventListener('securitypolicyviolation', e => {
    if (e.isTrusted) send('blocked:' + e.effectiveDirective);
  });
  window.open = () => { send('open'); return null; };
  // WebRTC can use transports which URL request routing does not cover.
  for (const api of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport',
    'showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) {
    Object.defineProperty(window, api, { value: undefined, configurable: false });
  }
}

function documentHeaders(csp) {
  return {
    'Content-Security-Policy': csp,
    'Permissions-Policy': [
      'accelerometer', 'autoplay', 'camera', 'clipboard-read', 'clipboard-write', 'display-capture',
      'fullscreen', 'geolocation', 'gyroscope', 'hid', 'local-fonts', 'magnetometer', 'microphone',
      'midi', 'payment', 'publickey-credentials-get', 'screen-wake-lock', 'serial', 'usb', 'xr-spatial-tracking',
    ].map(key => key + '=()').join(', '),
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'X-DNS-Prefetch-Control': 'off', 'Cache-Control': 'no-store',
  };
}

// Touch-only mobile playables never see a mouse gesture. Prefer the existing
// pointer/mouse path for mixed listeners (including Cocos) to avoid duplicate
// game actions. Never dispatch synthetic DOM events into the page.
function prefersTouch(source) {
  const scripts = [source.html];
  for (const file of source.assets.values()) {
    if (file.contentType === 'text/javascript') scripts.push(file.body);
  }
  const contains = names => scripts.some(bytes => names.some(name => bytes.includes(name)));
  return contains(['touchstart', 'touchmove', 'touchend']) &&
    !contains(['pointerdown', 'pointermove', 'mousedown', 'mousemove']);
}

async function isolate(browser, source, plan, notes) {
  // A package can refer to resources via both ./assets and /assets. Only the
  // initial top-level navigation serves the wrapper, never a child fetch.
  const base = source.entry ? host : host + 'game/';
  const entry = base + encodeURIComponent(source.entry || 'index.html');
  const hasTouch = prefersTouch(source);
  const context = await browser.newContext({
    viewport: { width: plan.width, height: plan.height }, deviceScaleFactor: 1,
    offline: true, acceptDownloads: false, permissions: [], serviceWorkers: 'block', hasTouch,
  });
  const wrapper = '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><style>body{margin:0;overflow:hidden}' +
    'iframe{display:block;width:100vw;height:100vh;border:0}</style>' +
    '<iframe sandbox="allow-scripts" src="' + entry + '"></iframe>';
  const outer = documentHeaders("default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; frame-src " + entry);
  const assets = 'data: blob:' + (source.assets.size || source.entry ? ' ' + base : '');
  const inner = documentHeaders([
    "sandbox allow-scripts", "default-src 'none'", "base-uri 'none'", "form-action 'none'",
    "frame-ancestors 'self'", "worker-src 'none'", "object-src 'none'", "frame-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval' " + assets, "style-src 'unsafe-inline' " + assets,
    'connect-src ' + assets, 'img-src ' + assets, 'media-src ' + assets, 'font-src ' + assets,
  ].join('; '));
  await context.addInitScript(observeGame, randomUUID());
  let main = false, game = false, requests = 0, left = 192 * 1024 * 1024;
  await context.route('**/*', async route => {
    const req = route.request();
    const url = req.url();
    const respond = options => route.fulfill(options).catch(() => {});
    if (req.method() === 'GET' && req.isNavigationRequest()) {
      const contentType = 'text/html; charset=utf-8';
      if (!main && url === host) {
        main = true;
        return respond({ body: wrapper, contentType, headers: outer });
      }
      if (main && !game && url === entry) {
        game = true;
        return respond({ body: source.html, contentType, headers: inner });
      }
    }
    if (game && req.method() === 'GET' && !req.isNavigationRequest() && url.startsWith(base) &&
      ++requests <= 4096 && url.length <= 4096) {
      let key;
      try { key = decodeURIComponent(url.slice(base.length).split(/[?#]/)[0]); } catch {}
      const asset = source.assets.get(key);
      if (asset && (left -= asset.body.length) >= 0) {
        return respond({ ...asset, headers: {
          'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        } });
      }
    }
    if (req.isNavigationRequest()) notes.add('已拦截页面跳转。');
    else if (url.startsWith(base)) notes.add((source.entry ? '资源包' : '构建') + '内有资源缺失、超限或文件类型不受支持。');
    else notes.add('已阻止访问隔离范围以外的资源。');
    return route.abort('blockedbyclient').catch(() => {});
  });
  await context.routeWebSocket('**/*', socket => {
    notes.add('已阻止 WebSocket 连接。');
    socket.close().catch(() => {});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  page.on('dialog', d => d.dismiss().catch(() => {}));
  page.on('filechooser', f => f.setFiles([]).catch(() => {}));
  page.on('download', d => { notes.add('已阻止下载。'); d.cancel().catch(() => {}); });
  page.on('popup', p => { notes.add('已阻止弹窗。'); p.close().catch(() => {}); });
  page.on('pageerror', error => {
    // Playwright's serviceWorkers:block hook probes navigator.serviceWorker.
    // Chromium already denies the getter to opaque sandboxed documents.
    if (!/serviceWorker.*Service worker is disabled because the context is sandboxed/.test(error.message))
      notes.add('页面脚本报告运行错误，请结合画面和交互事件核对。');
  });
  await page.goto(host, { timeout: 12000 });
  const child = page.frames().find(f => f.url() === entry);
  assert(child && game, '未能加载隔离的游戏画面。', 409);
  return { page, child, entry, touch: hasTouch ? await context.newCDPSession(page) : null };
}

async function photo(page, plan) {
  const bytes = await page.screenshot({ type: 'png', scale: 'css', timeout: 4500 });
  const { width, height, data } = PNG.sync.read(bytes);
  assert(width === plan.width && height === plan.height, '截图尺寸异常。', 409);
  // Inspect the composited image. A canvas element alone says nothing about
  // whether WebGL actually succeeded, and its pixels may be cross-origin.
  let varied = 0;
  for (let i = 4; i < data.length; i += 4) {
    if (Math.abs(data[i] - data[0]) + Math.abs(data[i+1] - data[1]) + Math.abs(data[i+2] - data[2]) > 8)
      varied++;
    if (varied >= 32) break;
  }
  return { bytes, uniform: varied < 32 };
}

async function ready(page, child, plan, signal) {
  // The caller may request a minimum settling time after navigation. Count
  // the existing SDK wait towards that minimum, inside the same total budget.
  const start = performance.now();
  const end = start + Math.max(8500, plan.readyMs);
  const cocos = await child.evaluate(() =>
    !!document.querySelector('#GameCanvas') || document.title.startsWith('Cocos Creator'));
  if (cocos) {
    // The SDK posts init before Cocos has necessarily attached its listeners.
    const limit = performance.now() + 4000;
    while (performance.now() < limit) {
      if (await page.evaluate(() => window.captureLog.events.some(e => e.name === 'playcraftInit'))) break;
      await wait(80, undefined, { signal });
    }
  }
  await wait(Math.max(cocos ? 1000 : 120, Math.ceil(start + plan.readyMs - performance.now())), undefined, { signal });
  do {
    const frame = await photo(page, plan);
    if (!frame.uniform) return;
    await wait(220, undefined, { signal });
  } while (performance.now() < end);
  throw new AppError('启动超时，仅检测到空白或单色画面。请检查 HTML 入口、随附资源、脚本和 WebGL 是否正常。', 409);
}

// Split gestures so a requested frame in the middle of a drag is actually
// sampled there. At equal timestamps we finish the last gesture, take the
// frame and then start the next gesture, including a possible t=0 baseline.
function timeline(plan) {
  const steps = plan.times.map(atMs => ({ kind: 'frame', atMs, order: 2 }));
  for (const a of plan.actions) {
    const { atMs, durationMs, x, y } = a;
    steps.push({ kind: 'down', atMs, x, y, order: 3, action:a });
    if (a.type === 'drag') {
      const count = Math.ceil(durationMs / 20);
      for (let i = 1; i <= count; i++) {
        const t = i / count;
        steps.push({ kind: 'move', atMs: atMs + Math.round(durationMs * t), last:i===count,
          x: x + (a.toX - x) * t, y: y + (a.toY - y) * t, order: 0 });
      }
    }
    steps.push({ kind: 'up', atMs: atMs + durationMs, x: a.toX ?? x, y: a.toY ?? y, order: 1, action:a });
  }
  return steps.sort((a, b) => a.atMs - b.atMs || a.order - b.order);
}

async function run(browser, source, plan, signal) {
  const notes = new Set(source.warnings);
  const { page, child, entry, touch } = await isolate(browser, source, plan, notes);
  await ready(page, child, plan, signal);
  const { width, height, actions } = plan;
  const frames = [];
  await page.evaluate(() => {
    const log = window.captureLog;
    log.since = performance.now();
    for (const event of log.events) event.atMs = 0;
  });
  const zero = performance.now();
  let left = 80 * 1024 * 1024, lag = 0, skippedMoves = 0;
  const checkLocation = () => assert(child.url() === entry && page.url() === host && !child.isDetached(),
    '试玩画面尝试离开隔离页，已停止采集。', 409);
  const steps=timeline(plan);
  for (const [i, step] of steps.entries()) {
    const { kind, atMs } = step;
    signal.throwIfAborted();
    // The renderer may be late after a slow frame. Only coalesce interior
    // moves of the same drag. Preserve every down/up, endpoint and photo.
    if(kind==='move'&&!step.last&&steps[i+1]?.kind==='move'&&
        performance.now()>=zero+steps[i+1].atMs+lag){skippedMoves++;continue}
    const delay = zero + atMs + (kind === 'move' || kind === 'up' ? lag : 0) - performance.now();
    if (delay > 0) await wait(delay, undefined, { signal });
    checkLocation();
    const actualAtMs = Math.round(performance.now() - zero);
    if (kind === 'frame') {
      const [frame] = await Promise.all([photo(page, plan), plan.usage?.sample(child, atMs, actualAtMs),
        plan.telemetry?.sample(child,atMs,actualAtMs)]);
      assert((left -= frame.bytes.length) >= 0, '本次 PNG 总量超过 80 MiB。', 413);
      frames.push({ atMs, actualAtMs, ...frame });
    } else {
      // Optional in-process verifier, never derived from an HTTP payload.
      // Recorded video/HTML comparisons always use the original fixed gestures.
      const tap = step.action?.type==='tap' ? step.action : null;
      if(tap && kind==='down' && plan.resolveTap){
        const point=plan.resolveTap({...tap},frames.at(-1)?.bytes);
        if(point){
          assert([point.x,point.y].every(v=>Number.isFinite(v)&&v>=0&&v<=1),'无效的画面标记。');
          tap.x=point.x;tap.y=point.y;
        }
      }
      const x = Math.min(width - 1, Math.round(width * (tap||step).x));
      const y = Math.min(height - 1, Math.round(height * (tap||step).y));
      if (touch) {
        await touch.send('Input.dispatchTouchEvent', {
          type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[kind],
          touchPoints: kind === 'up' ? [] : [{ x, y, id: 0 }],
        });
      } else if (kind === 'up') await page.mouse.up();
      else {
        await page.mouse.move(x, y);
        if (kind === 'down') await page.mouse.down();
      }
      if (kind === 'down') {
        lag = Math.max(0, performance.now() - zero - atMs);
      }
    }
  }
  checkLocation();
  const events = await page.evaluate(() => window.captureLog.events);
  const down=events.filter(e=>e.source==='captureHost'&&e.name==='pointerdown');
  const up=events.filter(e=>e.source==='captureHost'&&e.name==='pointerup');
  const timing={skippedMoves,pressed:down.length,released:up.length,
    maxPressDelayMs:Math.max(0,...down.slice(0,actions.length).map((e,i)=>e.atMs-actions[i].atMs)),
    maxReleaseDelayMs:Math.max(0,...up.slice(0,actions.length).map((e,i)=>e.atMs-actions[i].atMs-actions[i].durationMs)),
    maxFrameDelayMs:Math.max(0,...frames.map(f=>f.actualAtMs-f.atMs))};
  if(actions.length&&(up.length!==actions.length||down.length!==actions.length))
    notes.add('触摸记录不完整，无法确认全部操作。');
  if(timing.maxPressDelayMs>250||timing.maxReleaseDelayMs>250)notes.add('本次触摸偏离计划超过 250 毫秒，请复核手势和响应。');
  if (events.length >= 256) notes.add('已达到本次 256 条事件记录上限。');
  if (events.some(e => e.name.startsWith('blocked:'))) notes.add('隔离策略已阻止部分脚本、资源或页面请求。');
  if (events.some(e => ['open', 'link', 'download'].includes(e.name))) notes.add('已拦截页面打开链接或下载的请求。');
  if (actions.length && !events.some(e => e.source === 'captureHost' && e.name === 'pointerdown'))
    notes.add('未观察到页面接收指针按下事件。');
  if (frames.some(f => f.uniform)) notes.add('部分采样时刻仅见单色画面。');
  assert(frames.some(f => !f.uniform), '采集时仅见空白或单色画面。', 409);
  if (frames.length > 1 && frames.every(f => f.bytes.equals(frames[0].bytes)))
    notes.add('各帧画面相同，无法确认操作是否改变了画面。');
  if (frames.some(f => f.actualAtMs - f.atMs > 150))
    notes.add('部分截图开始时间比计划晚 150 毫秒以上，请以实际时间为准。');
  return {
    width, height, frames, actions, events, timing, warnings: [...notes], pointerType: touch ? 'touch' : 'mouse',
    ...(plan.telemetry && {telemetry:plan.telemetry.result()}),
    ...(plan.usage && { textureUsage: plan.usage.result() }),
    ...(source.artifact && { artifact: source.artifact }),
  };
}

async function launch() {
  const executablePath = browserTools.browserPath();
  assert(executablePath, '未找到 Chrome 或 Edge，请安装浏览器或设置 CHROME_PATH。', 503);
  try {
    return await chromium.launch({
      executablePath, headless: true, chromiumSandbox: true, timeout: 11000,
      ignoreDefaultArgs: ['--disable-popup-blocking', '--disable-ipc-flooding-protection', '--disable-hang-monitor'],
      args: [
        '--mute-audio', '--disable-audio-output', '--disable-background-networking', '--disable-sync',
        '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://offline.invalid:9',
        '--proxy-bypass-list=<-loopback>', '--disable-quic', '--disable-dns-prefetch',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--enable-webgl',
        '--js-flags=--max-old-space-size=256', '--renderer-process-limit=3',
      ],
    });
  } catch {
    throw new AppError('无法启动带沙盒的 Chrome 或 Edge。请检查安装、CHROME_PATH 及浏览器启动权限。', 503);
  }
}

let running = 0;
async function capture(sourceFor, input, options, resolveTap, journey = false) {
  const plan = normalize(options, journey);
  if(options.observeScene===true)plan.telemetry=require('./replica-telemetry.cjs').createTelemetry();
  if (sourceFor === buildSource && options.observeTextures !== undefined)
    plan.usage = observeTextures(options.observeTextures);
  if(typeof resolveTap==='function')plan.resolveTap=resolveTap;
  plan.signal?.throwIfAborted();
  assert(running < 2, '隔离采集浏览器繁忙，请稍后重试。', 429);
  running++;
  const controller = new AbortController();
  const { signal } = controller;
  const stop = () => controller.abort(plan.signal.reason);
  const timer = setTimeout(() => controller.abort(new AppError('隔离试玩超时，已停止采集。', 408)),
    26000 + plan.duration);
  plan.signal?.addEventListener('abort', stop, { once: true });
  let browser;
  try {
    const source = sourceFor(input);
    browser = await launch();
    signal.throwIfAborted();
    return await Promise.race([
      run(browser, source, plan, signal),
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
    ]);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof AppError) throw error;
    throw new AppError('隔离浏览器未能完成采集，页面可能无响应、崩溃或资源超限。', 409);
  } finally {
    clearTimeout(timer);
    plan.signal?.removeEventListener('abort', stop);
    await browser?.close().catch(() => {});
    running--;
  }
}

const captureHtml = (bytes, options = {}) => capture(htmlSource, bytes, options);
const captureBuild = (buildDir, options = {}, resolveTap) => capture(buildSource, buildDir, options, resolveTap);
const captureBundle = (bundle, options = {}) => capture(bundleSource, bundle, options);
// Only a normalized reference route can use the extended budget. General
// surveys, uploads and short comparison plans keep the 30s / 12 action limit.
function captureJourney(bytes, packed, row, signal) {
  const {width,height,readyMs,actions,snapshots:times} = require('./replica-routes.cjs').normalize([row])[0];
  const options = {width,height,actions,times,readyMs,signal,observeScene:true};
  if (packed) return capture(bundleSource, require('./reference-package.cjs').unpackPackage(bytes), options, null, true);
  return capture(htmlSource, bytes, options, null, true);
}
module.exports = { captureHtml, captureBuild, captureBundle, captureJourney };
