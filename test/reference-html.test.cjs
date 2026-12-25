'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { deflateSync, crc32 } = require('node:zlib');
const { unzipSync } = require('fflate');
const { parseHtml } = require('../server/reference-html.cjs');

const parse = text => parseHtml(Buffer.from(text), '自制示例.html');
const uri = (mime, bytes) => 'data:' + mime + ';base64,' + bytes.toString('base64');
const all = r => [r.summary, ...r.sections.map(s => s.name + '\n' + s.text), ...r.warnings].join('\n');
function chunk(tag, data) {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length);
  b.write(tag, 4);
  data.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, b.length - 4)), b.length - 4);
  return b;
}
function png({width = 1, pixel = 255, extra = [], stream = Buffer.from([0, pixel, 128, 64, 255])} = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), ...extra,
    chunk('IDAT', deflateSync(stream)), chunk('IEND', Buffer.alloc(0))]);
}
function jpeg() {
  // One grey pixel. Constant quantization and one-code DC/AC tables.
  const table = [1, ...Array(16).fill(0)];
  return Buffer.from([
    255, 216, 255, 219, 0, 67, 0, ...Array(64).fill(1),
    255, 192, 0, 11, 8, 0, 1, 0, 1, 1, 1, 17, 0,
    255, 196, 0, 38, 0, ...table, 16, ...table,
    255, 218, 0, 8, 1, 1, 0, 0, 63, 0, 63, 255, 217,
  ]);
}
function webp() {
  return Buffer.from('524946461a000000574542505650384c0d0000002f00000010071011118888fe0700', 'hex');
}
function wrapper(text) {
  const base64 = deflateSync(Buffer.from(text)).toString('base64');
  return '<html><script>const x=Uint8Array.from(atob("' + base64 +
    '"),v=>v.charCodeAt(0));fflate.unzlibSync(x);new DOMParser()</script></html>';
}
function verifyReport(r) {
  assert.equal(r.stats.textBytes, r.sections.reduce((sum, s) => sum + Buffer.byteLength(s.text), 0));
  assert.ok(r.stats.textBytes <= 2.5 * 1024 * 1024);
  assert.ok(r.sections.length <= 256);
  assert.ok(r.sections.every(s => Buffer.byteLength(s.text) <= 16384 && s.text.isWellFormed()));
  assert.ok(r.summary.isWellFormed());
  assert.equal(r.stats.assetBytes, r.assets.reduce((sum, a) => sum + a.bytes.length, 0));
  assert.ok(r.stats.assetBytes <= 32 * 1024 * 1024);
}

test('静态页面保留可追溯的元素、样式、交互、文案、变量和条件', () => {
  const r = parse('<!doctype html><html><title>跳跃 &amp; 星空</title><style>' +
    '#game{display:flex;background:#123456}</style><body>' +
    '<button onclick="startGame()" style="color:#fff">开始&#x6e38;戏</button>' +
    '<canvas id="game" width="450" height=800></canvas>' +
    '<script type="application/json">{"difficulty":7}</script>' +
    '<script>const goal=55;let score=0,moves=17;const label="再来一次";' +
    'game.addEventListener("pointerdown",jump);function jump(){moves--; score+=2;' +
    'if(score>=goal) win();else if(moves<=0) lose()} requestAnimationFrame(draw)</script></body></html>');
  verifyReport(r);
  const text = all(r);
  assert.match(r.summary, /跳跃 & 星空/);
  assert.match(r.summary, /moves=17/);
  assert.match(r.summary, /score >= goal.*goal=55/);
  assert.match(r.summary, /moves <= 0/);
  for (const value of ['开始游戏', '再来一次', 'pointerdown', 'onclick startGame()', 'requestAnimationFrame',
    'canvas id="game" width="450" height="800"', '#game{display:flex', '#fff', '"difficulty":7']) assert.ok(text.includes(value), value);
  assert.equal(r.stats.canvases, 1);
  assert.equal(r.stats.styles, 2);
  assert.equal(r.stats.handlers, 1);
  assert.match(text, /\[E\d+\] button/);
  assert.match(text, /\[J001\] 脚本/);
});

