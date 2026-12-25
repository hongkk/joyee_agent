'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {readFileSync} = require('node:fs');
const {zipSync, unzipSync} = require('fflate');
const {parsePackage, unpackPackage} = require('../server/reference-package.cjs');

function archive(entries, level = 0) {
  const map = Object.create(null);
  for (const [key, value] of Object.entries(entries)) map[key] = Buffer.from(value);
  return Buffer.from(zipSync(map, {level}));
}
const index = '<html><title>夜航</title><canvas width="400" height="700"></canvas></html>';
const png = readFileSync(path.join(__dirname, '..', 'release', 'preview.png'));
const text = report => [report.summary, ...report.sections.map(s => s.name + '\n' + s.text)].join('\n');
const central = b => b.readUInt32LE(b.length - 6);
const next = (b, c) => c + 46 + b.readUInt16LE(c + 28) + b.readUInt16LE(c + 30) + b.readUInt16LE(c + 32);
function checkOutput(analysis) {
  assert.ok(analysis.summary.isWellFormed());
  assert.ok(analysis.sections.length <= 256);
  assert.ok(analysis.sections.every(s => s.name.isWellFormed() && s.text.isWellFormed() && Buffer.byteLength(s.text) <= 16384));
  assert.equal(analysis.sections.reduce((n,s) => n + Buffer.byteLength(s.text), 0), analysis.stats.textBytes);
  assert.equal(analysis.assets.reduce((n,a) => n + a.bytes.length, 0), analysis.stats.assetBytes);
  assert.ok(analysis.stats.assetBytes <= 32 * 1024 * 1024);
  assert.ok(analysis.stats.textBytes <= 2.5 * 1024 * 1024);
}

test('Store 和 Deflate 均保留原始文件字节，去掉入口共同外层，支持空样式和唯一 htm', () => {
  for (const level of [0, 6]) {
    const bytes = archive({'我的 包/发布版/Play.HTM':index,'我的 包/发布版/静态 目录/封面.png':png,
      '我的 包/发布版/style.css':''}, level);
    const bundle = unpackPackage(new Uint8Array(bytes));
    assert.equal(bundle.entry, 'Play.HTM');
    assert.deepEqual(bundle.html, Buffer.from(index));
    assert.ok(bundle.files instanceof Map);
    assert.deepEqual([...bundle.files.keys()], ['静态 目录/封面.png', 'style.css']);
    assert.deepEqual(bundle.files.get('静态 目录/封面.png'), png);
    assert.ok(Buffer.isBuffer(bundle.files.get('style.css')));
    assert.equal(bundle.files.get('style.css').length, 0);
  }
  const withDirs = zipSync({folder:{'index.html':Buffer.from(index),styles:{'game.css':Buffer.from('body{}')}}});
  assert.equal(unpackPackage(withDirs).files.get('styles/game.css').toString(), 'body{}');
});

