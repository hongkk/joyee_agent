'use strict';

// Restore only game data into a fresh, bundled PlayCraft Cocos template.
// An archive is never extracted or evaluated as a project. In particular,
// imported package scripts, extension bundles and build settings never run.
const fs=require('node:fs');
const path=require('node:path');
const {isUtf8}=require('node:buffer');
const {crc32,inflateRawSync}=require('node:zlib');
const JSON5=require('json5');
const {AppError,assert,base,dirOf,home,root,title,makeProject,snapshot,validSourceName,walk,shortId,settings}=require('./project.cjs');
const {folder,location,getBytes,saveBytes,stat,relative,UPLOAD_LIMIT,TEXT_LIMIT}=require('./workfiles-io.cjs');

const MiB=1024*1024;
const MAX_ARCHIVE=64*MiB, MAX_TOTAL=128*MiB, MAX_ITEMS=4096;
const ENCODED_LIMIT=Math.ceil(MAX_ARCHIVE/3)*4;
const entryFile='assets/scripts/game/GameRoot.ts';
const generic='请选择由 PlayCraft 导出的 Cocos Creator 3.8 工程源码包。';
const badZip='压缩包格式无效或内容不完整，请重新导出 ZIP。';
const over='导入最多 4096 项，单文件 16 MB，解压总量 128 MB。';
const protectedNames=/^(?:\.(?:npmrc|yarnrc|pnpmfile|gitmodules|editorconfig|pnp|env|yarn)(?:\..*)?|autorun\.inf|desktop\.ini)$/i;
const projectConfig=/^(?:package(?:-lock)?\.json|tsconfig(?:\..*)?\.json|jsconfig\.json|builds\.config\.[a-z]+|playcraft\.config\.json|(?:webpack|rollup|vite|babel)\.config\.[a-z]+)$/i;
const executable=/\.(?:exe|com|dll|msi|msix|scr|cmd|bat|ps1|vbs|reg|hta|appx|lnk|url|sh|node|jar|pif|scf|cpl|sys)$/i;
const resource=/\.(?:png|webp|jpe?g|gif|bmp|avif|svg|ico|ttf|otf|woff2?|mp3|wav|ogg|m4a|opus|aac|flac|mp4|mov|webm|atlas|plist|gltf|glb|obj|mtl|fbx|bin|anim|prefab|mat|effect|json5?|txt|csv|tsv|xml|fnt|skel|ktx2?|pvr|astc|tga|hdr|exr|tmx|tsx|tilemap|meta)$/i;
const game=/^assets\/scripts\/(?:game|core|data|ui)\/.+\.(?:ts|js|tsx|jsx|json5?|txt|meta)$/i;
const themeData=/^src\/theme\/(?:(?:[\w.-]+)\/)?[\w.-]+\.json5?$/;
const themeAsset=/^src\/theme\/[\w.-]+\/assets\//;
const fixedMetadata=new Set([entryFile+'.meta','assets/scripts/core/GameEvents.ts.meta','assets/scripts/ui/LoadingOverlay.ts.meta']);
const compareKey=name=>name.normalize('NFC').toLowerCase();

