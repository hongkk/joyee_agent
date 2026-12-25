'use strict';
const path = require('node:path');
const {z} = require('zod');
const { AppError, assert, shortId, sha, walk } = require('./project.cjs');
const io = require('./workfiles-io.cjs');
const history = require('./workfiles-history.cjs');
const { open,save } = require('./params-storage.cjs');
const ref = require('./params-reference.cjs');
const modelPath = file=>typeof file==='string' && /^(?:assets|src|resources)\/.+\.(?:glb|gltf|obj|fbx)$/i.test(file) && io.canReadProjectPath(file);
const maxSize=64*1024*1024;
// Preview preparation and content reads use one caller-generated id. A late
// request from an abandoned view must not restart either phase.
const active=new Map(),cancelled=new Map();
function previewKey(projectId,previewId) {
  assert(typeof previewId==='string'&&/^[A-Za-z0-9_-]{8,80}$/.test(previewId),'无效的模型预览编号。');
  return projectId+'/'+previewId;
}
function cancel(key) {
  const controller=active.get(key);
  const running=!!controller&&!controller.signal.aborted;
  if(running) controller.abort(new AppError('本次模型预览已取消。',409));
  const now=Date.now();
  for(const [id,until] of cancelled) if(until<=now)cancelled.delete(id);
  while(cancelled.size>=512)cancelled.delete(cancelled.keys().next().value);
  cancelled.set(key,now+2*60*1000);
  return running;
}
async function checkpoint(signal) {
  if (!signal) return;
  signal.throwIfAborted();
  await new Promise(resolve=>setImmediate(resolve));
  signal.throwIfAborted();
}
async function preview(ctx,file,previewId) {
  const key=previewId==null?null:previewKey(ctx.project.id,previewId);
  if(key) {
    assert((cancelled.get(key)??0)<=Date.now(),'本次模型预览已取消。',409);
    assert(!active.has(key),'模型预览正在处理中。',409);
  }
  const stop=new AbortController();
  if (key) active.set(key,stop);
  const disconnect=()=>{
    if(ctx.res?.writableEnded)return;
    if(key) cancel(key);
    else stop.abort(new AppError('预览连接已关闭。',409));
  };
  ctx.req?.once?.('aborted',disconnect);
  ctx.res?.once?.('close',disconnect);
  try {
    if(ctx.req?.aborted||ctx.res?.destroyed)disconnect();
    const result=await prepare(ctx.project.id,file,stop.signal);
    await checkpoint(stop.signal);
    return result;
  } finally {
    if(key)active.delete(key);
    ctx.req?.off?.('aborted',disconnect);
    ctx.res?.off?.('close',disconnect);
  }
}
const appearance=z.object({
  color:z.string().regex(/^#[a-f0-9]{6}$/i).nullable(),
  scale:z.number().min(0.05).max(5),
  yaw:z.number().min(-180).max(180),
  pitch:z.number().min(-180).max(180),
  exposure:z.number().min(.1).max(3),
  wireframe:z.boolean(),grid:z.boolean(),spin:z.boolean(),
  clip:z.string().max(256).optional(),speed:z.number().min(0).max(3).optional(),
  frame:z.number().min(0).max(100).optional(),bones:z.boolean().optional(),
  hinge:z.number().int().min(0).max(50000).optional(),angle:z.number().min(-180).max(180).optional(),
}).strict();
const msg={
  invalid_model:'模型结构或 glTF 版本无效。',
  invalid_model_resource:'资源路径无效。模型只允许引用已导入本工程同目录或子目录的资源。',
  invalid_model_buffer:'缓冲区长度或偏移无效。',
  invalid_model_image:'模型纹理格式无法识别。',
  asset_too_large:'模型或依赖文件过大，主文件和合并产物分别不能超过 64 MiB。',
  model_source_remote_requires_import:'请先将远程资源导入工程，再更新模型引用。',
  model_source_dependency_changed:'模型依赖已改变，请重新准备。',
};

function read(id,file) {
  const loc=io.location(id,file,{kind:'file'});
  assert(loc.stat?.isFile(), '缺少模型或引用的资源 '+file,404);
  assert(loc.stat.size<=maxSize,msg.asset_too_large,413);
  return io.getBytes(id,file);
}
function stats(doc) {
  const {meshes=[],nodes=[],animations=[],materials=[],textures=[],accessors=[]}=doc;
  assert([meshes,nodes,animations,materials,textures,accessors].every(x=>Array.isArray(x)&&x.length<=50000),'模型结构或对象数量超出本机预览限制。');
  let triangles=0,vertices=0,primitives=0;
  for (const mesh of meshes) {
    assert(Array.isArray(mesh.primitives),'缺少网格图元。');
    for (const primitive of mesh.primitives) {
      const pos=accessors[primitive.attributes?.POSITION],indices=primitive.indices===undefined?pos:accessors[primitive.indices];
      assert(Number.isSafeInteger(pos?.count) && pos.count>0 && Number.isSafeInteger(indices?.count) && indices.count>0,'缺少有效的顶点或索引。');
      vertices+=pos.count;
      const mode=primitive.mode??4;
      triangles+=mode===4 ? Math.floor(indices.count/3) : [5,6].includes(mode)?Math.max(0,indices.count-2):0;
      primitives++;
    }
  }
  assert(vertices<=8e6 && triangles<=8e6,'网格规模超出本机 800 万顶点或三角面的预览限制。',413);
  const seen=new Set(), active=new Set();
  function visit(i) {
    assert(Number.isInteger(i)&&nodes[i] && !active.has(i) && active.size<256,'节点树存在无效节点、循环或嵌套过深。');
    if (seen.has(i)) return;
    active.add(i);
    for (const child of nodes[i].children??[]) visit(child);
    active.delete(i);
    seen.add(i);
  }
  nodes.forEach((_,i)=>visit(i));
  return {vertices,triangles,primitives,meshes:meshes.length,nodes:nodes.length,materials:materials.length,
    animations:animations.length,textures:textures.length,extensions:doc.extensionsRequired??[]};
}

async function prepare(projectId,file,signal) {
  assert(modelPath(file),'请选择本工程内的 GLB、GLTF、OBJ 或 FBX 模型。');
  if(signal)await checkpoint(signal);
  const {entry,data}=read(projectId,file);
  const format=path.extname(file).slice(1).toLowerCase();
  const meta={path:file,name:entry.name,size:data.length,sourceHash:entry.etag,format};
  if (format==='obj' || format==='fbx') {
    const text=data.toString('utf8',0,format==='obj'?undefined:4096);
    assert(format==='obj'?/^\s*v\s+/m.test(text) && /^\s*(?:f|l|p)\s+/m.test(text):/Kaydara FBX Binary|FBXVersion\s*:/.test(text),
      '没有识别到受支持的模型结构。');
    return {bytes:data,meta:{...meta,packedHash:entry.etag,packedSize:data.length,packed:false,
      sourceFiles:[{path:file,contentHash:entry.etag}],warnings:['只加载主文件和内嵌材质，外置 MTL 或贴图需转为 GLB。']}};
  }
  const base=path.posix.dirname(file)+'/';
  let packed;
  try {
    packed=await ref.packModelSource({
      path:file,bytes:new Uint8Array(data),digestBytes:signal?async bytes=>{
        await checkpoint(signal);
        return sha(bytes);
      }:sha,preserveCompression:true,allowRemoteResources:false,signal,
      readDependency:async uri=>{
        if(signal)await checkpoint(signal);
        const dependency=ref.resolveModelDependencyPath(uri,file);
        assert(dependency.startsWith(base) && /\.(?:bin|png|jpe?g|webp|avif|ktx2)$/i.test(dependency),
          msg.invalid_model_resource);
        const blob=read(projectId,dependency);
        return {path:dependency,bytes:new Uint8Array(blob.data),mimeType:blob.entry.mime};
      },
    });
    const details=stats(packed.document);
    const warnings=[];
    if (!details.meshes) warnings.push('文件未声明网格，请检查模型来源。');
    return {bytes:Buffer.from(packed.glb),meta:{...meta,packed:true,packedHash:packed.packedHash,packedSize:packed.glb.byteLength,
      sourceFiles:packed.sourceFiles,stats:details,warnings}};
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof AppError) throw error;
    throw new AppError(msg[error.message]??'模型准备失败，请核对 glTF 2.0 格式和所有依赖资源。');
  }
}

