'use strict';
// Private on-machine recovery copies. A restore always writes a NEW workspace.
// Neither this script nor the distribution builder follows symlinks.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {home,root,readJSON,shortId}=require('../server/project.cjs');
const {version}=require('../package.json');
const archive=path.join(root,'.local','backups');
const restored=path.join(root,'.local','restored');
const stamp=()=>new Date().toISOString().replace(/[-:.]/g,'')+'-'+shortId();
const roots=['studio.json','projects','builds','workfiles','media','skills','pages','playtest','.works','.agent/projects'];
const inUse=['queued','running','building','approval'];
const validId=id=>typeof id==='string'&&/^\d{8}T\d{9}Z-[a-f0-9]{12}$/.test(id);
function ensure(ok,message){if(!ok)throw Error(message)}
function folder(dir){
  const info=fs.lstatSync(dir);
  ensure(info.isDirectory()&&!info.isSymbolicLink()&&fs.realpathSync.native(dir).toLowerCase()===path.resolve(dir).toLowerCase(),
    '所选文件夹不是独立的本机目录。');
  return dir;
}
function into(dir){
  folder(root);
  for(const part of [path.join(root,'.local'),dir]){
    if(!fs.existsSync(part))fs.mkdirSync(part);
    folder(part);
  }
  return dir;
}
function digest(file){
  const h=crypto.createHash('sha256'),b=Buffer.alloc(256*1024);
  const fd=fs.openSync(file,'r');
  try{
    for(;;){const used=fs.readSync(fd,b);if(!used)break;h.update(b.subarray(0,used))}
    return h.digest('hex');
  }finally{fs.closeSync(fd)}
}
function status(base){
  const file=path.join(base,'studio.json');
  if(!fs.existsSync(file))throw Error('找不到工作台数据，请先创建项目。');
  ensure(!fs.lstatSync(file).isSymbolicLink(),'工作台目录包含链接。');
  const data=readJSON(file);
  ensure(data.schema===1&&Array.isArray(data.jobs)&&Array.isArray(data.projects),'工作台数据格式不匹配。');
  ensure(!data.jobs.some(j=>inUse.includes(j.status)),'有构建正在执行，请完成后再备份。');
  for(const p of data.projects){
    ensure(/^[a-f0-9]{12}$/.test(p.id),'项目编号无效。');
    ensure(!fs.existsSync(path.join(base,'workfiles',p.id,'git-operation.lock')),
      '版本库正在使用，请等本机 Git 操作完成后再备份。');
    const dir=path.join(base,'.agent','projects',p.id);
    for(const name of ['sessions.json','design-image.json','design-audio.json']){
      const src=path.join(dir,name);
      if(!fs.existsSync(src))continue;
      ensure(!fs.lstatSync(src).isSymbolicLink()&&fs.realpathSync.native(src).toLowerCase()===src.toLowerCase(),'记录中出现链接。');
      const value=readJSON(src);
      const busy=name==='sessions.json'?value.sessions.some(s=>s.turns.some(t=>inUse.includes(t.status))):inUse.includes(value.status);
      ensure(!busy,'会话或设计任务尚未结束，请稍后再备份。');
    }
  }
  return {projects:data.projects.length,jobs:data.jobs.length};
}
function inventory(base,dest){
  folder(base);
  if(dest)folder(dest);
  const out=[];
  function visit(rel){
    ensure(!/^workfiles\/[a-f0-9]{12}\/git-operation\.lock$/i.test(rel),
      '版本库正在使用，请等本机 Git 操作完成后再备份。');
    const src=path.resolve(base,rel),target=dest&&path.resolve(dest,rel);
    ensure(src.startsWith(base+path.sep)&&(!dest||target.startsWith(dest+path.sep)),'备份内容不属于工作台。');
    const info=fs.lstatSync(src);
    ensure(!info.isSymbolicLink()&&fs.realpathSync.native(src).toLowerCase()===src.toLowerCase(),'备份中发现链接，请先核对目录。');
    if(info.isDirectory()){
      if(dest)fs.mkdirSync(target,{recursive:true});
      out.push({path:rel+'/'});
      for(const name of fs.readdirSync(src).sort()){
        ensure(!/^(?:\.env(?:\..*)?|\.npmrc|\.ssh|\.aws|\.gnupg|\.pypirc|(?:auth|credentials?|secrets?|(?:access|auth|refresh)[_-]?tokens?)\.(?:json5?|env|ya?ml|toml)|\.git-credentials|\.netrc|id_(?:rsa|dsa|ecdsa|ed25519))$|\.(?:pem|key|pfx|p12|jks|keystore)$/i.test(name),'发现本机凭据类文件，请将它单独保管后再备份。');
        visit(rel+'/'+name);
      }
    }else{
      ensure(info.isFile()&&info.nlink===1,'为保护原件，不复制特殊文件或硬链接。');
      if(dest)fs.copyFileSync(src,target,fs.constants.COPYFILE_EXCL);
      out.push({path:rel,size:info.size,sha256:digest(src)});
    }
  }
  for(const name of roots)if(fs.existsSync(path.join(base,name)))visit(name);
  return out;
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function copy(source,target,expected) {
  ensure(!fs.existsSync(target),'目的文件夹已存在，未覆盖。');
  ensure(!target.startsWith(source+path.sep)&&!source.startsWith(target+path.sep),'备份和原工程不能互相嵌套。');
  fs.mkdirSync(target);
  const a=inventory(source,target);
  if(expected)ensure(same(a,expected),'备份文件和清单不一致，未恢复。');
  const b=inventory(target),c=inventory(source);
  ensure(same(a,b)&&same(a,c),'复制期间内容发生变化，请停止相关操作后再试。');
  return b;
}
function backup(){
  folder(home);const info=status(home),id=stamp(),dir=path.join(into(archive),id);
  fs.mkdirSync(dir);
  const files=copy(home,path.join(dir,'workspace'));
  ensure(same(info,status(home)),'备份时任务状态有变化，请稍后重试。');
  const count=files.filter(x=>x.sha256).length,size=files.reduce((n,f)=>n+(f.size||0),0);
  const manifest={format:'PlayCraft.Local.Backup.1',id,version,date:new Date().toISOString(),...info,count,size,files};
  fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  return {id,dir,count,size,...info};
}
function directory(id){
  ensure(validId(id),'备份编号无效。');return folder(path.join(folder(archive),id));
}
function load(id){
  const dir=directory(id),file=path.join(dir,'manifest.json');
  const stat=fs.lstatSync(file);
  ensure(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1,'备份说明不可读取。');
  const meta=readJSON(file),src=folder(path.join(dir,'workspace'));
  ensure(meta.id===id&&meta.format==='PlayCraft.Local.Backup.1','备份清单无效。');
  ensure(same(meta.files,inventory(src)),'备份内容有变化，请从另一份完整备份恢复。');
  return {meta,src};
}
function latest(){
  if(!fs.existsSync(archive))return;
  return fs.readdirSync(folder(archive)).filter(id=>validId(id)&&fs.existsSync(path.join(archive,id,'manifest.json'))).sort().at(-1);
}
function restore(id=latest()){
  ensure(id,'没有可恢复的备份。');
  const {meta,src}=load(id);
  const to=path.join(into(restored),stamp());
  copy(src,to,meta.files);
  return {id,to,count:meta.count,size:meta.size,...status(to)};
}
if(require.main===module){
  try{
    const [command,id]=process.argv.slice(2);
    ensure(!command||['--restore','--check'].includes(command),'工作台备份命令无效。');
    if(command==='--check'){
      const {meta}=load(id||latest());
      console.log('备份检查通过，编号 '+meta.id+'，共 '+meta.count+' 个文件。');
    }else if(command==='--restore'){
      const r=restore(id||latest());
      console.log('恢复到新目录，原工程未被修改。\n'+r.to);
    }else {
      const r=backup();
      console.log('已完成独立备份 '+r.id+'\n'+r.dir+'\n共 '+r.projects+' 个工程、'+r.jobs+' 项构建、'+r.count+' 个文件。');
    }
  }catch(e){
    console.error('工作台备份或恢复未完成。'+e.message);process.exitCode=1;
  }
}
module.exports={backup,restore,load,latest,status,inventory};
