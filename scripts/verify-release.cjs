'use strict';
// Cross-check both final archives against the source tree. Keep the installation
// receipt outside the ZIP, otherwise writing the receipt would change its digest.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {verify,release,entries,sourceZip,winZip}=require('./bundle.cjs');
const {version}=require('../package.json');
const {root,sha}=require('../server/project.cjs');
const proof=path.join(release,'安装验收.json');
const bytes=name=>fs.readFileSync(path.join(root,name));
const read=filename=>JSON.parse(fs.readFileSync(filename,'utf8'));
function manifest(name,win) {
  const full=path.join(release,name);
  const {files,result}=verify(full,win);
  assert.equal(fs.readFileSync(full+'.sha256','utf8').trim(),result.sha256+'  '+name);
  const listed=JSON.parse(Buffer.from(files['INSTALL-FILES.json']).toString('utf8')).files;
  return {result,items:Object.fromEntries(Object.entries(listed).filter(([n])=>!n.startsWith('node_modules/')))};
}
function sourceFiles(){
  const files=Object.create(null);
  const add=name=>{
    const stat=fs.lstatSync(path.resolve(root,name));
    assert(!stat.isSymbolicLink());
    if(stat.isDirectory()){
      for(const child of fs.readdirSync(path.resolve(root,name)))add(name+'/'+child);
    } else {
      assert(stat.isFile()&&stat.nlink===1);
      files[name]=sha(bytes(name));
    }
  };
  for(const entry of entries)add(entry);
  return Object.fromEntries(Object.entries(files));
}
function loadTest(dir,win) {
  assert((win?/^i-win-[\w-]{6}$/:/^i-src-[\w-]{6}$/).test(dir),'请使用实际的独立安装验收目录名称。');
  const folder=path.join(root,'.local',dir);
  assert.equal(fs.realpathSync.native(folder),folder);
  const report=read(path.join(folder,'summary.json'));
  // Copy only expected public report fields; no environment or log contents.
  const {version,edition,fingerprint,steps,browserErrors,totals,contents,doctor,models,buildMs,backupFiles}=report;
  assert(!/(?:[A-Z]:[\\/]|[\\/]Users[\\/]|\.local[\\/]|auth\.json|Bearer\s)/i.test(JSON.stringify(steps)));
  return {version,edition,fingerprint,steps,browserErrors,totals,contents,doctor,models,buildMs,backupFiles};
}
function checkInstall(report,archive,win) {
  assert.equal(report.version,version);
  assert.equal(report.edition,win?'win-x64':'source');
  assert.equal(report.fingerprint,archive.result.sha256);
  const {files,bytes,dependencies}=archive.result;
  assert.deepEqual(report.totals,{files,bytes,dependencies});
  assert.equal(report.steps.length,9);
  assert.equal(report.browserErrors.length,0);
  assert.equal(report.contents.pairedScreens,34);
  assert.equal(report.contents.records,51);
  assert.equal(report.contents.channels,14);
  assert(report.contents.coreChecks>=180);
  assert(report.contents.p0?.tests>=267);
  assert.equal(report.contents.p0.realTurns,4);
  assert.equal(report.contents.p0.versions,8);
  assert.equal(report.contents.p0.kitHash,sha(fs.readFileSync(path.join(release,'Lantern-reference-kit.zip'))));
  assert(report.doctor>=24&&report.models>0&&report.buildMs>=0&&report.backupFiles>0);
}
const source=manifest(sourceZip,false), win=manifest(winZip,true);
assert.deepEqual(Object.keys(source.items).sort(),Object.keys(win.items).sort());
const actual=sourceFiles();
assert.deepEqual(Object.keys(actual).sort(),Object.keys(source.items).sort());
for(const [name,hash] of Object.entries(actual)){
  assert.equal(source.items[name],hash,'源码版内容不同 '+name);
  assert.equal(win.items[name],hash,'Windows 版内容不同 '+name);
}
assert.equal(source.result.files+win.result.dependencies,win.result.files);
assert.equal(source.result.dependencies,0);
assert(win.result.dependencies>0);
const count=Object.keys(actual).length;
console.log(count+' 个交付文件与两份压缩包逐一相同。Windows 包另含 '+win.result.dependencies+' 个依赖文件。');
const args=process.argv.slice(2);
if(args[0]==='--archives')process.exit(0);
const writing=args.length>0;
assert(!writing||args.length===2,'需同时指定源码版和 Windows 版的独立安装目录名称。');
const receipt=writing?{
  version,verifiedAt:new Date().toISOString(),sourceFiles:count,environment:'Windows x64, Node.js '+process.versions.node,
  scope:'在同一台 Windows 电脑的独立中文路径执行。源码版使用 npm 缓存离线安装，Windows 版附依赖。两版调用本机 Cocos 和已安装的浏览器，读取 Codex 登录及模型状态，没有发送消息或上传成品。',
  source:{name:sourceZip,...loadTest(args[0],false)},
  windows:{name:winZip,...loadTest(args[1],true)}
}:read(proof);
assert.equal(receipt.version,version);assert.equal(receipt.sourceFiles,count);
assert.equal(receipt.source.name,sourceZip);assert.equal(receipt.windows.name,winZip);
checkInstall(receipt.source,source,false);
checkInstall(receipt.windows,win,true);
assert.deepEqual(receipt.source.contents,receipt.windows.contents);
if(writing)fs.writeFileSync(proof,JSON.stringify(receipt,null,2)+'\n');
assert.deepEqual(read(proof),receipt);
console.log('两份 ZIP、SHA-256、文件清单、源码与新目录安装回执相符，两版均通过 9 项 Windows 检查。');
