'use strict';
// Browser-produced files and optional operator-configured generators share one
// receipt format. The request never supplies an outbound URL or credentials.
const {AppError,assert,shortId} = require('./project.cjs');
const store = require('./media-store.cjs');
const active=new Map();
const kinds=['image','audio','sprite','animation','video','model'];
const maxResult=16*store.MB;
function endpoint(){
  const raw=process.env.PLAYCRAFT_MEDIA_ENDPOINT;
  if(!raw)return null;
  try{
    const url=new URL(raw);
    if(url.username||url.password||url.hash||url.search)return null;
    if(url.protocol==='https:'||(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))return url;
  }catch{}
  return null;
}
function options(){
  return {origin:endpoint()?.origin||null,invalid:!!process.env.PLAYCRAFT_MEDIA_ENDPOINT&&!endpoint(),kinds};
}
function params(input){
  const kind=input.kind,prompt=String(input.prompt||'').trim();
  assert(kinds.includes(kind),'不支持的生成类型');
  assert(prompt.length<=4000,'提示词过长，最多 4000 字');
  const settings={};
  for(const [k,v] of Object.entries(input.settings||{})){
    if(!/^[a-z][a-zA-Z0-9]{0,30}$/.test(k)||!['string','boolean','number'].includes(typeof v))continue;
    if(typeof v==='number'&&!Number.isFinite(v))continue;
    settings[k]=typeof v==='string'?v.slice(0,150):v;
    if(Object.keys(settings).length>=48)break;
  }
  return {kind,prompt,settings};
}
function list(projectId){
  const db=store.load();
  return {tasks:db.tasks.filter(t=>t.projectId===projectId).map(({drawing,...t})=>{
    if(drawing)t.hasDesign=true;
    if(t.status==='running'&&!active.has(t.id))return {...t,status:'interrupted',error:'本地服务已重启，请重新生成'};
    return t;
  }),...options()};
}
function record(db,task) {
  const entries=db.tasks.filter(t=>t.id!==task.id);
  db.tasks=[task,...entries].filter((t,i)=>i<400||t.status==='running');
  store.save(db);
}
function outputs(items){return items.map(({id,name,size,mime})=>({id,name,size,mime}))}
function validate(kind,meta,data){
  const prefix=data.toString('latin1',0,12);
  const ext=meta.ext;
  const valid={
    png:prefix.startsWith('\x89PNG\r\n\x1a\n'), jpg:prefix.startsWith('\xff\xd8\xff'), jpeg:prefix.startsWith('\xff\xd8\xff'),
    gif:/^GIF8[79]a/.test(prefix),webp:prefix.startsWith('RIFF')&&prefix.endsWith('WEBP'),
    wav:prefix.startsWith('RIFF')&&prefix.endsWith('WAVE'), mp3:prefix.startsWith('ID3')||data[0]===255&&(data[1]&224)===224,
    ogg:prefix.startsWith('OggS'),flac:prefix.startsWith('fLaC'),mp4:prefix.slice(4,8)==='ftyp',
    webm:prefix.startsWith('\x1a\x45\xdf\xa3'),glb:prefix.startsWith('glTF')
  };
  const supported={image:['png','jpg','jpeg','webp','gif'],audio:['wav','mp3','ogg','flac'],
    sprite:['png','webp','jpg','jpeg'],animation:['png','webp','gif','webm','mp4'],video:['webm','mp4','png'],model:['glb']};
  if(ext==='json'){
    let obj;
    try{obj=JSON.parse(data.toString('utf8'))}catch{}
    assert(obj&&typeof obj==='object'&&data.length<=store.MB,'生成的配套 JSON 无效');
  }else assert(supported[kind].includes(ext)&&valid[ext],'输出格式与任务类型不符或数据损坏',415);
}
function local(projectId,input){
  const db=store.load(),p=params(input),now=Date.now();
  const task={...p,id:shortId(),projectId,source:'local',createdAt:Math.min(now,Math.max(now-3600000,Number(input.started)||now)),endedAt:now,outputs:[]};
  if(input.error){
    task.status='failed';task.error=String(input.error).slice(0,300);
    record(db,task);return {task};
  }
  assert(Array.isArray(input.files)&&input.files.length>0&&input.files.length<=128,'每次生成最多保存 128 个文件');
  const candidates=input.files.map(f=>{
    const b=store.decode(f.data,maxResult),info=store.describe(f.name);
    validate(p.kind,info,b);
    return {name:f.name,b,category:f.category,subcategory:f.subcategory};
  });
  const grouped=candidates.length>1;
  let folder=store.destination(db,input.path||'');
  if(grouped){
    const names=new Set(candidates.map(x=>store.normalize(x.name)));
    assert(names.size===candidates.length,'输出中有重复文件名，请重新命名后保存',409);
    const taken=new Set([...db.folders,...db.items.map(x=>store.join(x.path,x.name))].map(store.normalize));
    if(candidates.some(x=>taken.has(store.normalize(store.join(folder,x.name))))){
      const next=store.unique('素材组合',name=>taken.has(store.normalize(store.join(folder,name))),true);
      folder=store.directory(store.join(folder,next));
      db.folders.push(folder);
    }
  }
  const items=candidates.map(({name,b,category,subcategory})=>store.ingest(db,
    {name,path:folder,category,subcategory,tags:input.tags,duplicate:'copy',preserveName:grouped},b,'local',{...p,taskId:task.id}).item);
  task.status='completed';task.outputs=outputs(items);
  record(db,task);
  return {items,task};
}
function cancel(projectId,id) {
  const running=active.get(id);
  assert(running?.projectId===projectId,'任务已结束或找不到此任务',404);
  running.controller.abort();
  return {cancelled:true};
}
async function generate(projectId,input){
  const url=endpoint();
  assert(url,'未配置可用的生成服务，请选择本机工具',503);
  assert(input.approved===true&&input.origin===url.origin,'请确认生成服务地址和可能产生的费用',428);
  const p=params(input);
  assert(p.prompt,'请输入提示词');
  const db=store.load();
  store.destination(db,input.path||'');
  const payload={...p};
  if(input.referenceId) {
    assert(input.includeReference===true,'发送参考图前需明确确认',428);
    const ref=store.getItem(db,input.referenceId);
    assert(['png','jpg','jpeg','webp'].includes(ref.ext)&&ref.size<=8*store.MB,'参考图需要 8 MB 以内的 PNG、JPEG 或 WebP');
    payload.reference={mime:ref.mime,data:store.bytes(ref).toString('base64')};
  }
  assert(![...active.values()].some(a=>a.projectId===projectId),'工程已有一项生成任务正在运行',409);
  const task={...p,id:shortId(),projectId,source:'endpoint',origin:url.origin,status:'running',createdAt:Date.now(),outputs:[]};
  const controller=new AbortController();
  record(db,task);
  active.set(task.id,{projectId,controller});
  const timeout=AbortSignal.timeout(150000);
  try{
    const headers={'content-type':'application/json','accept':'application/json'};
    if(process.env.PLAYCRAFT_MEDIA_TOKEN)headers.authorization='Bearer '+process.env.PLAYCRAFT_MEDIA_TOKEN;
    const res=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.any([controller.signal,timeout]),headers,body:JSON.stringify(payload)});
    assert(res.ok,'生成服务返回 HTTP '+res.status,502);
    const buffers=[];let length=0;
    for await(const buf of res.body){
      length+=buf.length;
      assert(length<=23*store.MB,'生成服务响应超过上限',413);
      buffers.push(buf);
    }
    let result;
    try{result=JSON.parse(Buffer.concat(buffers).toString('utf8'))}catch{}
    assert(result?.data&&typeof result.ext==='string'&&/^[a-z0-9]{2,5}$/.test(result.ext)&&result.ext!=='json','生成结果需包含 ext 和 base64 data',502);
    const data=store.decode(result.data,maxResult);
    const name=(input.name||p.kind)+'-ai.'+result.ext;
    validate(p.kind,store.describe(name),data);
    const fresh=store.load();
    const {item}=store.ingest(fresh,{name,path:input.path,tags:input.tags,duplicate:'copy'},data,'endpoint',{...p,taskId:task.id});
    Object.assign(task,{status:'completed',endedAt:Date.now(),outputs:outputs([item])});
    record(fresh,task);
    return {items:[item],task};
  }catch(err){
    const cancelled=controller.signal.aborted;
    const error=cancelled?'已停止等待，远端是否计费以服务商为准':timeout.aborted?'生成服务超时，请先确认远端任务状态':err instanceof AppError?err.message:'无法访问生成服务，请检查本机配置';
    Object.assign(task,{status:cancelled?'cancelled':'failed',error,endedAt:Date.now()});
    record(store.load(),task);
    throw new AppError(error,err instanceof AppError?err.status:502);
  }finally{active.delete(task.id)}
}
module.exports={generate,local,options,cancel,list,validate};
