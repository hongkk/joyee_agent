'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { deflateSync, crc32 } = require('node:zlib');
const { PNG, jpegjs } = require('playwright-core/lib/utilsBundle');
const { planTextures, inspectTexture, limits } = require('../server/reference-textures.cjs');

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const at = (image, x, y) => Array.from(image.data.subarray((image.width * y + x) * 4, (image.width * y + x + 1) * 4));
const base = (x, y) => [32 + x, 71 + y, 112 + x + y, (x + y) % 2 ? 255 : 47];
function pixels(width, height, color = base) {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    data.set(color(x, y), 4 * (y * width + x));
  }
  return { width, height, data };
}
const png = (...args) => PNG.sync.write(pixels(...args));
const sheet = (bytes = png(7, 6)) => ({ path: 'bundle/atlas.png', name: 'atlas', bytes, mime: 'image/png' });
const child = (name, x, y, width, height, opts) => ({
  name, path: 'bundle/atlas.png', rect: { x, y, width, height }, ...opts,
});
const webp = Buffer.from('524946461a000000574542505650384c0d0000002f00000010071011118888fe0700', 'hex');
function chunk(name, data) {
  const b = Buffer.alloc(data.length + 12);
  b.writeUInt32BE(data.length);
  b.write(name, 4);
  data.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, b.length - 4)), b.length - 4);
  return b;
}
const ztxt = bytes => chunk('zTXt', Buffer.concat([Buffer.from('Creator\0\0'), deflateSync(bytes)]));
const insert = (png, extra, index = 33) => Buffer.concat([png.subarray(0, index), extra, png.subarray(index)]);

test('普通图片和通用 HTML 资源无需 Cocos 描述也能按原字节导入', () => {
  const bytes = png(4, 5);
  const r = planTextures({ assets: [
    { name: 'apple.png', mime: 'image/png', bytes: new Uint8Array(bytes) },
    { name: 'lime.webp', mime: 'image/webp', bytes: webp },
  ] });
  assert.deepEqual(r.warnings, []);
  const [a, b] = r.textures;
  assert.equal(a.path, 'assets/resources/textures/reference/apple.png');
  assert.equal(a.key, 'textures/reference/apple/spriteFrame');
  assert.equal(a.sha256, sha(bytes));
  assert.deepEqual(a.bytes, bytes);
  assert.equal(b.path, 'assets/resources/textures/reference/lime.webp');
  assert.equal(b.width, 1);
  assert.equal(r.stats.bytes, bytes.length + webp.length);
});

test('按真实字节去重，同时保留其他图名、来源和 Spine 帧名', () => {
  const s = sheet();
  const r = planTextures({ images: [s,
    { ...s, name: 'dance-0', path: 'rig/dance.png', sourceKind: 'spine', aliases: ['跳舞'] },
  ], frames: [{ ...child('dance', 0, 0, 7, 6), path: 'rig/dance.png' }] });
  assert.equal(r.stats.duplicates, 1);
  assert.equal(r.textures.length, 1);
  assert.equal(r.stats.directFrames, 1);
  assert.deepEqual(r.textures[0].aliases, ['dance-0', 'rig/dance.png', '跳舞', 'dance']);
  const clip = planTextures([{ ...s, sourceKind: 'spine', name: 'rig-a-idle-0' }]).textures[0];
  assert.equal(clip.sourceKind, 'spine');
  assert.equal(clip.stem, 'rig-a-idle-0');
});

test('已在原尺寸上的单图保留自身边缘、原始偏移和锚点，避免重复裁剪', () => {
  const s = sheet();
  const f = child('徽章', 1, 2, 4, 3, {
    originalSize: { width: 7, height: 6 }, offset: { x: -0.5, y: -0.5 }, pivot: { x: 0.2, y: 0.4 },
    capInsets: [1, 2, 3, 4], uuid: 'a@f9941', sourcePath: 'bundle/meta.json',
  });
  const r = planTextures({ images: [s], frames: [f] });
  assert.equal(r.textures.length, 1);
  const [t] = r.textures;
  assert.equal(t.sha256, sha(s.bytes));
  assert.deepEqual(t.pivot, f.pivot);
  assert.deepEqual(t.offset, f.offset);
  assert.deepEqual(t.frame.capInsets, f.capInsets);
  assert.equal(t.frame.sourcePath, f.sourcePath);
  assert.equal(t.frame.name, f.name);
});

