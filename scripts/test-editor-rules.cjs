'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {zipSync}=require('fflate');

function moduleURL(name) {
  const file=path.join(__dirname,'..','portal','editor',name+'.js');
  const source=fs.readFileSync(file,'utf8').replace(/from '\.\/rules\.js'/g,()=> 'from "'+moduleURL('rules')+'"');
  return 'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
}
const rules=import(moduleURL('rules'));
const merge=import(moduleURL('merge-rules'));
const archive=import(moduleURL('archive'));
const assets=import(moduleURL('asset-rules'));
const transform=import(moduleURL('batch-transform'));

test('R11 PCM WAV 8 / 16 bit rounding, clipping, stereo interleave and RIFF padding',async()=>{
  const {encodeWav}=await transform;
  const sample=tracks=>({numberOfChannels:tracks.length,length:tracks[0].length,sampleRate:22050,getChannelData:i=>tracks[i]});
  const mono=Buffer.from(await encodeWav(sample([[-2,0,1]]),8).arrayBuffer());
  assert.equal(mono.length,48);assert.equal(mono.readUInt32LE(4),40);
  assert.equal(mono.readUInt32LE(40),3);assert.deepEqual([...mono.subarray(44)],[0,128,255,0]);
  const pair=Buffer.from(await encodeWav(sample([[-2,NaN],[2,.5]]),16).arrayBuffer());
  assert.deepEqual([44,46,48,50].map(pos=>pair.readInt16LE(pos)),[-32768,32767,0,16384]);
  assert.equal(pair.readUInt32LE(28),88200);
});
test('R12 batch file limits, original image proportions and no enlargement',async()=>{
  const {dimensions,validateSelection,batchKind}=await transform;
  assert.deepEqual(dimensions(4096,128,1024),{width:1024,height:32});
  assert.deepEqual(dimensions(40,20,256),{width:40,height:20});
  assert.deepEqual(dimensions(9000,1,256),{width:256,height:1});
  assert.throws(()=>dimensions(7000,6000,1024),/3600/);
  assert.throws(()=>validateSelection(Array(25).fill({size:1})),/24/);
  assert.throws(()=>validateSelection(Array(5).fill({size:32*1048576})),/128/);
  assert.equal(batchKind('A.JPG'),'image');assert.equal(batchKind('B.FLAC'),'audio');assert.equal(batchKind('a.svg'),null);
});

test('R08 material suffix rules, channel order and directory / resolution isolation',async()=>{
  const {materialGroup,inspectionType}=await assets;
  const paths=['assets/wood-rgh-2k.tiff','assets/wood-ambient_occlusion-2k.png','assets/wood-base-color-2k.png',
    'assets/Wood-normal-2k.hdr','assets/other/wood-normal-2k.png','assets/wood-metal-4k.png','assets/wood-normal-2k.bin'];
  const group=materialGroup(paths[0],paths.map(path=>({path})));
  assert.equal(group.name,'wood-2k');
  assert.deepEqual(group.members.map(m=>m.channel),['baseColor','normal','roughness','occlusion']);
  assert.equal(inspectionType('foo.ktx2'),'material');
  assert.equal(inspectionType('file.GLTF'),'model');
  assert.equal(materialGroup('assets/wood.png',[]),undefined);
});
test('R09 glTF URI and size rules, repeated references deduplicated and dependency cap',async()=>{
  const {inspectModel}=await assets;
  const parse=doc=>inspectModel(Buffer.from(JSON.stringify({asset:{version:'2.0'},...doc})),'assets/a/model.gltf',[{path:'assets/a/贴图 2.png',size:45}]);
  const doc=parse({images:['./贴图%202.png?v=1','贴图 2.png','../../../../oops','data:image/png;base64,AA==',
    'data:;base64,=?','file:///a','//example.invalid/foo','%252e%252e/foo','missing.png','foo\\\\bad'].map(uri=>({uri}))});
  assert.equal(doc.total,45);assert.equal(doc.dependencies[3].size,1);
  assert.deepEqual(doc.dependencies.map(m=>m.status),['present','present','unsafe','embedded','unsafe','unsafe','external','unsafe','missing','unsafe']);
  const capped=parse({buffers:[{uri:'data:text/plain,foo'}],images:Array(1002).fill({uri:'image.png'})});
  assert.equal(capped.dependencies.length,1000);assert(capped.truncated);
  assert.throws(()=>parse({asset:{version:'1.0'}}));
});
test('R10 GLB JSON and binary chunks, embedded image offsets and invalid lengths',async()=>{
  const {inspectModel}=await assets;
  const json=JSON.stringify({asset:{version:'2.0'},buffers:[{byteLength:4}],images:[{bufferView:0},{bufferView:1}],
    bufferViews:[{buffer:0,byteLength:2,byteOffset:2},{buffer:0,byteLength:2,byteOffset:3}]});
  const padded=Buffer.from(json.padEnd(Math.ceil(json.length/4)*4));
  const data=Buffer.alloc(32+padded.length);
  data.write('glTF');data.writeUInt32LE(2,4);data.writeUInt32LE(data.length,8);data.writeUInt32LE(padded.length,12);
  data.write('JSON',16);padded.copy(data,20);data.writeUInt32LE(4,20+padded.length);data.write('BIN',24+padded.length);
  const inspect=()=>inspectModel(data,'assets/a.glb',[]);
  assert.deepEqual(inspect().dependencies.map(d=>[d.status,d.size]),[['embedded',4],['embedded',2],['unsafe',undefined]]);
  data.writeUInt32LE(12,20+padded.length);
  assert.throws(inspect);
});

