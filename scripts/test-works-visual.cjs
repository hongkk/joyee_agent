'use strict';
// Compare the two known artwork states without loading any reference script.
// Crop coordinates are measured relative to the 980×1274 browser captures.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { openBrowser } = require('./browser.cjs');
const { root, dir: target } = require('./test-works-output.cjs');
const comparisons = [
  { label: '产物空状态', name: 'empty', original: 'dist-panel', x: 8, y: 52, width: 960, height: 1202,
    regions: { controls: [0, 0, 960, 188], message: [320, 215, 320, 180] } },
  { label: '调整参数中的空预览', name: 'empty-preview', original: 'params', x: 338, y: 52, width: 630, height: 1202,
    regions: { message: [140, 470, 350, 235], diagnostics: [0, 1167, 630, 35] } },
];

(async () => {
  const browser = await openBrowser();
  const report = [];
  try {
    for (const spec of comparisons) {
      const { name, original, label, width, height } = spec;
      const originalFile = path.join(root, 'reference', original + '.jpg');
      const replicaFile = path.join(target, name + '.png');
      if (!fs.existsSync(originalFile)) {
        report.push({ ...spec, unverified: '缺少原图 ' + original + '.jpg' });
        continue;
      }
      const originalSrc = fs.readFileSync(originalFile).toString('base64');
      const replicaSrc = fs.readFileSync(replicaFile).toString('base64');
      const page = await browser.newPage({ viewport: { width: width * 2 + 3, height: height + 42 } });
      await page.setContent('<html lang="zh"><meta charset="UTF-8"><style>body{display:flex;gap:3px;background:#0e1727;' +
        'color:#f8fafc;margin:0;font:14px/42px system-ui;text-align:center}canvas{display:block}</style>' +
        '<div>原站　' + label + '<canvas></canvas></div><div>本机　' + label + '<canvas></canvas></div></html>');
      const results = await page.evaluate(async ({ spec, originalSrc, replicaSrc }) => {
        const { x, y, width: w, height: h, regions } = spec;
        const images = await Promise.all([originalSrc, replicaSrc].map(encoded =>
          createImageBitmap(new Blob([Uint8Array.from(atob(encoded), c => c.charCodeAt(0))]))));
        if (images[1].width !== w || images[1].height !== h || images[0].width < x + w || images[0].height < y + h)
          throw new Error('预览尺寸与原图取样区域不同');
        const canvases = Array.from(document.querySelectorAll('canvas'));
        const context = canvases.map((node, i) => {
          node.width = w;
          node.height = h;
          const ctx = node.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(images[i], i ? 0 : -x, i ? 0 : -y);
          return ctx;
        });
        function compare(area) {
          const [a, b] = context.map(ctx => ctx.getImageData(...area).data);
          let total = 0, over20 = 0;
          for (let k = 0; k < a.length; k += 4) {
            const d = (Math.abs(a[k] - b[k]) + Math.abs(a[k+1] - b[k+1]) + Math.abs(a[k+2] - b[k+2])) / 3;
            total += d;
            if (d > 20) over20++;
          }
          return { meanAbsRGB: +(total / (a.length / 4)).toFixed(3),
            pixelsAbove20Pct: +(over20 * 100 / (a.length / 4)).toFixed(3) };
        }
        return Object.fromEntries(Object.entries({ all: [0, 0, w, h], ...regions }).map(([key, box]) => [key, compare(box)]));
      }, { spec, originalSrc, replicaSrc });
      report.push({ ...spec, results });
      await page.screenshot({ path: path.join(target, 'compare-' + name + '.png') });
      await page.close();
    }
    fs.writeFileSync(path.join(target, 'visual-report.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report.map(test => [test.name, test.results || test.unverified])));
    assert(report.every(test => test.results), '没有取得全部原图，视觉对比尚未完成。');
    // Local regression limits allow font and JPEG differences. The local
    // control regions prevent a mostly empty background hiding major drift.
    for (const { label, results } of report) {
      assert(results.all.meanAbsRGB < 5 && results.all.pixelsAbove20Pct < 4, label + '整体布局或颜色已变化');
      for (const [region, values] of Object.entries(results)) {
        if (region !== 'all') assert(values.meanAbsRGB < 15, label + '关键区域已变化 · ' + region);
      }
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
