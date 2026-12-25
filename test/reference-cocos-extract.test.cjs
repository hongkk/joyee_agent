'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {crc32,deflateSync} = require('node:zlib');
const {zipSync} = require('fflate');
const {extractCocosPackage:extract} = require('../server/reference-cocos-extract.cjs');
const {unpackPackage} = require('../server/reference-package.cjs');
const {bundleSource} = require('../server/reference-capture-source.cjs');

function block(name, bytes) {
  const out = Buffer.alloc(12 + bytes.length);
  out.writeUInt32BE(bytes.length);
  out.write(name, 4);
  bytes.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
  return out;
}
function png(commentBytes = 0, afterData = false) {
  const header = Buffer.from('00000004000000030806000000', 'hex');
  const blocks = [Buffer.from('89504e470d0a1a0a', 'hex'), block('IHDR', header),
    block('IDAT', deflateSync(Buffer.alloc(51))), block('IEND', Buffer.alloc(0))];
  if (commentBytes)
    blocks.splice(afterData ? 3 : 2, 0, block('zTXt',
      Buffer.concat([Buffer.from('author\0\0'), deflateSync(Buffer.alloc(commentBytes, 65))])));
  return Buffer.concat(blocks);
}
function ccon(text) {
  const body = Buffer.from(text), head = Buffer.alloc(16);
  head.write('CCON');
  head.writeUInt32LE(1, 4);
  head.writeUInt32LE(body.length + head.length + 4, 8);
  head.writeUInt32LE(body.length, 12);
  return Buffer.concat([head, body, Buffer.from([1,2,3,4])]);
}
const buf = value => Buffer.isBuffer(value) ? value : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
const pack = (input, level = 6) => Buffer.from(zipSync(Object.fromEntries(Object.entries(input)
  .map(([k,v]) => [k,buf(v)])),{level}));
const files = entries => new Map(Object.entries(entries).map(([k,v]) => [k,buf(v)]));
const uri = (bytes, mime = 'image/png') => 'data:' + mime + ';base64,' + bytes.toString('base64');
const table = entries => '<script>window.__res = ' + JSON.stringify(entries) + ';</script>';
const zip = bytes => '<script>window["__zip"] = \'' + bytes.toString('base64') + '\';</script>';
const id = '00095e39-436b-4975-b378-442fd0102661';
const compressed = '00CV45Q2tJdbN4RC/QECZh';
const texture = 'assets/main/native/00/' + id + '.png';
const cfg = 'assets/main/config.json';
const main = 'assets/main/index.js';
const doc = 'assets/main/import/0a/pack.json';
const animation = 'assets/main/import/ab/clip.cconb';
const config = {uuids:[compressed+'@6c48a',compressed+'@f9941','skeleton1','font1'],
  paths:{0:['ui/方块/texture',0],1:['ui/方块/spriteFrame',1]}, packs:{pack:[1,2,3]},
  scenes:{'db://assets/Example.scene':0}};
const frame = {name:'图块',rect:{x:1,y:0,width:2,height:3},rotated:true,
  originalSize:{width:2,height:3}, offset:{x:0,y:0}, capInsets:[1,2,3,4]};
const atlas = '\npage.png\nsize: 4,3\nformat: RGBA8888\nleaf\n  rotate: true\n  xy: 0,0\n  size: 1,2\n' +
  '  orig: 3,3\n  offset: 1,0\n  index: -1\nstem\n  bounds: 0,1,3,2\n  offsets: 0,0,3,2\n';
const spine = [30,'枝叶',atlas,['page.png'],{skeleton:{spine:'3.8'},bones:[{}],slots:[{},{}],animations:{挥动:{}}}];
const font = [164,'字形',1,{fontSize:1,commonHeight:1,fontDefDictionary:{
  48:{rect:{x:1,y:2,width:1,height:1},xAdvance:1},49:{rect:{x:99,y:2,width:1,height:1}}}}];
const record = (x, index) => [[x],[0],0,[0],[0],[index]];
const document = [1,config.uuids.slice(0,2),0,['cc.SpriteFrame','sp.SkeletonData'],0,
  [record(frame,0),record(spine,0),record(font,1)]];
