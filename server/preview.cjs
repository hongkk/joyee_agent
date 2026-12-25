'use strict';
const { entries, unpack, getFile } = require('./pack.cjs');

// This shim is added only to the isolated iframe. Exported bytes stay intact.
// Only the installed SDK produces trackingEvent messages.
function simulateHost() {
  const post = (name, detail = '') =>
    window.parent.postMessage({ type: 'studioHost', name, detail: String(detail).slice(0, 300) }, '*');
  const install = () => {
    post('install');
    return null;
  };
  window.open = install;
  window.install = install;
  window.ExitApi = { exit: install };
  window.FbPlayableAd = { onCTAClick: install };
  window.openAppStore = install;
  window.ScPlayableAd = { onCTAClick: install };
  window.BGY_MRAID = {
    open: install,
    gameReady() {},
    gameEnd() {},
    isViewable: () => true,
    addEventListener() {},
    removeEventListener() {},
  };
  window.ALPlayableAnalytics = { trackEvent() {} };
  window.HttpAPI = { sendPoint() {} };
  window.gameReady = () => setTimeout(() => window.gameStart?.(), 20);
  window.mraid = {
    getState: () => 'default',
    isViewable: () => true,
    getVersion: () => '3.0',
    getMaxSize: () => ({ width: innerWidth, height: innerHeight }),
    getScreenSize: () => ({ width: innerWidth, height: innerHeight }),
    getCurrentPosition: () => ({ x: 0, y: 0, width: innerWidth, height: innerHeight }),
    setOrientationProperties() {},
    setExpandProperties() {},
    useCustomClose() {},
    addEventListener() {},
    removeEventListener() {},
    supports: () => false,
    open: install,
    close: () => post('close'),
  };
  document.addEventListener(
    'click',
    (e) => {
      if (e.target.closest?.('a[href]')) {
        e.preventDefault();
        install();
      }
    },
    true
  );
  window.addEventListener('error', (e) => {
    if (e.message) post('error', e.message);
  });
  window.addEventListener('unhandledrejection', (e) => post('error', e.reason?.message || e.reason));
  window.addEventListener('load', () => post('loaded'));
}
const csp =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'unsafe-inline'; connect-src data: blob:; media-src data: blob:; img-src data: blob:; font-src data: blob:; worker-src blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
function prepare(raw) {
  return raw
    .replace(/<script\b[^>]*\bsrc=["'](?:mraid\.js|https?:\/\/[^"']+)["'][^>]*>\s*<\/script>/gi, '')
    .replace(
      /<head(?:\s[^>]*)?>/i,
      (match) => match + '<script>(' + simulateHost.toString() + ')();</script>'
    );
}
function render(job, channel) {
  const { data, meta } = getFile(job, channel, true);
  return prepare(unpack(entries(data, meta.format), meta.compressed));
}
module.exports = { csp, prepare, render };
