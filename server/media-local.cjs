'use strict';
// Agent preparation performs only bounded computation and path checks. Keep the
// bytes private to this closure. Approval code chooses whether to invoke commit.
const {deflateSync,crc32}=require('node:zlib');
const fs=require('node:fs');
const {isDeepStrictEqual}=require('node:util');
const {AppError,assert,sha,shortId}=require('./project.cjs');
const io=require('./workfiles-io.cjs');
const history=require('./workfiles-history.cjs');
const store=require('./media-store.cjs');
const {designSchema,designInstructions,readDesign,archiveDesign}=require('./media-score.cjs');
const {synthesize,processSamples,encodePCM,colorFromText,shapeFromText,rgb,clamp,seed}=require('../portal/media/core.mjs');

const shapes=['auto','gem','heart','coin','star','button','tile','landscape'];
const sounds=['auto','coin','click','jump','hit','win','fail','swoosh','laser','music'];
const lerp=(a,b,u)=>a.map((v,i)=>Math.round(v+(b[i]-v)*u));
const baseColors={coin:'#ffb527',star:'#ffc432',heart:'#ff445f',gem:'#2bcbf5',button:'#28bc73',tile:'#50b498',landscape:'#469bef'};
function pngChunk(name,content){
  const type=Buffer.from(name),out=Buffer.alloc(12+content.length);
  out.writeUInt32BE(content.length,0);type.copy(out,4);content.copy(out,8);
  out.writeUInt32BE(crc32(out.subarray(4,8+content.length)),8+content.length);
  return out;
}
function raster(width,height,draw){
  const head=Buffer.alloc(13);
  head.writeUInt32BE(width);head.writeUInt32BE(height,4);head[8]=8;head[9]=6;
  const data=Buffer.alloc(height*(1+width*4));
  if(draw instanceof Uint8ClampedArray){
    // Vector drawing already produced straight 8-bit RGBA. Copy a row at
    // a time, keeping the zero byte that selects PNG's no-filter mode.
    const stride=width*4;
    assert(draw.length===height*stride,'图像缓冲区长度与尺寸不符');
    for(let y=0;y<height;y++)data.set(draw.subarray(y*stride,(y+1)*stride),1+y*(stride+1));
  }else for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const rgba=draw(x+.5,y+.5);
    if(!rgba)continue;
    const offset=y*(1+width*4)+1+x*4;
    for(let i=0;i<3;i++)data[offset+i]=clamp(Math.round(rgba[i]),0,255);
    data[offset+3]=rgba[3]??255;
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',head),
    pngChunk('IDAT',deflateSync(data,{level:6})),pngChunk('IEND',Buffer.alloc(0))]);
}
const white=[255,255,255],black=[23,12,52];
function star(x,y,size){
  const angle=Math.atan2(x,-y),t=Math.abs(Math.atan2(Math.sin(5*angle),Math.cos(5*angle)))/5;
  return Math.hypot(x,y)*(Math.cos(t)+2.3*Math.sin(t))<=size;
}
function paint({width:w,height:h,prompt,preset,color}){
  const shape=preset==='auto'?shapeFromText(prompt):preset;
  const main=rgb(color||colorFromText(prompt,baseColors[shape])),variation=seed(prompt)%360;
  const scale=Math.min(w,h)*.435,hl=lerp(main,white,.86),shade=lerp(main,black,.50);
  const top=lerp(main,white,.43),bottom=lerp(main,black,.20);
  return raster(w,h,(px,py)=>{
    const u=px/w,v=py/h,x=(px-w/2)/scale,y=(py-h/2)/scale;
    if(shape==='landscape'){
      if(Math.hypot((px-w*.7)/scale,(py-h*.31)/scale)<.22)return [255,249,210];
      for(let n=3;n>=0;n--){
        const edge=.58+n*.095+.064*Math.sin(7*u+variation+n*2)+.03*Math.sin(17*u+n*4);
        if(v>=edge)return lerp(main,black,.21+n*.21);
      }
      return lerp(main,[233,250,255],Math.min(1,v*1.3));
    }
    if(shape==='tile'){
      const m=(u*6+.5*(Math.floor(v*6)%2))%1,n=v*6%1;
      return m<.025||n<.05||n>.93?shade:n<.11?top:lerp(main,bottom,n);
    }
    let fill=lerp(top,bottom,clamp(v,0,1));
    if(shape==='button'){
      const a=Math.abs((px-w/2)/(w*.46)),b=(py-h/2)/Math.min(w*.20,h*.42);
      const dist=Math.hypot(Math.max(0,a-.76)*2.1,Math.max(0,Math.abs(b)-.5));
      if(dist>.5)return null;
      if(b>.73||dist>.455)return shade;
      if(b<-.09)fill=lerp(fill,white,.26);
    }else if(shape==='coin'){
      const r=Math.hypot(x,y);
      if(r>1)return null;
      if(r>.96||r>.735&&r<.805)fill=shade;
      else if(r>.80)fill=lerp(main,hl,.50-.40*Math.sin(x*5+y*3));
      else if(star(x,y,.59))fill=hl;
    }else if(shape==='heart'){
      const a=x*1.24,b=-(y+.08)*1.22;
      const field=(a*a+b*b-.95)**3-a*a*b**3;
      if(field>0)return null;
      if(field>-.13&&b<-.25)fill=shade;
      if(Math.hypot(x+.44,y+.51)<.125)fill=hl;
    }else if(shape==='star'){
      if(!star(x,y,1.08))return null;
      if(!star(x,y,.90))fill=y>.05?shade:hl;
    }else{
      const a=Math.atan2(x,-y)+variation/80,edge=Math.cos(Math.atan2(Math.sin(7*a),Math.cos(7*a))/7);
      const r=Math.hypot(x,y)*edge;
      if(r>.92)return null;
      if(r>.82)fill=y>.1?shade:hl;
      else if(r>.49)fill=lerp(shade,top,(Math.floor((a+Math.PI)*7/Math.PI)%4+1)/4);
    }
    const sparkle=Math.abs(x+.39)+Math.abs(y+.40);
    if(sparkle<.15)fill=lerp(fill,white,1-sparkle/.15);
    return fill;
  });
}
function spec(input){
  const {kind,prompt}=input||{};
  assert(kind==='image'||kind==='audio','只允许生成本机图片或音频');
  assert(typeof prompt==='string'&&prompt.trim()&&prompt.length<=1600&&prompt.isWellFormed(),'请提供 1–1600 字的素材描述');
  const raw=input.name||kind;
  assert(typeof raw==='string'&&/^[\p{L}\p{N} _-]{1,72}(?:\.(?:png|wav))?$/iu.test(raw)&&raw.trim(),'素材文件名仅可含文字、数字、空格、下划线与短横线');
  const name=raw.replace(/\.(?:png|wav)$/i,'').trim().replace(/ +/g,'-');
  const preset=input.preset||'auto';
  assert((kind==='image'?shapes:sounds).includes(preset),'不支持的本机素材预设');
  if(kind==='image'){
    const {width=256,height=256,color}=input;
    assert([width,height].every(v=>Number.isInteger(v)&&v>=16&&v<=1024),'图片宽高必须是 16–1024 像素之间的整数');
    assert(!color||typeof color==='string'&&/^#[\da-f]{6}$/i.test(color),'颜色需使用 #RRGGBB 格式');
    return {kind,prompt,name,preset,width,height,color:color||''};
  }
  const duration=input.duration??(preset==='music'?8:.75);
  assert(typeof duration==='number'&&Number.isFinite(duration)&&duration>=.08&&duration<=16,'音频长度必须在 0.08–16 秒之间');
  return {kind,prompt,name,preset,duration};
}
function synth(input){
  const rate=22050;
  const music=input.preset==='music'||input.preset==='auto'&&/音乐|BGM|背景乐|旋律|loop|theme/i.test(input.prompt);
  const duration=music&&input.preset==='auto'&&input.duration===.75?8:input.duration;
  const bars=Math.max(1,Math.round(duration/2));
  const settings={rate,preset:input.preset,duration:Math.min(10,duration),bars,bpm:240*bars/duration,
    bits:16,normalize:true,gain:76,seed:1,fadeIn:.004,fadeOut:.035};
  const {body,kind}=synthesize(settings,input.prompt,0);
  const clip=new Float32Array(Math.round(rate*duration));
  for(let i=0;i<clip.length;i++)clip[i]=body[i%body.length];
  return {bytes:Buffer.from(encodePCM(processSamples(clip,settings),rate,16)),category:kind==='music'?'bgm':'sfx'};
}
function existing(id,rel){
  try{return io.getBytes(id,rel).entry.etag}
  catch(err){if(err.status===404)return null;throw err}
}
function rollbackNewFile(id,info,created){
  // Never remove a reused file, a changed path, or anything side-loaded by
  // the editor while the separate library/history writes were in progress.
  if(!created)return '原工程文件保持不变。';
  const same=s=>s&&['dev','ino','birthtimeMs','ctimeMs','mtimeMs','size'].every(k=>s[k]===created[k]);
  try{
    const loc=io.location(id,info.path,{kind:'file'});
    if(!loc.stat)return '本次新建的工程素材已不存在。';
    if(same(loc.stat)&&loc.stat.size===info.size&&existing(id,info.path)===info.hash&&same(io.stat(loc.file))){
      fs.unlinkSync(loc.file);
      return '已回退本次新建的工程素材。';
    }
    return '目标文件已变更，已保留当前文件，请核对 '+info.path+'。';
  }catch{
    return '无法安全回退工程文件，请检查 '+info.path+' 或从检查点恢复。';
  }
}
function rollbackIndex(before,draft){
  try{
    const latest=store.load();
    if(isDeepStrictEqual(latest,before))return '';
    // In case another writer updated the index, do not discard their changes.
    if(isDeepStrictEqual(latest,draft)){
      store.save(before);
      return '';
    }
  }catch{}
  return '素材库记录未能安全回退，请核对素材与任务列表。';
}
// An agent turn may include several assets and text edits. Stage the index
// and the receipt together until all files and their diff have been checked.
function beginAssetBatch(projectId) {
  const before=store.load(),draft={...before,items:before.items.slice()};
  const records=[],confirm=[];
  let done=false;
  return {
    projectId,before,draft,records,confirm,
    finish(){
      assert(!done,'本批素材已结束。',409);
      done=true;
      if(!confirm.length)return;
      assert(isDeepStrictEqual(store.load(),before),'素材库已在另一个窗口更新，请重新确认。',409);
      try{
        store.save(draft);
        if(records.length)assert(history.recordAssets(projectId,records)?.ok,'素材处理记录保存失败',409);
      }catch(error){
        const warning=rollbackIndex(before,draft);
        throw new AppError('本批素材索引保存失败。'+warning+(error instanceof AppError?error.message:'请检查写入权限或可用空间。'),409);
      }
      for(const accepted of confirm)accepted();
    }
  };
}
function prepareLocalMedia(projectId,input){
  io.projectRoot(projectId);
  const data=spec(input),{kind,prompt}=data,image=kind==='image';
  let rendered,drawing;
  if(Object.hasOwn(input,'design')){
    const design=readDesign(kind,input.design);
    drawing=archiveDesign(design);
    data.engine='codex-design';
    if(image){
      const pixels=require('./media-illustration.cjs').illustrate(data.width,data.height,design);
      rendered={bytes:raster(data.width,data.height,pixels)};
      data.layerCount=design.layers.length;
    }else{
      rendered={category:design.category,bytes:require('./media-instruments.cjs').perform(data.duration,design)};
      data.noteCount=design.notes.length;
    }
  }else rendered=image?{bytes:paint(data)}:synth(data);
  return stageMedia(projectId,data,rendered,drawing);
}
// Only the reference service can supply these browser-decoded PNG bytes. The
// model supplies an attachment index and a proposed name, never arbitrary data.
function prepareReferenceImage(projectId,{name,referenceId,index},bytes){
  io.projectRoot(projectId);
  assert(Buffer.isBuffer(bytes)&&bytes.length>=33&&bytes.length<=io.UPLOAD_LIMIT&&
    bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a','参考图无法规范化为 PNG。',415);
  const data=spec({kind:'image',name,prompt:'采用参考素材 '+referenceId+' 的图像 '+index});
  Object.assign(data,{engine:'reference',width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),referenceId,index});
  return stageMedia(projectId,data,{bytes});
}
function stageMedia(projectId,data,rendered,drawing){
  const {kind,prompt}=data,image=kind==='image',reference=data.engine==='reference';
  const bytes=rendered.bytes,hash=sha(bytes),name=data.name+'-'+hash.slice(0,10)+(image?'.png':'.wav');
  const relative='assets/resources/aigc/'+(image?'images/':'audio/')+name;
  const prior=existing(projectId,relative);
  assert(!prior||prior===hash,'同名文件内容已变化，请更换素材名',409);
  const info={kind,name,path:relative,size:bytes.length,mime:image?'image/png':'audio/wav',hash,
    ...(reference?{referenceId:data.referenceId,assetIndex:data.index}:{}),resource:relative.slice('assets/resources/'.length,-4)};
  let completed;
  function commit(batch){
    if(completed)return {...completed};
    if(batch)assert(batch.projectId===projectId,'素材不能跨工程提交。',409);
    const now=Date.now(),current=existing(projectId,relative);
    assert(current===prior||current===hash,'目标文件已发生修改，请重新审批',409);
    // Keep an unmodified copy of the index until both it and the project
    // history are durable. Shared entries are copied only when changed here.
    const before=batch?.before||store.load(),db=batch?.draft||{...before,items:before.items.slice()},taskId=shortId(),settings={...data};
    delete settings.prompt;
    let created,wrote=false,indexStarted=false,phase='工程文件';
    try{
      if(!current){
        io.saveBytes(projectId,relative,bytes,null);
        wrote=true;
        created=io.location(projectId,relative,{kind:'file'}).stat;
        assert(created&&existing(projectId,relative)===hash,'写入后的目标已发生修改',409);
      }
      phase='素材库';
      const found=db.items.findIndex(x=>x.hash===hash&&x.name===name&&x.origin==='agent');
      const item=found<0?store.ingest(db,{name,duplicate:'copy',tags:[reference?'参考素材':'AIGC'],subcategory:rendered.category||''},bytes,'agent',{taskId,settings}).item:
        (db.items[found]={...db.items[found]});
      item.referenceCount++;
      db.tasks=[{id:taskId,projectId,kind,prompt,settings,...(drawing?{drawing}:{}),source:'agent',status:'completed',createdAt:now,
        endedAt:Date.now(),outputs:[{id:item.id,name:item.name,size:item.size,mime:item.mime,path:relative}]},...db.tasks]
        .filter((t,i)=>i<400||t.status==='running');
      const record={...info,etag:hash,source:name,tool:reference?'参考素材导入':data.engine?'Codex 设计 · 本机渲染':'Agent 本机生成',
        batchId:taskId,assetId:item.id,taskId};
      if(batch){
        if(!current)batch.records.push(record);
        const result={...info,taskId,reused:!!current};
        batch.confirm.push(()=>{completed=result});
        return {...result};
      }
      indexStarted=true;
      store.save(db);
      if(!current){
        phase='素材处理记录';
        const receipt=history.recordAssets(projectId,[record]);
        assert(receipt?.ok,'处理记录保存失败',409);
      }
    }catch(err){
      if(phase==='工程文件'&&!wrote)throw err;
      const indexWarning=indexStarted?rollbackIndex(before,db):'';
      const fileWarning=wrote&&!created?'无法确认新文件身份，已保留现场，请检查 '+relative+'。':rollbackNewFile(projectId,info,created);
      const reason=err instanceof AppError?err.message:'请检查本机存储空间与写入权限';
      throw new AppError(phase+'保存失败。'+reason+'。'+fileWarning+indexWarning,err.status||409);
    }
    completed={...info,taskId,reused:!!current};
    return {...completed};
  }
  return Object.defineProperty({...info,commit},'preview',{value:()=>Buffer.from(bytes)});
}
function createLocalMedia(projectId,input){return prepareLocalMedia(projectId,input).commit()}
module.exports={prepareLocalMedia,prepareReferenceImage,createLocalMedia,designSchema,designInstructions,beginAssetBatch};
