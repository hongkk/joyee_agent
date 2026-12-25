'use strict';
// A review is held only in the service's memory. It expires after ten minutes
// and can be used only by the same project for a newly allocated destination.
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {isUtf8}=require('node:buffer');
const {isDeepStrictEqual}=require('node:util');
const {root,home,sha,assert,AppError,walk}=require('./project.cjs');
const {projectRoot,stat,folder,scan,TEXT_LIMIT}=require('./workfiles-io.cjs');
const {open,hydrate}=require('./git-local-repo.cjs');
const {gitLock}=require('./git-local-sync.cjs');
const {maxBundle,inspectPack,indexPack}=require('./git-local-pack.cjs');
const {validateBundleEntries}=require('./importer.cjs');

const requests=new Map();
const lifespan=10*60*1000;
const extraData=/\.(?:txt|md|csv|tsv|css|json5?|xml|yml|yaml)$/i;
const extraMedia=/\.(?:png|webp|jpe?g|gif|bmp|avif|svg|ico|ttf|otf|woff2?|mp3|wav|ogg|m4a|opus|aac|flac|mp4|mov|webm|atlas|plist|gltf|glb|obj|mtl|fbx|bin|anim|prefab|mat|fnt|skel|ktx2?|pvr|astc|tga|hdr|exr)$/i;
const reserved=/^(?:package(?:-lock)?\.json|tsconfig(?:\..*)?\.json|jsconfig\.json|playcraft\.config\.json)$/i;
const incompatible='历史包含不受支持的构建配置、平台文件或模板版本，无法完整恢复。';
const simple=name=>name==='README.md'||name.startsWith('assets/')&&!name.startsWith('assets/scripts/platform/')||
  name.startsWith('src/theme/');