test('静态输入不会执行脚本、打开外链或读取磁盘引用，不把常见 URL 凭据写到报告中', () => {
  const r = parse('<html><head><link href="file:///never/read.txt">' +
    '<script src="https://alice:demo@example.invalid/game.js?token=privateLink"></script>' +
    '<style>@import "theme.css";#p{background:url(./board.png)}</style></head><body>' +
    '<script>globalThis.__testHtmlExecuted=1;throw new Error("不应执行");' +
    'const apiKey="privateValue";</script><img src="../never.png"><iframe src="about:blank"></iframe></body></html>');
  assert.equal(globalThis.__testHtmlExecuted, undefined);
  assert.equal(r.assets.length, 0);
  assert.ok(r.stats.external >= 6);
  assert.match(all(r), /example\.invalid\/game.js/);
  assert.match(all(r), /theme\.css/);
  assert.doesNotMatch(all(r), /privateLink|privateValue|alice:demo/);
  assert.match(r.warnings.join('\n'), /未访问/);
});

test('静态读取文本数据链接和配置，区分独立字面量与动态表达式', () => {
  const js = uri('text/javascript', Buffer.from('globalThis.__testInlineScript=1;let moves=10+bonus; const goal=24;' +
    'button.addEventListener("click",tap);function tap(){if(score>=goal)win()}'));
  const r = parse('<script type="application/json" id="gameconfig">{"difficulty":5,"maxMoves":31}</script>' +
    '<link rel="stylesheet" href="data:text/css,%23sky%7Bcolor%3A%2384c%7D">' +
    '<script src="' + js + '"></script><script src="data:application/javascript;base64,!!!!"></script>');
  assert.equal(globalThis.__testInlineScript, undefined);
  assert.match(r.summary, /maxMoves=31/);
  assert.match(r.summary, /得分至少为 24/);
  assert.match(r.summary, /输入事件 click/);
  assert.doesNotMatch(r.summary, /moves=10/);
  assert.match(all(r), /#sky\{color:#84c\}/);
  assert.match(all(r), /moves=10\+bonus/);
  assert.match(r.warnings.join(''), /编码无效/);
  assert.ok(!all(r).includes(js.slice(0, 40)));
});

test('PNG、JPEG、WebP 可从元素、CSS、脚本和资源表静态导入，去重并生成安全文件名', () => {
  const p = png(), j = jpeg(), w = webp();
  const picture = uri('image/png', p), photo = uri('image/jpeg', j), icon = uri('image/webp', w);
  const r = parse('<img id="../../Hero.#unsafe" src="' + picture + '">' +
    '<style>body{background:url("' + photo + '")}</style><script>var pic="' + picture + '";</script>' +
    '<script>window.__adapter_resource__=' + JSON.stringify({'../../foo/icon.webp': icon,
      'same.png': picture, '__proto__.png': picture, 'sprites.css': '.x{display:none}'}) + '</script>');
  verifyReport(r);
  assert.deepEqual(r.assets.map(a => a.mime), ['image/png', 'image/jpeg', 'image/webp']);
  assert.deepEqual(r.assets.map(a => a.bytes), [p, j, w]);
  assert.ok(r.assets.every(a => Buffer.isBuffer(a.bytes) && /^html-\d{3}[-\w]*\.(?:png|jpg|webp)$/.test(a.name)));
  assert.equal(r.stats.resources, 4);
  assert.equal(r.stats.embedded, 6);
  assert.match(all(r), /重复/);
  assert.match(all(r), /1×1/);
  assert.match(all(r), /display:none/);
  for (const value of [p, j, w]) assert.ok(!all(r).includes(value.toString('base64').slice(0, 18)));
});

test('不导入音频、GIF、SVG、动画、超大尺寸、压缩异常、伪装和截断的图片', () => {
  const p = png(), damaged = Buffer.from(p), w = webp(), j = jpeg();
  damaged[30] ^= 1;
  const animated = Buffer.concat([w.subarray(0,12), Buffer.from('565038580a00000002000000000000000000','hex'), w.subarray(12)]);
  animated.writeUInt32LE(animated.length - 8, 4);
  const sources = [
    uri('image/svg+xml', Buffer.from('<svg></svg>')), uri('image/gif', p),
    uri('audio/ogg', Buffer.from('no audio extraction')), uri('image/png', damaged), uri('image/png', j),
    uri('image/png', png({ extra: [chunk('acTL', Buffer.alloc(8))] })),
    uri('image/png', png({ width: 9821 })), uri('image/png', png({ stream: Buffer.alloc(1 << 20) })),
    uri('image/png', Buffer.concat([p, Buffer.from('<script>')])),
    uri('image/jpeg', j.subarray(0, -4)), uri('image/jpeg', Buffer.concat([j, p])),
    uri('image/webp', w.subarray(0, -1)), uri('image/webp', animated),
    'data:image/png;base64,ot*bad',
  ];
  const r = parse(sources.map(s => '<img src="' + s + '">').join('') +
    '<script>const sound="data:audio\\/mpeg;base64,QUJDREVGR0g="</script>');
  assert.equal(r.assets.length, 0);
  assert.equal(r.stats.embedded, sources.length + 1);
  assert.equal(r.stats.rejectedImages, sources.length - 3);
  assert.match(all(r), /audio\/ogg/);
  assert.doesNotMatch(all(r), /QUJDREVGR0g|bm8gYXVkaW8gZXh0cmFjdGlvbg/);
  assert.match(r.warnings.join(''), /图片引用/);
});

test('同一文件改变声明不会绕过类型检查，重复项不会占用静态图数量预算', () => {
  const p = png();
  const sources = [uri('image/png', p), uri('image/webp', p)];
  for (let pixel = 0; pixel < 256; pixel++) sources.push(uri('image/png', png({pixel})));
  sources.push(uri('image/jpeg', jpeg()), uri('image/png', p));
  const r = parse(sources.map(s => '<img src="' + s + '">').join(''));
  verifyReport(r);
  assert.equal(r.assets.length, 256);
  assert.equal(r.stats.rejectedImages, 2);
  assert.ok(r.assets.every(a => a.mime === 'image/png'));
  assert.match(all(r), /素材索引 255/);
  assert.match(all(r), /素材索引 0[^\n]*重复/);
});

test('资源表按单字符串读取，遇到非 JSON 表达式停止，后面的常规脚本仍能读取', () => {
  const data = JSON.stringify({ 'assets/main/index.js':'const goal=41;let hp=2;', 'icon.png':uri('image/png', png()) });
  const r = parse('<script>window.__adapter_resource__=' + data.slice(0,-1) +
    ',"a":(()=>{globalThis.__badResource=1})()}</script><script>function restart(){hp=2}</script>');
  assert.equal(globalThis.__badResource, undefined);
  assert.equal(r.assets.length, 1);
  assert.match(all(r), /goal=41/);
  assert.match(all(r), /function restart/);
  assert.match(r.warnings.join(''), /资源表/);
  const theme = parse('<script>window.__PLAYCRAFT_THEME_ASSETS__=' +
    JSON.stringify({'./assets/star.png':uri('image/png', png())}) + ';const target=91;</script>');
  assert.equal(theme.assets[0].name, 'html-001-star.png');
  assert.match(all(theme), /target=91/);
});

test('受限单层解包，拒绝错误的 zlib、过高展开比和二次展开', () => {
  const example = '<title>海湾</title><script>let moves=31</script>';
  const r = parse(wrapper(example));
  assert.match(r.summary, /海湾/);
  assert.match(r.summary, /moves=31/);
  assert.equal(r.stats.pageBytes, Buffer.byteLength(example));
  assert.throws(() => parse(wrapper('<main>' + 'X'.repeat(5 * 1024 * 1024) + '</main>')), {status:413});
  assert.throws(() => parse(wrapper(example).replace(/atob\("[^"]+"/, 'atob("Zm9v"')), {status:415});
  const nested = parse(wrapper(wrapper(example)));
  assert.doesNotMatch(all(nested), /moves=31/);
  assert.match(nested.warnings.join(''), /一层/);
});

test('拒绝过大、非 HTML、非 UTF-8、深嵌套、过量属性的输入', () => {
  for (const bytes of [Buffer.alloc(0), Buffer.from('no tags'), Buffer.from('<p>\0</p>'),
    Buffer.from([60, 112, 62, 255]), Buffer.from('PK\x03\x04')])
    assert.throws(() => parseHtml(bytes), {status:415});
  assert.throws(() => parse('<div>'.repeat(257)), {status:413});
  assert.throws(() => parse('<img ' + 'x="y" '.repeat(161) + '>'), {status:413});
  assert.throws(() => parseHtml(Buffer.allocUnsafe(100_000_001)), {status:413});
  assert.match(parse('前言<div>正文</div>后记').summary, /正文/);
});

test('文本按 UTF-8 字节分块，总预算、词法预算和内嵌资源计数生效', () => {
  const code = 'const count=3;' + '/*🪼星光'.repeat(105000);
  const r = parse(('<script>' + code + '</script>').repeat(4) +
    '<img src="data:,"/>'.repeat(4100));
  verifyReport(r);
  assert.ok(r.stats.textBytes >= 2 * 1024 * 1024);
  assert.ok(!all(r).includes('�'));
  assert.ok(r.sections.some(s => s.name.includes('续')));
  assert.equal(r.stats.embedded, 4096);
  assert.match(r.warnings.join(''), /4096/);
  assert.match(r.warnings.join(''), /总预算/);
  const many = parse('<script>' + 'count++;'.repeat(45000) + '</script>');
  assert.match(many.warnings.join(''), /词法分析/);
});

// ZIP is only a source of trusted, bundled test fixtures. No ZIP decoding
// path is exposed to reference uploads.
for (const [demo, channels] of [['MoonHarbor',14], ['JellyPop',6]]) {
  test('自有 ' + demo + ' 的 ' + channels + ' 个渠道包装均能静态定位游戏模块', () => {
    const file = path.join(__dirname, '..', 'release', demo + '-' + channels + '-channels.zip');
    const archive = unzipSync(readFileSync(file), {filter: f => /\.(html|zip)$/.test(f.name) && f.originalSize < 5_000_000});
    assert.equal(Object.keys(archive).length, channels);
    for (const [name, body] of Object.entries(archive)) {
      const files = name.endsWith('.zip') ? unzipSync(body, {filter: f =>
        /^(?:index.html|creative.js)$/.test(f.name) && f.originalSize < 5_000_000}) : {'index.html': body};
      if (files['creative.js']) {
        // Adikteev requires its sidecar. The index alone must not load it.
        const shell = parseHtml(files['index.html'], 'index.html');
        assert.equal(shell.stats.cocos, false);
        assert.match(all(shell), /creative\.js/);
        assert.equal(shell.assets.length, 0);
      }
      const r = parseHtml(files['creative.js'] || files['index.html'], name);
      verifyReport(r);
      assert.ok(r.stats.compressed && r.stats.cocos, name);
      assert.equal(r.stats.canvases, 1);
      assert.equal(r.stats.resources, 23);
      assert.equal(r.assets.length, 0); // The two inlined SDK icons are not game artwork.
      assert.match(all(r), /引擎或 SDK 内置图片/);
      assert.match(all(r), /assets\/main\/index\.js/);
      assert.match(all(r), /src\/settings.json/);
      assert.match(all(r), /GameRoot\.js/);
      assert.match(all(r), /playcraftRetry/);
      assert.match(all(r), /playcraftInstall/);
      assert.doesNotMatch(all(r), /data:audio\/mpeg;base64,|data:image\/webp;base64,|RIFF[0-9A-Za-z/+]{100,}/);
      assert.match(r.summary, /TOUCH_END/);
      assert.doesNotMatch(r.summary, /TOUCH_TIMEOUT|subThreadCount/);
      assert.match(r.sections[2].name, /(?:MoonHarbor|JellyBoard)\.js/);
      if (demo === 'MoonHarbor') {
        assert.match(r.summary, /MoonHarbor\.js/);
        assert.match(r.summary, /count === 6/);
        assert.match(r.summary, /count % 2/);
        assert.match(r.summary, /phase=lost/);
        assert.match(r.summary, /phase=won/);
        assert.match(r.summary, /六盏航灯点亮/);
        assert.match(all(r), /this\.boatX/);
      } else {
        assert.match(r.summary, /JellyBoard\.js/);
        assert.match(r.summary, /moves=12/);
        assert.match(r.summary, /score >= M.*M=28/);
        assert.match(r.summary, /点击相连的同色果冻/);
        assert.match(all(r), /this\.pieces/);
      }
    }
  });
}

test('独立解析进程完整传输图片，能取消解析并保留输入错误状态', async () => {
  const {parse: isolated} = require('../server/reference-parser.cjs');
  const p = readFileSync(path.join(__dirname, '..', 'release', 'preview.png'));
  const bytes = Buffer.from('<img src="' + uri('image/png', p) + '">');
  const r = await isolated(bytes, 'picture.html');
  assert.ok(Buffer.isBuffer(r.assets[0].bytes));
  assert.deepEqual(r.assets[0].bytes, p);
  await assert.rejects(isolated(Buffer.from('plain text'), 'invalid.html'), {status:415});
  const controller = new AbortController();
  const pending = isolated(bytes, 'abort.html', controller.signal);
  controller.abort();
  await assert.rejects(pending, {status:499});
});

// Run explicitly on the target machine to keep concurrent project-wide tests
// from allocating multiple 100 MB messages on small PCs.
if (process.env.PLAYCRAFT_HTML_BOUNDARY === '1') {
  test('进程边界 · 100,000,000 字节 HTML 仍能识别数据段后的玩法', async () => {
    const {parse: isolated} = require('../server/reference-parser.cjs');
    const bytes = Buffer.alloc(100_000_000, 'A');
    const suffix = '";</script><script>let moves=18;const goal=35;</script></html>';
    bytes.write('<html><title>test 100MB</title><script>const x="data:application/octet-stream;base64,');
    bytes.write(suffix, bytes.length - suffix.length);
    const r = await isolated(bytes, 'large.html');
    verifyReport(r);
    assert.equal(r.stats.sourceBytes, 100_000_000);
    assert.equal(r.assets.length, 0);
    assert.match(r.summary, /moves=18/);
    assert.match(r.summary, /goal=35/);
  });
  test('进程边界 · 单图 8 MiB、合计 32 MiB 的图片可完整返回', async () => {
    const {parse: isolated} = require('../server/reference-parser.cjs');
    const sizes = [8388609, 8388608, 8388608, 8388608, 8388608, 200];
    const sources = sizes.map((size, pixel) => {
      const pad = Buffer.alloc(size - png({pixel}).length - 12, 65);
      pad.write('Comment\0');
      const data = png({pixel, extra:[chunk('tEXt', pad)]});
      assert.equal(data.length, size);
      return '<img src="' + uri('image/png', data) + '">';
    });
    const r = await isolated(Buffer.from(sources.join('')), 'budget.html');
    verifyReport(r);
    assert.equal(r.assets.length, 4);
    assert.equal(r.stats.assetBytes, 32 * 1024 * 1024);
    assert.equal(r.stats.rejectedImages, 2);
  });
}
