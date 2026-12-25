'use strict';

// Only isolated Chromium renders the supplied input. No local server, user
// profile, external SDK, download or outbound browser connection.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { root, sha } = require('../server/project.cjs');
const { captureHtml, captureBuild } = require('../server/reference-capture.cjs');
const { compareFrames } = require('../server/reference-compare.cjs');
const { buildSource } = require('../server/reference-capture-source.cjs');
const { browserPath } = require('./browser.cjs');
const { chromium } = require('playwright-core');
const { PNG } = require('playwright-core/lib/utilsBundle');
const { setTimeout: delay } = require('node:timers/promises');
const { randomUUID } = require('node:crypto');
const dest = path.join(root, '.local', 'rescue-play');
fs.mkdirSync(dest, { recursive: true });
assert(!fs.lstatSync(dest).isSymbolicLink());
const output = fs.mkdtempSync(path.join(dest, 'run-'));
const option = (key, fallback) => {
  const i = process.argv.indexOf('--' + key);
  return i === -1 ? fallback : process.argv[i + 1];
};
const mode = option('mode', 'both');
const source = option('file', process.env.PLAYCRAFT_COCOS_HTML);
const build = option('build', mode === 'reference' ? '000000000000' : '');
const sandboxBuild = process.argv.includes('--sandbox-build');
const isolated = option('isolated');
assert(!isolated||!sandboxBuild&&/^html-[A-Za-z0-9_-]{6}$/.test(isolated),'仅允许指定工作台独立 HTML 复刻测试目录。');
const baseline = option('baseline');
const width = Number(option('width', '360'));
const height = Number(option('height', '640'));
const plan = option('plan', 'initial');
const readyMs = Number(option('ready-ms', '5100'));
assert(Number.isInteger(readyMs) && readyMs >= 0 && readyMs <= 10000);
const scale = Math.min(width / 360, height / 640);
const left = (width - 360 * scale) / 2;
const top = (height - 640 * scale) / 2;
const projectX = x => left + x * scale;
const projectY = y => top + y * scale;
function steps(points, spacing = 1150) {
  const normalize = (v,project,dimension) => (plan === 'manual' ? v :
    plan === 'download' ? v * scale : project(v)) / dimension;
  const actions = points.map(([x, y, toX, toY], i) => ({
    type: toX === undefined ? 'tap' : 'drag', atMs: 450 + spacing * i,
    x: normalize(x,projectX,width), y: normalize(y,projectY,height),
    ...(toX === undefined ? { durationMs: 95 } : {
      toX: normalize(toX,projectX,width), toY: normalize(toY,projectY,height), durationMs: 420 }),
  }));
  return { actions, times: [0, ...actions.map(a => a.atMs + a.durationMs + 440), actions.at(-1).atMs + 2650] };
}
// Paths are recorded in the reference's 360x640 CSS pixel coordinates.
const opening = [[292,333,217,333],[180,408],[330,558,255,558],[255,521,330,371],
  [142,558,142,408],[217,558,330,483],[142,521,292,521]];
const second = [[292,542,29,354],[217,542,67,467],[104,579,217,579],[29,504,29,429],
  [329,429,217,542],[142,504,217,542],[29,579,329,392],[329,467,67,542]];