function verifyText(bytes){
  assert(bytes.length<=TEXT_LIMIT,'源码或配置不能超过 2 MiB。',413);
  assert(isUtf8(bytes)&&!bytes.includes(0),'备份中含有无效的 UTF-8 文本。',415);
}
function validator(){
  const template=path.join(root,'templates','cocos');
  const materials=new Map(walk(template).filter(name=>!simple(name)).map(name=>[name,fs.readFileSync(path.join(template,name))]));
  const entry=fs.readFileSync(path.join(template,'src/theme/default/index.ts'));
  const expected=JSON.parse(materials.get('package.json').toString('utf8'));
  expected.dependencies={'@playcraft/adsdk':'1.0.31','@playcraft/ads-tracking':'1.2.2'};
  expected.devDependencies={'@playcraft/devkit':'1.0.36'};
  return files=>{
    const pkg=files.get('package.json');
    assert(pkg&&files.get('src/theme/index.ts')&&files.has('assets/scripts/game/GameRoot.ts'),incompatible,415);
    verifyText(pkg);
    let manifest;
    try{manifest=JSON.parse(pkg.toString('utf8'))}catch{throw new AppError(incompatible,415)}
    assert(manifest&&typeof manifest.name==='string'&&typeof manifest.uuid==='string'&&
      /^playable-[0-9a-f]{12}$/.test(manifest.name)&&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(manifest.uuid)&&
      isDeepStrictEqual(manifest,{...expected,name:manifest.name,uuid:manifest.uuid}),incompatible,415);
    for(const [name,data] of materials){
      if(name!=='package.json')assert(files.get(name)?.equals(data),incompatible,415);
    }
    for(const [name,data] of files){
      if(materials.has(name))continue;
      if(name==='README.md'){verifyText(data);continue}
      if(/^src\/theme\/[\w.-]+\/index\.ts$/.test(name)){
        assert(data.equals(entry),incompatible,415);continue;
      }
      if(simple(name))continue;
      assert(!name.split('/').some(s=>s.startsWith('.')||reserved.test(s)),incompatible,415);
      if((name.startsWith('src/')||name.startsWith('resources/'))&&extraData.test(name)){
        verifyText(data);continue;
      }
      assert(name.startsWith('resources/')&&extraMedia.test(name),incompatible,415);
    }
    // Same game code, resource, Cocos metadata and theme policy as the
    // source importer. It is applied to every distinct tree, not just HEAD.
    validateBundleEntries(files);
  };
}
function remove(token){
  const request=requests.get(token);
  if(request)clearTimeout(request.timer);
  return requests.delete(token);
}
function expire(){
  const now=Date.now();
  for(const [token,request] of requests)if(request.expiresAt<=now)remove(token);
}
function inspect(projectId,bytes){
  projectRoot(projectId);
  assert(Buffer.isBuffer(bytes)&&bytes.length,'请选择本机导出的 Git 备份。');
  assert(bytes.length<=maxBundle,'Git 备份上限为 128 MiB。',413);
  expire();
  let occupied=0;
  for(const request of requests.values())occupied+=request.bytes.length;
  assert(requests.size<12&&occupied+bytes.length<=maxBundle*2,'待确认的备份过多，请先关闭其他导入窗口。',429);
  const info=inspectPack(projectId,bytes,validator());
  const token=randomBytes(24).toString('hex'),expiresAt=Date.now()+lifespan;
  const hash=sha(bytes);
  const timer=setTimeout(()=>remove(token),lifespan);
  timer.unref();
  requests.set(token,{projectId,bytes:Buffer.from(bytes),hash,expiresAt,timer});
  return {token,hash,bytes:bytes.length,expiresAt,head:info.head,defaultBranch:info.defaultBranch,
    branches:info.branches,commits:info.commits};
}
function discard(projectId,token){
  expire();
  return requests.get(token)?.projectId===projectId&&remove(token);
}
function attachHistory(sourceId,id,info,expected,branch,head){
  assert(sourceId!==id,'只能恢复到新工程。',409);
  const dir=projectRoot(id);
  const parent=folder(path.join(home,'workfiles'),true);
  assert(!stat(path.join(parent,id))&&!stat(path.join(dir,'.git')),'目标工程不是空白版本库，已停止恢复。',409);
  let count=0;
  scan(id,(entry)=>{
    assert(expected.get(entry.path)===entry.etag,'工程文件已变化，无法恢复对应历史。',409);
    count++;
  });
  assert(count===expected.size,'新工程没有完整写入，无法恢复历史。',409);
  return gitLock(id,()=>{
    const git=open(id);
    assert(git.available&&!git.initialized,'新工程无法建立独立版本库。',409);
    git.initialize();
    indexPack(git,info.pack);
    const refs=info.branches.map(item=>'create refs/heads/'+item.name+' '+item.head+'\n').join('');
    git.run(['update-ref','--stdin'],{input:Buffer.from(refs)});
    git.run(['symbolic-ref','HEAD','refs/heads/'+branch]);
    // Load only the index. No checkout, package installation, build or user
    // command is involved in the import path.
    git.run(['read-tree',head]);
    hydrate(git);
    const current=git.run(['rev-parse','--verify','HEAD']).text().trim();
    const changes=git.run(['status','--porcelain=v1','-z','--untracked-files=all']).data;
    assert(current===head&&!changes.length,'恢复后的 Git 版本或工作树与所选分支不同。',409);
    return {branch,head,commits:info.commits,branches:info.branches.length};
  });
}
function restore(projectId,selection,callback){
  expire();
  const {token,branch,head}=selection||{};
  const request=requests.get(token);
  assert(request&&request.projectId===projectId,'备份确认已过期或不属于当前工程，请重新选择。',410);
  assert(typeof branch==='string'&&typeof head==='string'&&/^[0-9a-f]{40}$/.test(head),'请核对所选分支和提交。',409);
  assert(sha(request.bytes)===request.hash,'备份在确认后已变化，请重新选择。',409);
  const info=inspectPack(projectId,request.bytes,validator(),head);
  assert(info.branches.some(item=>item.name===branch&&item.head===head)&&info.entries,
    '选择的分支与提交不匹配，请重新核对。',409);
  const expected=new Map(Array.from(info.entries,([name,bytes])=>[name,sha(bytes)]));
  let used=false,active=true;
  const attach=id=>{
    assert(active&&!used,'本次备份已写入或过期。',409);
    used=true;
    return attachHistory(projectId,id,info,expected,branch,head);
  };
  try{
    const result=callback({entries:info.entries,attach});
    assert(used&&typeof result?.then!=='function','备份恢复未完成。',409);
    remove(token);
    return result;
  }finally{active=false}
}
module.exports={inspect,restore,discard};