test('非方形顺时针打包的帧按原方向复原，每个 RGBA 像素和透明边距都匹配', () => {
  const s = sheet();
  const f = child('runner', 2, 1, 4, 2, {
    rotated: true, originalSize: { width: 7, height: 6 }, offset: { x: 0.5, y: 1 },
  });
  const r = planTextures({ images: [s], frames: [f] }, { folder: 'ref-01234567' });
  assert.equal(r.stats.slices, 1);
  assert.equal(r.stats.atlases, 1);
  const [, t] = r.textures;
  assert.equal(t.path, 'assets/resources/textures/ref-01234567/frame-runner.png');
  assert.equal(t.key, 'textures/ref-01234567/frame-runner/spriteFrame');
  assert.equal(t.sourceSha256, sha(s.bytes));
  assert.deepEqual(t.frame.padding, { left: 2, top: 1 });
  const image = PNG.sync.read(t.bytes);
  for (let row = 0; row < 6; row++) for (let col = 0; col < 7; col++) {
    const expected = col >= 2 && col < 6 && row >= 1 && row < 3 ?
      base(4 - row, col - 1) : [0, 0, 0, 0];
    assert.deepEqual(at(image, col, row), expected);
  }
});

test('非旋转切片不会混入相邻纹理，多个切片共用同一原图', () => {
  const r = planTextures({ images: [sheet()], frames: [
    child('side', 1, 1, 2, 3), child('edge', 4, 4, 3, 2),
  ] });
  assert.equal(r.stats.slices, 2);
  assert.equal(r.stats.atlases, 1);
  for (const t of r.textures.slice(1)) {
    const image = PNG.sync.read(t.bytes), { rect } = t.frame;
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++)
      assert.deepEqual(at(image, x, y), base(x + rect.x, y + rect.y));
  }
});

