'use strict';
// The compiler consumes ordinary Creator asset sidecars. Paths and input
// bytes are produced by the server's static reference extractor only.
const path=require('node:path');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {assert,sha,AppError}=require('./project.cjs');
const io=require('./workfiles-io.cjs');
const store=require('./reference-store.cjs');
const metadata=require('./media-meta.cjs');
const {inspectTexture,limits:extractionLimits}=require('./reference-textures.cjs');

const imageTypes={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'};
const root='assets/resources/textures';
const limits=Object.freeze({count:extractionLimits.files,fileBytes:extractionLimits.fileBytes,
  totalBytes:extractionLimits.bytes,pixels:extractionLimits.pixels});

// UUIDv5 names remain stable across dry runs, retries and checkpoint undo.
// A workspace may start a distinct namespace for a fork of the same assets.
function assetUuid(rel,namespace='default'){
  assert(typeof namespace==='string'&&namespace.length>=1&&namespace.length<=200&&
    namespace.isWellFormed()&&!/[\x00-\x1f\x7f]/.test(namespace),'纹理命名空间无效。');
  const data=createHash('sha1').update(Buffer.from('6ba7b8109dad11d180b400c04fd430c8','hex'))
    .update('playcraft.local\0'+namespace+'\0'+rel).digest();
  data[6]=(data[6]&15)|0x50;
  data[8]=(data[8]&63)|0x80;
  const hex=data.toString('hex',0,16);
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
function folderMeta(rel,{namespace}={}){
  io.relative(rel,'directory');
  assert(rel.startsWith('assets/'),'目录元数据需要工程内的 assets 路径。');
  const userData=rel==='assets/resources'?
    {isBundle:true,bundleConfigID:'default',bundleName:'resources',priority:8}:{};
  return {ver:'1.2.0',importer:'directory',imported:true,uuid:assetUuid(rel,namespace),files:[],subMetas:{},userData};
}
function spriteMeta(rel,{width,height,namespace,hasAlpha}={}){
  io.relative(rel,'file');
  const ext=path.posix.extname(rel),type=imageTypes[ext];
  assert(rel.startsWith('assets/')&&type,'请选择 PNG、JPEG 或 WebP 纹理。',415);
  assert(Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0&&
    width<=8192&&height<=8192&&width*height<=4096*4096,'纹理尺寸无效或过大。',413);
  const uuid=assetUuid(rel,namespace);
  const displayName=path.posix.basename(rel,ext);
  const sub=(id,importer,name,ver,userData)=>({
    importer,uuid:uuid+'@'+id,displayName,id,name,userData,ver,imported:true,files:['.json'],subMetas:{},
  });
  const texture=sub('6c48a','texture','texture','1.0.22',{
    wrapModeS:'clamp-to-edge',wrapModeT:'clamp-to-edge',imageUuidOrDatabaseUri:uuid,
    isUuid:true,visible:false,minfilter:'linear',magfilter:'linear',mipfilter:'none',anisotropy:0,
  });
  // Keep transparent margins and the original pivot of extracted sprites.
  const x=width/2,y=height/2;
  const frame=sub('f9941','sprite-frame','spriteFrame','1.0.12',{
    trimType:'none',trimThreshold:1,rotated:false,offsetX:0,offsetY:0,trimX:0,trimY:0,
    width,height,rawWidth:width,rawHeight:height,borderTop:0,borderBottom:0,borderLeft:0,borderRight:0,
    packable:true,pixelsToUnit:100,pivotX:0.5,pivotY:0.5,meshType:0,
    vertices:{
      rawPosition:[-x,-y,0,x,-y,0,-x,y,0,x,y,0],indexes:[0,1,2,2,1,3],
      uv:[0,height,width,height,0,0,width,0],nuv:[0,0,1,0,0,1,1,1],
      minPos:[-x,-y,0],maxPos:[x,y,0],
    },
    isUuid:true,imageUuidOrDatabaseUri:texture.uuid,atlasUuid:'',
  });
  return {ver:'1.0.27',importer:'image',imported:true,uuid,files:['.json',ext],
    subMetas:{'6c48a':texture,f9941:frame},
    userData:{type:'sprite-frame',fixAlphaTransparencyArtifacts:false,
      hasAlpha:type!=='image/jpeg'&&hasAlpha!==false,redirect:texture.uuid}};
}

// The caller receives immutable approval descriptors. Keep the actual bytes
// and their project binding out of serialized plans, events and model input.
const pending=new WeakMap();
const isTexture=item=>pending.has(item);
const filename=/^assets\/resources\/textures\/([A-Za-z0-9][A-Za-z0-9_-]{0,39})\/([A-Za-z0-9][A-Za-z0-9_-]{0,63})(\.(?:png|jpg|jpeg|webp))$/;
const audioFile=/^assets\/resources\/audio\/(ref-[a-f0-9]{12})\/(s[0-9]{2}-[A-Za-z0-9_-]{1,45})\.mp3$/;
const sidecarFile=/^assets\/resources(?:\.meta|\/(?:textures|audio)(?:\/.*)?\.meta)$/;
const sidecarBytes=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
function reference(projectId,id){
  const record=store.readMetadata(projectId,id,'reference');
  assert(record.kind==='html'&&/^[0-9a-f]{64}$/.test(record.source),'只能从本工程已核验的 HTML 或可玩包导入纹理。',403);
  // Older references predate the texture index. Their static extractor is
  // trusted by the caller. A stored catalog, when present, is authoritative.
  const catalog=new Map();
  if(Object.hasOwn(record,'textures')){
    assert(Array.isArray(record.textures)&&record.textures.length<=limits.count,'参考纹理索引不可用。',409);
    for(const [index,item] of record.textures.entries()){
      const file=item?.assetIndex==null?'texture-'+index+'.bin':'asset-'+item.assetIndex+'.bin';
      assert(item?.index===index&&item.sha256===record.files?.[file]&&!catalog.has(item.path),
        '参考纹理索引与素材记录不一致。',409);
      catalog.set(item.path,item);
    }
  }
  const sounds=new Map();
  for(const [i,item] of (record.sounds||[]).entries()){
    assert(i<64&&item.index===i&&item.mime==='audio/mpeg'&&item.sha256===record.files?.['sound-'+i+'.bin']&&
      item.key?.startsWith('audio/ref-'+record.source.slice(0,12)+'/s'+String(i).padStart(2,'0')+'-')&&
      item.path==='assets/resources/'+item.key+'.mp3'&&audioFile.test(item.path)&&!sounds.has(item.path),
      '音频列表与本次上传记录不符。',409);
    sounds.set(item.path,item);
  }
  return {source:sha(JSON.stringify(record)),catalog:record.textures?catalog:null,sounds};
}
function verifyBinding(row,budget){
  const parts=typeof row?.path==='string'&&filename.exec(row.path);
  assert(parts,'纹理只允许写入 assets/resources/textures 下的指定资源目录。',403);
  io.relative(row.path,'file');
  const [,folder,stem,extension]=parts;
  const mime=imageTypes[extension],key='textures/'+folder+'/'+stem+'/spriteFrame';
  assert(row.key===undefined||row.key===key,'纹理路径与 SpriteFrame 加载路径不匹配。',409);
  assert(row.mime===undefined||(row.mime==='image/jpg'?'image/jpeg':row.mime)===mime,'纹理扩展名和类型不匹配。',415);
  assert(Buffer.isBuffer(row.bytes)&&row.bytes.length>0,'纹理需要已核验的图片字节。',415);
  budget.bytes+=row.bytes.length;
  assert(row.bytes.length<=limits.fileBytes&&budget.bytes<=limits.totalBytes,'单张纹理上限 8 MiB，每批合计上限 96 MiB。',413);
  const bytes=Buffer.from(row.bytes);
  assert(typeof row.sha256==='string'&&sha(bytes)===row.sha256,'参考纹理内容校验未通过，请重新解析素材。',409);
  let size;
  try{size=inspectTexture(bytes,mime)}
  catch{throw new AppError('参考纹理格式、尺寸或图片内容无效。',415)}
  assert(row.width===size.width&&row.height===size.height,'参考纹理宽高与实际像素不一致。',409);
  budget.pixels+=size.width*size.height;
  assert(budget.pixels<=limits.pixels,'本批纹理总像素过多，请分批导入。',413);
  return {rel:row.path,folder:root+'/'+folder,bytes,key,...size};
}
function compatibleImage(value,width,height){
  const parts=Object.values(value.subMetas||{});
  const texture=parts.find(x=>x.importer==='texture');
  const frame=parts.find(x=>x.importer==='sprite-frame'&&x.name==='spriteFrame');
  return value.importer==='image'&&texture&&frame&&
    texture.userData?.imageUuidOrDatabaseUri===value.uuid&&frame.userData?.imageUuidOrDatabaseUri===texture.uuid&&
    frame.userData.rawWidth===width&&frame.userData.rawHeight===height;
}

function planTextureBatch(projectId,{id,textures,sounds=[]}={}){
  assert(Array.isArray(textures)&&textures.length<=limits.count,'每批最多导入 1024 张参考纹理。',413);
  assert(Array.isArray(sounds)&&sounds.length<=64,'每批最多导入 64 段原音频。',413);
  const record=reference(projectId,id);
  if(!textures.length&&!sounds.length)return [];
  const metaIndex=metadata.inspect(),saved=new Map(),stems=new Map();
  const inventory=io.scan(projectId,(item,bytes)=>{
    metaIndex.visit(item,bytes);
    if(item.path.startsWith('assets/resources')&&item.path.endsWith('.meta'))
      saved.set(item.path,JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,'')));
    if((item.path.startsWith(root+'/')&&/\.(?:png|jpe?g|webp|bmp|tga|gif|avif|svg)$/i.test(item.path))||
      (item.path.startsWith('assets/resources/audio/')&&/\.(?:mp3|wav|m4a|ogg|opus|aac|flac)$/i.test(item.path))){
      const stem=item.path.slice(0,-path.posix.extname(item.path).length).toLowerCase();
      const owners=stems.get(stem)||new Set();
      owners.add(item.path);stems.set(stem,owners);
    }
  });
  const known=new Map(inventory.files.map(e=>[e.path.toLowerCase(),e]));
  const group={projectId,referenceId:id,source:record.source,sourceHash:inventory.sourceHash,
    members:new Set(),expected:new Map(),keys:new Set(),bytes:0,pixels:0};
  const checks=[],result=[],folders=new Set(),budget={bytes:0,pixels:0};
  function existing(rel,type){
    const item=known.get(rel.toLowerCase());
    assert(!item||item.path===rel&&item.type===type,'文件名、目录类型或大小写冲突：'+rel,409);
    return item;
  }
  function add(rel,bytes,old,info){
    const hash=sha(bytes),meta=rel.endsWith('.meta');
    assert(!old||old.etag===hash,'已存在不同内容的同名文件，已停止导入：'+rel,409);
    group.expected.set(rel,hash);
    checks.push({rel,item:{ext:meta?'meta':path.posix.extname(rel).slice(1),name:rel},data:bytes,reuse:!!old});
    if(old)return;
    const item=Object.freeze({path:rel,name:path.posix.basename(rel),size:bytes.length,hash,referenceId:id,
      kind:meta?'meta':'image',mime:meta?'application/json':info.mime,...info});
    pending.set(item,{group,bytes});
    group.members.add(item);
    result.push(item);
  }
  function sidecar(rel,produce,compatible){
    const name=rel+'.meta',old=existing(name,'file');
    if(old){
      assert(compatible(saved.get(name)),'已存在不兼容的 Cocos 元数据，已保留原文件：'+name,409);
      group.expected.set(name,old.etag);
      return;
    }
    const meta=produce();
    add(name,sidecarBytes(meta),null,{uuid:meta.uuid,importer:meta.importer});
  }
  function folder(rel){
    const lower=rel.toLowerCase();
    if(folders.has(lower)){
      assert(group.expected.has(rel+'.meta'),'纹理目录存在大小写冲突。',409);
      return;
    }
    folders.add(lower);
    existing(rel,'directory');
    sidecar(rel,()=>folderMeta(rel,{namespace:projectId}),meta=>meta?.importer==='directory');
  }
  folder('assets/resources');if(textures.length)folder(root);
  for(const input of textures){
    const {rel,folder:directory,bytes,key,width,height,mime}=verifyBinding(input,budget);
    if(record.catalog){
      const expected=record.catalog.get(rel);
      assert(expected&&expected.key===key&&expected.sha256===input.sha256&&expected.mime===mime&&
        expected.width===width&&expected.height===height&&expected.size===bytes.length&&
        (input.index===undefined||input.index===expected.index),'纹理与本工程参考清单不匹配，请重新选择素材。',409);
    }
    const stem=rel.slice(0,-path.posix.extname(rel).length).toLowerCase();
    assert(!group.keys.has(stem),'同一批纹理使用了重复的 SpriteFrame 路径：'+rel,409);
    const owners=stems.get(stem);
    assert(!owners||owners.size===1&&owners.has(rel),'此加载路径已有同名纹理：'+rel,409);
    group.keys.add(stem);
    folder(directory);
    const old=existing(rel,'file');
    add(rel,bytes,old,{mime,key,resource:key,width,height});
    sidecar(rel,()=>spriteMeta(rel,{width,height,namespace:projectId}),
      value=>!!old&&compatibleImage(value,width,height));
  }
  // Check the UUID namespace against the entire project's existing sidecars,
  // including any generated metadata for previously imported image bytes.
  group.soundCount=sounds.length;
  group.soundBytes=0;
  if(sounds.length)folder('assets/resources/audio');
  for(const row of sounds){
    const item=record.sounds.get(row?.path);
    assert(item&&row.index===item.index&&row.key===item.key&&row.sha256===item.sha256&&
      row.mime===item.mime&&Buffer.isBuffer(row.bytes)&&row.bytes.length===item.size&&
      row.bytes.length<=4*1024*1024&&sha(row.bytes)===item.sha256&&
      require('./reference-sound.cjs').validateMp3(row.bytes),'音频不属于此参考或未通过格式校验。',409);
    group.soundBytes+=item.size;
    assert(group.soundBytes<=16*1024*1024,'原音频合计不能超过 16 MiB。',413);
    const rel=item.path,stem=rel.slice(0,-4).toLowerCase(),owners=stems.get(stem);
    assert(!group.keys.has(stem)&&(!owners||owners.size===1&&owners.has(rel)),'音频加载路径冲突。',409);
    group.keys.add(stem);
    folder(path.posix.dirname(rel));
    const old=existing(rel,'file');
    add(rel,Buffer.from(row.bytes),old,{kind:'audio',mime:item.mime,key:item.key,resource:item.key,duration:item.duration});
    sidecar(rel,()=>({ver:'1.0.0',importer:'audio-clip',imported:true,uuid:assetUuid(rel,projectId),
      files:['.json','.mp3'],subMetas:{},userData:{downloadMode:0}}),m=>!!old&&m.importer==='audio-clip');
  }
  metaIndex.validate(checks);
  group.bytes=budget.bytes;group.pixels=budget.pixels;
  return result;
}

