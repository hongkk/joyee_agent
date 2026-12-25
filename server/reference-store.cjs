
'use strict';
// Store input bytes, parsed sections and recordings outside the Cocos tree and
// outside Git. All three live under the project part of the local backup.
const fs=require('node:fs');
const path=require('node:path');
const {home,assert,AppError,sha,shortId}=require('./project.cjs');
const {folder,stat,projectRoot}=require('./workfiles-io.cjs');
const ID=/^[a-f0-9]{12}$/, SHA=/^[a-f0-9]{64}$/, PNG=/^(?:frame|actual|diff|sheet|catalog|survey)-\d{1,2}\.png$/;
const MAX=100000000,CHUNK=8388608;
const TYPES={html:'text/html',htm:'text/html',zip:'application/zip',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',
  gif:'image/gif',mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm'};
function descriptor(name,size){
  assert(typeof name==='string'&&name.length<=160&&name===name.trim()&&name.isWellFormed()&&
    !/[\\/\x00-\x1f<>:"|?*\u202a-\u202e\u2066-\u2069]/u.test(name)&&!name.startsWith('.'),'参考素材的文件名无效。');
  const ext=path.extname(name).slice(1).toLowerCase(),mime=TYPES[ext];
  assert(Object.hasOwn(TYPES,ext),'请选择 HTML、可玩 ZIP、PNG、JPEG、GIF、WebP、MP4、WebM 或 MOV。',415);
  assert(Number.isSafeInteger(size)&&size>0&&size<=MAX,'单个参考素材必须在 1 至 100,000,000 字节之间。',413);
  return {name,size,mime,kind:ext==='zip'||mime==='text/html'?'html':mime.split('/')[0]};
}
function checkId(id){
  assert(typeof id==='string'&&ID.test(id),'找不到此工程的参考记录。',404);
  return id;
}
function root(project,...parts){
  projectRoot(checkId(project));
  let dir=home;
  for(const part of ['.agent','projects',project,'references',...parts]){
    assert(part==='.agent'||/^[a-z0-9-]+$/.test(part),'存储路径无效。');
    dir=folder(path.join(dir,part),true);
  }
  return dir;
}
function base(project,id){
  return folder(path.join(root(project,'items'),checkId(id)));
}
function read(file,max,hash){
  const s=stat(file);
  assert(s?.isFile(),'参考素材文件不存在，请重新添加。',404);
  assert(s.size<=max,'参考素材大小异常。',413);
  const bytes=fs.readFileSync(file);
  if(hash)assert(SHA.test(hash)&&sha(bytes)===hash,'参考素材校验未通过，请重新上传。',409);
  return bytes;
}
function readMetadata(project,id,type){
  let value;
  const bytes=read(path.join(base(project,id),'record.json'),2*1024*1024);
  try{value=JSON.parse(bytes.toString('utf8'))}catch{}
  assert(value?.schema===1&&value.id===id&&value.projectId===project&&(!type||value.type===type),
    '这条参考记录不可用。',404);
  return value;
}
function publicRecord(record,compact=false){
  const {files,source,sectionsKey,projectId,schema,type,...out}=record;
  if(type==='reference'&&compact){
    out.sections=out.sections.slice(0,20);
    out.assets=out.assets.slice(0,20);
    if(out.textures)out.textures=out.textures.slice(0,12);
    if(out.sounds)out.sounds=out.sounds.slice(0,12);
    if(out.replica){
      const {clips,modules,...info}=out.replica;
      out.replica={...info,modules:(modules||[]).slice(0,16)};
    }
    out.summary=out.summary.slice(0,1800);
  }
  return out;
}
function list(project, forReference){
  if(forReference!==undefined)readMetadata(project,checkId(forReference),'reference');
  const dir=root(project,'items'),items=[];
  for(const name of fs.readdirSync(dir)){
    if(!ID.test(name))continue;
    try{
      const record=readMetadata(project,name);
      if(forReference!==undefined){
        if(record.referenceId!==forReference||record.type!=='comparison')continue;
        const {id,jobId,createdAt,score,usable,subject,surveyId,referenceId,width,height}=record;
        items.push({id,jobId,createdAt,score,usable,subject,surveyId,referenceId,width,height,frameCount:record.pairs?.length||0});
      }else if(record.type==='reference')items.push(publicRecord(record,true));
    }catch(e){if(!(e instanceof AppError))throw e}
  }
  return items.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
function source(project,record){
  assert(SHA.test(record.source),'原附件索引无效。',409);
  return read(path.join(root(project,'sources'),record.source),MAX,record.source);
}
function sections(project,record){
  const data=read(path.join(base(project,record.id),'sections.json'),16*1024*1024,record.sectionsKey);
  return JSON.parse(data.toString('utf8'));
}
function dataFile(project,record,name,max){
  assert(record.projectId===project,'记录与当前项目不匹配。',403);
  const digest=record.files?.[name];
  if(!digest)return null;
  assert(SHA.test(digest),'索引摘要无效。',409);
  const data=read(path.join(base(project,record.id),name),max,digest);
  try{return JSON.parse(data.toString('utf8'))}catch{throw new AppError('本机索引不可用，请重新解析。',409)}
}
function layout(project,record){return dataFile(project,record,'layout.json',2*1024*1024)}
function observation(project,record){return dataFile(project,record,'observation.json',320*1024)}
function saveObservation(r,put,capture){
  if(capture.timing)r.timing=capture.timing;
  if(!capture.telemetry)return;
  const t=capture.telemetry,bytes=Buffer.from(JSON.stringify(t));
  if(bytes.length>320*1024)return;
  put('observation.json',bytes);
  r.observation={observed:t.observed,partial:t.partial,reason:t.reason,summary:t.summary};
}
function entry(project,record){
  if(record.mime!=='application/zip')return source(project,record);
  const key=record.files?.['entry.html'];
  assert(SHA.test(key),'未找到入口 HTML。',404);
  return read(path.join(base(project,record.id),'entry.html'),32*1024*1024,key);
}
function binary(project,record,file){
  assert(typeof file==='string'&&(PNG.test(file)||/^(?:asset|texture|sound)-\d{1,4}\.bin$/.test(file))&&
    SHA.test(record.files?.[file]),'找不到对应参考素材。',404);
  return read(path.join(base(project,record.id),file),32*1024*1024,record.files[file]);
}
function texture(project,record,index){
  assert(record.type==='reference'&&record.projectId===project&&Number.isInteger(index)&&index>=0&&index<record.textures?.length,
    '找不到这张参考纹理。',404);
  const t=record.textures[index];
  const file=t.assetIndex==null?'texture-'+index+'.bin':'asset-'+t.assetIndex+'.bin';
  assert(t.index===index&&['image/png','image/jpeg','image/webp'].includes(t.mime)&&t.sha256===record.files?.[file],
    '纹理索引与上传的素材不一致，请重新解析。',409);
  const bytes=binary(project,record,file);
  return {...t,bytes};
}
function sound(project,record,index){
  assert(record.type==='reference'&&record.projectId===project&&Number.isInteger(index)&&index>=0&&index<record.sounds?.length,
    '找不到这段原音频。',404);
  const item=record.sounds[index],file='sound-'+index+'.bin';
  assert(item.index===index&&item.mime==='audio/mpeg'&&item.sha256===record.files?.[file],
    '音频索引与上传的素材不一致，请重新解析。',409);
  return {...item,bytes:binary(project,record,file)};
}
function image(project,id,file){
  assert(typeof file==='string'&&PNG.test(file),'找不到参考画面。',404);
  return binary(project,readMetadata(project,id),file);
}
function url(project,id,file){
  return '/api/projects/'+project+'/references/file?id='+id+'&file='+file;
}
const clip=(value,n=4096)=>String(value||'').slice(0,n).toWellFormed();
function transaction(project,type,write){
  const id=shortId(),parent=root(project,'items'),dir=path.join(parent,'pending-'+id);
  fs.mkdirSync(dir);
  const record={schema:1,projectId:project,type,id,createdAt:new Date().toISOString(),files:{}};
  const created=[];
  try{
    function put(name,bytes){
      assert(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=32*1024*1024,'参考图片异常或过大。',413);
      if(PNG.test(name))assert(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a','参考帧并非 PNG。',415);
      const file=path.join(dir,name);
      fs.writeFileSync(file,bytes,{flag:'wx'});
      created.push(file);record.files[name]=sha(bytes);
      return url(project,id,name);
    }
    write(record,put);
    const contents=Buffer.from(JSON.stringify(record));
    assert(contents.length<=2*1024*1024,'分析元数据超出保存上限。',413);
    const file=path.join(dir,'record.json');
    fs.writeFileSync(file,contents,{flag:'wx'});created.push(file);
    fs.renameSync(dir,path.join(parent,id));
    return record;
  }catch(e){
    for(const file of created)try{fs.unlinkSync(file)}catch{}
    try{fs.rmdirSync(dir)}catch{}
    throw e;
  }
}
function saveReference(project,info,bytes,analysis){
  const key=sha(bytes),raw=path.join(root(project,'sources'),key);
  if(stat(raw))read(raw,MAX,key);
  else fs.writeFileSync(raw,bytes,{flag:'wx'});
  return transaction(project,'reference',(r,put)=>{
    const {frames=[],assets=[],sections=[],actions=[],warnings=[],width,height,durationMs=0}=analysis;
    const notes=Buffer.from(JSON.stringify(sections.map(s=>({name:clip(s.name,180),text:String(s.text||'')}))));
    assert(notes.length<=16*1024*1024,'参考文本超出上限。',413);
    put('sections.json',notes);
    if(analysis.layout?.version===1){
      const data=Buffer.from(JSON.stringify(analysis.layout));
      if(data.length<=2*1024*1024)put('layout.json',data);
    }
    saveObservation(r,put,analysis);
    if(analysis.entryHtml){
      put('entry.html',analysis.entryHtml);
      r.entry=clip(analysis.entry,1024);
      r.fileCount=analysis.fileCount;
    }
    Object.assign(r,descriptor(info.name,bytes.length),{source:key,summary:clip(analysis.summary,6000),
      warnings:warnings.slice(0,20).map(w=>clip(w,450)),width,height,durationMs,actions,
      events:(analysis.events||[]).slice(0,80).map(e=>({atMs:e.atMs,name:clip(e.name,100)})),
      sectionsKey:sha(notes),assetCount:assets.length,sectionCount:sections.length,
      sections:sections.map(s=>({name:clip(s.name,180),size:String(s.text||'').length})),
      assets:assets.map((a,i)=>{
        put('asset-'+i+'.bin',a.bytes);
        return {name:clip(a.name,150),mime:a.mime,size:a.bytes.length};
      }),
      frames:frames.map((f,i)=>({atMs:f.atMs,actualAtMs:f.actualAtMs,width:f.width||width,height:f.height||height,
        url:put('frame-'+i+'.png',f.bytes)})),
    });
    if(analysis.replicaVersion)r.replicaVersion=analysis.replicaVersion;
    if(analysis.replica){
      const existing=new Map(assets.map((a,i)=>[r.files['asset-'+i+'.bin'],i]));
      r.textures=analysis.textures.map((t,index)=>{
        assert(index<1024&&Buffer.isBuffer(t.bytes)&&t.sha256===sha(t.bytes),'参考纹理摘要或数量无效。',422);
        const assetIndex=existing.get(t.sha256);
        if(assetIndex==null)put('texture-'+index+'.bin',t.bytes);
        const {mime,width,height,sha256,originalSize,offset,pivot,kind}=t;
        const frame=t.frame&&{rect:t.frame.rect,rotated:!!t.frame.rotated,capInsets:t.frame.capInsets};
        return {index,assetIndex,name:clip(t.name,130),source:clip(t.source,230),path:t.path,key:t.key,
          stem:t.stem,kind,originalSize,offset,pivot,frame,aliases:(t.aliases||[]).slice(0,6).map(v=>clip(v,140)),
          mime,width,height,sha256,size:t.bytes.length,
          url:'/api/projects/'+project+'/references/texture?id='+r.id+'&index='+index};
      });
      const modules=require('./replica-modules.cjs').indexSections(sections);
      let audioSize=0;
      r.sounds=(analysis.sounds||[]).map(({name,sourcePath,duration,mime,bytes},index)=>{
        assert(index<64&&Buffer.isBuffer(bytes)&&mime==='audio/mpeg'&&bytes.length<=4*1024*1024&&
          (audioSize+=bytes.length)<=16*1024*1024&&Number.isFinite(duration)&&duration>0&&
          require('./reference-sound.cjs').validateMp3(bytes),'原音频未通过格式或大小校验。',422);
        const stem='s'+String(index).padStart(2,'0')+'-'+(String(name).replace(/[^a-zA-Z0-9_-]/g,'-').slice(0,45)||'sound');
        const key='audio/ref-'+r.source.slice(0,12)+'/'+stem;
        put('sound-'+index+'.bin',bytes);
        return {index,name:clip(name,130),source:clip(sourcePath,230),mime,size:bytes.length,duration,
          path:'assets/resources/'+key+'.mp3',key,sha256:sha(bytes)};
      });
      r.replica={...analysis.replica,modules,textureCount:r.textures.length,soundCount:r.sounds.length,moduleCount:modules.length};
      if(analysis.catalogs?.length)r.replica.catalogs=analysis.catalogs.map((c,i)=>({
        first:c.first,last:c.last,url:put('catalog-'+i+'.png',c.bytes)}));
      if(analysis.survey?.length)r.replica.survey=analysis.survey.map(({width,height,bytes,atMs,orientation},i)=>({
        width,height,atMs,orientation,url:put('survey-'+i+'.png',bytes)}));
      if(analysis.sampling)r.replica.sampling=analysis.sampling;
      if(analysis.sampling==='automatic'&&r.replica.textureCount&&(r.replica.moduleCount||r.replica.sceneCount))r.readyMs=5200;
    }
  });
}
function saveComparison(project,ref,job,actual,result,sourceTimes,playTimes,extraWarnings=[]){
  return transaction(project,'comparison',(r,put)=>{
    saveObservation(r,put,actual);
    const {score,usable,summary,motion,pairs=[],contactSheet}=result;
    const warnings=[...extraWarnings,...(actual.warnings||[]),...(result.warnings||[])];
    const frames=actual.frames.map((f,i)=>({atMs:sourceTimes[i],playedAtMs:playTimes[i],actualAtMs:f.actualAtMs,
      url:put('actual-'+i+'.png',f.bytes)}));
    Object.assign(r,{jobId:job?.id,subject:job?'build':'original',width:ref.width,height:ref.height,
      referenceId:ref.referenceId||ref.id,score,usable,summary:clip(summary),
      surveyId:ref.type==='survey'?ref.id:undefined,textureUsage:actual.textureUsage,
      reviewReasons:result.reviewReasons||[],motion:motion?
      {score:motion.score,summary:clip(motion.summary,1000)}:undefined,
      warnings:warnings.slice(0,20).map(w=>clip(w,500)),frames,actions:actual.actions||[],
      events:(actual.events||[]).slice(0,80).map(e=>({atMs:e.atMs,name:clip(e.name,100)})),
      contactSheetUrl:contactSheet?put('sheet-0.png',contactSheet):undefined,
      contactSheetTimes:result.contactSheetTimes||[],
      pairs:pairs.map((p,i)=>({atMs:p.atMs,score:p.score,summary:clip(p.summary,650),local:!!p.local,focus:p.focus,
        referenceUrl:ref.frames.find(f=>f.atMs===p.atMs)?.url,actualUrl:frames.find(f=>f.atMs===p.atMs)?.url,
        heatmapUrl:p.heatmap?put('diff-'+i+'.png',p.heatmap):undefined})),
    });
  });
}
// A gesture experiment must not mutate the source reference or an earlier
// conversation that used it. The build replays only the selected experiment.
function saveSurvey(project,ref,capture,readyMs,routeHash){
  assert(ref.type==='reference'&&ref.kind==='html'&&ref.projectId===project,'当前参考材料不能执行这次试玩。');
  if(routeHash!==undefined)assert(SHA.test(routeHash),'验收路线摘要无效。');
  return transaction(project,routeHash?'route-baseline':'survey',(r,put)=>{
    saveObservation(r,put,capture);
    if(routeHash)Object.assign(r,{routeHash,source:ref.source});
    const {width,height,actions}=capture;
    Object.assign(r,{name:ref.name,kind:'html',referenceId:ref.id,width,height,actions,readyMs,
      durationMs:capture.frames.at(-1)?.atMs||0,warnings:capture.warnings.slice(0,8).map(s=>clip(s,260)),
      events:(capture.events||[]).slice(0,80).map(e=>({atMs:e.atMs,name:clip(e.name,100)})),
      frames:capture.frames.map((f,i)=>({atMs:f.atMs,actualAtMs:f.actualAtMs,width,height,url:put('frame-'+i+'.png',f.bytes)}))});
  });
}
module.exports={CHUNK,MAX,descriptor,root,read,checkId,readMetadata,publicRecord,list,source,sections,layout,observation,entry,image,binary,texture,sound,saveReference,saveComparison,saveSurvey};
