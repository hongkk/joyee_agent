'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { crc32, deflateSync } = require('node:zlib');
// Independent codec used only for fixtures and output verification.
const { PNG } = require('playwright-core/lib/utilsBundle');
const { compareFrames } = require('../server/reference-compare.cjs');
const png = require('../server/reference-compare-png.cjs');

function image(draw, w = 96, h = 96, options = {}) {
  const data = Buffer.alloc(4 * w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b, a = 255] = draw(x, y);
    data.set([r, g, b, a], 4 * (y * w + x));
  }
  return PNG.sync.write({ width: w, height: h, data }, options);
}
const frame = (bytes, atMs = 0) => ({ atMs, bytes });
const sequence = (...images) => images.map((bytes, i) => frame(bytes, i * 500));
const sample = (pos = 4, color = [236, 91, 37], scale = 1) => image((x, y) => {
  x /= scale; y /= scale;
  if (x >= pos && x < pos + 16 && y >= 6 && y < 22) return color;
  return y < 48 ? [31, 44, 112] : [174, 222, 221];
}, 96 * scale, 96 * scale);
const first = sample(), second = sample(70), third = sample(40);
const compare = (a, b) => compareFrames(sequence(a), sequence(b));

test('identical nonblank frames compare at 100, preserve input, and yield independently readable PNGs', async () => {
  const copy = Buffer.from(first);
  const r = await compare(first, first);
  assert.equal(r.score, 100);
  assert.equal(r.usable, true);
  assert.equal(r.requiresReview, false);
  assert.equal(r.motion.score, null);
  assert.match(r.summary, /仅评估静态画面/);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.contactSheetTimes, [0]);
  const pair = r.pairs[0], heat = PNG.sync.read(pair.heatmap), sheet = PNG.sync.read(r.contactSheet);
  assert.deepEqual([pair.meanAbsRGB, pair.changedPct, pair.structure], [0, 0, 100]);
  assert.equal(heat.width, 96);
  assert.equal(sheet.width, 3 * 96 + 16);
  assert.equal(sheet.height, 96 + 8);
  assert.deepEqual(first, copy);
});

test('area resampling preserves a doubled frame, different aspect ratios show unmatched regions', async () => {
  const high = await compare(first, sample(4, undefined, 2));
  assert.equal(high.score, 100);
  assert.deepEqual(high.pairs[0].actualSize, { width: 192, height: 192 });
  const wide = image((x, y) => y < 48 ? [31, 44, 112] : [174, 222, 221], 192, 96);
  const r = await compare(first, wide);
  assert.equal(r.pairs[0].unmatchedPct, 50);
  assert.ok(r.score <= 50);
  assert.match(r.warnings.join(''), /宽高比/);
});

test('known colour change gives exact RGB MAE and the correct zone, moves affect structure', async () => {
  const r = await compare(first, sample(4, [206, 61, 7]));
  const p = r.pairs[0];
  assert.equal(p.meanAbsRGB, 0.83);
  assert.equal(p.changedPct, 2.78);
  assert.equal(p.regions[0].name, '左上');
  assert.equal(p.regions[0].changedPct, 25);
  assert.equal(p.regions[0].referenceColor, '#ec5b25');
  assert.equal(p.regions[0].actualColor, '#ce3d07');
  assert.ok(p.local);
  assert.equal(r.requiresReview, true);
  assert.match(r.warnings.join(''), /局部差异/);
  const shifted = await compare(first, second);
  assert.ok(shifted.pairs[0].structure < p.structure);
  assert.ok(shifted.score < r.score && r.score < 100);
  const heat = PNG.sync.read(shifted.pairs[0].heatmap).data;
  assert.ok(heat[4 * (10 * 96 + 10)] > heat[4 * (10 * 96 + 40)]);
  const subtle = await compare(first, sample(4, [235, 90, 36]));
  assert.equal(subtle.pairs[0].changedPct, 0);
  assert.match(subtle.summary, /未达到明显变化阈值/);
  assert.doesNotMatch(subtle.summary, /差异最集中/);
});

test('timeline alignment sorts timestamps, detects frozen, opposite and extra motion', async () => {
  const ref = sequence(first, second, third);
  const ok = await compareFrames(ref, [ref[2], ref[0], ref[1]]);
  assert.deepEqual(ok.pairs.map(p => p.atMs), [0, 500, 1000]);
  assert.equal(ok.score, 100);
  assert.equal(ok.motion.score, 100);
  const frozen = await compareFrames(ref, sequence(first, first, first));
  assert.equal(frozen.motion.score, 0);
  assert.equal(frozen.requiresReview, true);
  assert.equal(frozen.motion.transitions[0].actualChangedPct, 0);
  assert.ok(frozen.score < 65);
  assert.match(frozen.summary, /近乎静止/);
  const reversed = await compareFrames(sequence(first, second), sequence(second, first));
  assert.equal(reversed.motion.score, 0);
  const extra = await compareFrames(sequence(first, first), sequence(first, second));
  assert.equal(extra.motion.score, 0);
  assert.match(extra.summary, /额外动画/);
  const still = await compareFrames(sequence(first, first), sequence(first, first));
  assert.equal(still.motion.score, null);
  assert.match(still.warnings.join(''), /无法判断交互/);
});

test('missing, invalid or duplicate timestamps lower confidence and never bridge a missing interval', async () => {
  const ref = sequence(first, second, third);
  for (const shots of [
    [ref[0], ref[2]], [ref[0], frame(second, 499), ref[2]], [ref[0], ref[1], ref[1], ref[2]],
    [ref[0], frame(second, NaN), ref[2]], [ref[0], frame(Buffer.from('bad'), 500), ref[2]],
  ]) {
    const r = await compareFrames(ref, shots);
    assert.equal(r.usable, false);
    assert.equal(r.requiresReview, true);
    assert.ok(r.score <= 60);
    assert.equal(r.pairs.length, 2);
    assert.equal(r.motion.transitions.length, 0);
    assert.ok(r.warnings.length > 0);
  }
});