function bothStages() {
  const actions = steps(opening,3600).actions;
  const times = [0,3100,6800,11000,14600,18200,21800,22800,24000,25200,26500,27800,29300];
  const add = (point, atMs) => actions.push({ ...steps([point]).actions[0], atMs });
  add([178,430],28500);
  let next = 30100;
  const chains = [10,6,8,7,1,3,3,2];
  second.forEach((point,i) => {
    add(point,next);
    next += 1020 + 360 * chains[i];
    times.push(next - 320);
  });
  times.push(54080,55820,57560,61500,63400,65000);
  add([180,449],62500);
  return { actions, times };
}
const plans = {
  initial: { times: [0, 1000, 2700], actions: [] },
  tutorial: { ...steps([[217, 334], [292, 334]]), times: [0,660,1160,1950,2510,3300,4700,6800] },
  swipe: { ...steps([[292,334,217,334]]), times: [0,610,780,1040,1420,2300,3600,5600] },
  reverse: { ...steps([[217,334,292,334]]), times: [0,610,780,1040,1420,2300,3600,5600] },
  download: { ...steps([[42,27]]), times: [0,850,2100,4000] },
  ordinary: steps([[62,421],[46,190],[221,209],[217,334],[135,600]]),
  idle: { times: [0, 4000, 10000, 16000, 24000, 29900], actions: [] },
  timeout: { ...steps([[292,334,217,334]]), times: [0,3400,20000,45000,51000,57000,59700,60700,62000,64000,68000,73000] },
  victory: bothStages(),
};
plans.timeout.actions.push({ ...steps([[180,449]]).actions[0], atMs: 69800 });
// The original has no retry control. Verify the local edition's extra control
// separately so it cannot change the original-versus-build timeline.
plans.retry = {
  times: [...plans.victory.times, 68000, 70000, 74300, 76400],
  actions: [...plans.victory.actions.slice(0,-1),
    { ...steps([[180,519]]).actions[0], atMs: 66200 },
    { ...steps([[292,334,217,334]]).actions[0], atMs: 70600 }],
};
plans.retryTimeout = {
  times: [...plans.timeout.times, 76600, 78600, 82700, 84800],
  actions: [...plans.timeout.actions.slice(0,-1),
    { ...steps([[180,519]]).actions[0], atMs: 74500 },
    { ...steps([[292,334,217,334]]).actions[0], atMs: 79000 }],
};
if (option('moves')) plans.manual = steps(option('moves').split('|').map(p => p.split(',').map(Number)),
  Number(option('spacing', '1150')));
assert(['both', 'reference', 'build'].includes(mode) && /^[a-f\d]{12}$/.test(build) && Object.hasOwn(plans, plan));
assert(!plan.startsWith('retry') || mode === 'build', '原件无重试按钮，重试测试仅适合 --mode build。');
assert(!baseline || (/^run-[a-z0-9]{6}$/i.test(baseline) && mode === 'both'));
const options = { width, height, readyMs, ...plans[plan] };
if (option('times')) options.times = option('times').split(',').map(Number);
const extended = ['timeout','victory','retry','retryTimeout'].includes(plan) || process.argv.includes('--long');
assert([width,height].every(n => Number.isInteger(n) && n >= 100 && n <= 1280));
assert(options.times.length <= 60 && options.actions.length <= 48 && width * height * options.times.length < 32000000);
assert(options.times.every((t,i) => Number.isInteger(t) && t >= 0 && t <= 150000 && (!i || t > options.times[i-1])));
assert(options.actions.every((a,i) => Number.isInteger(a.atMs) && [a.x,a.y,a.toX ?? 0,a.toY ?? 0].every(v => v >= 0 && v <= 1) &&
  a.atMs >= 0 && a.atMs + a.durationMs <= 150000 && (!i || a.atMs >= options.actions[i-1].atMs + options.actions[i-1].durationMs)));

function write(name, data) {
  fs.writeFileSync(path.join(output, name), Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 2), { flag: 'wx' });
}

// Fixed, visible regions in this game's 360x640 design. These are measured
// colour ratios, not game state read from either game's JS objects.
function measure({atMs, bytes}) {
  assert(bytes.length >= 24 && bytes.readUInt32BE(16) === width && bytes.readUInt32BE(20) === height);
  const { data } = PNG.sync.read(bytes);
  function ratio(x0,y0,x1,y1,test) {
    const l = Math.round(projectX(x0)), r = Math.round(projectX(x1));
    const t = Math.round(projectY(y0)), b = Math.round(projectY(y1));
    let count = 0;
    for (let y=t; y<b; y++) for (let x=l; x<r; x++) {
      const i = (y*width+x)*4;
      if (test(data[i],data[i+1],data[i+2])) count++;
    }
    return Math.round(1000 * count / ((r-l)*(b-t))) / 10;
  }
  const bright = (r,g,b) => r+g+b > 400;
  const green = (r,g,b) => g > 130 && g > r+10 && g > b+35;
  const neutral = (r,g,b) => Math.max(r,g,b)-Math.min(r,g,b) < 50;
  const red = (r,g,b) => r > 175 && g < 80 && b < 80;
  const cta = (r,g,b) => g >= 170 && r <= 165 && b <= 145;
  const sideWidth = direction => {
    let n = 0;
    for (; n<width; n++) {
      const x = direction > 0 ? n : width-1-n;
      let dark = 0;
      for (let y=0; y<height; y++) {
        const i = (y*width+x)*4;
        if (data[i] <= 14 && data[i+1] <= 14 && data[i+2] <= 14) dark++;
      }
      if (dark < height * .99) break;
    }
    return n;
  };
  return {
    atMs, darkLeftPx:sideWidth(1), darkRightPx:sideWidth(-1),
    guide3Pct:ratio(202,319,232,349,bright), guide5Pct:ratio(277,319,307,349,bright),
    boardPct:ratio(125,315,350,570,bright), stones3Pct:ratio(203,319,232,349,neutral),
    stones5Pct:ratio(278,319,307,349,neutral), chest2Pct:ratio(164,392,196,423,green),
    chest6Pct:ratio(314,392,346,423,green), stage2Pct:ratio(10,340,95,590,bright),
    failPct:ratio(70,210,290,430,red), playNowPct:ratio(90,418,270,480,cta),
  };
}