test('按入口关联脚本模块、配置、样式导入、相对图片与循环引用，未引用文件不进入正文', () => {
  const entry = '<title>自制关卡</title><script type="module" src="js/main.js?v=2"></script>' +
    '<link rel="stylesheet" href="./css/play.css"><img src="图片/blue%20moon.png#overlay">';
  const input = archive({
    'demo/index.html':entry,
    'demo/js/main.js':'import {start} from "./actions.js";fetch("settings/rules.json");',
    'demo/js/actions.js':'import "./main.js";const goal=38;let moves=16,score=0;' +
      'document.addEventListener("pointerup",go);function go(){if(score>=goal)win()}',
    'demo/css/play.css':'@import "./colors.css";.tile{background-image:url(../图片/blue%20moon.png)}',
    'demo/css/colors.css':'@import url("more.css");#board{color:#f0c208}',
    'demo/css/more.css':'/* url(../ignore.png) */ .tile{display:grid}',
    'demo/图片/blue moon.png':png,
    'demo/settings/rules.json':'{"difficulty":4}',
    'demo/not-used.js':'globalThis.__must_not_appear=1;',
  });
  const {analysis, bundle} = parsePackage(input, '例子.zip');
  checkOutput(analysis);
  assert.equal(bundle.html.toString(), entry);
  assert.equal(analysis.stats.packageFiles, 9);
  assert.equal(analysis.stats.linkedFiles, 7);
  assert.equal(analysis.stats.missingRefs, 0);
  assert.equal(analysis.stats.outsideRefs, 0);
  assert.match(analysis.summary, /1 张可导入静态图片/);
  assert.match(analysis.summary, /moves=16/);
  assert.match(analysis.summary, /score >= goal.*goal=38/);
  assert.match(analysis.summary, /pointerup/);
  assert.match(text(analysis), /#board\{color:#f0c208\}/);
  assert.match(text(analysis), /display:grid/);
  assert.match(text(analysis), /"difficulty":4/);
  assert.match(text(analysis), /图片\/blue moon.png .*素材索引 0/);
  assert.doesNotMatch(text(analysis), /__must_not_appear|not-used/);
  assert.deepEqual(analysis.assets[0].bytes, png);
  assert.match(analysis.assets[0].name, /^package-001-[\w-]+\.png$/);
  assert.equal(globalThis.__must_not_appear, undefined);
});

test('相对 base 和 CSS 按目录解析，内联位图与独立文件合并去重，跳过伪装图片', () => {
  const {analysis} = parsePackage(archive({
    'index.html':'<base href="./static/"><link rel="stylesheet" href="css/index.css">' +
      '<img src="data:image/png;base64,' + png.toString('base64') + '"><img src="bad.jpg">',
    'static/css/index.css':'body{background:url("../picture.png")}',
    'static/picture.png':png, 'static/bad.jpg':'bad image',
  }));
  checkOutput(analysis);
  assert.equal(analysis.stats.linkedFiles, 3);
  assert.equal(analysis.stats.rejectedImages, 1);
  assert.equal(analysis.assets.length, 1);
  assert.match(text(analysis), /picture\.png.*素材索引 0（重复）/);
  assert.match(analysis.warnings.join(''), /图片/);
});

test('远程地址、文件 URL、越界及其编码变体均不能选取同名本地文件', () => {
  const name = 'private-looking.js';
  const blocked = ['file:///','https://example.invalid/','//cdn.invalid/','../','%2e%2e/','%2f','x/%5c/','C:/','ftp://remote/'];
  const {analysis} = parsePackage(archive({
    'index.html':blocked.map(v => '<script src="' + v + name + '"></script>').join('') +
      '<img src="MISSING.png"><script>globalThis.__packageShouldNeverRun = true;</script>',
    [name]:'const __hiddenPackageValue = 4242;',
  }));
  assert.equal(globalThis.__packageShouldNeverRun, undefined);
  assert.equal(analysis.stats.linkedFiles, 0);
  assert.equal(analysis.stats.missingRefs, 1);
  assert.equal(analysis.stats.outsideRefs, blocked.length);
  assert.doesNotMatch(text(analysis), /__hiddenPackageValue/);
  const remoteBase = parsePackage(archive({
    'index.html':'<base href="https://cdn.invalid/"><script src="a.js"></script>', 'a.js':'const __hiddenPackageValue = 111;',
  })).analysis;
  assert.equal(remoteBase.stats.linkedFiles, 0);
  assert.doesNotMatch(text(remoteBase), /__hiddenPackageValue/);
});

test('独立音频不做解压、导入或转发，清单只提示数量', () => {
  const z = archive({'unused.mp3': 'non-audio-test-placeholder', 'index.html':index}, 6);
  const start = 30 + z.readUInt16LE(26) + z.readUInt16LE(28);
  z[start] ^= 255; // Invalid compressed bytes in a deliberately ignored entry.
  const {analysis, bundle} = parsePackage(z);
  assert.equal(bundle.files.size, 0);
  assert.equal(analysis.assets.length, 0);
  assert.match(bundle.warnings.join(''), /忽略 1 个独立音频/);
  assert.doesNotMatch(text(analysis), /non-audio-test-placeholder/);
});

test('拒绝路径穿越、非法设备名、隐藏和私有配置、可执行文件、嵌套压缩包', () => {
  for (const file of ['../outside.js', '/root.js', 'C:/path.js', '\\\\host\\folder\\x.js', 'src\\file.js',
    'a//b.css', 'bad /x.js', ' bad/y.css', 'a./b.js', 'a:stream.js', 'x%2fy.js', 'x?file.js', 'x#file.js',
    'aux.js', 'COM1.png', 'nul/f.js', '__proto__/file.js', 'constructor/a.js', 'x\u202e/a.js',
    '.env', '.git/HEAD', '.aws/config.json', 'node_modules/lib/a.js', 'auth.json', 'credentials.json',
    'service-account-test.json', 'client_secret_local.json', 'tokens.txt', 'access-token.json',
    'auth_token.json', 'refreshToken.json', 'package-lock.json', 'tsconfig.json',
    'desktop.ini', 'a.lnk', 'web.exe', 'a.cmd', 'content.zip']) {
    assert.throws(() => unpackPackage(archive({'index.html':index, [file]:'abc'})), {status:415}, file);
  }
  const hidden = archive({'index.html':index,'storage.bin':archive({'index.html':index})});
  assert.throws(() => unpackPackage(hidden), {status:415});
  assert.throws(() => unpackPackage(archive({'index.html':index,'code.js':Buffer.from([0xff])})), {status:415});
  assert.throws(() => unpackPackage(archive({'index.html':index, ['a/'.repeat(13)+'file.js']:'x'})), {status:413});
});

test('入口唯一，拒绝同名、大小写、目录、标准化和跨根冲突', () => {
  assert.throws(() => unpackPackage(archive({'script.js':'hello'})), {status:415});
  assert.throws(() => unpackPackage(archive({'index.html':''})), {status:415});
  for (const other of [
    {'index.html':index,'launch.htm':index},
    {'a/index.html':index,'b/image.png':png},
    {'index.html':index,'Game.js':'a','GAME.JS':'b'},
    {'index.html':index,'游戏/é.js':'a','游戏/e\u0301.js':'b'},
    {'index.html':index,'a.js':'file','a.js/file.js':'folder'},
    {'index.html':index,'JS/game.js':'a','js/image.png':png},
  ]) assert.throws(() => unpackPackage(archive(other)), {status:409});
  const z = archive({'index.html':index,'a.js':'a','b.js':'b'});
  const c = next(z, next(z, central(z)));
  z[c + 46] = z[z.readUInt32LE(c + 42) + 30] = 97;
  assert.throws(() => unpackPackage(z), {status:409});
});

test('拒绝 symlink、特殊节点、加密、伪造校验、截断和不匹配的本地目录记录', () => {
  const pristine = archive({'index.html':index, 'script.js':'hello'});
  const c = central(pristine), n = next(pristine, c);
  for (const corrupt of [
    b => b.writeUInt32LE(0xa1ff0000,c+38), b => b.writeUInt32LE(0x10000000,c+38),
    b => b.writeUInt32LE(0x400,c+38), b => b.writeUInt32LE(0x10,c+38),
    b => b.writeUInt16LE(1,c+8), b => b.writeUInt16LE(12,c+10),
    b => b.writeUInt16LE(1,b.length-18), b => b.writeUInt32LE(0,n+42),
    b => b.writeUInt32LE(0,c+16), b => b.writeUInt32LE(7,22), b => b.writeUInt16LE(65535,28),
    b => { b[30] ^= 1; }, b => { b[40] ^= 1; }, b => { b[c+46] = 255; },
  ]) {
    const data = Buffer.from(pristine);
    corrupt(data);
    assert.throws(() => unpackPackage(data), {status:415});
  }
  for (const data of [Buffer.from('PK'), pristine.subarray(0,-1), Buffer.concat([pristine,Buffer.from('x')])])
    assert.throws(() => unpackPackage(data), {status:415});
  const compressed = archive({'index.html':index, 'script.js':'x'.repeat(2000)},6);
  const which = next(compressed, central(compressed)), local = compressed.readUInt32LE(which+42);
  compressed.writeUInt32LE(1, which + 24);
  compressed.writeUInt32LE(1, local + 22);
  assert.throws(() => unpackPackage(compressed), {status:413});
});

test('512 文件边界、压缩比例、输入大小和单个文件上限在展开前生效', () => {
  const entries = {'index.html': index};
  for (let i=0; i<511; i++) entries['scripts/level' + i + '.json'] = '{}';
  assert.equal(unpackPackage(archive(entries)).files.size, 511);
  entries['extra.js'] = 'x';
  assert.throws(() => unpackPackage(archive(entries)), {status:413});
  assert.throws(() => unpackPackage(Buffer.allocUnsafe(100_000_001)), {status:413});
  const bomb = archive({'index.html':index,'pad.txt':'x'.repeat(5 * 1024 * 1024)}, 6);
  assert.throws(() => unpackPackage(bomb), {status:413});
  const large = archive({'index.html':index}, 6);
  large.writeUInt32LE(32 * 1024 * 1024 + 1, central(large) + 24);
  assert.throws(() => unpackPackage(large), {status:413});
});

test('配套 JS 的 JSON 页面封装可读，表达式版本不会执行', () => {
  const embedded = '<title>海港</title><button>启航</button><script>let moves=45;</script>';
  const files = {'index.html':'<script src="creative.js"></script>',
    'creative.js':'document.open();document.write(' + JSON.stringify(embedded) + ');document.close();'};
  const {analysis,bundle} = parsePackage(archive(files));
  assert.match(analysis.summary, /moves=45/);
  assert.match(analysis.summary, /启航/);
  assert.equal(bundle.files.get('creative.js').toString(), files['creative.js']);
  files['creative.js']='document.open();document.write("X"+(globalThis.__packageWrite=1)+"Y");document.close();';
  const bad = parsePackage(archive(files));
  assert.equal(globalThis.__packageWrite, undefined);
  assert.match(bad.analysis.warnings.join(''), /字符串无效/);
});

test('大依赖先加载时仍优先呈现独立玩法脚本，隔离试玩的入口不改写', () => {
  const sources = {}, tags = [];
  for (let i = 0; i < 4; i++) {
    const name = 'library-' + i + '.js';
    tags.push('<script src="' + name + '"></script>');
    sources[name] = '/*' + 'X'.repeat(3 * 1024 * 1024) + '*/';
  }
  const html = tags.join('') + '<script src="game.js"></script>';
  const {analysis, bundle} = parsePackage(archive({...sources,'index.html':html,
    'game.js':'let score=0;const goal=81;function tick(){if(score>=goal)win()}'}));
  assert.equal(bundle.html.toString(), html);
  assert.match(analysis.summary, /goal=81/);
  assert.match(analysis.warnings.join(''), /截取/);
  checkOutput(analysis);
});

test('自有 MoonHarbor 的全部 10 个渠道 ZIP，含 Adikteev 与 Google，静态定位成功', () => {
  const filename = path.join(__dirname, '..', 'release', 'MoonHarbor-14-channels.zip');
  const files = unzipSync(readFileSync(filename), {filter:f => f.name.endsWith('.zip') && f.originalSize < 5_000_000});
  assert.equal(Object.keys(files).length, 10);
  for (const [name, bytes] of Object.entries(files)) {
    const {analysis,bundle} = parsePackage(bytes, name);
    checkOutput(analysis);
    const originals = unzipSync(bytes); // This comparison uses only the bundled self-authored fixtures.
    assert.deepEqual(bundle.html, Buffer.from(originals['index.html']));
    assert.equal(bundle.files.size, Object.keys(originals).length - 1);
    for (const [path, data] of bundle.files) assert.deepEqual(data, Buffer.from(originals[path]));
    assert.match(analysis.summary, /MoonHarbor\.js/);
    assert.match(analysis.summary, /count === 6/);
    assert.match(analysis.summary, /TOUCH_END/);
    assert.equal(analysis.stats.cocos, true);
    assert.equal(analysis.stats.compressed, true);
    assert.equal(analysis.assets.length, 0);
    if (name.endsWith('_adikteev.zip')) {
      assert.equal(bundle.html.length, 307);
      assert.equal(bundle.files.get('creative.js').length, 812465);
      assert.equal(analysis.stats.linkedFiles, 2);
      assert.match(text(analysis), /creative\.js/);
      const tampered = Buffer.from(bytes), descriptor = tampered.indexOf(Buffer.from('504b0708','hex'));
      assert.ok(descriptor > 0);
      tampered[descriptor + 4] ^= 1;
      assert.throws(() => unpackPackage(tampered), {status:415});
      const giant = Buffer.concat([Buffer.alloc(4 * 1024 * 1024, 32), bundle.files.get('creative.js')]);
      const large = parsePackage(archive({'index.html':bundle.html, 'creative.js':giant, 'style.css':''}));
      assert.equal(large.analysis.stats.compressed, true);
      assert.match(large.analysis.summary, /count === 6/);
      assert.ok(large.bundle.files.get('creative.js').equals(giant));
    }
    if (name.endsWith('_google.zip')) assert.equal(bundle.files.size, 0);
  }
});

test('隔离解析保留 Buffer、Map、原入口及脚本文本，失败时返回冲突状态', async () => {
  const {parse} = require('../server/reference-parser.cjs');
  const html = '<script src="脚本/game.js"></script>';
  const input = archive({'发布/index.html':html,'发布/脚本/game.js':'let score=0; const target=72;'});
  const out = await parse(input, 'demo.zip', undefined, true);
  assert.ok(Buffer.isBuffer(out.bundle.html));
  assert.equal(out.bundle.html.toString(), html);
  assert.ok(out.bundle.files instanceof Map);
  assert.equal(out.bundle.files.get('脚本/game.js').toString(), 'let score=0; const target=72;');
  assert.match(out.analysis.summary, /target=72/);
  const bad = archive({'index.html':index, 'second.html':index});
  await assert.rejects(parse(bad, 'bad.zip', undefined, true), {status:409});
});

if (process.env.PLAYCRAFT_PACKAGE_BOUNDARY === '1') {
  test('真实展开 96 MiB 的包可通过隔离进程，多一个字节时拒绝', async () => {
    const {parse} = require('../server/reference-parser.cjs');
    const bin = Buffer.alloc(32 * 1024 * 1024), page = Buffer.from(index);
    // Small nonzero blocks keep the file below the compression-ratio limit.
    let state = 1;
    for (let i = 0; i < bin.length; i += 1024) {
      for (let k = 0; k < 16; k += 4) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        bin.writeUInt32LE(state, i + k);
      }
    }
    const pack = delta => zipSync({'index.html':page,'a.bin':bin,'b.bin':bin,
      'c.bin':bin.subarray(0,bin.length-page.length+delta)}, {level:1});
    const {bundle} = await parse(pack(0), 'boundary.zip', undefined, true);
    assert.equal([...bundle.files.values()].reduce((n,b) => n+b.length, bundle.html.length), 96 * 1024 * 1024);
    assert.ok(bundle.files.get('b.bin').equals(bin));
    await assert.rejects(parse(pack(1), 'over.zip', undefined, true), {status:413});
  });
}
