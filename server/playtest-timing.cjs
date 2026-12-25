'use strict';
const { assert } = require('./project.cjs');

// Chromium acknowledges each mouse move after hit testing and sometimes a
// render. A fixed queue of samples stretches gestures on a busy compositor.
// Drive interpolation from elapsed time instead. Keep at most one move in
// flight and always deliver the endpoint, including after a stalled frame.
async function dragSamples(ms, now, delay, move) {
  const start = now();
  const count = Math.ceil(ms / 17);
  let sent = 0, lastCost = 0;
  for (let i = 1; i <= count; i++) {
    const left = start + ms * i / count - now();
    if (left > 0) await delay(left);
    const elapsed = now() - start;
    i = Math.min(count, Math.max(i, Math.floor(elapsed * count / ms)));
    // Reserve the release deadline when another intermediate move would
    // probably still be awaiting acknowledgement at the endpoint.
    if (i < count && elapsed + lastCost > ms) {
      i = count;
      if (ms > elapsed) await delay(ms - elapsed);
    }
    const dispatched = now();
    await move(i / count);
    lastCost = now() - dispatched;
    sent++;
  }
  return { sent, skipped: count - sent };
}

function observeInput(token) {
  if (parent === window) {
    window.routeInput = [];
    addEventListener('message', ({ source, data }) => {
      if (source !== document.querySelector('iframe')?.contentWindow || data?.token !== token) return;
      if (window.routeInput.length >= 480 || !Number.isFinite(data.at)) return;
      const at = Math.round(data.at - performance.timeOrigin - window.qa.since);
      window.routeInput.push({ type: data.type, at });
    });
    return;
  }
  const now = performance.now.bind(performance);
  const origin = performance.timeOrigin;
  const send = parent.postMessage.bind(parent);
  for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
    addEventListener(type, event => {
      if (event.isTrusted && event.isPrimary) send({ token, type, at: origin + now() }, '*');
    }, true);
  }
}

function confirmInput(entry, input, expected) {
  const [down, up] = input.pair;
  assert(input.count === expected && down?.type === 'pointerdown' && up?.type === 'pointerup' &&
    Number.isInteger(down.at) && Number.isInteger(up.at) && up.at >= down.at,
    '隔离画面未确认完整的按下和松开事件，或触发了指针取消。', 409);
  entry.dispatchedAt = entry.at;
  entry.at = down.at;
  entry.end = up.at;
}

function routeTiming(trace, plan) {
  const result = { confirmed: 0, maxDownLagMs: 0, maxUpLagMs: 0, maxSnapshotLagMs: 0,
    sentMoves: 0, skippedMoves: 0 };
  for (const step of trace) {
    if (step.action === 'snapshot' && step.passed)
      result.maxSnapshotLagMs = Math.max(result.maxSnapshotLagMs, step.at - step.scheduledAt);
    if (step.dispatchedAt == null) continue;
    result.confirmed++;
    result.maxDownLagMs = Math.max(result.maxDownLagMs, step.at - step.scheduledAt);
    result.maxUpLagMs = Math.max(result.maxUpLagMs, step.end - step.scheduledAt - plan.steps[step.step - 1].ms);
    result.sentMoves += step.samples?.sent || 0;
    result.skippedMoves += step.samples?.skipped || 0;
  }
  return result;
}

async function routeBrowser(dpr) {
  const { chromium } = require('playwright-core');
  const executablePath = require('../scripts/browser.cjs').browserPath();
  if (!executablePath) throw new Error('CHROME_PATH');
  return chromium.launch({
    executablePath, headless: true, chromiumSandbox: true,
    ignoreDefaultArgs: ['--disable-popup-blocking', '--disable-ipc-flooding-protection', '--disable-hang-monitor'],
    args: [
      ...(dpr === 1 ? [] : ['--force-device-scale-factor=' + dpr]),
      '--mute-audio', '--disable-audio-output', '--disable-background-networking', '--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://offline.invalid:9',
      '--proxy-bypass-list=<-loopback>', '--disable-quic', '--disable-dns-prefetch',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--enable-webgl',
    ],
  });
}

module.exports = { dragSamples, routeBrowser, observeInput, confirmInput, routeTiming };