const settings = {CocosEngine:'3.8.5',launch:{launchScene:'db://assets/Example.scene'},
  screen:{designResolution:{width:360,height:640,policy:2},orientation:'portrait'}};
const game = 'System.register("chunks:///_virtual/叶子.ts",[],function(){globalThis.__forbidden=1;});';
const entries = {[cfg]:config,[doc]:document,[texture]:png(20),[main]:game,'src/settings.json':settings};

test('普通页面和同名普通配置不标记为 Cocos，不执行动态表达式', () => {
  for (const value of [extract('<canvas></canvas>'),extract(table({[cfg]:'{"items":[]}',[main]:'globalThis.__forbidden=1'})),
    extract('window.__res = {"assets/main/config.json": (globalThis.__forbidden = 2)}'),
    extract('window.__zip = globalThis.__forbidden()'),
    extract('',{files:files({'src/settings.json':{engine:'test'},[texture]:png()})})]) {
    assert.equal(value.detected, false);
    for (const key of ['images','frames','spine','fonts','scripts','data','bundles']) assert.deepEqual(value[key], []);
  }
  assert.equal(globalThis.__forbidden, undefined);
});

test('内嵌表和普通 ZIP 共同提供纹理、清单、脚本和未改写的场景文本', () => {
  const data = JSON.stringify(document,null,2);
  const b = pack({[doc]:data,[cfg]:config,[main]:game,
    'assets/main/native/10/copy.png':uri(png(20)), 'src/settings.json':settings});
  const r = extract(zip(b) + table({[texture]:uri(png(20)), 'assets/internal/index.js':'skip engine'}));
  assert.equal(r.detected,true);
  assert.deepEqual(r.warnings,[]);
  assert.equal(r.engineVersion,'3.8.5');
  assert.equal(r.launchScene,settings.launch.launchScene);
  assert.deepEqual(r.resolution,settings.screen.designResolution);
  assert.equal(r.orientation,'portrait');
  assert.equal(r.scripts.length,1);
  assert.equal(r.scripts[0].text,game);
  assert.deepEqual(r.scripts[0].modules,['叶子.ts']);
  assert.equal(globalThis.__forbidden,undefined);
  assert.equal(r.data.find(x => x.path === doc).text,data);
  assert.equal(r.stats.zipBytes,b.length);
  assert.equal(r.stats.tableEntries,2);
  assert.equal(r.stats.images,2);
  assert.equal(r.stats.uniqueImages,1);
  assert.equal(r.images[1].duplicateOf,r.images[0].path);
  const image = r.images.find(x => x.path === texture);
  assert.deepEqual(image.bytes,png(20));
  assert.deepEqual([image.width,image.height,image.mime],[4,3,'image/png']);
  assert.equal(image.uuid,compressed);
  assert.equal(image.name,'方块');
  assert.ok(image.aliases.includes('图块'));
  assert.deepEqual(r.bundles[0].scenes,[settings.launch.launchScene]);
  assert.equal(r.frames.length,1);
  const f = r.frames[0];
  assert.equal(f.path,texture);
  assert.equal(f.uuid,compressed+'@f9941');
  assert.equal(f.textureUuid,image.uuid);
  assert.equal(f.sourcePath,doc);
  assert.equal(f.recordIndex,0);
  assert.deepEqual(f.rect,frame.rect);
  assert.deepEqual(f.capInsets,[1,2,3,4]);
  assert.equal(f.rotated,true);
  assert.deepEqual(f.aliases,['ui/方块']);
});

test('上传目录包使用入口相对路径，分别索引精灵、两种 Spine 区域坐标和旋转字体', () => {
  const uploaded = Object.fromEntries(Object.entries(entries).map(([k,v]) => ['网页/'+k,v]));
  const b = unpackPackage(pack({'网页/index.html':'<canvas></canvas>',...uploaded}));
  const r = extract(b.html.toString('utf8'),{files:b.files});
  assert.deepEqual(r.warnings,[]);
  assert.equal(r.images[0].origin,'files');
  assert.equal(r.frames.length,1);
  assert.equal(r.stats.spineRegions,2);
  const skeleton = r.spine[0];
  assert.equal(skeleton.path,texture);
  assert.equal(skeleton.version,'3.8');
  assert.deepEqual(skeleton.animations,['挥动']);
  assert.equal(skeleton.boneCount,1);
  assert.equal(skeleton.slotCount,2);
  assert.equal(skeleton.regions[0].rotated,true);
  assert.deepEqual(skeleton.regions[0].offset,{x:1,y:0});
  assert.deepEqual(skeleton.regions[1].rect,{x:0,y:1,width:3,height:2});
  assert.equal(r.stats.glyphs,1);
  assert.equal(r.fonts[0].frameUuid,r.frames[0].uuid);
  assert.equal(r.fonts[0].glyphs[0].character,'0');
  assert.deepEqual(r.fonts[0].glyphs[0].textureRect,{x:1,y:1,width:1,height:1});
});

