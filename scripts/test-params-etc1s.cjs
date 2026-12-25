'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {openBrowser} = require('./browser.cjs');
const {colors, etc1sTexture} = require('../test/fixtures/params-etc1s.cjs');

const scratch = path.resolve(__dirname, '../.local/params-etc1s');
fs.mkdirSync(scratch, {recursive: true});
const home = fs.mkdtempSync(path.join(scratch, 'run-'));
process.env.PLAYCRAFT_HOME = home;
process.env.CODEX_HOME = path.join(home, 'unused');
const p = require('../server/project.cjs');
const {createStudio} = require('../server/index.cjs');
const runtime = {status: () => ({installed: false}), async inspect() {}, release() {}, stop() {}};
const app = createStudio({demo: false, agentOptions: {runtime}});
const report = {checks: [], workers: 0, wasmLoads: 0, errors: [], external: []};
const step = name => { report.checks.push(name); console.log('✓', name); };
let page, browser;

async function verifyPixels(texture) {
  // The pinned Three.js UMD file needs a CJS extension outside its ESM package.
  const wrapper = path.join(home, 'basis_transcoder.cjs');
  fs.copyFileSync(require.resolve('three/addons/libs/basis/basis_transcoder.js'), wrapper);
  const wasmBinary = fs.readFileSync(require.resolve('three/addons/libs/basis/basis_transcoder.wasm'));
  const basis = await require(wrapper)({wasmBinary});
  basis.initializeBasis();
  const file = new basis.KTX2File(texture);
  try {
    assert.ok(file.isValid() && file.isETC1S() && !file.isUASTC() && !file.getHasAlpha());
    assert.deepEqual([file.getWidth(), file.getHeight(), file.getLevels()], [8, 8, 1]);
    assert.ok(file.startTranscoding());
    const rgba32 = 13;
    const pixels = new Uint8Array(8 * 8 * 4);
    assert.ok(file.transcodeImage(pixels, 0, 0, 0, rgba32, 0, -1, -1));
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const i = (8 * y + x) * 4;
      assert.deepEqual([...pixels.subarray(i, i + 4)], colors[2 * (y >> 2) + (x >> 2)], 'pixel ' + x + ',' + y);
    }
    report.texture = {width: 8, height: 8, bytes: texture.length, sha256: p.sha(texture),
      format: 'ETC1S/BasisLZ', sourceRGBA: colors, exactPixels: 64};
    step('Basis 解码 8×8 ETC1S 纹理，64 个 RGBA 像素均与预设值一致');
  } finally {
    file.close();
    file.delete();
  }
}

async function fixture(texture) {
  const db = p.initialize();
  const project = p.makeProject('ETC1S 四色校验', 'starter');
  db.projects.push(project);
  p.jsonWrite(p.stateFile, db);
  const dir = path.join(p.dirOf(project.id), 'src/assets');
  fs.mkdirSync(dir, {recursive: true});
  // A PNG made from the literal colors provides an independent reference
  // under the preview's actual WebGL color conversion and tone mapping.
  const png = await page.evaluate(colors => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    const ctx = canvas.getContext('2d');
    colors.forEach(([r, g, b], i) => {
      ctx.fillStyle = 'rgb(' + [r, g, b].join(',') + ')';
      ctx.fillRect((i % 2) * 4, (i >> 1) * 4, 4, 4);
    });
    return canvas.toDataURL().split(',')[1];
  }, colors);
  fs.writeFileSync(path.join(dir, 'colors.png'), Buffer.from(png, 'base64'));
  fs.writeFileSync(path.join(dir, 'colors.ktx2'), texture);
  const points = new Float32Array([-1,-1,0, 1,-1,0, 1,1,0, -1,1,0, 0,1, 1,1, 1,0, 0,0]);
  const geometry = Buffer.concat([Buffer.from(points.buffer), Buffer.from(new Uint16Array([0,1,2,0,2,3]).buffer)]);
  fs.writeFileSync(path.join(dir, 'quad.bin'), geometry);
  for (const compressed of [false, true]) {
    const extensions = ['KHR_materials_unlit', ...(compressed ? ['KHR_texture_basisu'] : [])];
    const doc = {
      asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
      extensionsUsed: extensions, extensionsRequired: extensions,
      meshes: [{primitives: [{attributes: {POSITION: 0, TEXCOORD_0: 1}, indices: 2, material: 0}]}],
      materials: [{extensions: {KHR_materials_unlit: {}}, pbrMetallicRoughness: {baseColorTexture: {index: 0}}}],
      samplers: [{magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071}],
      textures: [compressed ? {sampler: 0, extensions: {KHR_texture_basisu: {source: 0}}} : {sampler: 0, source: 0}],
      images: [compressed ? {uri: 'colors.ktx2', mimeType: 'image/ktx2'} : {uri: 'colors.png', mimeType: 'image/png'}],
      buffers: [{uri: 'quad.bin', byteLength: geometry.length}],
      bufferViews: [[0, 48], [48, 32], [80, 12]].map(([byteOffset, byteLength]) => ({buffer: 0, byteOffset, byteLength})),
      accessors: [
        {bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-1,-1,0], max: [1,1,0]},
        {bufferView: 1, componentType: 5126, count: 4, type: 'VEC2'},
        {bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR'},
      ],
    };
    fs.writeFileSync(path.join(dir, compressed ? '02-etc1s.gltf' : '01-png.gltf'), JSON.stringify(doc));
  }
  return project;
}

