'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { deflateSync, inflateSync } = require('node:zlib');
const { zipSync, unzipSync } = require('fflate');
const { applyInjections } = require('@playcraft/devkit/core/injectors/apply');
const { getChannelPackPlan } = require('@playcraft/devkit/core/injectors/spec');
const { insertPlayableFontStyle, fontCssForTheme } = require('@playcraft/devkit/core/artifacts/emit');
const { assert } = require('./project.cjs');

const payloadPattern = /atob\(\s*["']([A-Za-z0-9+/=]{900,})["']\s*\)/;
const maxBytes = 100 * 1024 * 1024;
const unpack = (text, compressed) => {
  if (!compressed) return text;
  const match = payloadPattern.exec(text);
  assert(match, '未在压缩页面中找到 fflate 资源');
  return inflateSync(Buffer.from(match[1], 'base64'), { maxOutputLength: maxBytes }).toString();
};

// These helpers read only the known shape of our Devkit outputs. Files are
// inspected in memory and never extracted to the local filesystem.
function parts(data, format) {
  if (format === 'html') return { 'index.html': data };
  assert(format === 'zip', '未知产物格式');
  let total = 0;
  const files = unzipSync(data, {
    filter: (f) => {
      total += f.originalSize;
      assert(total <= maxBytes && !/[\\/:]/.test(f.name) && !f.name.includes('..'), '渠道包结构或资源大小异常');
      return true;
    },
  });
  assert(files['index.html']?.length, 'ZIP 中没有有效的 index.html');
  return files;
}

const writePrefix = 'document.open();document.write(';
const writeSuffix = ');document.close();';
function encodedPage(page) {
  return Buffer.from(writePrefix + JSON.stringify(page) + writeSuffix);
}
function readPage(files) {
  if (!files['creative.js']) return Buffer.from(files['index.html']).toString();
  const js = Buffer.from(files['creative.js']).toString();
  if (js.startsWith(writePrefix) && js.endsWith(writeSuffix))
    return JSON.parse(js.slice(writePrefix.length, -writeSuffix.length));
  // In a compressed Adikteev package the loader and its atob payload are in
  // creative.js. Preview unpacks this without executing any exported script.
  return js;
}
const entries = (data, format) => readPage(parts(data, format));

// Without fflate, Devkit's three-file Adikteev split omits the Cocos DOM,
// styles and import map. Keep the generated index/CTA placeholders + layout,
// but restore the actual injected Cocos page in the external creative.js.
function restoreAdikteevPage(filename, { templateHtml, buildOptions, themePayload, themeConfig }) {
  const files = parts(fs.readFileSync(filename), 'zip');
  const { spec } = getChannelPackPlan(buildOptions, themePayload);
  const html = insertPlayableFontStyle(templateHtml, fontCssForTheme(buildOptions, themePayload, themeConfig));
  files['creative.js'] = encodedPage(applyInjections(html, spec));
  fs.writeFileSync(filename, zipSync(files));
}

// Runs inside the exported playable only. This local implementation follows
// cloudWorkspace.batchExport.conditionHints, using the installed SDK's actual
// lifecycle and CTA. No SDK implementation, URL or event stream is simulated.
function installCondition(rule) {
  let active = false;
  let start = 0;
  let pointer = null;
  let clicks = 0;
  let shots = 0;
  let timer;
  let sdk;
  let installed = false;
  let requesting = false;
  function reset() {
    clearTimeout(timer);
    start = performance.now();
    pointer = null;
    clicks = shots = 0;
    installed = false;
    active = true;
  }
  function requestStore() {
    clearTimeout(timer);
    requesting = true;
    try { sdk.playcraftInstall(); } finally { requesting = false; }
  }
  function finish() {
    // The SDK also fires finish as part of an install request.
    if (requesting) return;
    active = false;
    if (rule.end && !rule.autoBlocked && !installed) {
      clearTimeout(timer);
      timer = setTimeout(() => sdk.playcraftInstall({ action_type: 'auto', timeout: 1 }), 1000);
    }
  }
  function attach(value) {
    if (!value || !value.on || !value.playcraftInstall || sdk === value) return;
    sdk = value;
    sdk.on('playcraftInteractive', reset);
    sdk.on('playcraftRetry', reset);
    sdk.on('playcraftChallengeSuccess', finish);
    sdk.on('playcraftChallengeFailed', finish);
    sdk.on('playcraftFinish', finish);
    sdk.on('playcraftInstall', () => { installed = true; clearTimeout(timer); });
  }
  // The installed Cocos SDK assigns window.PlayableSDK during bootstrap.
  // Restore a writable data property as soon as the assignment arrives.
  if (window.PlayableSDK) attach(window.PlayableSDK);
  else if (!Object.getOwnPropertyDescriptor(window, 'PlayableSDK')) {
    Object.defineProperty(window, 'PlayableSDK', {
      configurable: true,
      set(value) {
        Object.defineProperty(window, 'PlayableSDK', {
          value, enumerable: true, configurable: true, writable: true,
        });
        attach(value);
      },
    });
  }
  function valid(event) {
    return active && event.isTrusted && event.isPrimary && event.button === 0 &&
      event.target && event.target.tagName === 'CANVAS';
  }
  function redirect(event) {
    if (rule.firstTapProtected && sdk.interactions < 1) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    requestStore();
  }
  window.addEventListener('pointerdown', (event) => {
    if (!valid(event)) return;
    pointer = event.pointerId;
    clicks++;
    if ((rule.clicks && clicks >= rule.clicks) ||
        (rule.seconds && performance.now() - start >= rule.seconds * 1000)) redirect(event);
  }, true);
  window.addEventListener('pointerup', (event) => {
    if (event.pointerId !== pointer) return;
    pointer = null;
    if (valid(event) && rule.shots && ++shots >= rule.shots) redirect(event);
  }, true);
  window.addEventListener('pointercancel', () => { pointer = null; }, true);
}

function variantPage(html, version, channel = {}) {
  assert(/<head(?:\s[^>]*)?>/i.test(html), '条件版本缺少 HTML 页头');
  const rule = { ...version.redirect, firstTapProtected: channel.firstTapProtected, autoBlocked: channel.autoBlocked };
  const script = '<script data-playcraft-version="' + version.id + '">(' +
    installCondition.toString() + ')(' + JSON.stringify(rule) + ');</script>';
  return html.replace(/<head(?:\s[^>]*)?>/i, (head) => head + script);
}

function variantWriter(filename, channel, compressed) {
  const files = parts(fs.readFileSync(filename), channel.format);
  const page = readPage(files);
  const html = unpack(page, compressed);
  return (version) => {
    let next = variantPage(html, version, channel);
    if (compressed) {
      const base64 = deflateSync(Buffer.from(next), { level: 9 }).toString('base64');
      next = page.replace(payloadPattern, (_, payload) => _.replace(payload, base64));
    }
    if (channel.id === 'adikteev') files['creative.js'] = compressed ? Buffer.from(next) : encodedPage(next);
    else files['index.html'] = Buffer.from(next);
    const ext = '.' + channel.format;
    const target = path.join(path.dirname(filename), path.basename(filename, ext) + '_' + version.id + ext);
    fs.writeFileSync(target, channel.format === 'zip' ? zipSync(files) : files['index.html']);
    return target;
  };
}

module.exports = { entries, unpack, parts, readPage, restoreAdikteevPage, variantPage, variantWriter };
