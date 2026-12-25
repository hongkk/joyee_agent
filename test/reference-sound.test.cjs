'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {zipSync} = require('fflate');
const {extractSounds,validateMp3} = require('../server/reference-sound.cjs');
const {unpack} = require('../server/reference-cocos-extract-files.cjs');
const {compact} = require('../server/reference-cocos-extract-index.cjs');
const {unpackPackage} = require('../server/reference-package.cjs');

// No sound generation or bundled recordings. Default fixtures are inert
// strings, deliberately invalid binary files and Cocos control records.
const id='00112233-4455-6677-8899-aabbccddeeff';
const native='assets/main/native/00/'+id+'.mp3';
const imported='assets/main/import/00/'+id+'.json';
const meta={__type__:'cc.AudioClip',_name:'note',_native:'.mp3',_duration:1};
const bytes=value=>Buffer.isBuffer(value)?value:Buffer.from(typeof value==='string'?value:JSON.stringify(value));
const files=entries=>new Map(Object.entries(entries).map(([k,v])=>[k,bytes(v)]));
const table=entries=>'<script>window.__res='+JSON.stringify(entries)+'</script>';
const archive=entries=>Buffer.from(zipSync(Object.fromEntries(files(entries)),{level:0}));
const wrapped=b=>'window.__zip="'+b.toString('base64')+'";';
async function folder(entries) {
  // Redirect the workbench module's vendor URL to the very same local fflate.
  const source=readFileSync(path.join(__dirname,'../portal/chat/reference-package.js'),'utf8')
    .replace('/vendor/fflate.js',pathToFileURL(require.resolve('fflate')).href);
  const {rememberPath,groupReferences}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  const chosen=Object.entries(entries).map(([key,value])=>{
    const file=new File([bytes(value)],key.split('/').pop());
    rememberPath(file,'选择的目录/'+key);
    return file;
  });
  const notes=[];
  const [result]=await groupReferences(chosen,s=>notes.push(s));
  return {result,notes};
}

test('目录入口只接收规范的 Cocos 原生 UUID 和版本化 MP3，普通目录仍忽略音频',async()=>{
  const rejected=['file.mp3','assets/main/native/note.mp3',native.replace('/00/','/ab/'),
    native.replace('/main/','/internal/'),native.replace('/native/','/other/'),
    native.replace('.mp3','.bad.hash.mp3'),native.replace('.mp3','.wav'),native.replace(id,id.slice(0,-1))];
  const second=native.replace('eeff.mp3','eefa.5bead.mp3');
  const {result,notes}=await folder({'web/index.html':'<canvas></canvas>',['web/'+native]:'inert',
    ['web/'+second]:'other',...Object.fromEntries(rejected.map(p=>['web/'+p,'invalid'])),
    [native]:'outside the selected HTML root'});
  assert.ok(notes[0].includes('跳过 '+(rejected.length+1)+' 个'));
  const mp3=new Map();
  const bundle=unpackPackage(new Uint8Array(await result.arrayBuffer()),mp3);
  assert.equal(bundle.files.size,0);
  assert.deepEqual([...mp3.keys()],[native,second]);
  assert.equal(extractSounds('',{files:mp3}).sounds.length,0);
  const ordinary=await folder({[native]:'excluded','song.mp3':'excluded','notes.txt':'retained'});
  assert.equal(ordinary.result.name,'notes.txt');
  assert.match(ordinary.notes[0],/跳过 2 个/);
});

test('目录选择在打包前限制原生 MP3 的数量和单个文件大小',async()=>{
  const entries={'index.html':'example',[native]:Buffer.alloc(4*1024*1024+1)};
  for(let i=0;i<65;i++) entries[native.replace('eeff.mp3',i.toString(16).padStart(4,'0')+'.mp3')]='placeholder';
  const {result,notes}=await folder(entries);
  const mp3=new Map();
  unpackPackage(new Uint8Array(await result.arrayBuffer()),mp3);
  assert.equal(mp3.size,64);
  assert.ok(!mp3.has(native));
  assert.match(notes[0],/跳过 2 个/);
});

test('格式检查拒绝非二进制、过大输入、无效标签、网页和伪装的归档文件',()=>{
  for (const value of [undefined,null,{},'mp3',new Uint8Array(0),Buffer.alloc(128),Buffer.alloc(4*1024*1024+1),
    Buffer.from('ID3'+'.'.repeat(128)),Buffer.from('ID3\x03\0\0\x7f\x7f\x7f\x7f'+'X'.repeat(90),'latin1'),
    Buffer.from('ID3\x04\0\0\x80\0\0\0'+'Z'.repeat(90),'latin1'),
    Buffer.from('<!doctype html><html><body><script>forbidden()</script></body></html>'),
    archive({'document.txt':'data'}),Buffer.from('MZ'+'file'.repeat(40))]) {
    assert.equal(validateMp3(value),false);
  }
});