function validatePending(projectId,media,sourceHash){
  const groups=new Map(),paths=new Set(),keys=new Set();
  for(const item of media){
    const entry=pending.get(item);
    if(!entry)continue;
    const group=entry.group;
    assert(group.projectId===projectId,'参考纹理不能跨工程导入。',403);
    assert(group.sourceHash===sourceHash,'工程在准备纹理后已变化，请重新解析并核对差异。',409);
    const name=item.path.toLowerCase();
    assert(!paths.has(name),'纹理批次包含重复文件。',409);
    paths.add(name);
    groups.set(group,(groups.get(group)||0)+1);
  }
  let bytes=0,pixels=0,sounds=0,soundBytes=0;
  for(const [group,count] of groups){
    assert(count===group.members.size,'批准的纹理与元数据必须完整提交。',409);
    assert(reference(projectId,group.referenceId).source===group.source,'参考附件已变化，请重新核对。',409);
    for(const key of group.keys){
      assert(!keys.has(key),'不同参考批次的纹理加载路径重复。',409);
      keys.add(key);
    }
    bytes+=group.bytes;pixels+=group.pixels;
    sounds+=group.soundCount;soundBytes+=group.soundBytes;
  }
  assert(keys.size-sounds<=limits.count&&bytes<=limits.totalBytes&&pixels<=limits.pixels,'合并后的纹理批次超过本轮导入上限。',413);
  assert(sounds<=64&&soundBytes<=16*1024*1024,'合并后的音频批次超过本轮导入上限。',413);
  return groups;
}

