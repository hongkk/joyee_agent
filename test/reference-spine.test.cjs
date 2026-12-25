'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PNG}=require('playwright-core/lib/utilsBundle');
const {sha}=require('../server/project.cjs');
const {extractSpines}=require('../server/reference-spine.cjs');
const {bakeSpines}=require('../server/reference-spine-frames.cjs');
const {decodeAtlas,readMesh,bounds,raster}=require('../server/reference-spine-raster.cjs');
const {quantize}=require('../server/reference-spine-indexed.cjs');

const uuid='1266fd15-cc85-4a43-bd49-486d77af2235';
const rigId='f804529a-f7a2-44bc-9f24-3ddb3d6c47ab';
const page='asset.png';
const atlas='\n'+page+'\nsize: 16, 8\nformat: RGBA8888\nfilter: Linear, Linear\nrepeat: none\n'+
  'block\n  rotate: false\n  xy: 0, 0\n  size: 16, 8\n  orig: 16, 8\n  offset: 0, 0\n  index: -1\n';
function source() {
  const data=Buffer.alloc(16*8*4,255);
  for(let i=0;i<data.length;i+=4){
    const x=(i/4)%16;
    data[i]=x*17;
    data[i+1]=140;
    data[i+2]=27;
    data[i+3]=x<2?0:x<5?128:255;
  }
  return {width:16,height:8,data};
}
function bitmap(id=uuid){
  const frame=source();
  return {path:'assets/main/native/12/'+id+'.png',width:16,height:8,mime:'image/png',bytes:PNG.sync.write(frame)};
}
function skeleton(){
  return {
    skeleton:{spine:'3.8.99',width:16,height:8,images:'X:/private/images/',audio:'../../private/'},
    bones:[{name:'root'}],
    slots:[{name:'body',bone:'root',attachment:'block'}],
    skins:[{name:'default',attachments:{body:{block:{x:8,y:4,width:16,height:8}}}}],
    animations:{idle:{bones:{root:{translate:[{time:0,x:0,y:0},{time:1,x:6,y:2}]}}}}
  };
}
function loose(overrides={}){
  const o={__type__:'sp.SkeletonData',_name:'sprite',_uuid:rigId,_atlasText:atlas,
    textureNames:[page],textures:[{__uuid__:uuid+'@6c48a'}],_skeletonJson:skeleton(),...overrides};
  return {images:[bitmap()],data:[{path:'assets/main/import/model.json',text:JSON.stringify(o)}]};
}
function packed(){
  const cfg={packs:{'0c1234567':[0,1,2]},uuids:[uuid,rigId,'2c333333-4444-5555-6666-777777777777']};
  const classes=[
    ['sp.SkeletonData',['_name','_atlasText','textureNames','_skeletonJson','textures'],-1,3],
    ['cc.Node',['_name','_components','_lpos','_lscale'],-3,1,2,3],
    ['sp.Skeleton',['defaultAnimation','_skeletonData'],-1,6]];
  const masks=[[0,0,1,2,3,4,5],[1,0,1,2,3,4],[2,0,1,2]];
  const data=[1,[uuid+'@6c48a',rigId],[],classes,masks,[
    [[{name:'other'}],[0],0,[0],[0],[0]],
    [[[0,'sprite',atlas,[page],skeleton(),[0]]],0,0,[0],[-1],[0]],
    [[[1,'actor',[[2,'idle',0]],[1,67,-91,0],[1,.5,.8,1]]],0,0,[0],[-1],[1]]
  ]];
  return {images:[bitmap('bbbbbbbb-4444-ffff-ffff-111111111111'),bitmap()],
    scripts:[{path:'assets/main/index.js',text:'setAnimation(0,"idle",true);\nsetAnimation(0,\'idle\',true)'}],
    data:[{path:'assets/main/config.json',text:JSON.stringify(cfg)},
      {path:'assets/main/import/0c/0c1234567.json',text:JSON.stringify(data)}]};
}