test('带版本哈希的路径、单文件 SpriteFrame 和纹理重定向均可读取', () => {
  const route = 'assets/main/import/09/texture.json';
  const one = 'assets/main/import/00/' + id + '@f9941.abcd9.json';
  const r = extract('',{files:files({'assets/main/config.54298.json':config,
    [texture.replace('.png','.f10a9.png')]:png(), [route]:{type:'cc.Texture2D',data:[[0,[compressed]]]},
    [one]:[1,['texture'],0,['cc.SpriteFrame'],0,...record(frame,0)]})});
  assert.equal(r.frames[0].uuid,compressed+'@f9941');
  assert.equal(r.frames[0].textureUuid,compressed);
  assert.equal(r.frames[0].sourcePath,one);
});

test('读取设置中的启动图和 CCON v1 的 JSON，丢弃其余二进制内容', () => {
  const text = '[{"__type__":"cc.AnimationClip","_name":"flash"}]';
  const logo = {...settings,splashScreen:{logo:{base64:uri(png())}}};
  for (const r of [extract(table({'src/settings.json':JSON.stringify(logo),[animation]:uri(ccon(text),'false')})),
    extract('',{files:files({'src/settings.json':logo,[animation]:ccon(text)})})]) {
    assert.equal(r.images[0].path,'src/splash-logo.png');
    assert.equal(r.images[0].role,'splash');
    assert.equal(r.data.find(x => x.path === animation).text,text);
  }
  const bad = ccon(text);
  bad.writeUInt32LE(99,4);
  for (const invalid of [bad,ccon('not JSON'),ccon('\0')]) {
    const r = extract('',{files:files({[cfg]:config,[animation]:invalid})});
    assert.equal(r.data.length,1);
    assert.ok(r.warnings.length);
  }
});

test('目录筛选、ZIP、Cocos 和隔离试玩的资源表均保留 .cconb 和 .fnt，继续略过独立音频', async () => {
  // Run only our own uploader module. Resolve its browser-side fflate URL
  // to the same locally installed dependency, without starting a server.
  const source = readFileSync(path.join(__dirname,'../portal/chat/reference-package.js'),'utf8')
    .replace('/vendor/fflate.js',pathToFileURL(require.resolve('fflate')).href);
  const uploader = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const fontPath = 'assets/main/native/ff/number.fnt', fontData = 'info face="示例" size=12\nchars count=0\n';
  const animData = '[{"__type__":"cc.AnimationClip","_name":"light"}]', binary = ccon(animData);
  const selected = {'index.html':'<canvas></canvas>',[cfg]:config,[animation]:binary,[fontPath]:fontData,
    'assets/main/native/ignored.mp3':'placeholder'};
  const messages = [];
  const input = Object.entries(selected).map(([key,value]) => {
    const file = new File([buf(value)], key.split('/').pop());
    uploader.rememberPath(file, '目录/游戏/' + key);
    return file;
  });
  const [archive] = await uploader.groupReferences(input, s=>messages.push(s));
  assert.equal(archive.name,'目录.zip');
  assert.match(messages[0],/跳过 1 个/);
  const bundle = unpackPackage(new Uint8Array(await archive.arrayBuffer()));
  assert.equal(bundle.files.size,3);
  assert.deepEqual(bundle.files.get(animation),binary);
  assert.deepEqual(bundle.files.get(fontPath),Buffer.from(fontData));
  const r = extract(bundle.html.toString(),{files:bundle.files});
  assert.equal(r.data.find(x=>x.path === animation).text,animData);
  assert.equal(r.data.find(x=>x.path === fontPath).text,fontData);
  const delivered = bundleSource(bundle);
  assert.equal(delivered.assets.get(animation).contentType,'application/octet-stream');
  assert.deepEqual(delivered.assets.get(animation).body,binary);
  assert.equal(delivered.assets.get(fontPath).contentType,'text/plain');
  assert.deepEqual(delivered.assets.get(fontPath).body,Buffer.from(fontData));
  assert.equal(delivered.assets.size,3);
  assert.throws(()=>unpackPackage(pack({'index.html':'demo',[fontPath]:Buffer.from([0xff])})),/UTF-8/);
});

