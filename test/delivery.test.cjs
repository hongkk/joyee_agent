'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { zipSync, unzipSync } = require('fflate');
const { deflateSync } = require('node:zlib');
const { deliveryChannels, versions, itemId, limits } = require('../server/delivery-channels.cjs');

// Do not initialize project.cjs at file scope. The existing suite shares one
// module cache and assigns its disposable PLAYCRAFT_HOME when it is loaded.
const channel = (id) => deliveryChannels.find((c) => c.id === id);
const html = (id) => '<!DOCTYPE html><html><head><meta name="ad.orientation" content="portrait">' +
  '<script>window.AD_NETWORK="' + channel(id).network + '";window.AD_PROTOCOL="' +
  channel(id).protocol + '";/*@playcraft/adsdk @playcraft/ads-tracking*/</script></head>' +
  '<body><canvas id="GameCanvas"></canvas></body></html>';
const links = { ios: 'https://apps.apple.com/app/id123456', android: 'https://play.google.com/store/apps/details?id=com.example.test' };

test('delivery • recover successful files independently and preserve channel/variant failures', async () => {
  const { collectOutputs } = require('../server/pack.cjs');
  const channels = [channel('google'), channel('bigo'), channel('applovin')];
  const variants = [{ id: 'FULL' }, { id: '1CLICK', redirect: { clicks: 1 } }];
  const messages = [];
  let processed = 0;
  const result = await collectOutputs(channels, variants, async (row) => {
    if (row.id === 'bigo') throw new Error('Missing config.json');
    return (version) => {
      if (row.id === 'applovin' && version.redirect) throw new Error('Version not generated');
      return { id: itemId(row.id, version) };
    };
  }, (message) => messages.push(message), () => processed++);
  assert(result.partial);
  assert.deepEqual(result.artifacts.map((a) => a.id), ['google', 'google-1CLICK', 'applovin']);
  assert.deepEqual(result.failures.map((a) => a.id), ['bigo', 'bigo-1CLICK', 'applovin-1CLICK']);
  assert.equal(messages.length, 3);
  assert.equal(processed, 6);
  await assert.rejects(collectOutputs(channels, variants, async () => { throw Error('failed'); },
    () => {}, () => {}), /没有可用产物/);
});

test('delivery • original 14 Cocos outputs match installed Devkit, six old defaults remain', () => {
  const p = require('../server/project.cjs');
  const { getChannelPackPlan } = require('@playcraft/devkit/core/injectors/spec');
  const { mraidPartners } = require('@playcraft/devkit/core/utils/parseArgvOptions');
  assert.deepEqual(p.defaults.channels, ['applovin', 'google', 'unity', 'mintegral', 'liftoff', 'moloco']);
  assert.equal(p.channelList.length, 6);
  assert.deepEqual(p.settings(), p.defaults);
  assert.deepEqual(deliveryChannels.map((c) => c.id), [
    'applovin', 'google', 'tiktok', 'facebook', 'ironsource', 'unity', 'liftoff', 'moloco',
    'bigo', 'snapchat', 'inmobi', 'adikteev', 'remerge', 'mintegral',
  ]);
  assert.deepEqual(deliveryChannels.filter((c) => c.format === 'html').map((c) => c.id),
    ['applovin', 'ironsource', 'unity', 'moloco']);
  for (const row of deliveryChannels) {
    const plan = getChannelPackPlan({ engine: 'cocos', network: row.devkitId, protocol: row.protocol,
      playcraftOrientationValue: 'both' }, {});
    assert.equal(plan.isZip, row.format === 'zip', row.id);
    assert.equal(mraidPartners.includes(row.devkitId), row.protocol === 'mraid');
    const script = plan.spec.headTags.map((tag) => tag.innerHTML).join('');
    assert(script.includes('window.AD_NETWORK="' + row.network + '"'), row.id);
    assert(script.includes('window.AD_PROTOCOL="' + row.protocol + '"'), row.id);
    for (const extra of plan.extraFiles) assert(row.files.includes(extra.to));
    assert.equal(row.spec.platform, row.id);
    assert(row.spec.items.length >= 3);
  }
  assert.equal(channel('adikteev').spec.zipItems.length, 4);
  assert.equal(channel('facebook').maxSizeText, 'ZIP < 5MB');
  assert.equal(channel('adikteev').maxSizeText, '< 5MB（ZIP）');
  assert.equal(channel('bigo').devkitId, 'bigoads');
  assert.equal(channel('moloco').network, 'facebook');
});