function adopt(ctx,file,bytes,packedHash) {
  const id=ctx.project.id;
  const stem=path.posix.parse(file).name, suffix='-'+packedHash.slice(0,10);
  const name=(stem.endsWith(suffix)?stem:stem.slice(0,76)+suffix)+'.glb';
  const dest='assets/resources/models/'+name, source=open(id);
  if (source.files.has(dest)) {
    assert(io.getBytes(id,dest).entry.etag===packedHash,'已存在不同内容的同名文件。',409);
    return ctx.json({path:dest,changed:[],checkpoint:null});
  }
  const change=save(ctx,source,new Map([[dest,bytes]]),'采用模型前','model');
  return ctx.json({path:dest,...change});
}
async function importGlb(ctx,{name,base64}) {
  assert(typeof name==='string'&&/^[\p{L}\p{N}_-][\p{L}\p{N}._ ()-]{0,75}\.glb$/iu.test(name),'请使用有效的 GLB 文件名。');
  assert(typeof base64==='string'&&base64.length<=Math.ceil(io.UPLOAD_LIMIT/3)*4,'导入模型上限为 16 MiB。',413);
  const bytes=Buffer.from(base64,'base64');
  assert(bytes.length>=20 && bytes.length<=io.UPLOAD_LIMIT && bytes.toString('base64')===base64 &&
    bytes.readUInt32LE(0)===0x46546c67 && bytes.readUInt32LE(4)===2 && bytes.readUInt32LE(8)===bytes.length,
    '请使用内嵌资源的二进制 glTF 2.0 模型。');
  let packed;
  try {
    // The upload contains a single GLB. Its resource names must never cause
    // a project file or a remote server to be read.
    packed=await ref.packModelSource({path:name,bytes:new Uint8Array(bytes),digestBytes:sha,
      preserveCompression:true,allowRemoteResources:false,
      readDependency(){throw new AppError('模型含有外部引用，请先准备内嵌依赖的 GLB。');}});
    assert(stats(packed.document).meshes,'模型没有网格。');
  } catch(error) {
    if(error instanceof AppError) throw error;
    throw new AppError(msg[error.message]??'模型无效或缺少依赖。');
  }
  return adopt(ctx,name,Buffer.from(packed.glb),packed.packedHash);
}