test('empty input, blank images, transparent RGB noise and tiny fragments cannot certify a match', async () => {
  const allBlank = [
    image(() => [255, 255, 255]), image((x, y) => [x * 2, y * 2, 0, 0]),
    image((x, y) => [x % 3, y % 5, 0]), image((x, y) => x + y ? [25, 0, 0] : [230, 240, 250]),
  ];
  for (const images of [[], ...allBlank.map(i => sequence(i))]) {
    const r = await compareFrames(images, images);
    assert.equal(r.usable, false);
    assert.equal(r.score, 0);
    assert.deepEqual(r.pairs, []);
    assert.equal(r.contactSheet, undefined);
  }
  const partial = await compareFrames(sequence(first, second), sequence(first, allBlank[0]));
  assert.equal(partial.usable, false);
  assert.equal(partial.score, 50);
  assert.match(partial.warnings[0], /作品.*空白/);
});

test('reject oversized, malformed or truncated PNGs, CRC failures and excess compressed rows', async () => {
  const large = Buffer.from(first), corrupt = Buffer.from(first), huge = Buffer.from(first);
  large.writeUInt32BE(4097, 16);
  huge.writeUInt32BE(4096, 16); huge.writeUInt32BE(4096, 20);
  corrupt[34] ^= 1;
  const data = deflateSync(Buffer.alloc(96 * (1 + 4 * 96) + 1));
  const block = Buffer.alloc(12 + data.length);
  block.writeUInt32BE(data.length);
  block.write('IDAT', 4);
  data.copy(block, 8);
  block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4);
  const excess = Buffer.concat([first.subarray(0, 33), block, first.subarray(-12)]);
  for (const bad of [null, 'bytes', corrupt, large, huge, first.subarray(0, -5), excess, Buffer.concat([first, first])]) {
    const r = await compare(first, bad);
    assert.ok(!r.usable && r.score === 0);
    assert.match(r.warnings[0], /作品帧无效/);
  }
  const many = Array.from({ length: 17 }, (_, i) => frame(first, i));
  assert.equal((await compareFrames(many, many)).usable, false);
});

test('batch byte and pixel limits are checked before any malformed image is decompressed', async () => {
  const large = Buffer.from(first);
  large.writeUInt32BE(3000, 16); large.writeUInt32BE(3000, 20);
  for (const bytes of [large, Buffer.alloc(6 * 1024 ** 2)]) {
    const frames = Array.from({ length: 6 }, (_, i) => frame(bytes, i));
    const r = await compareFrames(frames, frames);
    assert.equal(r.usable, false);
    assert.equal(r.score, 0);
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0], /截图合计超过/);
  }
});

test('all five PNG row predictors decode grayscale, RGB and alpha consistently with independent fixtures', async () => {
  for (let filterType = 0; filterType < 5; filterType++) for (const colorType of [0, 2, 4, 6]) {
    const bytes = image((x, y) => [x * 19 % 256, y * 27 % 256, x + y, (x * y) % 256], 31, 27, { colorType, filterType });
    const expected = PNG.sync.read(bytes), decoded = await png.decode(bytes);
    for (let i = 0; i < 31 * 27; i++) for (let c = 0; c < 3; c++) {
      const u = i * 4;
      assert.equal(decoded.rgb[3 * i + c], 255 - Math.round((255 - expected.data[u + c]) * expected.data[u + 3] / 255));
    }
  }
});

test('indexed PNG palette and per-index transparency are composited before comparison', async () => {
  const chunk = (name, data) => {
    const block = Buffer.alloc(12 + data.length);
    block.writeUInt32BE(data.length);
    block.write(name, 4);
    data.copy(block, 8);
    block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4);
    return block;
  };
  const head = Buffer.from(first.subarray(16, 29));
  head[9] = 3;
  const rows = Buffer.alloc(97 * 96);
  for (let y = 0; y < 48; y++) rows.fill(1, y * 97 + 1, (y + 1) * 97);
  const paletted = Buffer.concat([
    first.subarray(0, 8), chunk('IHDR', head), chunk('PLTE', Buffer.from([1, 2, 3, 31, 44, 112])),
    chunk('tRNS', Buffer.from([0, 255])), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ]);
  const rendered = image((x, y) => y < 48 ? [31, 44, 112] : [255, 255, 255]);
  const r = await compare(paletted, rendered);
  assert.equal(r.score, 100);
});

test('contact sheet remains bounded and retains first, last and worst frames', async () => {
  const group = Array.from({ length: 16 }, (_, i) => frame(first, i * 300));
  const r = await compareFrames(group, group.map((f, i) => i === 7 ? frame(second, f.atMs) : f));
  assert.ok(r.contactSheetTimes.length <= 6);
  assert.equal(r.contactSheetTimes[0], 0);
  assert.equal(r.contactSheetTimes.at(-1), 4500);
  assert.ok(r.contactSheetTimes.includes(2100));
  assert.equal(r.pairs.length, 16);
  assert.ok(r.score < 100);
});

test('aborting before or during a comparison rejects with the cancellation instead of returning a score', async () => {
  const frames = sequence(first, second, third);
  await assert.rejects(compareFrames(frames, frames, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  const ctrl = new AbortController();
  const pending = compareFrames(frames, frames, { signal: ctrl.signal });
  setImmediate(() => ctrl.abort());
  await assert.rejects(pending, { name: 'AbortError' });
});