function assess(which, result) {
  const metrics = result.frames.map(measure), first = metrics[0];
  const events = result.events.filter(e => e.source === 'captureHost' && ['open','link','download'].includes(e.name) ||
    e.source === 'trackingEvent' && e.name === 'CTA_CLICKED');
  const during = (a,b,test) => metrics.some(f => f.atMs >= a && f.atMs <= b && test(f));
  const tapped = t => events.some(e => e.atMs >= t-60 && e.atMs <= t+1000);
  const checks = {
    fullWidth: first.darkLeftPx < 3 && first.darkRightPx < 3,
    tutorialMask: first.boardPct < 20 && first.guide3Pct > 45 && first.guide5Pct > 45,
  };
  const local = which === 'build';
  const intentionalDifferences = [];
  if (local) {
    const allowedTimes = {download:[450], victory:[62500], timeout:[69800]};
    if (plan !== 'manual') checks.installOnlyOnCta = events.every(e =>
      (allowedTimes[plan] || []).some(t => e.atMs >= t-60 && e.atMs <= t+1000));
    const sdk = name => result.events.filter(e => e.name === name && e.source === 'trackingEvent');
    if (allowedTimes[plan]) {
      checks.ctaRecorded = sdk('CTA_CLICKED').length === 1;
      checks.installIntercepted = events.some(e => e.source === 'captureHost');
    }
    if (['victory','timeout','retry','retryTimeout'].includes(plan)) {
      const success = plan === 'victory' || plan === 'retry';
      checks.outcomeRecorded = sdk(success ? 'CHALLENGE_SOLVED' : 'CHALLENGE_FAILED').length === 1 &&
        !sdk(success ? 'CHALLENGE_FAILED' : 'CHALLENGE_SOLVED').length;
      if (!plan.startsWith('retry')) checks.endCardRecorded = sdk('ENDCARD_SHOWN').length === 1;
      checks.finishOnce = result.events.filter(e => e.name === 'playcraftFinish' && e.source === 'playcraftFinish').length === 1;
      if (plan.startsWith('retry')) checks.retryRecorded = sdk('CHALLENGE_RETRY').length === 1 &&
        sdk('CHALLENGE_STARTED').length === 2;
    }
  }
  if (plan === 'ordinary') {
    checks.allTapsDelivered = result.events.filter(e => e.source === 'captureHost' && e.name === 'pointerdown').length === options.actions.length;
    checks.noForcedInstall = events.length === 0;
  }
  if (['swipe','reverse','victory','timeout','retry','retryTimeout'].includes(plan)) {
    checks.firstMerge = during(2700,5800,f => f.stones3Pct > 55 && f.stones5Pct > 55 &&
      (plan === 'reverse' ? f.chest6Pct : f.chest2Pct) > 8);
  }
  if (plan === 'tutorial') {
    checks.tapLightsBoard = during(660,2500,f => f.boardPct > 43);
    checks.tapRestoresGuide = during(4400,7000,f => f.boardPct < 20 && f.guide3Pct > 45 && f.guide5Pct > 45);
  }
  if (plan === 'download') checks.topInstall = tapped(450);
  if (plan === 'victory' || plan === 'retry') {
    checks.secondBoard = during(25200,34400,f => f.stage2Pct > 45);
    if (local) {
      intentionalDifferences.push('原件在第二关首次触摸棋盘时尝试打开下载地址。本机包只允许点击下载按钮时请求跳转。');
      checks.secondBoardTapDelivered = result.events.some(e => e.source === 'captureHost' && e.name === 'pointerdown' &&
        e.atMs >= 28440 && e.atMs <= 29500);
      checks.noForcedStageTwoInstall = !tapped(28500);
    } else checks.firstStageTwoInstall = tapped(28500);
    checks.noFailBadge = metrics.every(f => f.failPct < 20);
    checks.endCard = during(52340,61500,f => f.playNowPct > 25);
    if (plan === 'victory') checks.endCardInstall = tapped(62500);
  }
  if (plan.startsWith('retry')) {
    intentionalDifferences.push('本机包增加了 TRY AGAIN 按钮，用于重新试玩。原件没有此按钮。');
    const offset = plan === 'retry' ? 0 : 8400;
    checks.guideAfterRetry = during(68000+offset,70200+offset,f => f.boardPct < 20 && f.guide3Pct > 45 && f.guide5Pct > 45);
    checks.mergeAfterRetry = during(74300+offset,76400+offset,f => f.chest2Pct > 8 && f.stones3Pct > 55 && f.stones5Pct > 55);
  }
  if (plan === 'timeout' || plan === 'retryTimeout') {
    checks.failBadge = during(59700,62000,f => f.failPct > 20);
    checks.endCard = during(64000,69400,f => f.playNowPct > 25);
    if (plan === 'timeout') checks.endCardInstall = tapped(69800);
  }
  const observed = name => result.events.filter(e => e.source === 'captureHost' && e.name === name);
  const down = observed('pointerdown'), up = observed('pointerup');
  const timing = {
    maxFrameDelayMs: Math.max(0, ...result.frames.map(f => (f.actualAtMs ?? f.atMs) - f.atMs)),
    maxPressDelayMs: Math.max(0, ...down.map((e,i) => e.atMs - (options.actions[i]?.atMs ?? e.atMs))),
    maxReleaseDelayMs: Math.max(0, ...up.map((e,i) => {
      const action = options.actions[i];
      return action ? e.atMs - action.atMs - action.durationMs : 0;
    })),
  };
  if (Math.max(...Object.values(timing)) > 500)
    console.warn('截图或输入延迟超过 500 毫秒。请核对实际时间，必要时单独复测。', timing);
  const failed = Object.keys(checks).filter(key => !checks[key]);
  write(which + '-checks.json', { plan, width, height, scale, left, top, timing, checks, failed, intentionalDifferences, events, metrics });
  for (const difference of intentionalDifferences) console.log(difference);
  console.log(which, 'Screen and input checks', failed.length ? failed : 'OK');
  if (failed.length && process.argv.includes('--check')) process.exitCode = 1;
}

