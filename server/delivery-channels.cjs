'use strict';

const { specs, labels } = require('./delivery-specs.cjs');

// The Cocos branch of channelDeliveryFormat (873ed46f8496399d.js) has fixed
// formats. PLATFORM_SPECS.defaultFormat alone would select the wrong format.
const zip = new Set([
  'google', 'facebook', 'tiktok', 'snapchat', 'bigo',
  'mintegral', 'liftoff', 'inmobi', 'adikteev', 'remerge',
]);
const mraid = new Set(['applovin', 'ironsource', 'unity', 'liftoff', 'adikteev', 'inmobi', 'remerge']);
const extra = {
  tiktok: ['config.json'],
  snapchat: ['config.json'],
  bigo: ['config.json'],
  adikteev: ['creative.js', 'style.css'],
};
const deliveryChannels = Object.keys(specs).map((id) => {
  const spec = specs[id];
  const format = zip.has(id) ? 'zip' : 'html';
  // Cocos Devkit uses bigoads in filenames and bootstrap. Moloco delegates
  // its SDK to Facebook but must still be emitted via the Moloco plan.
  const devkitId = id === 'bigo' ? 'bigoads' : id;
  const network = id === 'moloco' ? 'facebook' : devkitId;
  const maxSizeText = id === 'facebook' ? 'ZIP < 5MB'
    : id === 'adikteev' ? '< 5MB（ZIP）' : spec.maxSizeTextZh;
  return {
    id, name: labels[id], format, devkitId, network, protocol: mraid.has(id) ? 'mraid' : 'none',
    files: format === 'zip' ? ['index.html', ...(extra[id] || [])] : ['*.html'],
    maxSizeText, sizeLimitBytes: 5 * 1024 * 1024,
    sizeInclusive: ['google', 'ironsource', 'inmobi'].includes(id),
    sizeAdvisory: ['snapchat', 'liftoff', 'remerge'].includes(id),
    // Respect SDK first-tap and auto-open limits, plus explicit Adikteev guidance.
    firstTapProtected: ['applovin', 'unity'].includes(id),
    autoBlocked: ['applovin', 'ironsource', 'unity', 'mintegral', 'adikteev'].includes(id),
    spec,
  };
});

// Ranges and expansion rules from c68e76f45019cbdd.js module 15258.
// Keep FULL mandatory as in the batch dialog. No arbitrary redirect code,
// destination URL or user-supplied filename is accepted here.
const limits = { clicks: { min: 1, max: 20 }, shots: { min: 1, max: 20 }, seconds: { min: 1, max: 600 } };
function normalizeSelection(input, assert) {
  assert(input && typeof input === 'object' && !Array.isArray(input), '跳转条件格式不正确');
  assert(input.redirect == null || typeof input.redirect === 'boolean', '结束跳转参数错误');
  const selection = { redirect: input.redirect === true, unlimited: true };
  for (const [key, { min, max }] of Object.entries(limits)) {
    const values = input[key] ?? [];
    assert(Array.isArray(values) && values.every((v) => Number.isInteger(v) && v >= min && v <= max),
      key + ' 需要 ' + min + '–' + max + ' 的整数');
    selection[key] = [...new Set(values)].sort((a, b) => a - b);
  }
  return selection;
}
function versions(selection) {
  const base = [{ id: 'FULL' }];
  if (!selection) return base;
  const count = (v, name) => v + name + (v > 1 ? 'S' : '');
  return [
    ...base,
    ...(selection.redirect ? [{ id: 'REDIRECT', redirect: { end: true } }] : []),
    ...selection.clicks.map((clicks) => ({ id: count(clicks, 'CLICK'), redirect: { clicks } })),
    ...selection.shots.map((shots) => ({ id: count(shots, 'SHOT'), redirect: { shots } })),
    ...selection.seconds.map((seconds) => ({ id: seconds + 'S', redirect: { seconds } })),
  ];
}
const itemId = (channel, version) => version.id === 'FULL' ? channel : channel + '-' + version.id;
module.exports = { deliveryChannels, limits, normalizeSelection, versions, itemId };
