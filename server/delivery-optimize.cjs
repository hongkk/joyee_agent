'use strict';
const path = require('node:path');
const { findCLI, assert } = require('./project.cjs');
const { escapeInlineScriptJson } = require('@playcraft/devkit/core/engines/cocos/merge');

const kitDir = path.dirname(require.resolve('@playcraft/devkit/core/engines/cocos/merge'));
function resolveLibrary(name) {
  try {
    const cliDir = name === 'sharp' && findCLI()?.dir;
    // Look up only from the application and its detected Cocos installation.
    // A project never supplies a module path or executable.
    return require.resolve(name, { paths: cliDir ? [cliDir, kitDir] : [kitDir] });
  } catch { return null; }
}
function capabilities() {
  return { images: !!resolveLibrary('sharp'), css: !!resolveLibrary('clean-css'), js: !!resolveLibrary('terser') };
}
function library(name) {
  const resolved = resolveLibrary(name);
  assert(resolved, '本机缺少 ' + name + '，请关闭对应优化后重试。');
  try { return require(resolved); }
  catch { throw new Error('未能加载本地 ' + name + '，请关闭对应优化后重试。'); }
}

async function optimizeImages(map, options, summary, log) {
  const sharp = library('sharp');
  for (const [key, value] of Object.entries(map)) {
    if (typeof value !== 'string') continue;
    const match = /^data:image\/(png|jpeg|webp);base64,/i.exec(value);
    if (!match) continue;
    const before = Buffer.from(value.slice(match[0].length), 'base64');
    const image = sharp(before, { failOn: 'error', limitInputPixels: 4096 * 4096 * 4 });
    const quality = options.imageQuality || 75;
    try {
      const info = await image.metadata();
      if ((info.pages || 1) > 1 || (info.orientation && info.orientation !== 1)) continue;
      const format = options.convertToWebP ? 'webp' : match[1].toLowerCase();
      const result = format === 'png' ? image.png({ palette: true, quality, compressionLevel: 9 })
        : format === 'jpeg' ? image.jpeg({ quality, mozjpeg: true })
          : image.webp({ quality, lossless: options.compressImages !== true });
      const output = await result.toBuffer();
      if (output.length >= before.length) continue;
      // Resource keys stay stable for Cocos UUID lookups. Devkit's image
      // adapter uses the MIME in the data URL when it constructs the Blob.
      map[key] = 'data:image/' + format + ';base64,' + output.toString('base64');
      summary.images++;
      if (format === 'webp' && info.format !== 'webp') summary.webp++;
      summary.imageBytesSaved += before.length - output.length;
    } catch {
      summary.skipped++;
      log('图像不适合转换，保留原始资源 · ' + key);
    }
  }
}

// Merge returns the same map it serialized into adapter-resource-0. Work
// only on an in-memory copy. Never change cached web-mobile files or sources.
async function optimize(html, resources, payload, options, log = () => {}) {
  const map = { ...resources };
  const theme = { ...payload, assetRecordByPath: { ...(payload.assetRecordByPath || {}) } };
  // The stock Cocos schema sets both placeholders even when the optional
  // image is absent. Clear only that exact missing asset in the live layer,
  // so LoadingOverlay never makes a broken request in a standalone package.
  // Leave the template, cached engine and any uploaded image untouched.
  const logo = './assets/logo.webp';
  const data = theme.mergedData;
  if (data && !theme.assetRecordByPath[logo] && !theme.assetRecordByPath[logo.slice(2)] &&
      !map[logo] && !map[logo.slice(2)] &&
      (data.loading?.logoImage === logo || data.assets?.logo === logo)) {
    theme.mergedData = {
      ...data,
      ...(data.loading?.logoImage === logo ? { loading: { ...data.loading, logoImage: '' } } : {}),
      ...(data.assets?.logo === logo ? { assets: { ...data.assets, logo: '' } } : {}),
    };
    log('默认 Logo 未配置，已在产物中省略可选图片');
  }
  const summary = { images: 0, webp: 0, imageBytesSaved: 0, js: 0, css: 0, skipped: 0 };
  if (options.compressImages || options.convertToWebP) {
    await optimizeImages(map, options, summary, log);
    await optimizeImages(theme.assetRecordByPath, options, summary, log);
  }
  if (options.jsMinify) {
    const terser = library('terser');
    for (const key of Object.keys(map)) {
      if (!/^assets\/[^/]+\/index(?:\.[\w-]+)?\.js$/i.test(key) || typeof map[key] !== 'string') continue;
      try {
        const result = await terser.minify(map[key], {
          compress: false, mangle: false, format: { comments: /^!|@license|@preserve/i },
        });
        if (result.code && result.code.length < map[key].length) {
          map[key] = result.code;
          summary.js++;
        }
      } catch {
        summary.skipped++;
        log('脚本无法精简，保留原件 · ' + key);
      }
    }
  }
  if (options.cssMinify) {
    const CleanCSS = library('clean-css');
    const css = new CleanCSS({ level: 1, rebase: false, inline: ['none'] });
    const shrink = (body) => {
      const result = css.minify(body);
      if (result.errors.length || !result.styles || result.styles.length >= body.length) return body;
      summary.css++;
      return result.styles;
    };
    for (const key of Object.keys(map)) {
      if (/\.css$/i.test(key) && typeof map[key] === 'string' && !map[key].startsWith('data:')) map[key] = shrink(map[key]);
    }
    html = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, open, body, close) =>
      open + shrink(body) + close);
  }
  if (options.compressImages || options.convertToWebP || options.jsMinify || options.cssMinify) {
    const tag = /(<script\s+data-id="adapter-resource-0">window\.__adapter_resource__=)[\s\S]*?(<\/script>)/;
    assert(tag.test(html), '未找到可优化的 Cocos 内嵌资源表。');
    const updated = escapeInlineScriptJson(JSON.stringify(map));
    html = html.replace(tag, (_, start, end) => start + updated + end);
    log('本地优化 · 图片 ' + summary.images + ' 张（转 WebP ' + summary.webp + '），减少 ' +
      summary.imageBytesSaved + ' B · CSS ' + summary.css + ' · JS ' + summary.js + ' · 保留原件 ' + summary.skipped);
  }
  return { html, theme, summary };
}
module.exports = { capabilities, optimize, resolveLibrary };