function validName(name){
  const chunks=name.split('/');
  assert(name.length<=1024 && chunks.length<=48 && chunks.every(part=>
    validSourceName(part) && !protectedNames.test(part) && !/^(__proto__|constructor|prototype)$/i.test(part)
  ),'压缩包包含不支持的路径或私有配置，请只选择工程源码。',400);
}
function inventory(entries) {
  assert(entries.length>0,generic);
  assert(entries.length<=MAX_ITEMS,over,413);
  const names=new Map();
  let total=0;
  for(const item of entries) {
    validName(item.name);
    assert(!names.has(compareKey(item.name)),'工程中有同名或大小写冲突的路径。',409);
    names.set(compareKey(item.name),item);
    total+=item.length;
    assert(item.length<=UPLOAD_LIMIT && total<=MAX_TOTAL,over,413);
  }
  // Windows path comparisons are not case sensitive. Check implicit directory
  // paths as well, so two trees cannot collapse into a single destination.
  const parents=new Map();
  for(const {name} of entries) {
    const parts=name.split('/');
    for(let i=1;i<parts.length;i++){
      const prefix=parts.slice(0,i).join('/');
      const key=compareKey(prefix),parent=names.get(key);
      assert((!parent || parent.directory&&parent.name===prefix) && (!parents.has(key)||parents.get(key)===prefix),
        '工程中的文件与目录路径存在冲突。',409);
      parents.set(key,prefix);
    }
  }
  const files=entries.filter(entry=>!entry.directory);
  let prefix='';
  if(!files.some(f=>f.name==='package.json')){
    const candidate=files.find(f=>/^[^/]+\/package\.json$/.test(f.name));
    assert(candidate,generic);
    prefix=candidate.name.slice(0,candidate.name.indexOf('/')+1);
    assert(files.every(f=>f.name.startsWith(prefix)),'请一次只导入一个工程。');
  }
  return new Map(files.map(f=>[f.name.slice(prefix.length),f]));
}
function zipEntries(bytes){
  assert(bytes.length<=MAX_ARCHIVE,'ZIP 压缩包不能超过 64 MB。',413);
  let end=-1;
  const u16=i=>bytes.readUInt16LE(i),u32=i=>bytes.readUInt32LE(i);
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--){
    if(u32(i)===0x06054b50 && i+22+u16(i+20)===bytes.length){end=i;break;}
  }
  assert(end>=0,badZip);
  assert(!u16(end+4)&&!u16(end+6)&&u16(end+8)===u16(end+10),'不支持分卷压缩包。',415);
  const count=u16(end+10),central=u32(end+16);
  assert(count!==65535 && central+u32(end+12)===end,'只支持标准 ZIP，暂不支持 ZIP64。',415);
  assert(count<=MAX_ITEMS,over,413);
  const entries=[],spans=[];
  let offset=central;
  for(let i=0;i<count;i++){
    assert(offset+46<=end && u32(offset)===0x02014b50,badZip);
    const flags=u16(offset+8),method=u16(offset+10),checksum=u32(offset+16);
    const packed=u32(offset+20),length=u32(offset+24);
    const size=u16(offset+28),next=offset+46+size+u16(offset+30)+u16(offset+32);
    const attrs=u32(offset+38),mode=(attrs>>>16)&0xf000,loc=u32(offset+42);
    assert(next<=end && !u16(offset+34),badZip);
    assert((flags&~0x80e)===0 && (method===0||method===8),'仅支持未加密的存储或 Deflate 格式 ZIP。',415);
    const nameBytes=bytes.subarray(offset+46,offset+46+size);
    assert(isUtf8(nameBytes),'请使用 UTF-8 文件名重新压缩。');
    const full=nameBytes.toString('utf8'),directory=full.endsWith('/'),name=directory?full.slice(0,-1):full;
    assert((mode===0 || mode===(directory?0x4000:0x8000)) && !(attrs&0x400),
      '压缩包不能包含符号链接或特殊文件。',415);
    assert(!directory || length===0,badZip);
    assert(loc+30<=central && u32(loc)===0x04034b50 && u16(loc+6)===flags && u16(loc+8)===method,badZip);
    assert(u16(loc+26)===size && bytes.subarray(loc+30,loc+30+size).equals(nameBytes),badZip);
    if(!(flags&8))assert(u32(loc+14)===checksum&&u32(loc+18)===packed&&u32(loc+22)===length,badZip);
    const position=loc+30+size+u16(loc+28);
    assert(position+packed<=central && (method!==0||packed===length),badZip);
    spans.push([loc,position+packed]);
    entries.push({name,directory,length,read(){
      const source=bytes.subarray(position,position+packed);
      let data=source;
      if(method===8){
        try{data=inflateRawSync(source,{maxOutputLength:Math.max(1,length)});}
        catch{throw new AppError(badZip,400);}
      }
      assert(data.length===length && crc32(data)===checksum,'ZIP 内容校验失败，请重新导出。');
      return data;
    }});
    offset=next;
  }
  spans.sort((a,b)=>a[0]-b[0]);
  assert(offset===end && spans.every(([start],i)=>i===0 || spans[i-1][1]<=start),badZip);
  return inventory(entries);
}
function decodeZip(input) {
  assert(typeof input==='string' && input.length>0 && !(input.length%4),'请选择本机的 ZIP 文件。');
  assert(input.length<=ENCODED_LIMIT,'ZIP 压缩包不能超过 64 MB。',413);
  const bytes=Buffer.from(input,'base64');
  assert(bytes.toString('base64')===input,'请上传完整的 ZIP 文件内容。');
  return zipEntries(bytes);
}
function projectEntries(ctx,id){
  assert(typeof id==='string'&&/^[0-9a-f]{12}$/.test(id) && ctx.data.projects.some(p=>p.id===id),'未找到可复制的本机工程。',404);
  assert(!ctx.busy(id),'原工程正在执行任务，请稍后再复制。',409);
  const files=walk(dirOf(id));
  return inventory(files.map(name=>{
    const info=location(id,name,{kind:'file'}).stat;
    assert(info,'原工程在复制前已变化，请刷新后重试。',409);
    return {name,length:info.size,read(){
      const now=location(id,name,{kind:'file'}).stat;
      assert(now&&now.size===info.size&&now.mtimeMs===info.mtimeMs,'原工程在复制时已变化，请刷新后重试。',409);
      const bytes=getBytes(id,name).data;
      assert(bytes.length===info.size,'原工程在复制时已变化，请刷新后重试。',409);
      return bytes;
    }};
  }));
}