// A 60 s fail clock cannot fit the 30 s reference API. Keep this test-only
// path separate. Document bytes are delivered once, in an opaque frame; no
// URI or SDK in the game is ever connected to the host.
async function longSession(which, bytes, artifact) {
  const executablePath = browserPath();
  assert(executablePath);
  const browser = await chromium.launch({
    executablePath, headless: true, chromiumSandbox: true, timeout: 11000,
    ignoreDefaultArgs: ['--disable-popup-blocking','--disable-ipc-flooding-protection','--disable-hang-monitor'],
    args: ['--mute-audio','--disable-audio-output','--disable-background-networking','--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND','--proxy-server=http://offline.invalid:9',
      '--proxy-bypass-list=<-loopback>','--disable-quic','--dns-prefetch-disable',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp','--enable-webgl',
      '--js-flags=--max-old-space-size=256','--renderer-process-limit=3'],
  });
  const max = Math.max(options.times.at(-1), (options.actions.at(-1)?.atMs || 0) + 500);
  const alarm = setTimeout(() => browser.close().catch(() => {}), max + 29000);
  try {
    const context = await browser.newContext({ viewport: {width,height}, deviceScaleFactor: 1,
      serviceWorkers: 'block', offline: true, acceptDownloads: false, permissions: [] });
    const host = 'https://rescue-play.invalid/', entry = host + 'game';
    const outer = '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><style>body{margin:0;overflow:hidden}iframe{display:block;width:100vw;height:100vh;border:0}</style><iframe sandbox="allow-scripts" src="' + entry + '"></iframe>';
    const innerCsp = "sandbox allow-scripts; default-src 'none'; frame-ancestors 'self'; worker-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data: blob:; connect-src data: blob:; media-src data: blob:";
    const headers = {
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), autoplay=(), clipboard-read=(), clipboard-write=(), display-capture=(), usb=(), serial=(), hid=(), payment=(), fullscreen=(), midi=(), local-fonts=()',
      'Referrer-Policy':'no-referrer', 'Cache-Control':'no-store', 'X-DNS-Prefetch-Control':'off', 'X-Content-Type-Options':'nosniff',
    };
    const warnings = new Set();
    let phase = 0;
    await context.route('**/*', route => {
      const request = route.request();
      const expected = phase === 0 ? host : phase === 1 ? entry : null;
      if (request.method() === 'GET' && request.isNavigationRequest() && request.url() === expected) {
        const child = phase++ === 1;
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: child ? bytes : outer,
          headers: { ...headers, 'Content-Security-Policy': child ? innerCsp :
            "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; frame-src " + entry } }).catch(() => {});
      }
      warnings.add('已拦截隔离页面外的请求。');
      return route.abort('blockedbyclient').catch(() => {});
    });
    await context.routeWebSocket('**/*', socket => socket.close().catch(() => {}));
    await context.addInitScript(token => {
      if (parent === window) {
        window.report = { since: performance.now(), events: [] };
        addEventListener('message', ({data,source}) => {
          if (source !== document.querySelector('iframe')?.contentWindow || !data || report.events.length >= 256) return;
          const name = data.token === token ? data.hostName : data.type === 'trackingEvent' ?
            data.event : ['playcraftFinish','playcraftInit'].includes(data.type) ? data.type : null;
          if (typeof name === 'string' && /^[a-zA-Z0-9_]{1,48}$/.test(name)) report.events.push({
            atMs: Math.round(performance.now() - report.since), name, source: data.token === token ? 'captureHost' : data.type });
        });
        return;
      }
      const send = hostName => parent.postMessage({token, hostName}, '*');
      for (const name of ['pointerdown','pointerup','click']) addEventListener(name, e => {
        if (e.isTrusted) send(name);
        if (name === 'click' && e.composedPath().some(n => n instanceof HTMLAnchorElement)) { e.preventDefault(); send('link'); }
      }, true);
      for (const api of ['RTCPeerConnection','webkitRTCPeerConnection','WebTransport',
        'showOpenFilePicker','showSaveFilePicker','showDirectoryPicker'])
        Object.defineProperty(window, api, { value: undefined, configurable: false });
      window.open = () => { send('open'); return null; };
    }, randomUUID());
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('popup', p => p.close().catch(() => {}));
    page.on('dialog', d => d.dismiss().catch(() => {}));
    page.on('download', d => d.cancel().catch(() => {}));
    page.on('filechooser', f => f.setFiles([]).catch(() => {}));
    page.on('pageerror', e => {
      if (!/serviceWorker.*Service worker is disabled because the context is sandboxed/.test(e.message))
        warnings.add('浏览器报告脚本错误，请核对画面和交互事件。');
    });
    await page.goto(host, { timeout: 12000 });
    const child = page.frames().find(f => f.url() === entry);
    assert(child && phase === 2);
    await delay(readyMs);
    const layout = await child.evaluate(() => {
      const c = document.querySelector('canvas'), r = c?.getBoundingClientRect();
      return { innerWidth, innerHeight, dpr: devicePixelRatio, canvasWidth: c?.width,
        canvasHeight: c?.height, rect: r && [r.x,r.y,r.width,r.height] };
    });
    await page.evaluate(() => { report.since = performance.now(); report.events.forEach(e => { e.atMs = 0; }); });
    const zero = performance.now(), frames = [];
    const schedule = [...options.times.map(atMs => ({ atMs })), ...options.actions].sort((a,b) => a.atMs - b.atMs);
    for (const item of schedule) {
      await delay(Math.max(0, zero + item.atMs - performance.now()));
      assert(!child.isDetached() && child.url() === entry && page.url() === host);
      if (!item.type) {
        const actualAtMs = Math.round(performance.now() - zero);
        const photo = await page.screenshot({ type: 'png', scale: 'css' });
        write(which + '-' + frames.length + '.png', photo);
        frames.push({ atMs: item.atMs, actualAtMs, bytes: photo });
        continue;
      }
      await page.mouse.move(item.x * width, item.y * height);
      await page.mouse.down();
      if (item.type === 'tap') await delay(item.durationMs);
      else {
        const start = performance.now();
        for (let n = 1; n <= 20; n++) {
          const f = n / 20;
          await delay(Math.max(0, start + f * item.durationMs - performance.now()));
          await page.mouse.move((item.x + (item.toX-item.x)*f)*width, (item.y + (item.toY-item.y)*f)*height);
        }
      }
      await page.mouse.up();
    }
    const events = await page.evaluate(() => report.events);
    if (events.some(e => ['open','link'].includes(e.name))) warnings.add('已拦截开窗或跳转。');
    if (frames.some(f => f.actualAtMs - f.atMs > 150)) warnings.add('部分帧延迟超过 150 毫秒，详见 actualAtMs。');
    return { width,height,frames,events,layout,artifact,actions:options.actions,warnings:[...warnings],pointerType:'mouse' };
  } finally { clearTimeout(alarm); await browser.close().catch(() => {}); }
}