test('独立音频在 ZIP 校验头之后按扩展名略过，文档和脚本内的音频 URI 也不留字节', () => {
  const b = pack({[cfg]:config,'assets/main/native/file.mp3':'deliberately-invalid-placeholder'},0);
  b[b.indexOf('deliberately-invalid-placeholder')] ^= 0xff;
  const r = extract(zip(b) + table({'assets/main/native/other.ogg':'not even Base64',
    [main]:game+'const skip="data:audio/mpeg;base64,NEVER_INCLUDE";',
    [doc]:'{"clip":"data:audio\\/ogg;base64,NEVER_INCLUDE"}'}));
  assert.equal(r.stats.ignoredAudio,2);
  assert.deepEqual(r.warnings,[]);
  assert.doesNotMatch(JSON.stringify(r),/NEVER_INCLUDE|file\.mp3|other\.ogg|invalid-placeholder/);
  assert.equal(JSON.parse(r.data.find(d=>d.path===doc).text).clip,'[audio omitted]');
});

test('拒绝越界、外链、设备名称和私有配置，重名时保留明确提供的首份文件', () => {
  const unsafe = ['../assets/main/import/a.json','https://example.invalid/a.json','file:///a.json',
    'assets/main/import/../secret.json','assets/main/import/COM1.json','assets/main/import/%2e%2e/test.json',
    'assets/main/import/.hidden.json','assets/main/import/credentials.json','assets/main/import/__proto__/test.json',
    'assets/main/import/private_key.json','assets/main/import/access-token.json','assets/main/import/a\\test.json'];
  const blocked = Object.fromEntries(unsafe.map(k => [k,'NEVER_INCLUDE']));
  const r = extract(table({...blocked,[main.toUpperCase()]:'NEVER_INCLUDE',
    [texture]:'https://example.invalid/photo.png'}),{files:files({[main]:game})});
  assert.equal(r.scripts.length,1);
  assert.equal(r.scripts[0].text,game);
  assert.deepEqual(r.images,[]);
  assert.doesNotMatch(JSON.stringify(r),/NEVER_INCLUDE|example\.invalid/);
  assert.ok(r.warnings.some(v=>v.includes('路径')));
  assert.ok(r.warnings.some(v=>v.includes('重名')));
});

test('拒绝伪造、加密和校验失败的压缩资源，继续读取其余合格材料', () => {
  const corrupt = pack({[main]:game},0);
  corrupt[corrupt.indexOf(game)] ^= 0xff;
  const encrypted = pack({[main]:game});
  encrypted[6] |= 1;
  encrypted[encrypted.readUInt32LE(encrypted.length - 6) + 8] |= 1;
  const nested = pack({[main]:pack({'inner.js':game})});
  for (const embedded of [corrupt,encrypted,nested,Buffer.from('wrong archive')]) {
    const r = extract(table({[cfg]:JSON.stringify(config)}) + zip(embedded));
    assert.equal(r.detected,true);
    assert.equal(r.scripts.length,0);
    assert.ok(r.warnings.length);
  }
});

test('过量路径、资源表和 ZIP 伪造展开量在解压前中止', () => {
  const pairs = Array.from({length:4097}, (_,i) => ['assets/main/import/'+i+'.json','{}']);
  assert.throws(()=>extract(table(Object.fromEntries(pairs))), {status:413});
  assert.throws(()=>extract('',{files:new Map(pairs.slice(0,513))}), {status:413});
  const b = pack({[main]:game});
  const central = b.readUInt32LE(b.length-6);
  for (const size of [5*1024*1024,33*1024*1024]) {
    b.writeUInt32LE(size,22);
    b.writeUInt32LE(size,central+24);
    assert.throws(()=>extract(zip(b)), {status:413});
  }
});