async function handle(ctx,body) {
  const id=ctx.project.id;
  if(ctx.op==='model/cancel') {
    const key=previewKey(id,body.previewId);
    return ctx.json({previewId:body.previewId,interrupted:cancel(key)});
  }
  if (ctx.op==='model/transcoder') {
    return ctx.send('text/plain; charset=utf-8',require('./params-basis.cjs').source(),200,{
      'X-Content-Type-Options':'nosniff','Cache-Control':'private, max-age=1800',
    });
  }
  if (ctx.op==='model/import') return importGlb(ctx,body);
  if (ctx.op==='model') {
    const models=walk(ctx.dir).filter(modelPath).map(file=>{
      const loc=io.location(id,file,{kind:'file'});
      return {path:file,name:path.posix.basename(file),size:loc.stat.size,format:path.posix.extname(file).slice(1).toLowerCase()};
    });
    return ctx.json({models});
  }
  const query=ctx.url.searchParams;
  const file=body.path??query.get('path'), expected=body.packedHash??query.get('packedHash');
  const result=ctx.op==='model/prepare'||ctx.op==='model/content'
    ?await preview(ctx,file,body.previewId??query.get('previewId'))
    :await prepare(id,file);
  const {meta,bytes}=result;
  if (ctx.op==='model/prepare') {
    const versions=history.recordList(id,'modelVersions').filter(v=>v.path===file && v.packedHash===meta.packedHash);
    return ctx.json({...meta,versions});
  }
  assert(expected===meta.packedHash,'模型内容或依赖发生了变化，请重新准备。',409);
  if (ctx.op==='model/content') {
    const mime=meta.packed?'model/gltf-binary':'application/octet-stream';
    return ctx.send(mime,bytes,200,{'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});
  }
  if (ctx.op==='model/version') {
    const value=appearance.safeParse(body.appearance);
    assert(value.success,'预览参数不合法。');
    const version={id:shortId(),projectId:id,path:file,packedHash:meta.packedHash,appearance:value.data,created:Date.now()};
    history.writeRecord(id,'modelVersions',version);
    return ctx.json(version);
  }
  if (ctx.op==='model/adopt') {
    assert(meta.packed,'OBJ 与 FBX 可在模型预览中另存为 GLB。');
    return adopt(ctx,file,bytes,meta.packedHash);
  }
  throw new AppError('未找到模型操作。',404);
}
module.exports={handle,modelPath,prepare,stats};