// Compare the entire central 17x17 region of each of the four swatches.
async function sample(canvas, name) {
  const png = await canvas.screenshot({path: path.join(home, name + '.png')});
  const result = await page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], {type: 'image/png'}));
    const canvas = document.createElement('canvas');
    const w = canvas.width = bitmap.width, h = canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const distance = Math.round(Math.min(w, h) * 0.15);
    const patches = [[-1,-1], [1,-1], [-1,1], [1,1]].map(([x, y]) => {
      const cx = (w >> 1) + x * distance, cy = (h >> 1) + y * distance;
      return Array.from(ctx.getImageData(cx - 8, cy - 8, 17, 17).data);
    });
    return {size: [w,h], patches, centers: patches.map(p => p.slice(144 * 4, 145 * 4))};
  }, Array.from(png));
  return {...result, pngSha256: p.sha(png)};
}

function compare(actual, reference) {
  // Opening a local GLB hides the version selector, making the canvas taller.
  // sample() anchors the four patches relative to each canvas independently.
  const maxDelta = actual.patches.map((patch, q) => Math.max(...patch.map((v, i) => Math.abs(v - reference.patches[q][i]))));
  assert.ok(Math.max(...maxDelta) <= 12, JSON.stringify({actual: actual.centers, expected: reference.centers, maxDelta}));
  return {size: actual.size, centers: actual.centers, maxDelta, pngSha256: actual.pngSha256};
}

async function run() {
  console.log('Evidence', home);
  const texture = await etc1sTexture();
  await verifyPixels(texture);
  browser = await openBrowser();
  page = await browser.newPage({viewport: {width: 1520, height: 955}, locale: 'zh-CN', acceptDownloads: true});
  page.setDefaultTimeout(20000);
  const project = await fixture(texture);
  await once(app.listen(0, '127.0.0.1'), 'listening');
  const base = 'http://127.0.0.1:' + app.address().port;
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('console', m => { if (m.type() === 'error') report.errors.push(m.text().slice(0, 200)); });
  page.on('worker', () => report.workers++);
  page.on('response', r => {
    if (r.ok() && new URL(r.url()).pathname.endsWith('/basis_transcoder.wasm')) report.wasmLoads++;
  });
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(base + '/') || url.startsWith('blob:') || url.startsWith('data:')) return route.continue();
    report.external.push('blocked');
    return route.abort();
  });
  const panel = page.locator('#tool-content .pc-params.pp-panel');
  const canvas = panel.locator('canvas');
  const act = name => panel.locator('[data-act="' + name + '"]').first().click();
  const select = panel.locator('[data-model]');
  async function front(name) {
    await panel.locator('canvas,[role=alert]').first().waitFor();
    assert.equal(await canvas.count(), 1, await panel.innerText());
    assert.match(await panel.locator('.pp-model-controls').textContent(), /2 个三角形/);
    await act('front');
    await panel.locator('[data-tune=grid]').uncheck();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    return sample(canvas, name);
  }
  await page.goto(base + '/agent?workspace=' + project.id + '&view=model');
  await select.waitFor();
  assert.equal(await select.inputValue(), 'src/assets/01-png.gltf');
  const ref = await front('etc1s-reference');
  report.preview = {size: ref.size, pixelsPerPass: 4 * 17 * 17, channelTolerance: 12,
    pngCenters: ref.centers, referencePngSha256: ref.pngSha256};
  const [r, g, b, y] = ref.centers;
  // ACES changes brightness and saturation, particularly for pure green.
  // Establish the reference hue and orientation before comparing channels.
  assert.ok(r[0] > Math.max(r[1], r[2]) + 75 && g[1] > Math.max(g[0], g[2]) + 75 &&
    b[2] > Math.max(b[0], b[1]) + 75 && Math.min(y[0], y[1]) > y[2] + 75, JSON.stringify(ref.centers));
  const workers = report.workers;
  await select.selectOption('src/assets/02-etc1s.gltf');
  report.preview.externalKtx2 = compare(await front('etc1s'), ref);
  assert.ok(report.workers > workers && report.wasmLoads > 0);
  step('外置 KTX2 经 glTF 合包及浏览器 Basis 工作线程转码，四区 WebGL 截图与 PNG 对照一致');
  const [download] = await Promise.all([page.waitForEvent('download'), act('download')]);
  const glb = fs.readFileSync(await download.path());
  assert.equal(glb.toString('ascii', 0, 4), 'glTF');
  assert.ok(glb.includes(texture));
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), act('open')]);
  await chooser.setFiles({name: 'etc1s.glb', mimeType: 'model/gltf-binary', buffer: glb});
  await panel.locator('[data-version]').waitFor({state: 'detached'});
  report.preview.localGlb = compare(await front('etc1s-opened'), ref);
  const [res] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/params/model/import')), act('adopt')]);
  const imported = await res.json();
  assert.ok(res.ok() && imported.checkpoint?.id, imported.error);
  const saved = fs.readFileSync(path.join(p.dirOf(project.id), imported.path));
  assert.ok(saved.includes(texture));
  fs.writeFileSync(path.join(home, 'etc1s.glb'), saved);
  await panel.locator('[data-version]').waitFor();
  assert.equal(await select.inputValue(), imported.path);
  report.preview.savedGlb = compare(await front('etc1s-saved'), ref);
  report.glb = {bytes: saved.length, sha256: p.sha(saved), embeddedKtx2Unchanged: true, checkpoint: true};
  await page.locator('#inspector').screenshot({path: path.join(home, 'etc1s-inspector.png')});
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.external, []);
  step('下载内嵌 ETC1S 的 GLB，经文件选择器重新打开并保存到工程，重载后纹理字节和四色仍一致');
}

run().catch(async error => {
  report.failure = error.message;
  process.exitCode = 1;
  console.error(error);
  await page?.screenshot({path: path.join(home, 'failed.png')}).catch(() => {});
}).finally(async () => {
  fs.writeFileSync(path.join(home, 'etc1s.json'), JSON.stringify(report, null, 2) + '\n');
  await browser?.close();
  app.stop();
});
