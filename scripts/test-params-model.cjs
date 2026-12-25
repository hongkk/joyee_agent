'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {once}=require('node:events');
const {openBrowser}=require('./browser.cjs');
const {dracoTriangle,uastcTexture}=require('./test-params-model-fixtures.cjs');
const scratch=path.resolve(__dirname,'../.local/params');
fs.mkdirSync(scratch,{recursive:true});
const home=fs.mkdtempSync(path.join(scratch,'models-'));
process.env.PLAYCRAFT_HOME=home;
const p=require('../server/project.cjs');
const {createStudio}=require('../server/index.cjs');
const app=createStudio({demo:false});
const report={checks:[],workers:0,decoders:[],external:[],errors:[]};
const step=name=>{console.log('✓',name);report.checks.push(name);};
let browser,page,base;
const points=[-1,-1,0,1,-1,0,0,1,0];
const position={componentType:5126,count:3,type:'VEC3',max:[1,1,0],min:[-1,-1,0]};
const shared={
  asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name:'三角形'}],
  meshes:[{primitives:[{attributes:{POSITION:0},material:0}]}],
  materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorFactor:[.86,.3,.78,1],metallicFactor:0,roughnessFactor:.8}}],
};
function meshopt() {
  // A vertex codec v0 stream, with a raw 16-byte group for each byte channel.
  const xyz=new Uint8Array(new Float32Array(points).buffer);
  const enc=[0xa0];
  for(let i=0;i<12;i++) {
    enc.push(3);
    let prev=xyz[i];
    for(let j=0;j<16;j++) {
      const curr=xyz[12*j+i]??prev,delta=(curr-prev)<<24>>24;
      enc.push((delta<<1)^(delta>>7));prev=curr;
    }
  }
  enc.push(...new Array(20).fill(0), ...xyz.slice(0,12));
  return Buffer.from(enc);
}
async function fixture() {
  const db=p.initialize(), project=p.makeProject('模型解码测试','starter');
  db.projects.push(project);p.jsonWrite(p.stateFile,db);
  const folder=path.join(p.dirOf(project.id),'src/assets');
  fs.mkdirSync(folder,{recursive:true});
  const write=(name,data,doc)=>{
    fs.writeFileSync(path.join(folder,name+'.bin'),data);
    const buffers=[{uri:name+'.bin',byteLength:data.length},...(doc.buffers??[])];
    fs.writeFileSync(path.join(folder,name+'.gltf'),JSON.stringify({...shared,...doc,buffers}));
  };
  const draco=dracoTriangle();
  write('draco',draco.bytes,draco.definition);
  const enc=meshopt();
  write('meshopt',enc,{
    extensionsUsed:['EXT_meshopt_compression'],extensionsRequired:['EXT_meshopt_compression'],
    buffers:[{byteLength:36,extensions:{EXT_meshopt_compression:{fallback:true}}}],
    bufferViews:[{buffer:1,byteLength:36,byteStride:12,extensions:{
      EXT_meshopt_compression:{buffer:0,byteOffset:0,byteLength:enc.length,byteStride:12,count:3,mode:'ATTRIBUTES',filter:'NONE'}
    }}],accessors:[{...position,bufferView:0}],
  });
  const ktx=await import('three/addons/libs/ktx-parse.module.js');
  const tex=new ktx.KTX2Container();
  tex.vkFormat=ktx.VK_FORMAT_R8G8B8A8_UNORM;tex.pixelWidth=tex.pixelHeight=1;
  const d=tex.dataFormatDescriptor[0];d.colorModel=ktx.KHR_DF_MODEL_RGBSDA;d.bytesPlane[0]=4;
  d.samples=[0,1,2,15].map((channelType,i)=>({bitOffset:i*8,bitLength:7,channelType,
    samplePosition:[0,0,0,0],sampleLower:0,sampleUpper:255}));
  tex.levels.push({levelData:new Uint8Array([38,217,153,255]),uncompressedByteLength:4});
  fs.writeFileSync(path.join(folder,'green.ktx2'),ktx.write(tex));
  const bytes=Buffer.from(new Float32Array([...points,0,0,1,0,.5,1,0,.5,1,0,0,0,1.25,0,0,0,0,0]).buffer);
  const motion={
    extensionsUsed:['KHR_texture_basisu'],extensionsRequired:['KHR_texture_basisu'],
    meshes:[{primitives:[{attributes:{POSITION:0,TEXCOORD_0:1},material:0}]}],
    materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorTexture:{index:0},metallicFactor:0,roughnessFactor:.8}}],
    textures:[{extensions:{KHR_texture_basisu:{source:0}}}],images:[{uri:'green.ktx2',mimeType:'image/ktx2'}],
    animations:[{name:'左右移动',samplers:[{input:2,output:3,interpolation:'LINEAR'}],
      channels:[{sampler:0,target:{node:0,path:'translation'}}]}],
    bufferViews:[[0,36],[36,24],[60,12],[72,36]].map(([byteOffset,byteLength])=>({buffer:0,byteOffset,byteLength})),
    accessors:[{...position,bufferView:0},
      {bufferView:1,componentType:5126,count:3,type:'VEC2'},
      {bufferView:2,componentType:5126,count:3,type:'SCALAR',min:[0],max:[1]},
      {bufferView:3,componentType:5126,count:3,type:'VEC3'}],
  };
  write('motion',bytes,motion);
  fs.writeFileSync(path.join(folder,'red.ktx2'),await uastcTexture());
  write('uastc',bytes,{...motion,images:[{uri:'red.ktx2',mimeType:'image/ktx2'}]});
  // Lower four vertices stay bound to the first joint. The upper pair is
  // bound to a child joint whose transform changes in the middle keyframe.
  const parts=[],bufferViews=[],accessors=[];
  let offset=0;
  function part(values,type,count,componentType=5126,info={}) {
    const bin=Buffer.from(values.buffer),index=parts.length;
    parts.push(bin);bufferViews.push({buffer:0,byteOffset:offset,byteLength:bin.length});offset+=bin.length;
    accessors.push({bufferView:index,componentType,count,type,...info});
    return index;
  }
  const points6=part(new Float32Array([-1,-1,0,1,-1,0,-1,0,0,1,0,0,-1,1,0,1,1,0]),'VEC3',6,5126,
    {min:[-1,-1,0],max:[1,1,0]});
  const indices=part(new Uint16Array([0,1,3,0,3,2,2,3,5,2,5,4]),'SCALAR',12,5123);
  const boneIds=part(new Uint8Array([0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,1,0,0,0]),'VEC4',6,5121);
  const weights=part(new Float32Array(Array(6).fill([1,0,0,0]).flat()),'VEC4',6);
  const inverseBindMatrices=part(new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,1,0,1,
    1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]),'MAT4',2);
  const time=part(new Float32Array([0,.5,1]),'SCALAR',3,5126,{min:[0],max:[1]});
  const spin=part(new Float32Array([0,0,0,1,0,0,Math.sin(.305),Math.cos(.305),0,0,0,1]),'VEC4',3);
  write('skin',Buffer.concat(parts),{bufferViews,accessors,scenes:[{nodes:[0,1]}],
    nodes:[{name:'蒙皮',mesh:0,skin:0},{name:'下端',translation:[0,-1,0],children:[2]},{name:'中轴',translation:[0,1,0]}],
    meshes:[{primitives:[{attributes:{POSITION:points6,JOINTS_0:boneIds,WEIGHTS_0:weights},indices,material:0}]}],
    skins:[{inverseBindMatrices,skeleton:1,joints:[1,2]}],
    animations:[{name:'摆动',samplers:[{input:time,output:spin,interpolation:'LINEAR'}],
      channels:[{sampler:0,target:{node:2,path:'rotation'}}]}],
  });
  return project;
}

