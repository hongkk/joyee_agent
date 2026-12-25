'use strict';
const { parts, readPage, unpack } = require('./delivery-variants.cjs');
const { sha } = require('./project.cjs');

const configRules = {
  tiktok: ['playable_orientation', [0, 1, 2]],
  snapchat: ['orientation', [1]],
  bigo: ['orientation', [0]],
};
function summaryOf(results) {
  const count = (value) => results.filter((r) => r.status === value).length;
  const errorCount = count('fail');
  const warningCount = count('warning');
  const manualCount = count('manual');
  const externalCount = count('external');
  const status = errorCount ? 'failed' : warningCount ? 'warning'
    : manualCount + externalCount ? 'manual-required' : 'pass';
  return { status, errorCount, warningCount, manualCount, externalCount };
}
function checkPackage(data, channel, meta, settings = {}, tracking) {
  const results = [];
  const { id, format, network, protocol } = channel;
  function add(ruleId, status, stage, message, recommendation, evidence) {
    const severity = status === 'fail' ? 'error' : status === 'warning' ? 'warning' : 'info';
    const owner = status === 'manual' ? 'manual' : status === 'external' ? 'external'
      : stage === 'prebuild-source' ? 'devkit' : 'playcraft-delivery';
    results.push({ ruleId, channel: id, status, severity, stage, owner,
      confidence: ['manual', 'external'].includes(status) ? 'medium' : 'high',
      message, recommendation, ...(evidence ? { evidence } : {}) });
  }
  const test = (key, ok, message, recommendation, evidence, stage = 'delivery-package') =>
    add(key, ok ? 'pass' : 'fail', stage, message, recommendation, evidence);
  const fingerprint = sha(data);
  test('artifact.sha256', !meta.sha256 || meta.sha256 === fingerprint, '文件摘要与导出记录一致',
    '重新导出，避免使用被修改的文件。', fingerprint);
  test('channel.format', meta.format === format, '文件格式匹配 Cocos 渠道要求',
    '请检查 Devkit 渠道映射。', meta.filename);
  const files = parts(data, meta.format);
  const names = Object.keys(files);
  const expandedBytes = Object.values(files).reduce((sum, file) => sum + file.length, 0);
  const raw = readPage(files);
  const html = unpack(raw, meta.compressed);
  const sizeBytes = id === 'snapchat' ? expandedBytes : data.length;
  const limit = channel.sizeLimitBytes;
  const fits = channel.sizeInclusive ? sizeBytes <= limit : sizeBytes < limit;
  add('channel.size', fits ? 'pass' : channel.sizeAdvisory ? 'warning' : 'fail', 'delivery-package',
    (fits ? '符合参考包体限制' : '超过参考包体限制') + ' · ' + channel.maxSizeText,
    '可以启用压缩、缩小图片和音频。软限制和推测值需复核。',
    (id === 'snapchat' ? 'ZIP 展开后 ' : '') + sizeBytes + ' B / ' + limit + ' B');
  if (format === 'zip') {
    const missing = channel.files.filter((name) => !Object.hasOwn(files, name));
    test('zip.entries', !missing.length, missing.length ? '缺少 ' + missing.join('、') : 'ZIP 根目录文件齐全',
      '检查入口、依赖脚本和渠道配置。', names.join(', '));
    if (id === 'google') test('google.entries', names.length <= 512, 'ZIP 内文件数不超过 512',
      '合并文件或剔除未用资源。', String(names.length));
    if (id === 'liftoff' || id === 'mintegral')
      test('zip.names', names.every((name) => /^[a-zA-Z0-9_.]+$/.test(name)),
        '归档文件名仅用字母、数字、点和下划线', '调整包内文件名。', names.join(', '));
  }
  if (configRules[id]) {
    const [key, allowed] = configRules[id];
    let config;
    try { config = JSON.parse(Buffer.from(files['config.json']).toString()); } catch {}
    const ok = allowed.includes(config?.[key]);
    test('config.orientation', ok, ok ? 'config.json 方向配置正确' : 'config.json 方向字段缺失或值无效',
      key + ' 应为 ' + allowed.join(' / '), JSON.stringify(config || {}).slice(0, 200));
  }
  const checks = {
    network: html.includes('window.AD_NETWORK="' + network + '"'),
    protocol: html.includes('window.AD_PROTOCOL="' + protocol + '"'),
    sdk: html.includes('@playcraft/adsdk'),
    tracking: html.includes('@playcraft/ads-tracking'),
    scene: html.includes('GameCanvas'),
  };
  const labels = {
    network: '渠道 ' + network, protocol: '协议 ' + protocol, sdk: 'Ads SDK 模块',
    tracking: 'Ads Tracking 模块', scene: 'GameCanvas',
  };
  for (const [key, value] of Object.entries(checks)) {
    test('html.' + key, value, (value ? '已检测到' : '未检测到') + labels[key],
      '核对编译模板与 Devkit 注入。', null, 'html-artifact');
  }
  test('html.structure', ['html', 'head', 'body'].every((name) => new RegExp('<' + name + '[ >]', 'i').test(html)),
    '包含 html、head、body', '检查打包模板是否完整。', null, 'html-artifact');
  if (id === 'google') {
    test('google.meta', /<meta\b[^>]*\bname=["']ad\.(?:size|orientation)["']/i.test(html),
      '包含 ad.size 或 ad.orientation', '核对 Google 渠道的元信息。', null, 'html-artifact');
    test('google.doctype', /<!doctype\s+html\b/i.test(html),
      '包含 HTML5 文档类型', '保留 <!DOCTYPE html> 声明。', null, 'html-artifact');
  }
  if (id === 'adikteev')
    test('adikteev.loader', /src=["']creative\.js["']/.test(Buffer.from(files['index.html']).toString()),
      'Adikteev 入口引用 creative.js', '检查外置脚本。');
  if (meta.redirectVersion && meta.redirectVersion !== 'FULL') {
    test('redirect.version', html.includes('data-playcraft-version="' + meta.redirectVersion + '"'),
      '条件脚本与版本一致', '请按该版本重新打包。', meta.redirectVersion, 'html-artifact');
    add('redirect.policy', 'warning', 'runtime-manual',
      '此版本会额外触发商店跳转，部分渠道不接受自动或非 CTA 跳转',
      '逐一核对渠道规范。需要纯手动 CTA 时使用 FULL。', meta.redirectVersion);
    if (channel.autoBlocked && meta.redirectVersion === 'REDIRECT')
      add('redirect.disabled', 'warning', 'runtime-manual', '此渠道已禁用结束自动跳转',
        'SDK 或渠道规范不支持自动打开商店，请保留手动 CTA。');
    if (channel.firstTapProtected && meta.redirectVersion !== 'REDIRECT')
      add('redirect.first-tap', 'warning', 'runtime-manual', 'SDK 带有首次点击保护',
        '首次按下时不会打开商店，后续交互仍由 SDK 判断。');
  }
  if (tracking?.methods) {
    const required = tracking.methods.filter((m) => m.required);
    test('source.tracking', !!tracking.success && required.every((m) => m.found),
      '源代码埋点扫描', '检查缺失的 SDK 调用。', required.filter((m) => m.found).length + '/' + required.length,
      'prebuild-source');
  }
  if (!settings.android || !settings.ios)
    add('links.example', 'warning', 'prebuild-source',
      '部分商店链接为示例值', '投放前填写有效的 Google Play 与 App Store 地址。',
      [!settings.android && 'Android', !settings.ios && 'iOS'].filter(Boolean).join(', '));
  if (id === 'moloco') add('moloco.network', 'manual', 'runtime-manual',
    'Devkit 将 Moloco 映射为 Facebook SDK', '需在真实 Moloco 容器复核 CTA 与计量。');
  add('runtime.interaction', 'manual', 'runtime-manual', '真机检查横竖屏、首帧、触摸与声音',
    '在目标容器完成一局，检查暂停、恢复和结束行为。');
  add('runtime.tracking', 'manual', 'runtime-manual', '复核 CTA 与事件上报',
    'SDK 模块存在不代表渠道收到埋点。用实际容器和平台报表核验。');
  add('external.review', 'external', 'external-validator', channel.name + ' 平台审核',
    '当前仅做本机检查，上传前请按渠道最新要求另行验证。');
  return {
    version: 1, channel: id, buildChain: 'devkit', engine: 'cocos', checkedAt: Date.now(),
    artifact: {
      filename: meta.filename, format: meta.format, bytes: data.length, expandedBytes,
      sizeLimitBytes: limit, sha256: fingerprint, redirectVersion: meta.redirectVersion || 'FULL',
      files: names.map((name) => ({ name, bytes: files[name].length })),
    },
    checks, summary: summaryOf(results), results,
    manualChecklist: results.filter((r) => r.status === 'manual'),
    externalChecklist: results.filter((r) => r.status === 'external'),
  };
}
module.exports = { checkPackage, summaryOf };