async function inspect(which) {
  const ref = which === 'reference';
  if (ref && baseline) {
    const folder = path.join(dest, baseline);
    assert(fs.lstatSync(folder).isDirectory() && !fs.lstatSync(folder).isSymbolicLink());
    const read = (name, limit) => {
      const file = path.join(folder, name), stat = fs.lstatSync(file);
      assert(stat.isFile() && stat.nlink === 1 && stat.size <= limit);
      return fs.readFileSync(file);
    };
    const data = JSON.parse(read('reference.json', 1024*1024));
    assert(data.width === width && data.height === height && data.plan === plan);
    assert.equal(data.sourceHash, '8901130b1294961e05bfc82b3488254f9bca413b50bee1d0dc8d4cba8414613d');
    assert.deepEqual(data.actions, options.actions);
    assert.deepEqual(data.frames.map(f => f.atMs), options.times);
    const frames = data.frames.map((f,i) => {
      const bytes = read('reference-' + i + '.png', 10*1024*1024);
      assert.equal(sha(bytes), f.sha256);
      return { atMs: f.atMs, actualAtMs: f.actualAtMs, bytes };
    });
    write('baseline.json',{ folder: baseline, sourceHash:data.sourceHash, plan });
    const result = {frames, events:data.events};
    assess(which, result);
    return result;
  }
  if (ref) assert(source, '请用 --file 指定已授权的参考 HTML 或选择已核对的 --baseline。');
  const st = ref && fs.lstatSync(source);
  if (ref) assert(st.isFile() && st.nlink === 1 && !st.isSymbolicLink() && st.size <= 32 * 1024 * 1024);
  const bytes = ref && fs.readFileSync(source);
  try {
    const dir = path.join(root, isolated ? '.local/'+isolated+'/home' :
      sandboxBuild ? '.local/rescue-game/sandbox' : 'workspace', 'builds', build);
    const original = !ref && extended ? buildSource(dir) : null;
    const result = extended ? await longSession(which, ref ? bytes : original.html, original?.artifact) :
      ref ? await captureHtml(bytes, options) : await captureBuild(dir, options);
    const frames = result.frames.map(({ bytes, ...info }, i) => {
      const file = which + '-' + i + '.png';
      if (!extended) write(file, bytes);
      return { ...info, file, sha256: sha(bytes), size: bytes.length };
    });
    const meta = { ...result, plan, readyMs, frames, build: ref ? undefined : build, sourceHash: ref ? sha(bytes) : undefined };
    write(which + '.json', meta);
    const events = result.events.filter(e => !['pointerdown','pointerup','click'].includes(e.name));
    console.log(which, frames.length, 'frames', events.map(e => [e.atMs,e.name]), result.warnings);
    assess(which, result);
    return result;
  } catch (e) {
    write(which + '-error.json', { message: e.message, status: e.status, plan });
    throw e;
  }
}
async function main() {
  console.log('Evidence', output);
  if (mode !== 'both') return inspect(mode);
  // Keep the two recordings sequential. Concurrent software-rendered WebGL
  // instances can consume a drag interval before the next cascade settles.
  const reference = await inspect('reference');
  const candidate = await inspect('build');
  const groups = [];
  for (let i=0; i<options.times.length; i+=16) {
    const result = await compareFrames(reference.frames.slice(i,i+16), candidate.frames.slice(i,i+16));
    const { contactSheet, pairs, ...info } = result;
    assert(info.usable && pairs.length === options.times.slice(i,i+16).length, info.summary);
    const sheet = i ? 'comparison-' + i + '.png' : 'comparison.png';
    if (contactSheet) write(sheet, contactSheet);
    groups.push({ ...info, sheet, pairs: pairs.map(({ heatmap, ...row }) => row) });
    console.log(info.summary);
  }
  const pairs = groups.flatMap(g => g.pairs);
  const report = {
    plan, build, width, height, sampleCount:pairs.length, firstChangedPct:pairs[0].changedPct,
    meanChangedPct:Number((pairs.reduce((n,p) => n+p.changedPct,0) / pairs.length).toFixed(2)),
    ...(groups.length === 1 ? groups[0] : { groups }),
  };
  write('comparison.json', report);
  console.log('同时间点采样', report.sampleCount, '帧，平均差异面积', report.meanChangedPct + '%。');
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
