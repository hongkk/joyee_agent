'use strict';
const fs = require('node:fs');
function browserPath() {
  const { chromium } = require('playwright-core');
  return [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    chromium.executablePath(),
  ].find((f) => f && fs.existsSync(f));
}
async function openBrowser({ dpr = 1, showScrollbars = false } = {}) {
  if (![1, 2, 3].includes(dpr)) throw new Error('浏览器 DPR 仅支持 1、2、3');
  const { chromium } = require('playwright-core');
  const executablePath = browserPath();
  if (!executablePath) throw new Error('设置 CHROME_PATH 为本机 Chrome 或 Edge 的可执行文件路径');
  return chromium.launch({
    executablePath,
    ...(showScrollbars ? {ignoreDefaultArgs:['--hide-scrollbars']} : {}),
    headless: true,
    args: [
      // In headless Chromium an opaque frame may otherwise use the host's
      // native backing scale even when its Playwright context emulates retina.
      ...(dpr === 1 ? [] : ['--force-device-scale-factor=' + dpr]),
      '--enable-unsafe-swiftshader',
      '--enable-webgl',
      '--disable-background-networking',
      '--disable-dev-shm-usage',
    ],
  });
}
module.exports = { openBrowser, browserPath };