test('拒绝过大、顺序非法或 CRC 错误的 PNG 注释，以及 MIME 不匹配的图片', () => {
  const bad = png(24);
  bad[bad.indexOf('author')] ^= 1;
  const variants = [png(65537),png(20,true),bad,Buffer.from('not png')].map(x=>uri(x));
  variants.push(uri(png(),'image/jpeg'), 'data:image/svg+xml;base64,PHN2Zz4=');
  const unsafe = Object.fromEntries(variants.map((value,i)=>['assets/main/native/bad'+i+'.png',value]));
  const r = extract(table({[cfg]:JSON.stringify(config),[texture]:uri(png(20)),...unsafe}));
  assert.equal(r.images.length,1);
  assert.equal(r.images[0].path,texture);
  assert.deepEqual(r.images[0].bytes,png(20));
  assert.ok(r.warnings.length);
});

test('畸形记录、过深 JSON、越界裁切不会污染有效帧或崩溃', () => {
  const invalid = [1,config.uuids,0,['cc.SpriteFrame'],0,
    [record({...frame,rect:{...frame.rect,x:9}},0),record(frame,{toString:null}),record(frame,0)]];
  const r = extract('',{files:files({[cfg]:config,[texture]:png(),[doc]:invalid,
    'assets/main/import/aa/bad.json':'["cc.SpriteFrame",',
    'assets/main/import/ab/deep.json':'['.repeat(130)+'"cc.SpriteFrame"'+']'.repeat(130)})});
  assert.equal(r.frames.length,1);
  assert.equal(r.frames[0].recordIndex,2);
  assert.ok(r.warnings.some(v=>v.includes('结构过于复杂')));
  assert.ok(r.warnings.some(v=>v.includes('裁切范围')));
  assert.ok(r.warnings.some(v=>v.includes('标准 JSON')));
});

// This optional check reads only the explicitly supplied local sample. The
// private HTML, images and scripts are not copied into the test directory.
if (process.env.PLAYCRAFT_COCOS_HTML) test('授权的 Super HTML 样本保留原图、主脚本、游戏场景与全部可验证纹理引用', () => {
  const r = extract(readFileSync(process.env.PLAYCRAFT_COCOS_HTML,'utf8'));
  assert.deepEqual(r.warnings,[]);
  assert.equal(r.engineVersion,'3.8.3');
  assert.deepEqual(r.resolution,{width:720,height:1280,policy:1});
  assert.equal(r.images.length,110);
  assert.equal(r.stats.uniqueImages,107);
  assert.equal(r.stats.ignoredAudio,13);
  assert.equal(r.frames.length,123);
  assert.equal(r.frames.filter(f=>f.rotated).length,10);
  assert.equal(r.images.filter(im=>im.role==='atlas').length,5);
  assert.equal(r.spine.length,4);
  assert.equal(r.stats.spineRegions,519);
  assert.equal(r.fonts[0].glyphs.map(g=>g.character).join(''),'0123456789');
  const jpeg = r.images.find(im=>im.mime==='image/jpeg');
  assert.deepEqual([jpeg.name,jpeg.width,jpeg.height],['完整场景',1300,1125]);
  assert.equal(r.scripts[0].path,main);
  assert.equal(r.scripts[0].modules.length,48);
  assert.equal(Buffer.byteLength(r.scripts[0].text),170449);
  assert.equal(Buffer.byteLength(r.data.find(d=>d.path.endsWith('/0e407a37e.json')).text),2785187);
  assert.equal(r.data.filter(d=>d.path.endsWith('.cconb')).length,2);
  const lookup = new Map(r.images.map(x=>[x.path,x]));
  for (const f of [...r.frames,...r.spine.flatMap(x=>x.regions)]) {
    const image = lookup.get(f.path), {x,y,width,height} = f.rect;
    assert.ok(image && x >= 0 && y >= 0 && x+(f.rotated?height:width) <= image.width &&
      y+(f.rotated?width:height) <= image.height);
  }
  assert.ok([...r.images,...r.data,...r.scripts].every(item=>!/\.(?:mp3|ogg|wav)$/i.test(item.path)));
});