function sameFile(a,b){
  return a&&b&&a.dev===b.dev&&a.ino===b.ino&&a.birthtimeMs===b.birthtimeMs;
}
function createOnly(projectId,rel,bytes){
  // A final rename after an existence check could overwrite a file created
  // concurrently. Let the OS arbitrate at the moment the name is acquired.
  const loc=io.location(projectId,rel,{kind:'file'});
  assert(!loc.stat,'纹理位置已被占用，请重新核对。',409);
  const fd=fs.openSync(loc.file,'wx',0o600);
  let original;
  try{
    original=fs.fstatSync(fd);
    fs.writeFileSync(fd,bytes);
    return original;
  }catch(e){
    // Discard only a partial write to the exact file we created. The folder
    // or file may have moved, or a concurrent writer may have edited it.
    try{
      const {file,stat}=io.location(projectId,rel,{kind:'file'});
      if(sameFile(original,stat)&&stat.size<=bytes.length&&fs.readFileSync(file).equals(bytes.subarray(0,stat.size)))
        fs.unlinkSync(file);
    }catch{/* Preserve any unverified file. */}
    throw e;
  }finally{fs.closeSync(fd)}
}

function beginWrites(projectId,media,sourceHash,changes){
  const groups=validatePending(projectId,media,sourceHash);
  const authorized=new Set(media.filter(isTexture).map(m=>m.path));
  for(const row of changes||[]){
    if(filename.test(row.path)||audioFile.test(row.path)||sidecarFile.test(row.path))
      assert(authorized.has(row.path),'批准的参考纹理或元数据缺失，未写入。',409);
  }
  if(!groups.size)return null;
  const approved=new Map(changes.map(row=>[row.path,row.afterHash]));
  for(const group of groups.keys())for(const item of group.members)
    assert(approved.get(item.path)===item.hash,'批准清单与参考纹理不一致，未写入。',409);
  const created=new Map(),written=new Map(),checked=new Set();
  function parents(rel){
    const dir=path.posix.dirname(rel);
    if(dir==='.'||checked.has(dir))return;
    parents(dir);
    const loc=io.location(projectId,dir,{kind:'directory'});
    if(!loc.stat){
      fs.mkdirSync(loc.file);
      created.set(dir,io.stat(loc.file));
    }
    checked.add(dir);
  }
  return {
    commit(item){
      const entry=pending.get(item);
      assert(entry&&groups.has(entry.group),'参考纹理未获本轮授权。',403);
      parents(item.path);
      written.set(item.path,createOnly(projectId,item.path,entry.bytes));
      return {...item,reused:false};
    },
    stillOurs(rel){
      return !written.has(rel)||sameFile(written.get(rel),io.location(projectId,rel,{kind:'file'}).stat);
    },
    verify(expectedHash){
      const current=io.scan(projectId);
      assert(current.sourceHash===expectedHash,'检查差异期间工程文件发生变化。',409);
      const files=new Map(current.files.filter(e=>e.type==='file').map(e=>[e.path,e.etag]));
      for(const group of groups.keys())for(const [name,hash] of group.expected)
        assert(files.get(name)===hash,'导入期间纹理或元数据有变化，已保留外部修改。',409);
    },
    cleanup(){
      // Remove only empty folders created here, after the guarded file undo.
      for(const [dir,before] of [...created].reverse()){
        try{
          const {file,stat:now}=io.location(projectId,dir,{kind:'directory'});
          if(sameFile(before,now)&&!fs.readdirSync(file).length)fs.rmdirSync(file);
        }catch{/* Preserve a moved, locked or concurrently populated folder. */}
      }
    },
  };
}