test('R01 tree parents and bounded panel sizing match gg/gx',async()=>{
  const {parents,panelBounds,dirname}=await rules;
  assert.deepEqual(parents('assets/a/b/c'),['assets','assets/a','assets/a/b']);
  assert.deepEqual(parents('package.json'),[]);
  assert.equal(dirname('a/b'),'a');
  assert.deepEqual(panelBounds(500),{min:200,max:225});
  assert.deepEqual(panelBounds(640),{min:220,max:288});
  assert.deepEqual(panelBounds(1280),{min:220,max:420});
});
test('R02 hierarchy, numeric compare and descending sort, files with unspecified sizes last',async()=>{
  const {rowsFor}=await rules;
  const files=[{path:'assets/file10.txt',size:12},{path:'assets/file1.txt',size:8},{path:'other'},
    {path:'assets/file2.txt',size:40},{path:'assets',type:'directory'},{path:'scripts',type:'directory'}];
  const paths=opts=>rowsFor(files,{expanded:new Set(['assets']),...opts}).rows.map(f=>f.path);
  assert.deepEqual(paths({}),['assets','assets/file1.txt','assets/file2.txt','assets/file10.txt','scripts','other']);
  assert.deepEqual(paths({grid:true,sort:'size',descending:true}),['scripts','assets','assets/file2.txt','assets/file10.txt','assets/file1.txt','other']);
  assert.deepEqual(paths({query:' ASSETS/FI ',multi:true}),['assets/file1.txt','assets/file2.txt','assets/file10.txt']);
  assert.deepEqual(paths({filter:'other'}),['other']);
});
test('R03 media type, Monaco language and ignore/glsl',async()=>{
  const {kind,language}=await rules;
  for(const [path,value] of Object.entries({'a.pcscore.json':'audio','a.pcaudio.json':'audio','A.JPG':'image','README':'code',
    'file.ts':'code','star.glb':'model','model.obj':'model','a.MOV':'video','f.mp3':'audio','thing.xyz':'other'}))assert.equal(kind(path),value,path);
  for(const [path,value] of Object.entries({'.gitignore':'ignore','a.tsx':'typescript','a.jsx':'javascript','a.vert':'glsl','f.bash':'shell','x':'plaintext'}))assert.equal(language(path),value,path);
});
test('R04 import collision modes, grouped model paths, file to folder conflict and case protection',async()=>{
  const {planImport,collectFiles,validPath}=await rules;
  const files=[{path:'assets',type:'directory'},{path:'assets/unit',type:'directory'},
    {path:'assets/unit/tile.png',type:'file',etag:'old'},{path:'assets/tile.png',type:'file',etag:'png'}];
  const batch=collectFiles([{name:'unit.glb'},{name:'tile.png'}]);
  assert.deepEqual(planImport(batch,'assets','rename',files).map(x=>x.path),['assets/unit-2/unit.glb','assets/unit-2/tile.png']);
  assert(planImport(batch,'assets','skip',files).every(x=>x.skipped));
  assert.equal(planImport(batch,'assets','replace',files)[1].etag,'old');
  assert.equal(planImport([{name:'tile.PNG'}],'assets','rename',files)[0].path,'assets/tile-2.PNG');
  for(const name of ['a/../b','a//file','../a','.git/index','C:/drive','absolute\\x','x/node_modules/x'])assert.equal(validPath(name),false);
  assert.throws(()=>planImport([{name:'tile.png/o'}],'assets','rename',files));
  assert.throws(()=>planImport([{name:'file'},{name:'file/item'}],'assets','skip',files));
});
test('R05 automatic and adjacent three-way edits, empty ranges, pick both and manual resolution',async()=>{
  const {mergeText,mergeResult,chosenText,updateRanges}=await merge;
  const source='A\nB\nC\nD\n';
  const combine=mergeText(source,source.replace('A','x'),source.replace('D','y'));
  assert.equal(combine.conflicts.length,0);
  assert.equal(mergeResult(combine).text,'x\nB\nC\ny\n');
  const region=mergeText(source,source.replace('A','x'),source.replace('B','y'));
  assert.equal(region.conflicts.length,1);
  assert.equal(mergeResult(region,['theirs']).text,'x\nB\nC\nD\n');
  assert.equal(mergeResult(region,['ours']).text,'A\ny\nC\nD\n');
  assert.equal(mergeResult(mergeText('','t','o'),['both']).text,'t\no');
  assert.equal(chosenText({theirs:'t\n',ours:'o'},'both'),'t\no');
  const conflict=mergeText(source,'x\nB\nC\ny\n','m\nB\nC\nn\n');
  const {text,ranges}=mergeResult(conflict);
  assert.equal(ranges.length,2);assert.equal(text,source);
  updateRanges(ranges,text,'aaa\nB\nC\nD\n');
  assert.deepEqual(ranges,[{start:0,end:4,resolved:true},{start:8,end:10,resolved:false}]);
});
test('R06 deterministic randomized one-sided, identical and repetitive line changes',async()=>{
  const {mergeText,mergeResult}=await merge;
  let seed=0x780bd;
  const rand=n=>((seed=(1664525*seed+1013904223)>>>0)%n);
  const sample=()=>Array.from({length:rand(30)},()=>String.fromCharCode(rand(9)+97)).join('\n');
  for(let i=0;i<300;i++){
    const source=sample(),other=sample();
    for(const [a,b] of [[other,source],[source,other],[other,other]]){
      const plan=mergeText(source,a,b);
      assert.equal(plan.conflicts.length,0);assert.equal(mergeResult(plan).text,other);
    }
  }
});
test('R07 ZIP checks names, unsupported encryption and CRC before writing',async()=>{
  const {readArchive}=await archive;
  const packed=zipSync({'test/中文.txt':Buffer.from('abc')},{level:0});
  const files=await readArchive(new Blob([packed]));
  assert.equal(files.length,1);assert.equal(files[0].name,'test/中文.txt');assert.equal(await files[0].blob.text(),'abc');
  const bad=packed.slice();bad[30+new TextEncoder().encode('test/中文.txt').length]^=1;
  await assert.rejects(readArchive(new Blob([bad])),/校验/);
  const encrypted=packed.slice();
  const header=Buffer.from(encrypted).indexOf(Buffer.from([0x50,0x4b,1,2]));
  encrypted[header+8]|=1;
  await assert.rejects(readArchive(new Blob([encrypted])),/加密/);
  await assert.rejects(readArchive(new Blob([zipSync({'../bad.txt':Buffer.from('no')})])),/路径/);
  await assert.rejects(readArchive(new Blob([zipSync({'same.txt':Buffer.from('a'),'SAME.txt':Buffer.from('b')})])),/重复/);
});
