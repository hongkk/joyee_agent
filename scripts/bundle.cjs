'use strict';
// Explicit delivery list. The Windows build reads only a fresh, isolated,
// lockfile-matched npm ci installation. No user workspace or CLI data.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {Zip,ZipDeflate,ZipPassThrough,unzipSync}=require('fflate');
const {root,sha,shortId}=require('../server/project.cjs');
const {version}=require('../package.json');
const lock=require('../package-lock.json');
const release=path.join(root,'release');
const sourceZip='PlayCraft-Local-Studio-v'+version+'.zip';
const winZip=sourceZip.replace(/\.zip$/,'-Win-x64.zip');
const demos=['JellyPop-Cocos-source.zip','JellyPop-6-channels.zip','MoonHarbor-Cocos-source.zip',
  'MoonHarbor-14-channels.zip','Lantern-reference-kit.zip','Lantern-playable.html','PlayCraft-Local-Studio-v0.1.0.zip'];
const launchers=['启动工作台','停止工作台','备份工作区','从备份打开副本','环境检查'].map(name=>name+'.cmd');
const entries=['.gitignore','package.json','package-lock.json','README.md','NOTICE.md',...launchers,
  'server','scripts','portal','skills','templates','web','test','vendor','docs',...demos.map(name=>'release/'+name)];
const manifestName='INSTALL-FILES.json';
function safeName(name,win){
  assert(name.length<400&&!name.startsWith('/')&&!name.includes('\\')&&!name.includes(':')&&
    name.split('/').every(p=>p&&p!=='.'&&p!=='..'&&!p.endsWith('.')&&!p.endsWith(' ')),'无效文件名 '+name);
  assert(!/(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.git|\.ssh|\.aws|\.netrc|\.codex|\.local|\.agents|auth\.json|credentials\.json|id_rsa)(?:\/|$)|\.(?:key|pem|pfx|tmp)$/i.test(name),
    '不允许的安装内容 '+name);
  assert(!/^(workspace|builds|backups|restored)\//.test(name));
  if(!win)assert(!/^node_modules\//.test(name));
  assert(!name.startsWith('release/')||demos.includes(name.slice(8)));
  return name;
}
function verify(file,win=false){
  const bytes=fs.readFileSync(file),files=unzipSync(bytes);
  const manifest=JSON.parse(Buffer.from(files[manifestName]).toString('utf8'));
  assert.equal(manifest.version,version);
  assert.equal(manifest.platform,win?'win32-x64':'source');
  const names=Object.keys(files).filter(n=>n!==manifestName);
  assert.deepEqual(names.sort(),Object.keys(manifest.files).sort());
  for(const name of names){
    safeName(name,win);
    assert.equal(sha(files[name]),manifest.files[name],'成品摘要不一致 '+name);
  }
  for(const name of [...launchers,'package.json','portal/main.js','server/index.cjs','templates/moon/MoonHarbor.ts',
    'docs/界面对照.html','docs/验收导航.html','docs/测试报告.md','docs/功能对照表.md','docs/后端替代与差异.md',
    'server/agent-audit.cjs','server/params-audit.cjs','scripts/verify-docs.cjs',
    'docs/P0验收.html','server/references.cjs','server/reference-package.cjs','server/git-automation.cjs',
    'scripts/verify-p0.cjs','test/fixtures/lantern-playable.html',...demos.map(x=>'release/'+x)])assert(files[name],name+' 缺失');
  if(win)for(const [name,info] of Object.entries(lock.packages)){
    if(name&&!info.optional)assert(files[name+'/package.json'],'未收录 '+name);
  }
  const result={archive:win?winZip:sourceZip,sha256:sha(bytes),bytes:bytes.length,files:names.length+1,
    dependencies:names.filter(n=>n.startsWith('node_modules/')).length};
  return {files,result};
}
function prepare(dir) {
  assert.match(dir,/^install-[a-z0-9-]{6,40}$/i);
  assert(process.platform==='win32'&&process.arch==='x64');
  const location=path.join(root,'.local',dir);
  assert.equal(fs.realpathSync.native(location).toLowerCase(),location.toLowerCase());
  assert.equal(sha(fs.readFileSync(path.join(location,'package-lock.json'))),sha(fs.readFileSync(path.join(root,'package-lock.json'))));
  for(const [name,spec] of Object.entries(lock.packages)){
    if(!name)continue;
    const file=path.join(location,name,'package.json');
    if(spec.optional&&!fs.existsSync(file))continue;
    assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).version,spec.version,name);
  }
  return location;
}
function make(dir) {
  const win=!!dir,modules=win?prepare(dir):null;
  fs.mkdirSync(release,{recursive:true});
  assert.equal(fs.realpathSync.native(release).toLowerCase(),release.toLowerCase());
  const file=path.join(release,win?winZip:sourceZip),partial=file+'.'+shortId()+'.tmp';
  const manifest={version,format:1,platform:win?'win32-x64':'source',files:Object.create(null)};
  const lower=new Set();
  const fd=fs.openSync(partial,'wx');
  let done=false;
  const zip=new Zip((error,chunk,final)=>{
    if(error)throw error;
    for(let offset=0;offset<chunk.length;)offset+=fs.writeSync(fd,chunk,offset,chunk.length-offset);
    if(final)done=true;
  });
  function write(name,bytes){
    safeName(name,win);
    assert(!lower.has(name.toLowerCase()),'重复路径 '+name);lower.add(name.toLowerCase());
    if(name!==manifestName)manifest.files[name]=sha(bytes);
    const entry=/\.(?:jpe?g|png|mp4|zip|tgz|woff2|webp)$/i.test(name)?new ZipPassThrough(name):new ZipDeflate(name,{level:6});
    entry.mtime=new Date(2026,0,1);
    zip.add(entry);entry.push(bytes,true);
  }
  function add(base,name){
    const entry=path.join(base,name);
    const stat=fs.lstatSync(entry);assert(!stat.isSymbolicLink(),'检测到外部链接 '+name);
    if(stat.isDirectory()){
      for(const child of fs.readdirSync(entry).sort())add(base,name+'/'+child);
    }else{
      assert(stat.isFile()&&stat.nlink===1,'检测到特殊文件或硬链接 '+name);
      write(name,fs.readFileSync(entry));
    }
  }
  try{
    for(const name of entries)add(root,name);
    if(win)add(modules,'node_modules');
    write(manifestName,Buffer.from(JSON.stringify(manifest,null,2)+'\n'));zip.end();
    assert(done);
  }finally{fs.closeSync(fd)}
  const {result}=verify(partial,win);
  fs.renameSync(partial,file);
  fs.writeFileSync(file+'.sha256',result.sha256+'  '+path.basename(file)+'\n');
  console.log(JSON.stringify(result));return result;
}
if(require.main===module){
  const arg=process.argv.slice(2)[0]||'';
  if(arg==='--verify'||arg==='--verify-win'){
    const win=arg==='--verify-win';
    console.log(JSON.stringify(verify(path.join(release,win?winZip:sourceZip),win).result));
  }else if(!arg||arg.startsWith('--win='))make(arg.slice(6));
  else throw Error('请运行 npm run bundle，或提供干净安装子目录 --win=install-…');
}
module.exports={verify,make,sourceZip,winZip,entries,launchers,release};