test('delivery • settings normalize channels, original ranges and independent sorted version IDs', () => {
  const { settings } = require('../server/project.cjs');
  const channels = deliveryChannels.map((c) => c.id);
  const opts = settings({
    channels, ...links, buildName: '十二月测试', rememberStoreLinks: false,
    redirectSelection: { clicks: [5, 2, 1, 2, 4, 3], shots: [], seconds: [30], redirect: true, unlimited: false },
  });
  assert.equal(opts.channels.length, 14);
  assert.equal(opts.buildName, '十二月测试');
  assert.equal(opts.rememberStoreLinks, false);
  assert.deepEqual(opts.redirectSelection.clicks, [1, 2, 3, 4, 5]);
  assert(opts.redirectSelection.unlimited);
  assert.deepEqual(versions(opts.redirectSelection).map((row) => row.id),
    ['FULL', 'REDIRECT', '1CLICK', '2CLICKS', '3CLICKS', '4CLICKS', '5CLICKS', '30S']);
  assert.deepEqual(versions(settings({ redirectSelection: { shots: [20, 1], seconds: [600] } }).redirectSelection)
    .map((v) => itemId('google', v)), ['google', 'google-1SHOT', 'google-20SHOTS', 'google-600S']);
  assert.deepEqual(settings({ channels: ['snapchat', 'snapchat'] }).channels, ['snapchat']);
  for (const [key, range] of Object.entries(limits)) {
    for (const invalid of [0, -1, 1.5, '1', range.max + 1, null]) {
      assert.throws(() => settings({ redirectSelection: { [key]: [invalid] } }), /整数/);
    }
  }
  for (const invalid of [
    { channels: ['bigoads'] }, { channels: ['preview'] }, { channels: ['google-2CLICKS'] },
    { buildName: '../foo' }, { buildName: 123 }, { rememberStoreLinks: 'yes' },
    { redirectSelection: { clicks: 'all' } }, { redirectSelection: { redirect: 'true' } },
  ]) assert.throws(() => settings(invalid));
});

test('delivery • local plan counts 112 outputs and keeps historic data isolated by project and compression', () => {
  const { plan, detail } = require('../server/delivery.cjs');
  const data = { jobs: [
    { id: 'other', projectId: 'b', mode: 'export', status: 'success', settings: { compress: true, obfuscate: false }, artifacts: [{ id: 'google', bytes: 83 }] },
    { id: 'test', projectId: 'a', mode: 'export', status: 'success', sourceHash: 'hash', settings: { compress: true, obfuscate: false }, artifacts: [{ id: 'google', bytes: 42 }] },
  ] };
  const settings = {
    channels: deliveryChannels.map((c) => c.id),
    redirectSelection: { clicks: [1, 2, 3, 4, 5], shots: [], seconds: [30], redirect: true },
  };
  const result = plan(data, 'a', settings, 'hash');
  assert.equal(result.total, 112);
  assert.equal(new Set(result.items.map((r) => r.id)).size, 112);
  const google = result.items.find((r) => r.id === 'google');
  assert.equal(google.lastBytes, 42);
  assert(google.sameSource);
  assert(plan(data, 'a', { ...settings, compress: false }, 'hash').items.every((r) => r.lastBytes === null));
  assert.throws(() => detail(data, 'a', 'other', 'google'), /当前项目/);
});