test('Spine import packs resolve masks, scene transforms and references by UUID, despite repeated dimensions',()=>{
  const input=packed(),before=JSON.stringify(input);
  const {rigs,stats,warnings}=extractSpines(input);
  assert.deepEqual(warnings,[]);
  assert.deepEqual(stats,{rigCount:1,animationCount:1,boundPages:1});
  const [r]=rigs;
  assert.equal(r.defaultAnimation,'idle');
  assert.deepEqual(r.node,{name:'actor',x:67,y:-91,scaleX:.5,scaleY:.8,active:true});
  assert.equal(r.pages[0].imageIndex,1);
  assert.equal(r.pages[0].path,input.images[1].path);
  assert.deepEqual(r.animations,[{name:'idle',durationMs:1000,mentions:2}]);
  assert.equal(JSON.stringify(r).includes('private'),false);
  assert.equal(JSON.stringify(input),before);
});
test('Spine standalone editor JSON works without a Cocos import pack, including nested JSON strings',()=>{
  const obj=skeleton();
  obj.events={sound:{audio:'file:///private.mp3',volume:1}};
  const res=extractSpines(loose({_skeletonJson:JSON.stringify(obj)}));
  assert.equal(res.rigs[0].pages[0].imageIndex,0);
  assert.equal(res.rigs[0].skeleton.events.sound.audio,undefined);
  assert.equal(res.rigs[0].animations[0].mentions,0);
  assert.deepEqual(extractSpines({}).rigs,[]);
});
test('Spine unmatched UUID does not borrow a different atlas of the same size',()=>{
  const input=loose({textures:[{__uuid__:rigId}]});
  const res=extractSpines(input);
  assert.equal(res.stats.boundPages,0);
  assert.equal(res.rigs[0].pages[0].imageIndex,null);
  assert.ok(res.warnings.length);
});
test('Spine refuses parent paths, remote paths, unsafe keys, excessive nesting and malformed JSON',()=>{
  for(const name of ['../../outside.png','https://example.invalid/page.png','C:/model.png']){
    const res=extractSpines(loose({_atlasText:atlas.replace(page,name)}));
    assert.equal(res.rigs.length,0);
  }
  const s=skeleton();let obj=s;
  for(let i=0;i<60;i++)obj=obj.nested={};
  assert.equal(extractSpines(loose({_skeletonJson:s})).rigs.length,0);
  const malicious=JSON.parse('{"__proto__":{"something":"untrusted"}}');
  const v=skeleton();v.animations.idle.bad=malicious;
  assert.equal(extractSpines(loose({_skeletonJson:v})).rigs.length,0);
  assert.equal({}.something,undefined);
  assert.equal(extractSpines(loose({_skeletonJson:'{bad JSON'})).rigs.length,0);
});
test('Spine atlas PNG validates signature, header, size, compressed bytes and CRC before use',()=>{
  const image=bitmap(),original=source();
  const decoded=decodeAtlas(image.bytes,image);
  assert.deepEqual(decoded.data,original.data);
  assert.throws(()=>decodeAtlas(image.bytes,{...image,width:17}));
  const bad=Buffer.from(image.bytes);bad[41]^=1;
  assert.throws(()=>decodeAtlas(bad,image));
  assert.throws(()=>decodeAtlas(image.bytes.subarray(0,-12),image));
  assert.throws(()=>decodeAtlas(Buffer.from('<script>not an image</script>'),image));
});
test('Spine texture renderer rejects malformed meshes, correlates UV and preserves transparency',()=>{
  const vertices=new Float32Array([
    0,0,0,0,1,0,16,0,0,1,1,0,16,8,0,1,0,0,0,8,0,0,0,0
  ]);
  const data=new Uint8Array(vertices.buffer);
  for(let i=20;i<data.length;i+=24)data.fill(255,i,i+4);
  const memory=new Uint8Array(256);
  memory.set(data,4);
  const indices=new Uint16Array(memory.buffer,144,6);
  indices.set([0,1,2,2,3,0]);
  const model={vCount:4,iCount:6,vPtr:4,iPtr:144,getData:()=>({size:()=>5,get:i=>[4,144,4,6,0][i]})};
  const module={HEAPU8:memory,HEAPU16:new Uint16Array(memory.buffer)};
  const mesh=readMesh(module,model),frame=bounds([mesh],1);
  const texture=decodeAtlas(bitmap().bytes,source());
  const png=raster(texture,mesh,frame,{pixels:1000});
  const decoded=PNG.sync.read(png);
  const pixel=(x,y)=>decoded.data.subarray((x+y*decoded.width)*4,(x+y*decoded.width+1)*4);
  assert.equal(pixel(0,0)[3],0);
  assert.deepEqual(Array.from(pixel(11,4)),[153,140,27,255]);
  assert.equal(pixel(5,4)[3],128);
  assert.throws(()=>raster(texture,mesh,frame,{pixels:1}));
  indices[0]=18;
  assert.throws(()=>readMesh(module,model));
  assert.throws(()=>readMesh(module,{...model,vCount:500000}));
});
test('Spine indexed derivatives support partial alpha, do not change the source and obey the colour budget',()=>{
  const frame=source(),old=sha(frame.data);
  const bytes=quantize(frame,{colors:100});
  assert.equal(bytes[25],3);
  const out=PNG.sync.read(bytes);
  for(let i=0;i<frame.data.length;i+=4){
    assert.equal(out.data[i+3],frame.data[i+3]);
    if(frame.data[i+3])assert.equal(out.data[i],frame.data[i]);
  }
  assert.equal(sha(frame.data),old);
  assert.equal(quantize(frame,{colors:2}),null);
});
test('Spine compositing shades a shared diagonal exactly once regardless of mesh winding',()=>{
  const vertices=new Float32Array([0,0,0,0,1,0,8,0,0,1,1,0,8,8,0,1,0,0,0,8,0,0,0,0]);
  const data=new Uint8Array(vertices.buffer);
  for(let i=20;i<data.length;i+=24)data.fill(255,i,i+4);
  for(const indices of [[0,1,2,2,3,0],[2,1,0,2,3,0],[0,1,3,1,2,3]]){
    const mesh={vertices,data,indices,left:0,right:8,bottom:0,top:8};
    const image=PNG.sync.read(raster({data:Buffer.alloc(8*8*4,128),width:8,height:8},
      mesh,bounds([mesh],1),{pixels:1000}));
    const alpha=image.data.filter((_,i)=>i%4===3);
    assert.equal(alpha.filter(a=>a===128).length,64);
    assert.equal(alpha.filter(a=>a>128).length,0);
  }
});
test('Spine sampling returns safely without an image, budget or supported runtime',async()=>{
  const input=loose(),{rigs}=extractSpines(input);
  assert.equal((await bakeSpines(rigs,input.images,{maxFrames:0})).images.length,0);
  const abort=new AbortController();abort.abort();
  assert.match((await bakeSpines(rigs,input.images,{signal:abort.signal})).warnings.join(''),/停止/);
  const missing=await bakeSpines(rigs,[]);
  assert.equal(missing.images.length,0);
  assert.ok(missing.warnings.length);
  rigs[0].version='4.2';
  const unsupported=await bakeSpines(rigs,input.images);
  assert.equal(unsupported.clips.length,0);
  assert.ok(unsupported.warnings.length);
});
test('Spine samples actual engine geometry or reports unavailable runtime on another machine',async t=>{
  const input=loose(),{rigs}=extractSpines(input);
  const result=await bakeSpines(rigs,input.images,{maxFrames:4});
  if(!result.images.length && /未安装|引擎缺少|尚未验证|运行库路径/.test(result.warnings.join(''))){
    t.diagnostic('Cocos Spine 运行库未就绪，已验证明确提示与图集保留。');
    assert.equal(result.images.length,0);
    return;
  }
  assert.deepEqual(result.warnings,[]);
  assert.equal(result.images.length,4);
  const [c]=result.clips;
  assert.equal(c.durationMs,1000);
  assert.ok(new Set(c.frames.map(f=>f.sha256)).size>1);
  for(const [i,img] of result.images.entries()){
    assert.equal(img.sourceKind,'spine');
    assert.equal(sha(img.bytes),c.frames[i].sha256);
    assert.equal(c.frames[i].atMs,250*i);
    assert.ok(PNG.sync.read(img.bytes).data.some((v,index)=>index%4===3&&v>0));
  }
});
