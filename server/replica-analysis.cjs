'use strict';
// Runs only inside the isolated static-analysis process. Byte arrays, names
// and script text are data. No reference-supplied code is loaded or imported.
const path=require('node:path');
const {sha}=require('./project.cjs');
const {moduleSections,visible}=require('./replica-modules.cjs');
const MAX_SECTIONS=600;
const FORMAT=1;

function normalizedImages(analysis){
  return (analysis.assets||[]).map((a,i)=>({
    path:a.name||'image-'+i, name:path.posix.basename(a.name||'image-'+i).replace(/\.[^.]*$/,''),
    mime:a.mime,bytes:a.bytes,aliases:[a.name].filter(Boolean)
  }));
}
function clipList(clips,textures){
  const byHash=new Map(textures.map((t,i)=>[t.sha256,i]));
  return clips.slice(0,100).map(c=>{
    const {rigIndex,width,height,scale,x,y,durationMs}=c;
    return {rigIndex,name:visible(c.name,96),width,height,scale,x,y,durationMs,
      frames:c.frames.slice(0,96).map(f=>({index:byHash.get(f.sha256),atMs:f.atMs})).filter(f=>f.index!==undefined)};
  }).filter(c=>c.frames.length);
}
function capSections(sections,warn){
  // Leave room for the first pass analyzer's original notes in the 16 MiB
  // JSON budget and prevent any one section from hiding all following ones.
  const output=[];
  let left=7*1024*1024;
  for(const section of sections){
    const text=String(section.text||'').toWellFormed();
    const bytes=Buffer.byteLength(JSON.stringify(text));
    if(bytes>left||output.length>=MAX_SECTIONS){
      warn('部分静态分段超过阅读预算，已保留主要玩法和资源目录。');continue;
    }
    output.push({...section,name:visible(section.name,174),text});
    left-=bytes;
  }
  return output;
}
function refine(analysis,extra){
  // Keep the legacy raw data-image index stable for callers which selected a
  // single picture, independently of the complete texture and module indices.
  const {textures,sections,replica,warnings}=extra;
  analysis.replicaVersion=FORMAT;
  if(!textures.length&&!replica.moduleCount&&!replica.sceneCount&&!extra.detected){
    if(warnings.length)analysis.warnings=[...warnings,...analysis.warnings];
    return;
  }
  const initial=analysis.sections;
  analysis.sections=[...sections,...initial];
  analysis.replica=replica;
  analysis.textures=textures;
  const firstPass=analysis.warnings.map(w=>extra.detected&&/图片引用未通过|较长内容已截取/.test(w)?
    '外层 HTML 初筛 · '+w+' Cocos 内包已另行解析，以纹理和模块清单为准。':w);
  analysis.warnings=[...new Set([...warnings,...firstPass])].slice(0,25);
  const raw=extra.detected?analysis.summary.replace(/\d+ 个封装文件，/g,'外层 HTML 初筛，')
    .replace(/\d+ 张可导入静态图片/g,'$&（单图索引）'):analysis.summary;
  analysis.summary=replica.summary+'\n'+raw;
}
async function enrich(analysis,bytes,bundle=null,nativeAudio=new Map()){
  const alerts=new Set(),warn=s=>{if(s&&alerts.size<14)alerts.add(visible(s,400))};
  const html=(bundle?.html||bytes).toString('utf8');
  let input={detected:false,images:[],data:[],scripts:[],frames:[]};
  const folder='ref-'+sha(bytes).slice(0,12);
  try{input=require('./reference-cocos-extract.cjs').extractCocosPackage(html,{files:bundle?.files})}
  catch(e){warn('Cocos 封装未完整展开，已保留普通 HTML 解析结果。'+(e.status?String(e.message).slice(0,150):''))}
  for(const w of input.warnings||[])warn(w);
  const detected=!!input.detected;
  if(detected)try{
    const files=nativeAudio.size?new Map([...bundle.files,...nativeAudio]):bundle?.files;
    const clips=require('./reference-sound.cjs').extractSounds(html,{files});
    for(const w of clips.warnings||[])warn(w);
    analysis.sounds=clips.sounds;
  }catch{warn('原音频未通过静态解析，已保留图片和脚本索引。')}
  const scripts=detected?moduleSections(input.scripts):[];
  let scenes={},rigs=[],baked={images:[],clips:[]};
  if(detected){
    try{
      const spine=require('./reference-spine.cjs').extractSpines(input);
      rigs=spine.rigs||[];
      for(const w of spine.warnings||[])warn(w);
      if(rigs.length){
        baked=await require('./reference-spine-frames.cjs').bakeSpines(rigs,input.images,{maxFrames:64,maxBytes:8*1024*1024,maxSide:240});
        for(const w of baked.warnings||[])warn(w);
      }
    }catch{warn('未能从当前骨骼数据渲染动作帧，已保留可用原图。')}
  }
  const raw=normalizedImages(analysis);
  const images=[...(input.images||[])];
  // An outer document can also include images outside the engine bundle.
  const hashes=new Set(images.filter(a=>a.bytes).map(a=>sha(a.bytes)));
  for(const a of raw)if(!hashes.has(sha(a.bytes)))images.push(a);
  let plan={textures:[],stats:{}};
  if(images.length){
    const textures=require('./reference-textures.cjs');
    plan=textures.planTextures({...input,images:images.concat(baked.images||[])},{folder});
    for(const w of plan.warnings||[])warn(w);
  }
  const {textures}=plan;
  // Resolve SpriteFrame IDs only after the texture planner has validated,
  // cropped and deduplicated pixels. Store the graph apart from public metadata.
  if(detected){
    try{scenes=require('./reference-scenes.cjs').indexReferenceScenes(input,{textures})}
    catch{warn('场景节点未能完整建立索引，可单独查阅游戏脚本。')}
    for(const w of scenes.warnings||[])warn(w);
  }
  const clips=clipList(baked.clips||[],textures);
  const stats=scenes.stats||{},sceneCount=Number(stats.sceneCount)||0;
  const meta={
    version:FORMAT,folder,format:detected?(bundle?'Cocos Creator · 资源包':'Cocos Creator · 单页封装'):bundle?'HTML 资源包':'HTML 单页',
    engineVersion:visible(input.engineVersion,44),resolution:input.resolution,orientation:visible(input.orientation,50),
    suggestions:(scenes.suggestions||[]).slice(0,4),originalCount:input.stats?.uniqueImages??raw.length,
    rigs:rigs.slice(0,16).map((r,index)=>({index,name:visible(r.name,80),defaultAnimation:visible(r.defaultAnimation,100),
      node:r.node,width:r.width,height:r.height})),
    textureCount:textures.length,soundCount:analysis.sounds?.length||0,moduleCount:scripts.length,sceneCount,nodeCount:Number(stats.nodeCount)||0,
    imageCount:input.images?.length||raw.length,frameCount:input.frames?.length||0,rigCount:rigs.length,
    bakedCount:new Set(clips.flatMap(c=>c.frames.map(f=>f.index))).size,clips
  };
  if(scenes.layoutSummary?.nodeCount){
    analysis.layout=scenes.layout;
    meta.layoutSummary=scenes.layoutSummary;
  }
  const lines=[
    meta.format+'。'+meta.textureCount+' 张可复用纹理，'+meta.moduleCount+' 个脚本分段，'+sceneCount+' 个场景，'+meta.nodeCount+' 个节点。',
    meta.frameCount?'找到 '+meta.frameCount+' 个 SpriteFrame，裁剪和去重后以纹理清单为准。':'',
    rigs.length?'识别 '+rigs.length+' 套骨骼，已提取 '+meta.bakedCount+' 张透明动画帧。':'',
    meta.soundCount?'已匹配 '+meta.soundCount+' 段原始 MP3 与 AudioClip，仅可从上传内容复用。':'',
    visible(scenes.summary,1200)
  ].filter(Boolean);
  meta.summary=lines.join('\n');
  const spineSections=[];
  if(rigs.length)spineSections.push({name:'[动画] 骨骼、尺寸与透明帧索引',text:JSON.stringify({
    rigs:rigs.slice(0,32).map((r,index)=>({index,name:visible(r.name),width:r.width,height:r.height,
      animations:r.animations?.slice(0,48).map(a=>({name:visible(a.name,100),durationMs:a.durationMs}))})),clips
  },null,2)});
  const sections=capSections([...(scenes.sections||[]),...spineSections,...scripts],warn);
  meta.moduleCount=sections.filter(s=>s.gameModule).length;
  if(textures.length>0)try{
    analysis.catalogs=require('./replica-catalog.cjs').catalogs(textures);
  }catch{warn('无法生成编号缩略图，仍可从纹理目录查看原图。')}
  refine(analysis,{detected,textures,replica:meta,sections,warnings:[...alerts]});
  return analysis;
}
module.exports={enrich,FORMAT,refine,clipList};
