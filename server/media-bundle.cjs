'use strict';
// Generation packages use the names and public fields observed in the supplied
// page. Each file is readable as a normal library asset. Do not extract ZIPs
// or follow paths from an uploaded manifest.
const path=require('node:path').posix;
const {assert,shortId}=require('./project.cjs');
const store=require('./media-store.cjs');
const {validate}=require('./media-generate.cjs');
const endings={image:'aiimage',audio:'aiaudio',sprite:'aiimage',animation:'aiimage'};
const processors={image:'image-studio',audio:'audio-studio',sprite:'sprite-studio',animation:'frame-animation'};
function packageName(db,parent,raw,ext){
  assert(typeof raw==='string'&&[...raw].length<=18,'素材包名称需为 1–18 个字符');
  const name=store.validName(raw,true)+'.'+ext;
  const taken=new Set([...db.folders,...db.items.map(item=>store.join(item.path,item.name))].map(store.normalize));
  // Keep .aiimage or .aiaudio at the end when the user saves a second copy.
  const actual=store.unique(name,candidate=>taken.has(store.normalize(store.join(parent,candidate))),true);
  return store.directory(store.join(parent,actual),false);
}
function readFile(kind,entry){
  const {path:rel,data}=entry||{};
  const audio=kind==='audio',atlas=kind==='sprite'||kind==='animation';
  assert(typeof rel==='string'&&(audio?/^audio\.(?:wav|mp3|ogg|flac)$/:atlas?/^(?:sprite\.png|layout\.json|frames\/frame_\d{3}\.png)$/:/^image\.(?:png|jpe?g|gif|webp)$/).test(rel),'素材包包含无效的文件名');
  const name=path.basename(rel),bytes=store.decode(data,16*store.MB);
  const info=store.describe(name);
  validate(kind,info,bytes);
  const file={rel,name,bytes,folder:rel.includes('/')?'frames':''};
  if(atlas&&info.ext==='png'){
    assert(bytes.length>24&&bytes.toString('ascii',12,16)==='IHDR','帧图片缺失 PNG 尺寸');
    file.w=bytes.readUInt32BE(16);file.h=bytes.readUInt32BE(20);
    assert(file.w>0&&file.h>0&&file.w<=8192&&file.h<=8192,'帧图片尺寸无效');
  }
  return file;
}
function layoutOf(files,kind){
  const texture=files.get('sprite.png'),config=files.get('layout.json');
  assert(texture&&config,'素材包缺少图集或坐标文件');
  const layout=JSON.parse(config.bytes.toString('utf8'));
  const frames=layout.frames;
  assert(layout.texture==='sprite.png'&&Array.isArray(frames)&&frames.length&&frames.length<=(kind==='animation'?48:120)&&
    frames.length===files.size-2,'图集描述文件与帧数量不一致');
  for(const [i,frame] of frames.entries()){
    const rel='frames/frame_'+String(i+1).padStart(3,'0')+'.png';
    const file=files.get(rel);
    assert(frame?.file===rel&&file&&Number.isInteger(frame.x)&&Number.isInteger(frame.y)&&frame.x>=0&&frame.y>=0&&
      frame.w===file.w&&frame.h===file.h&&frame.x+file.w<=texture.w&&frame.y+file.h<=texture.h,'帧坐标或图片尺寸与清单不一致');
  }
  return layout;
}
function animationOf(layout){
  const {frames,columns,fps,loop,qualityReport}=layout;
  const {w,h}=frames[0];
  assert(frames.every(f=>f.w===w&&f.h===h)&&Number.isInteger(fps)&&fps>=1&&fps<=60&&
    Number.isInteger(columns)&&columns>=1&&columns<=8&&columns<=frames.length&&['loop','pingpong','once'].includes(loop),'动画帧率、尺寸或播放模式无效');
  const metrics=qualityReport?.metrics;
  assert(metrics?.frameCount===frames.length&&metrics.frameSizeConsistent===true&&metrics.coordinatesComplete===true&&
    Number.isFinite(metrics.transparentPixelRatio)&&metrics.transparentPixelRatio>=0&&metrics.transparentPixelRatio<=1&&
    Number.isFinite(metrics.averageContentJitterPx)&&metrics.averageContentJitterPx>=0&&
    Number.isFinite(metrics.loopDelta)&&metrics.loopDelta>=0,'动画质量报告无效');
  const animation={framePaths:frames.map(f=>f.file),frameDurationsMs:frames.map(()=>Math.round(1000/fps)),
    loopMode:loop,fps,frameWidth:w,frameHeight:h,columns};
  const dimensions=[128,256,512];
  const fits=dimensions.includes(w)&&dimensions.includes(h)&&columns*w<=4096&&Math.ceil(frames.length/columns)*h<=4096;
  return {animation,qualityReport,fits};
}
function saveBundle(input){
  const {kind,files,name}=input;
  assert(Object.hasOwn(endings,kind),'仅支持图片、音频、动画和精灵图素材包');
  const db=store.load(),parent=store.destination(db,input.path||'');
  const folder=packageName(db,parent,name,endings[kind]);
  assert(Array.isArray(files)&&files.length&&files.length<=122,'素材包需包含 1–122 个文件');
  const entries=files.map(x=>readFile(kind,x));
  const index=new Map(entries.map(x=>[x.rel,x]));
  assert(index.size===entries.length&&entries.reduce((n,x)=>n+x.bytes.length,0)<=34*store.MB,'素材包路径重复或总容量超过 34 MB');
  const atlas=kind==='sprite'||kind==='animation';
  assert(atlas||entries.length===1,'单个图片或音频素材包只支持一个主文件');
  const layout=atlas?layoutOf(index,kind):null;
  const animation=kind==='animation'?animationOf(layout):null;
  const main=atlas?index.get('sprite.png'):entries[0];
  const bundleId=shortId();
  const generation={kind:processors[kind],outputFile:main.name,mimeType:store.describe(main.name).mime};
  const manifest={schemaVersion:1,bundleType:endings[kind],generation};
  db.folders.push(folder);
  if(atlas)db.folders.push(store.directory(folder+'/frames'));
  const items=[],descriptors=[];
  const add=(file,doc=false)=>{
    const tags=doc?['素材包','清单']:['素材包'];
    const part=store.ingest(db,{path:store.join(folder,file.folder),name:file.name,tags,duplicate:'copy',preserveName:true,
      ...(file.name.endsWith('.png')&&atlas?(kind==='animation'?{category:'animation',subcategory:'frame'}:{category:'sprite2d',subcategory:'sprite-set'}):{})},
      file.bytes,'bundle').item;
    part.bundleId=bundleId;
    if(file===main){
      part.sourceKind=kind==='audio'?'ai_audio':'ai_image';
      part.sourceMeta={kind,generation};
    }
    items.push(part);
    if(!doc)descriptors.push({fileId:part.id,path:file.rel,mimeType:part.mime,size:part.size,contentHash:part.hash});
  };
  for(const file of entries)add(file);
  if(animation){
    const descriptor={entryPath:main.name,files:descriptors,animation:animation.animation,qualityReport:animation.qualityReport};
    if(animation.fits)manifest.bundle=descriptor;
    else manifest.localAnimation=descriptor;
  }else manifest.files=descriptors;
  const bytes=Buffer.from(JSON.stringify(manifest,null,2)+'\n');
  assert(bytes.length<=262144,'素材包清单过大');
  add({bytes,folder:'',name:'manifest.json'},true);
  store.save(db);
  return {path:folder,entry:store.join(folder,main.name),items};
}
module.exports={saveBundle};