test('索引透明度不丢失，支持小型压缩 PNG 注释但不泄露内容', () => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(3, 0); header.writeUInt32BE(1, 4); header[8] = 2; header[9] = 3;
  const bytes = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), ztxt(Buffer.from('private note')),
    chunk('PLTE', Buffer.from([10, 20, 30, 40, 50, 60, 70, 80, 90])),
    chunk('tRNS', Buffer.from([255, 63, 0])), chunk('IDAT', deflateSync(Buffer.from([0, 0b00011000]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  const r = planTextures({ images: [sheet(bytes)], frames: [child('p', 1, 0, 2, 1)] });
  assert.equal(r.textures[0].sha256, sha(bytes));
  const image = PNG.sync.read(r.textures[1].bytes);
  assert.deepEqual(at(image, 0, 0), [40, 50, 60, 63]);
  assert.deepEqual(at(image, 1, 0), [70, 80, 90, 0]);
  assert.ok(!JSON.stringify(r.textures.map(({ bytes, ...meta }) => meta)).includes('private note'));
});

test('JPEG 按原格式完整保留，图集子帧以解码后的像素无损保存', () => {
  const bytes = jpegjs.encode(pixels(12, 8), 94).data;
  const r = planTextures({ images: [{ path: 'a.jpg', name: '背景', mime: 'image/jpg', bytes }],
    frames: [{ ...child('portion', 2, 3, 6, 3), path: 'a.jpg' }] });
  const [photo, frame] = r.textures;
  assert.equal(photo.mime, 'image/jpeg');
  assert.deepEqual(photo.bytes, bytes);
  assert.ok(photo.path.endsWith('.jpg'));
  assert.equal(frame.mime, 'image/png');
  const native = jpegjs.decode(bytes), cropped = PNG.sync.read(frame.bytes);
  for (let y = 0; y < 3; y++) for (let x = 0; x < 6; x++)
    assert.deepEqual(at(native, 2 + x, 3 + y), at(cropped, x, y));
});

test('元数据解压超限、CRC 错误、截断、伪造尺寸、动画或错配类型均不可导入', () => {
  const b = png(4, 3), invalid = Buffer.from(b);
  invalid[0] = 0;
  const corruptTag = ztxt(Buffer.from('ok'));
  corruptTag[10] ^= 1;
  const tooLarge = insert(b, ztxt(Buffer.alloc(65537)));
  const budget = { comments: 70000 };
  assert.throws(() => inspectTexture(tooLarge, 'image/png', budget));
  assert.equal(budget.comments, 70000 - 65536);
  const over = Buffer.from(b);
  over.writeUInt32BE(8193, 16);
  over.writeUInt32BE(crc32(over.subarray(12, 29)), 29);
  for (const x of [Buffer.from('not a picture'), b.subarray(0, -1), invalid, over,
    Buffer.alloc(limits.fileBytes + 1), insert(b, corruptTag), insert(b, chunk('acTL', Buffer.alloc(8))),
    insert(b, ztxt(Buffer.from('late')), b.length - 12), insert(b, ztxt(Buffer.alloc(27000)).subarray(0, -1))]) {
    assert.throws(() => inspectTexture(x, 'image/png'));
  }
  assert.throws(() => inspectTexture(b, 'image/jpeg'));
  const r = planTextures([sheet(invalid), { ...sheet(b), width: 5 }, { ...sheet(b), mime: 'text/html' }, sheet(b)]);
  assert.equal(r.stats.rejected, 3);
  assert.equal(r.textures.length, 1);
  assert.ok(r.warnings.length);
});

test('未使用的透明帧、错误位置、伪造旋转或超限画布不会触发大内存分配', () => {
  const r = planTextures({ images: [sheet()], frames: [
    null, child('too far', 5, 1, 2, 3, { rotated: true }), child('bad axis', 1, -1, 1, 1),
    child('empty', 0, 0, 0, 1), child('huge', 0, 0, 2, 1, { originalSize: { width: 8192, height: 8192 } }),
    child('bad rotation', 0, 0, 2, 3, { rotated: 'yes' }), child('split', 1.1, 1, 1, 1),
    child('pivot', 0, 0, 3, 2, { pivot: { x: NaN, y: 2 } }),
    child('moved', 1, 1, 1, 1, { offset: { x: 422, y: 10 } }),
    child('legit', 0, 0, 4, 2),
  ] });
  assert.equal(r.stats.rejectedFrames, 9);
  assert.equal(r.stats.slices, 1);
  assert.equal(r.textures.length, 2);
  assert.ok(r.warnings.length < limits.warnings);
});

test('同路径对应不同内容时不猜测映射，也不丢弃两个原文件', () => {
  const r = planTextures({ images: [sheet(), sheet(png(8, 4))], frames: [child('f', 0, 0, 1, 1)] });
  assert.equal(r.textures.length, 2);
  assert.equal(r.stats.rejectedFrames, 1);
  assert.equal(r.stats.atlases, 0);
});

test('目录固定在 textures 下，磁盘文件名不冲突、无设备名且可通过工作台路径检查', () => {
  const { allowedPath } = require('../server/agent-tools.cjs');
  const names = ['Foo.png', 'foo.jpeg', 'CON', 'lpt2', 'NUL.png', '../../name', '__proto__',
    'A'.repeat(180), '完整场景', 'credentials.png', 'access_token.png', 'id_rsa.cat', 'private', 'secrets.png',
    'https://user:pass@example.org/scene.png?auth_token=bad', 'C:\\Users\\someone\\file.png'];
  const imgs = names.map((name, i) => ({ name, bytes: png(i + 1, 1) }));
  const folder = 'r'.repeat(40);
  const a = planTextures(imgs, { folder }), b = planTextures(imgs, { folder });
  assert.deepEqual(a, b);
  assert.equal(a.textures.length, names.length);
  const keys = new Set();
  for (const t of a.textures) {
    assert.match(t.path, /^assets\/resources\/textures\/r{40}\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.png$/);
    assert.ok(t.path.length + 5 <= 142);
    assert.equal(allowedPath(t.path), true);
    assert.equal(allowedPath(t.path + '.meta'), true);
    assert.ok(!keys.has(t.key.toLowerCase()));
    keys.add(t.key.toLowerCase());
    assert.doesNotMatch(t.source, /user:pass|auth_token|someone/);
  }
  for (const folder of ['.', '..', 'x/y', 'a\\b', 'con', 'id_rsa-other', 'private', '目录', 'x'.repeat(41)])
    assert.throws(() => planTextures([], { folder }));
});

test('大量重复原图按摘要合并，超量引用发出警告，仍可准确计数', () => {
  const img = sheet(), f = child('full', 0, 0, 7, 6);
  const r = planTextures({ images: Array(limits.images + 3).fill(img), frames: Array(limits.frames + 1).fill(f) });
  assert.equal(r.textures.length, 1);
  assert.equal(r.stats.duplicates, limits.images - 1);
  assert.equal(r.stats.rejected, 3);
  assert.equal(r.stats.directFrames, limits.frames);
  assert.equal(r.stats.rejectedFrames, 1);
  assert.equal(r.warnings.length, 2);
});