test('页面标签、脚本、动态表达式和非 Cocos 的独立音频不能成为素材',()=>{
  const html='<audio src="https://example.invalid/file.mp3"></audio><script>globalThis.__soundRan=true;</script>';
  assert.deepEqual(extractSounds(html),{sounds:[],warnings:[]});
  assert.deepEqual(extractSounds('',{files:files({'example.mp3':'not audio','assets/internal/native/file.mp3':'invalid'})}),
    {sounds:[],warnings:[]});
  const dynamic=extractSounds('window.__res={"'+native+'":globalThis.__soundRan=true};');
  assert.equal(dynamic.sounds.length,0);
  assert.ok(dynamic.warnings.length);
  assert.equal(globalThis.__soundRan,undefined);
});

test('按路径、同包编号、类型、名称和时长确认来源，未绑定的 ZIP 成员不会被解压',()=>{
  for (const entries of [
    {[native]:'secret body'},
    {[native]:'secret body',[imported.replace('/main/','/other/')]:meta},
    {[native]:'secret body',[imported.replace('/00/','/01/')]:meta},
    ...[{_name:'../bad'},{_name:'con'},{__type__:'cc.ImageAsset'},{_native:'.wav'},{_duration:-1},{_duration:'1'}]
      .map(fields=>({[native]:'secret body',[imported]:{...meta,...fields}})),
  ]) {
    const zip=archive(entries);
    zip[zip.indexOf('secret body')] ^= 1;
    const r=extractSounds(wrapped(zip));
    assert.deepEqual(r.sounds,[]);
    assert.ok(r.warnings.some(s=>s.includes('cc.AudioClip')));
    assert.doesNotMatch(r.warnings.join(''),/secret body|未通过读取/);
  }
});

test('同名冲突、越界、地址、伪装 MP3 或错误 MIME 不产生输出',()=>{
  const badBytes=Buffer.from('<svg onload="alert(1)"/>').toString('base64');
  for (const data of ['data:audio/mpeg;base64,'+badBytes,'data:image/png;base64,'+badBytes,
    'https://example.invalid/file.mp3','file:///C:/file.mp3','data:audio/mpeg;base64,####']) {
    const r=extractSounds(table({[native]:data,[imported]:JSON.stringify(meta)}));
    assert.equal(r.sounds.length,0);
    assert.ok(r.warnings.length);
    assert.doesNotMatch(JSON.stringify(r),/example\.invalid|onload/);
  }
  const r=extractSounds(table({[native.toUpperCase()]:'two','assets/main/native/../bad.mp3':'bad'}),
    {files:files({[native]:'one',[imported]:meta})});
  assert.equal(r.sounds.length,0);
  assert.ok(r.warnings.some(s=>s.includes('冲突')));
  assert.ok(r.warnings.some(s=>s.includes('路径')));
});

test('压缩包大小、CRC、加密和条目数量限制生效',()=>{
  const b=archive({[native]:'invalid bytes',[imported]:meta});
  b[b.indexOf('invalid bytes')]^=1;
  assert.match(extractSounds(wrapped(b)).warnings.join(''),/校验/);
  const directory=b.readUInt32LE(b.length-6);
  b[6]|=1;
  b[directory+8]|=1;
  assert.match(extractSounds(wrapped(b)).warnings.join(''),/加密/);
  b[6]&=254;
  b[directory+8]&=254;
  for (const pos of [18,22,directory+20,directory+24]) b.writeUInt32LE(33*1024*1024,pos);
  assert.throws(()=>extractSounds(wrapped(b)),{status:413});
  const oversized=files({[native]:Buffer.alloc(6*1024*1024),[imported]:meta});
  assert.match(extractSounds('',{files:oversized}).warnings.join(''),/大小限制/);
  const many=new Map(Array.from({length:513},(_,i)=>[i,Buffer.alloc(0)]));
  assert.throws(()=>extractSounds('',{files:many}),{status:413});
});