async function run() {
  const project=await fixture();
  console.log('Evidence',home);
  await once(app.listen(0,'127.0.0.1'),'listening');
  base='http://127.0.0.1:'+app.address().port;
  browser=await openBrowser();
  page=await browser.newPage({viewport:{width:1520,height:955},locale:'zh-CN',acceptDownloads:true});
  page.setDefaultTimeout(14000);
  page.on('pageerror',e=>{report.errors.push(e.message);console.error(e.message);});
  page.on('worker',()=>report.workers++);
  page.on('console',m=>{
    if(m.type()==='error') {report.errors.push(m.text().slice(0,225));console.error(m.text().slice(0,225));}
  });
  page.on('response',r=>{
    const url=new URL(r.url());
    if(url.pathname.includes('/libs/')&&!url.pathname.endsWith('fflate.module.js'))report.decoders.push(url.pathname.split('/').at(-1));
    if(r.status()>=400)console.warn(r.status(),url.pathname);
  });
  await page.route('**/*',r=>{
    const url=r.request().url();
    if (url.startsWith(base+'/')||url.startsWith('blob:')||url.startsWith('data:'))return r.continue();
    report.external.push('blocked-external');return r.abort();
  });
  const panel=page.locator('#tool-content .pc-params.pp-panel');
  const canvas=panel.locator('canvas');
  const act=name=>panel.locator('[data-act="'+name+'"]').first().click();
  const tune=name=>panel.locator('[data-tune="'+name+'"]');
  const visit=async (key)=>{
    const select=panel.locator('[data-model]'),value='src/assets/'+key+'.gltf';
    await select.waitFor();
    if(await select.inputValue()!==value) await select.selectOption(value);
    await panel.locator('canvas,[role=alert]').first().waitFor();
    if(!(await canvas.count()))throw Error(await panel.innerText());
    await page.waitForTimeout(200);
    assert.match(await panel.locator('.pp-model-controls').textContent(),key==='skin'?/4 个三角形/:/1 个三角形/);
    await page.locator('#inspector').screenshot({path:path.join(home,key+'.png')});
  };
  await page.goto(base+'/agent?workspace='+project.id+'&view=model');
  const center=bytes=>page.evaluate(async bytes=>{
    const bitmap=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}));
    const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
    const c=canvas.getContext('2d');c.drawImage(bitmap,0,0);bitmap.close();
    return Array.from(c.getImageData(canvas.width>>1,canvas.height>>1,1,1).data);
  },Array.from(bytes));
  await visit('uastc');
  await act('front');await tune('grid').uncheck();await page.waitForTimeout(180);
  report.uastcCenter=await center(await canvas.screenshot());
  const [red,greenChannel,blue]=report.uastcCenter;
  assert.ok(report.decoders.includes('basis_transcoder.wasm'),JSON.stringify(report.decoders));
  assert.ok(red>greenChannel+45 && red>blue+45,JSON.stringify(report.uastcCenter));
  step('Basis UASTC 压缩 KTX2 在本机工作线程转码，画面中心为红色');
  await visit('draco');
  assert.ok(report.decoders.some(d=>d.startsWith('draco_decoder.')));
  step('Draco 压缩网格用本机解码器加载，渲染 1 个三角形');
  await visit('meshopt');
  assert.ok(report.decoders.includes('meshopt_decoder.module.js'));
  step('meshopt 缓冲区保留压缩并在网页解码');
  await visit('motion');
  await act('front');await tune('grid').uncheck();await page.waitForTimeout(180);
  const green=await canvas.screenshot();
  const colors=await center(green);
  report.center=colors;
  assert.ok(colors[1]>colors[0]+35 && colors[1]>colors[2],JSON.stringify(colors));
  step('外部 KTX2 纹理打包并绑定材质，实测三角形中心为绿色');
  await tune('clip').selectOption('0');
  const first=await canvas.screenshot();
  await page.waitForTimeout(230);
  assert.ok(!(await canvas.screenshot()).equals(first));
  await tune('clip').selectOption('');
  await tune('hinge').selectOption('0');
  await tune('angle').focus();await page.keyboard.press('Home');await page.keyboard.press('PageUp');
  const angle=await tune('angle').inputValue();
  assert.notEqual(angle,'0');
  await page.waitForTimeout(140);assert.ok(!(await canvas.screenshot()).equals(green));
  await act('save');
  const version=panel.locator('[data-version]');
  await version.locator('option').nth(1).waitFor({state:'attached'});
  const id=await version.inputValue();
  assert.ok(id);
  await act('reset');
  assert.equal(await tune('angle').inputValue(),'0');
  await version.selectOption(id);
  assert.equal(await tune('hinge').inputValue(),'0');
  assert.equal(await tune('angle').inputValue(),angle);
  const [down]=await Promise.all([page.waitForEvent('download'),act('shot')]);
  assert.equal(fs.readFileSync(await down.path()).toString('ascii',1,4),'PNG');
  await page.locator('#inspector').screenshot({path:path.join(home,'pose.png')});
  step('播放位移动画、停止、旋转节点、保存版本、恢复角度与导出 PNG');
  await visit('skin');await act('front');await tune('grid').uncheck();
  assert.match(await panel.locator('.pp-model-controls').textContent(),/2 根骨骼 · 1 个蒙皮网格/);
  await tune('clip').selectOption('0');
  const seek=async v=>{
    await tune('frame').evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));},v);
    await page.waitForTimeout(125);
    assert.equal(await tune('speed').inputValue(),'0');
    return canvas.screenshot();
  };
  const straight=await seek(0);
  const bent=await seek(50);
  report.skinned=await page.evaluate(async ([initial,next])=>{
    const decode=async bytes=>{
      const bitmap=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}));
      const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
      const c=canvas.getContext('2d');c.drawImage(bitmap,0,0);bitmap.close();
      return c.getImageData(0,0,canvas.width,canvas.height);
    };
    const a=await decode(initial),b=await decode(next);
    const result={width:a.width,height:a.height,upperChanged:0,lowerChanged:0};
    for(let y=0;y<a.height;y++)for(let x=0;x<a.width;x++) {
      const offset=(y*a.width+x)*4;
      if(Math.abs(a.data[offset]-b.data[offset])<65)continue;
      if(y<a.height*.48)result.upperChanged++;
      if(y>a.height*.52)result.lowerChanged++;
    }
    return result;
  },[Array.from(straight),Array.from(bent)]);
  assert.ok(report.skinned.upperChanged>600 && report.skinned.lowerChanged<60,JSON.stringify(report.skinned));
  fs.writeFileSync(path.join(home,'straight.png'),straight);fs.writeFileSync(path.join(home,'bent.png'),bent);
  await tune('bones').check();
  await act('save');
  await version.locator('option').nth(1).waitFor({state:'attached'});
  const pose=await version.inputValue();
  await act('reset');await version.selectOption(pose);
  assert.equal(await tune('frame').inputValue(),'50');assert.equal(await tune('bones').isChecked(),true);
  await page.locator('#inspector').screenshot({path:path.join(home,'rig.png')});
  step('双骨骼蒙皮动画的上下区域差异、进度定位、骨骼显示与版本回读');
  await act('generate');
  const studio=page.locator('.pm-studio').last();
  await studio.locator('form [name=prompt]').fill('红色火箭');
  assert.equal(await studio.locator('form [name=provider]').inputValue(),'local');
  const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/media/local')&&r.request().method()==='POST'),
    studio.locator('[data-act=generate]').first().click()]);
  const saved=await response.json();
  assert.ok(response.ok(),saved.error);
  assert.equal(saved.task.outputs[0].mime,'model/gltf-binary');
  await studio.locator('.pm-studio-busy').waitFor({state:'hidden'});
  await studio.locator('[data-act=back]').first().click();
  await studio.waitFor({state:'detached'});
  await panel.locator('[data-version]').waitFor({state:'detached'});
  await canvas.waitFor();await page.waitForTimeout(180);
  await page.locator('#inspector').screenshot({path:path.join(home,'generated.png')});
  await act('library');
  const library=page.locator('.pm-picker-root');
  await library.locator('.pm-card [data-act=select]').first().check();
  await library.locator('.pm-selection [data-act=import]').first().click();
  await library.waitFor({state:'detached'});
  await panel.locator('[data-act=adopt]').waitFor();
  const [imported]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/params/model/import')),act('adopt')]);
  const accepted=await imported.json();
  assert.ok(imported.ok(),accepted.error);
  assert.ok(accepted.checkpoint?.id);
  const bytes=fs.readFileSync(path.join(p.dirOf(project.id),accepted.path));
  assert.equal(bytes.toString('ascii',0,4),'glTF');
  await panel.locator('[data-version]').waitFor();
  assert.equal(await panel.locator('[data-model]').inputValue(),accepted.path);
  const [reused]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/params/model/adopt')),act('adopt')]);
  const repeated=await reused.json();
  assert.equal(repeated.path,accepted.path);assert.deepEqual(repeated.changed,[]);
  await page.waitForTimeout(200);
  await page.locator('#inspector').screenshot({path:path.join(home,'adopted.png')});
  step('本机工作室生成 GLB、素材库重选、建检查点并导入项目和重新加载');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);
}
run().catch(async err=>{
  report.failure=err.message;process.exitCode=1;console.error(err);
  if (page) await page.screenshot({path:path.join(home,'failed.png')}).catch(()=>{});
}).finally(async()=>{
  fs.writeFileSync(path.join(home,'report.json'),JSON.stringify(report,null,2));
  await browser?.close();app.stop();
});