function textOf(name,bytes) {
  assert(bytes.length<=TEXT_LIMIT,'源码或配置文件不能超过 2 MB。',413);
  assert(!bytes.includes(0)&&isUtf8(bytes),'请将 '+name+' 保存为 UTF-8 文本。',415);
  return bytes.toString('utf8').replace(/^\uFEFF/,'');
}
function parseObject(name,bytes,allowComments=false){
  const text=textOf(name,bytes);
  let value;
  try{value=allowComments?JSON5.parse(text):JSON.parse(text);}
  catch{throw new AppError(name+' 的配置格式不正确。',400);}
  assert(value && typeof value==='object'&&!Array.isArray(value),name+' 需要是配置对象。');
  return value;
}
function validateConfig(data) {
  const queue=[[data,0]];
  let count=0;
  while(queue.length){
    const [value,depth]=queue.pop();
    assert(depth<=60 && ++count<=150000,'工程配置过于复杂，请简化后导入。',413);
    if(value&&typeof value==='object'){
      for(const key of Object.keys(value)){
        assert(!['__proto__','constructor','prototype'].includes(key),'工程配置包含不支持的属性。');
        if(key==='isPlugin'||key==='loadPluginInEditor')assert(!value[key],'不支持编辑器插件。',415);
        queue.push([value[key],depth+1]);
      }
    }else if(typeof value==='string'){
      assert(!/^(?:file:|[A-Za-z]:[\\/]|\\\\)/i.test(value)&&!/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(value),
        '请移除指向工程外部的本地路径。');
    }
  }
}
function classify(name){
  const leaf=path.posix.basename(name);
  // External build files are never candidates for a write. Even an archive
  // with an altered build script can only use this installation's build chain.
  // An asset provenance list carries digests and relative source names.
  // Admit only a validated JSON object, never an implementation module.
  if(/^src\/[A-Za-z][A-Za-z0-9_-]{0,63}\/inputs\.json$/.test(name))return 'provenance';
  if(!name.startsWith('assets/')&&!name.startsWith('src/theme/'))return null;
  assert(!projectConfig.test(leaf)&&!executable.test(leaf),'资源目录不能包含可执行程序或构建配置。',415);
  if(leaf==='.gitkeep')return null;
  if(leaf.startsWith('.'))return null;
  if(name.startsWith('assets/scripts/')){
    if(fixedMetadata.has(name))return null;
    if(!game.test(name))return null;
    return /\.meta$/i.test(name)?'meta':'script';
  }
  if(name.startsWith('src/theme/')){
    if(themeData.test(name))return 'theme';
    if(!themeAsset.test(name))return null;
  }
  // Keep the template's scene and platform bridge. Additional assets belong
  // only to game resource folders, never to editor or package directories.
  if(!name.startsWith('assets/resources/')&&!themeAsset.test(name))return null;
  if(!resource.test(name))return null;
  return /\.meta$/i.test(name)?'meta':'asset';
}
function plan(entries){
  const pkg=entries.get('package.json');
  assert(pkg && entries.has(entryFile),generic);
  const manifest=parseObject('package.json',pkg.read());
  assert(/^3\.8\.\d+$/.test(manifest.creator?.version) &&
    (typeof manifest.dependencies?.['@playcraft/adsdk']==='string' ||
      typeof manifest.devDependencies?.['@playcraft/devkit']==='string'),generic);
  const hooks=Object.keys(manifest.scripts||{});
  assert(!hooks.some(name=>/^(?:preinstall|install|postinstall|prepare|prepublish|prepublishOnly|postpack)$/i.test(name)),
    '不支持含自动安装脚本的工程，请先移除安装钩子。',415);
  const files=new Map(),skipped=[];
  const entry=entries.get('src/theme/index.ts');
  if(entry){
    // Keep a simple validated theme selection. No arbitrary theme module is
    // copied into the template or loaded by this server.
    const match=textOf(entry.name,entry.read()).trim().match(/^export\s*\{\s*default\s*\}\s*from\s*['"]\.\/([\w-][\w.-]*)['"]\s*;?$/);
    assert(match && !match[1].includes('..'),'主题入口仅支持导出工程内的单个主题目录。');
    const variant=match[1];
    assert(entries.has('src/theme/'+variant+'/theme.data.json5'),'工程引用的主题缺少 theme.data.json5。');
    if(variant!=='default'){
      files.set('src/theme/index.ts',Buffer.from("export { default } from './"+variant+"';\n"));
      files.set('src/theme/'+variant+'/index.ts',fs.readFileSync(path.join(root,'templates/cocos/src/theme/default/index.ts')));
    }
  }
  for(const [name,file] of entries){
    if(files.has(name))continue;
    const type=classify(name);
    if(!type){skipped.push(name);continue;}
    const data=file.read();
    if(type==='script'){
      const source=textOf(name,data);
      if(name===entryFile)assert(source.trim().length>0,'GameRoot.ts 没有游戏代码。');
    }else if(type==='meta'||type==='theme'||type==='provenance'){
      const object=parseObject(name,data,type==='theme');
      validateConfig(object);
      if(type==='meta')assert(typeof object.importer==='string' && typeof object.uuid==='string',
        name+' 的 Cocos 元数据不完整。');
    }
    files.set(name,data);
  }
  assert(files.has(entryFile),generic);
  return {files,skipped};
}
function createImported(ctx,name,entries,projectType){
  const {files,skipped}=plan(entries);
  folder(home);folder(base);
  const record=makeProject(name,'starter');
  record.projectType=projectType;
  const dir=dirOf(record.id);
  try{
    const existing=new Set(walk(dir));
    for(const [file,data] of files){
      const expected=existing.has(file)?getBytes(record.id,file).entry.etag:null;
      saveBytes(record.id,file,data,expected);
    }
    if(files.has('assets/scripts/game/JellyBoard.ts'))record.kind='jelly';
    require('./agent-git.cjs').initializeProject(record);
    const project={...record,directory:dir,sourceHash:snapshot(dir),issue:''};
    ctx.data.projects.unshift(record);
    ctx.queue.save();
    return {project,imported:[...files.keys()],skipped};
  }catch(error){
    const index=ctx.data.projects.indexOf(record);
    if(index>=0)ctx.data.projects.splice(index,1);
    // Only this newly allocated ID is eligible for cleanup. Never remove or
    // roll back a directory supplied by the caller.
    if(path.dirname(dir)===base && path.basename(dir)===record.id && /^[a-f0-9]{12}$/.test(record.id)){
      folder(home);folder(base);folder(dir);
      fs.rmSync(dir,{recursive:true,maxRetries:3});
    }
    if(error instanceof AppError)throw error;
    throw new AppError('工程导入未完成，请检查工作区权限及剩余空间。',500);
  }
}

// A bundle is a complete committed tree, not a partial overlay. All branches
// are checked against protected template files by git-local-bundle before
// this callback receives any source bytes. Never check out a working tree
// supplied by Git or import an archive's config, hooks or Git directory.
async function readBundle(req) {
  const limit=128*MiB;
  const length=req.headers['content-length'];
  assert(req.headers['content-type']?.split(';')[0].trim().toLowerCase()==='application/octet-stream'&&
    !req.headers['content-encoding'],'请选择本机 .bundle 备份文件。',415);
  if(length!==undefined)assert(/^\d+$/.test(length)&&Number(length)<=limit,'Git 备份不能超过 128 MiB。',413);
  let size=0;
  const parts=[];
  for await (const chunk of req){
    size+=chunk.length;
    assert(size<=limit,'Git 备份不能超过 128 MiB。',413);
    parts.push(chunk);
  }
  assert(size>0&&(length===undefined||size===Number(length)),'备份为空或上传不完整。');
  const bytes=Buffer.concat(parts,size);
  assert(bytes.subarray(0,16).toString('ascii')==='# v2 git bundle\n','请选择工作台导出的完整 .bundle 文件。',415);
  return bytes;
}

// Shared by the Git inspector for *each* reachable tree. A checkout, merge
// or historical restore must not resurrect a path rejected at initial import.
function validateBundleEntries(entries){
  assert(entries instanceof Map&&entries.has('package.json')&&entries.has(entryFile),generic);
  assert(entries.size<=MAX_ITEMS,over,413);
  const files=inventory(Array.from(entries,([filename,data])=>{
    relative(filename,'file');
    assert(Buffer.isBuffer(data),'备份文件格式错误。');
    return {name:filename,length:data.length,read:()=>data};
  }));
  plan(files); // Same Cocos compatibility, theme and metadata checks as ZIP.
  for(const [filename,file] of files){
    if(!filename.startsWith('assets/')&&!filename.startsWith('src/theme/'))continue;
    const leaf=path.posix.basename(filename);
    const placeholder=leaf==='.gitkeep'&&file.length===0;
    assert(!filename.split('/').some(part=>part.startsWith('.')&&!(part===leaf&&placeholder))&&
      !projectConfig.test(leaf)&&!executable.test(leaf),'备份资源中有不受支持的配置或文件。',415);
    if(placeholder)continue;
    if(filename==='src/theme/index.ts'||/^src\/theme\/[\w.-]+\/index\.ts$/.test(filename))continue;
    if(/^assets\/scripts\/.+\.(?:ts|tsx|js|jsx)$/i.test(filename)){
      textOf(filename,file.read());
      continue;
    }
    assert(resource.test(leaf)||/\.(?:md|css|scene)$/i.test(leaf),'备份不支持此资源类型：'+filename,415);
    if(/\.meta$/i.test(leaf)){
      const meta=parseObject(filename,file.read());
      validateConfig(meta);
      assert(typeof meta.importer==='string'&&typeof meta.uuid==='string',filename+' 的 Cocos 元数据不完整。');
    }
  }
  return files;
}

function createFromBundle(ctx,name,selected,{entries,attach}){
  const files=validateBundleEntries(entries);
  const id=shortId(),dir=dirOf(id),stores=path.join(home,'workfiles'),gitDir=path.join(stores,id);
  const kind=entries.has('assets/scripts/game/JellyBoard.ts')?'jelly':
    entries.has('assets/scripts/game/MoonHarbor.ts')?'moon':'starter';
  const restoredFrom={type:'git-bundle',branch:selected.branch,head:selected.head};
  const record={id,name,kind,projectType:'external',created:Date.now(),settings:settings(),previewId:null,restoredFrom};
  folder(home);folder(base);folder(stores,true);
  assert(!ctx.data.projects.some(project=>project.id===id||project.name===name)&&!stat(dir)&&!stat(gitDir),
    '工程名或编号已存在，请换一个名称重试。',409);
  fs.mkdirSync(dir);
  try{
    for(const [filename,entry] of files)saveBytes(id,filename,entry.read(),null);
    // Nothing may be added, normalized or omitted. Git must see exactly the
    // bytes that were reviewed, including the original package UUID and name.
    const names=walk(dir);
    assert(names.length===files.size&&names.every(filename=>files.has(filename)&&
      getBytes(id,filename).data.equals(files.get(filename).read())),'恢复的文件与备份不一致。',409);
    const repository=attach(id);
    assert(repository?.branch===selected.branch&&repository?.head===selected.head,'恢复的分支与已选提交不一致。',409);
    require('./agent-git.cjs').initializeProject(record);
    const project={...record,directory:dir,sourceHash:snapshot(dir),issue:''};
    ctx.data.projects.unshift(record);
    ctx.queue.save();
    return {project,restoredFrom,files:files.size,branches:repository.branches,commits:repository.commits};
  }catch(error){
    const index=ctx.data.projects.indexOf(record);
    if(index>=0)ctx.data.projects.splice(index,1);
    // These paths can only be the two fresh directories allocated above.
    if(/^[a-f0-9]{12}$/.test(id)){
      for(const [parent,target] of [[stores,gitDir],[base,dir]]){
        if(path.dirname(target)!==parent||path.basename(target)!==id)continue;
        folder(home);folder(parent);
        if(stat(target)?.isDirectory())fs.rmSync(target,{recursive:true,maxRetries:3});
      }
    }
    if(error instanceof AppError)throw error;
    throw new AppError('Git 备份恢复未完成，请检查本机空间与工作区权限。',500);
  }
}

async function bundleOperation(ctx){
  assert(!ctx.url.search,'备份导入不接受外部地址或查询参数。');
  const service=require('./git-local-bundle.cjs');
  const id=ctx.project.id;
  if(ctx.op==='bundle/inspect')return ctx.json(await service.inspect(id,await readBundle(ctx.req)));
  const discard=ctx.op==='bundle/discard';
  assert(discard||ctx.op==='bundle/restore','找不到该备份操作。',404);
  const body=await ctx.body(4096);
  const fields=discard?['token']:['token','branch','head','name','confirmed'];
  assert(body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).length===fields.length&&
    fields.every(field=>Object.hasOwn(body,field))&&typeof body.token==='string','备份确认信息不完整。');
  if(discard){
    const discarded=await service.discard(id,body.token);
    return ctx.json({discarded});
  }
  const {token,branch,head,confirmed}=body;
  assert(confirmed===true&&typeof branch==='string'&&branch&&typeof head==='string'&&/^[a-f0-9]{40}$/.test(head),
    '请先复核备份、分支与提交后再确认。');
  const name=title(body.name);
  assert(!ctx.data.projects.some(p=>p.name===name),'工程名已存在，请换一个名称。',409);
  const selected={token,branch,head};
  const result=await service.restore(id,selected,material=>createFromBundle(ctx,name,selected,material));
  return ctx.json(result,201);
}

async function handle(ctx){
  assert(ctx.req.method==='POST','请使用 POST 创建导入工程。',405);
  if(ctx.op.startsWith('bundle/'))return bundleOperation(ctx);
  const cloning=ctx.op==='clone';
  assert(cloning||ctx.op==='zip','找不到该导入方式。',404);
  const body=await ctx.body(cloning?4096:ENCODED_LIMIT+4096);
  const keys=['name',cloning?'fromProjectId':'base64'];
  assert(body && typeof body==='object' && !Array.isArray(body) &&
    Object.keys(body).every(k=>keys.includes(k)), '只接受本机已有工程编号或 ZIP 文件内容。');
  const name=title(body.name);
  assert(!ctx.data.projects.some(p=>p.name===name),'工程名已存在，请换一个名称。',409);
  const entries=cloning?projectEntries(ctx,body.fromProjectId):decodeZip(body.base64);
  const source=cloning&&ctx.data.projects.find(p=>p.id===body.fromProjectId);
  const projectType=cloning&&source?.projectType!=='external'?'internal':'external';
  return ctx.json(createImported(ctx,name,entries,projectType),201);
}
module.exports={handle,validateBundleEntries};