// Positive tests are opt-in and never write to the sample or copy its
// contents into this repository. No player, encoder or network is involved.
if (process.env.PLAYCRAFT_COCOS_HTML) {
  const html=readFileSync(process.env.PLAYCRAFT_COCOS_HTML,'utf8');
  const actual=extractSounds(html);
  test('授权 Super HTML 的 11 个表成员及 2 个 ZIP 成员逐字节对应原文件和逻辑元数据',()=>{
    assert.deepEqual(actual.warnings,[]);
    assert.equal(actual.sounds.length,13);
    const {items}=unpack(html,null,assert.fail,{zipEntries:0,tableEntries:0,ignoredAudio:0},'sounds');
    const totals={table:[0,0],zip:[0,0]};
    for (const s of actual.sounds) {
      assert.equal(s.mime,'audio/mpeg');
      assert.equal(validateMp3(s.bytes),true);
      assert.equal(validateMp3(new Uint8Array(s.bytes)),true);
      const source=items.get(s.sourcePath);
      const encoded=source.get().toString();
      assert.ok(encoded.startsWith('data:audio/mpeg;base64,'));
      assert.deepEqual(s.bytes,Buffer.from(encoded.split(',')[1],'base64'));
      const key=s.sourcePath.replace('/native/','/import/').replace(/\.mp3$/,'.json');
      const clip=JSON.parse(items.get(key).get().toString())[5][0];
      assert.deepEqual([s.name,'.mp3',s.duration],clip.slice(1));
      totals[source.origin][0]++;
      totals[source.origin][1]+=s.bytes.length;
    }
    assert.deepEqual(totals,{table:[11,180776],zip:[2,60345]});
    assert.equal(actual.sounds.reduce((n,s)=>n+s.bytes.length,0),241121);
  });

  test('授权原字节通过内存文件表、版本化路径和打包记录绑定，同内容只返回首个来源',()=>{
    const original=actual.sounds[0];
    const doc={...meta,_duration:original.duration};
    const a=extractSounds('',{files:files({[native]:original.bytes,[imported]:[doc],
      [native.replace('/main/','/another/')]:original.bytes,
      [imported.replace('/main/','/another/')]:{...doc,_name:'duplicate'}})});
    assert.equal(a.sounds.length,1);
    assert.deepEqual(a.sounds[0].bytes,original.bytes);
    assert.notEqual(a.sounds[0].bytes,original.bytes);
    const cfg={uuids:[compact(id)],packs:{pack:[0]}};
    const packed=[1,0,0,[['cc.AudioClip',['_name','_native','_duration'],0]],[[0,2,1,0,4]],
      [[[[0,original.duration,'.mp3','packed'],-1],0,0,[],[],[]]]];
    const b=extractSounds('',{files:files({[native.replace('.mp3','.abcd1.mp3')]:original.bytes,
      'assets/main/config.json':cfg,'assets/main/import/pa/pack.json':packed})});
    assert.equal(b.sounds.length,1);
    assert.equal(b.sounds[0].name,'packed');
    assert.deepEqual(b.sounds[0].bytes,original.bytes);
    const c=extractSounds('',{files:files({[native]:original.bytes,[imported]:{...doc,_duration:original.duration+2}})});
    assert.equal(c.sounds.length,0);
  });

  test('授权源文件通过目录和 ZIP 静态解析后字节保持一致，不进入隔离预览的独立文件表',async()=>{
    const sample=actual.sounds[0];
    const {result,notes}=await folder({'web/index.html':'<canvas></canvas>',
      ['web/'+native]:sample.bytes,['web/'+imported]:{...meta,_duration:sample.duration},
      'web/src/settings.json':{CocosEngine:'3.8.3'}});
    assert.deepEqual(notes,[]);
    const {parse}=require('../server/reference-parser.cjs');
    const {analysis,bundle}=await parse(Buffer.from(await result.arrayBuffer()),'web.zip',undefined,true);
    assert.equal(bundle.files.has(native),false);
    assert.equal(analysis.sounds.length,1);
    assert.equal(analysis.sounds[0].sourcePath,native);
    assert.deepEqual(analysis.sounds[0].bytes,sample.bytes);
  });

  test('授权来源截断、标签或帧头篡改、错误的 Xing 统计及尾随内容均不可导入',()=>{
    for (const {bytes:b} of actual.sounds) {
      assert.equal(validateMp3(b.subarray(0,-1)),false);
      assert.equal(validateMp3(Buffer.concat([b,Buffer.from('trailing')])),false);
      const frame=10+(b[6]<<21)+(b[7]<<14)+(b[8]<<7)+b[9];
      const xing=b.indexOf('Xing',frame);
      assert.ok(xing>frame);
      for (const [where,value] of [[6,0x80],[frame,0],[frame+1,0],[frame+2,0xff],
        [xing+11,b[xing+11]^1],[xing+15,b[xing+15]^1]]) {
        const changed=Buffer.from(b);
        changed[where]=value;
        assert.equal(validateMp3(changed),false);
      }
      const fake=Buffer.from(b);
      fake.write('<script>',fake.length-14);
      assert.equal(validateMp3(fake),false);
    }
  });
}