test('delivery • ZIP structure, channel-specific configuration, tampering and manual review are separate', () => {
  const { checkPackage } = require('../server/delivery-checks.cjs');
  const { parts, entries } = require('../server/delivery-variants.cjs');
  for (const [id, field, min] of [
    ['bigo', 'orientation', 0], ['snapchat', 'orientation', 1], ['tiktok', 'playable_orientation', 2],
  ]) {
    const file = (value) => Buffer.from(zipSync({
      'index.html': Buffer.from(html(id)), 'config.json': Buffer.from(JSON.stringify({ [field]: value })),
    }));
    const meta = { format: 'zip', filename: id + '.zip' };
    const checks = checkPackage(file(min), channel(id), meta, links);
    assert.equal(checks.summary.status, 'manual-required');
    assert.equal(checks.summary.errorCount, 0);
    assert.equal(checks.summary.externalCount, 1);
    assert(checks.summary.manualCount >= 2);
    const bad = checkPackage(file(3), channel(id), { ...meta, sha256: 'different' });
    assert.equal(bad.summary.errorCount, 2);
    assert.equal(bad.summary.warningCount, 1);
    assert.equal(bad.summary.status, 'failed');
    assert(bad.results.some((r) => r.ruleId === 'config.orientation' && r.status === 'fail'));
    assert.equal(entries(file(min), 'zip'), html(id));
  }
  assert.throws(() => parts(zipSync({ 'unrelated.js': Buffer.from('a') }), 'zip'), /index\.html/);
  assert.throws(() => parts(zipSync({ '../other': Buffer.from('a') }), 'zip'), /结构/);
  assert.throws(() => parts(Buffer.from('invalid'), 'exe'), /格式/);
});

test('delivery • binary size thresholds distinguish advisory, strict and inclusive checks', () => {
  const { checkPackage } = require('../server/delivery-checks.cjs');
  const body = Buffer.from(html('applovin'));
  for (const [advisory, inclusive, expected] of [[false, false, 'fail'], [true, false, 'warning'], [false, true, 'pass']]) {
    const c = { ...channel('applovin'), sizeLimitBytes: body.length, sizeInclusive: inclusive, sizeAdvisory: advisory };
    const check = checkPackage(body, c, { filename: 'a.html', format: 'html' }, links);
    assert.equal(check.results.find((r) => r.ruleId === 'channel.size').status, expected);
  }
});

test('delivery • optional local image and code optimization changes copies only', async (t) => {
  const { optimize, capabilities, resolveLibrary } = require('../server/delivery-optimize.cjs');
  const logo = './assets/logo.webp';
  const defaults = { assets: { logo }, loading: { logoImage: logo, duration: 1 } };
  const cleaned = await optimize('', {}, { mergedData: defaults }, {});
  assert.equal(cleaned.theme.mergedData.loading.logoImage, '');
  assert.equal(cleaned.theme.mergedData.loading.duration, 1);
  assert.equal(cleaned.theme.mergedData.assets.logo, '');
  assert.equal(defaults.loading.logoImage, logo);
  const custom = { mergedData: { ...defaults, loading: { logoImage: './assets/custom.png' } } };
  assert.equal((await optimize('', {}, custom, {})).theme.mergedData.loading.logoImage, './assets/custom.png');
  const local = { mergedData: defaults, assetRecordByPath: { [logo]: 'data:image/webp;base64,AA==' } };
  assert.deepEqual((await optimize('', {}, local, {})).theme.mergedData, defaults);
  const { settings } = require('../server/project.cjs');
  for (const imageQuality of [39, 96, 40.5, '90']) assert.throws(() => settings({ imageQuality }));
  for (const flag of ['compressImages', 'convertToWebP', 'jsMinify', 'cssMinify'])
    assert.throws(() => settings({ [flag]: 'enabled' }));
  const caps = capabilities();
  if (!caps.images || !caps.css || !caps.js) return t.skip('没有配置可选的本地优化库');
  const sharp = require(resolveLibrary('sharp'));
  const png = await sharp({ create: { width: 80, height: 80, channels: 4, background: '#f22565' } })
    .png({ compressionLevel: 0 }).toBuffer();
  const dataUrl = 'data:image/png;base64,' + png.toString('base64');
  const resources = {
    'assets/main/native/01/card.png': dataUrl,
    'assets/main/index.js': 'function hello ( name ) { return   "</script>" + name ; }',
  };
  const theme = { assetRecordByPath: { './assets/test.png': dataUrl } };
  const html = '<html><head><style>  body   {  padding:   0px; } </style></head><body>' +
    '<script data-id="adapter-resource-0">window.__adapter_resource__={}</script></body></html>';
  const result = await optimize(html, resources, theme, {
    compressImages: true, convertToWebP: true, imageQuality: 75, cssMinify: true, jsMinify: true,
  });
  assert.equal(result.summary.images, 2);
  assert.equal(result.summary.webp, 2);
  assert.equal(result.summary.js, 1);
  assert.equal(result.summary.css, 1);
  assert.equal(result.summary.skipped, 0);
  assert(result.summary.imageBytesSaved > 0);
  assert.equal(theme.assetRecordByPath['./assets/test.png'], dataUrl);
  assert.equal(resources['assets/main/native/01/card.png'], dataUrl);
  const encoded = result.theme.assetRecordByPath['./assets/test.png'];
  assert.match(encoded, /^data:image\/webp;base64,/);
  const metadata = await sharp(Buffer.from(encoded.split(',')[1], 'base64')).metadata();
  assert.equal(metadata.width, 80);
  assert.equal(metadata.height, 80);
  assert.equal(metadata.format, 'webp');
  assert.equal(result.html.match(/<\/script>/g).length, 1);
  const map = JSON.parse(result.html.split('window.__adapter_resource__=')[1].split('</script>')[0]);
  assert.equal(map['assets/main/native/01/card.png'], encoded);
});