function sidecarLabel(item){
  return (item.importer==='directory'?'Cocos 目录':item.importer==='audio-clip'?'Cocos AudioClip':'Cocos 图片、纹理与 SpriteFrame')+' · '+item.uuid;
}
function compactChanges(projectId,changes,paths,media=[]){
  const generated=new Set(paths);
  const planned=new Map(media.filter(isTexture).map(item=>[item.path,item]));
  let abbreviated=false;
  for(const row of changes){
    if(row.status!=='added'||row.binary||!generated.has(row.path)||
      !sidecarFile.test(row.path))continue;
    const item=planned.get(row.path);
    if(item&&row.afterHash!==item.hash)continue;
    row.diff=item?sidecarLabel(item):'Cocos 元数据 · '+row.afterHash.slice(0,12);
    row.truncated=true;
    abbreviated=true;
  }
  if(!abbreviated)return changes;
  // Generated JSON sorts before scripts and can consume the history patch
  // budget entirely. Rebuild clipped script diffs from verified checkpoints,
  // including cumulative repairs and crash recovery, never from model input.
  const history=require('./workfiles-history.cjs');
  let left=850000-changes.reduce((sum,row)=>sum+row.diff.length,0);
  for(const row of changes){
    if(left<=0)break;
    if(!row.truncated||row.binary||!generated.has(row.path)||!io.canWriteProjectPath(row.path))continue;
    try{
      let before=null,after=null;
      if(row.beforeHash){
        if(!history.digest(row.beforeHash))continue;
        const file=path.join(io.storeDir(projectId,'objects'),row.beforeHash);
        const info=io.stat(file);
        if(!info?.isFile()||info.size>io.TEXT_LIMIT)continue;
        before=fs.readFileSync(file);
        if(sha(before)!==row.beforeHash)continue;
      }
      if(row.afterHash){
        after=io.getBytes(projectId,row.path).data;
        if(sha(after)!==row.afterHash)continue;
      }
      const next=history.textDiff(row.path,before,after,false,Math.min(left,180000));
      if(next.truncated&&next.diff.length<=row.diff.length)continue;
      left-=next.diff.length-row.diff.length;
      Object.assign(row,next);
    }catch{/* Keep the original history warning if either side is unavailable. */}
  }
  return changes;
}

module.exports={spriteMeta,folderMeta,limits,planTextureBatch,isTexture,validatePending,beginWrites,
  sidecarLabel,compactChanges};