test('delivery • isolation shim intercepts BIGO, Snapchat and TikTok without changing raw bytes', () => {
  const { prepare, csp } = require('../server/preview.cjs');
  const page = html('snapchat');
  const iframe = prepare(page);
  assert(iframe.includes('window.openAppStore = install'));
  assert(iframe.includes('window.ScPlayableAd = { onCTAClick: install }'));
  assert(iframe.includes('window.BGY_MRAID'));
  assert(!page.includes('studioHost'));
  assert.match(csp, /sandbox allow-scripts;/);
  assert(!csp.includes('allow-popups'));
  assert(!csp.includes('allow-top-navigation'));
});

test('delivery • compressed variants preserve ZIP extras and FULL bytes, no custom JS from input', () => {
  const { unpack, entries, variantWriter } = require('../server/delivery-variants.cjs');
  const { checkPackage } = require('../server/delivery-checks.cjs');
  const { settings } = require('../server/project.cjs');
  const base = path.resolve(__dirname, '../.local/delivery');
  fs.mkdirSync(base, { recursive: true });
  const temp = fs.mkdtempSync(path.join(base, 'unit-'));
  const file = path.join(temp, 'tiktok.zip');
  const content = html('tiktok') + Buffer.from(Array.from({ length: 1100 }, (_, i) => String.fromCharCode((i * 11) % 127)).join('')).toString('hex');
  const compressed = deflateSync(Buffer.from(content), { level: 0 }).toString('base64');
  const bytes = Buffer.from(zipSync({
    'index.html': Buffer.from('<script>atob("' + compressed + '")</script>'),
    'config.json': Buffer.from('{"playable_orientation":0}'),
  }));
  fs.writeFileSync(file, bytes);
  const opts = settings({ channels: ['tiktok'], ...links, redirectSelection: { shots: [2], injected: 'unsafe-custom-js' } });
  const version = versions(opts.redirectSelection)[1];
  const derived = variantWriter(file, channel('tiktok'), true)(version);
  const output = fs.readFileSync(derived);
  assert.deepEqual(fs.readFileSync(file), bytes);
  assert.equal(Buffer.from(unzipSync(output)['config.json']).toString(), '{"playable_orientation":0}');
  const src = unpack(entries(output, 'zip'), true);
  assert.match(src, /data-playcraft-version="2SHOTS"/);
  assert.doesNotMatch(src, /unsafe-custom-js/);
  const report = checkPackage(output, channel('tiktok'), {
    format: 'zip', filename: path.basename(derived), compressed: true, redirectVersion: version.id,
  }, opts);
  assert.equal(report.summary.errorCount, 0);
  assert.equal(report.summary.status, 'warning');
  fs.unlinkSync(derived);
  fs.unlinkSync(file);
  fs.rmdirSync(temp);
});
