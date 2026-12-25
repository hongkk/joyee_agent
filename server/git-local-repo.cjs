'use strict';
// Git never runs in a project directory. Mirror only data visible to the file
// editor, then apply branch/merge results via the same guarded recovery journal.
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {AppError,assert,sha,home,cache,shortId}=require('./project.cjs');
const {stat,folder,storeDir,projectRoot,relative,scan,getBytes,atomicWrite}=require('./workfiles-io.cjs');
const {capture,applySelection,persistBlob}=require('./workfiles-history.cjs');
const windows=process.platform==='win32';
const gitConfig=[
  '[core]',
  '\trepositoryformatversion = 0',
  '\tbare = false',
  '\tfilemode = false',
  '\tlogallrefupdates = true',
  '\tautocrlf = false',
  '\tsymlinks = false',
  '\tignorecase = '+(windows?'true':'false'),
  ''
].join('\n');
const bareConfig=[
  '[core]', '\trepositoryformatversion = 0', '\tbare = true', '\tsymlinks = false',
  '[receive]', '\tdenyDeletes = true', '\tdenyNonFastForwards = true', '\tfsckObjects = true',
  '[transfer]', '\tfsckObjects = true',
  '[gc]', '\tauto = 0', '[maintenance]', '\tauto = false', '',
].join('\n');

function validBranch(name) {
  assert(typeof name==='string'&&name.length<=128&&name.length>0&&!name.includes('..')&&
    !/^(?:HEAD|FETCH_HEAD|MERGE_HEAD|ORIG_HEAD|CHERRY_PICK_HEAD)$/i.test(name)&&
    name.split('/').every(s=>/^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(s)&&
      !/(?:\.lock|\.)$/i.test(s)&&!/^(?:nul|prn|con|aux|lpt[0-9¹²³]|com[0-9¹²³])(?:\.|$)/i.test(s)),
    '分支名只可包含文字、数字、点、短线、下划线及斜线，不能使用 Git 保留名称');
  return name;
}

function gitLocation(){
  const bin=windows?'git.exe':'git';
  const custom=process.env.PLAYCRAFT_GIT_BIN;
  const candidates=custom?[custom]:(process.env.PATH||'').split(path.delimiter)
    .filter(s=>s&&path.isAbsolute(s)).map(dir=>path.join(dir,bin));
  for(const name of candidates){
    try{
      if(!path.isAbsolute(name))continue;
      const real=fs.realpathSync(name);
      if(!path.relative(home,real).startsWith('..'+path.sep)&&!path.isAbsolute(path.relative(home,real)))continue;
      if(windows&&!/\.exe$/i.test(real))continue;
      fs.accessSync(real,fs.constants.X_OK);
      if(fs.statSync(real).isFile())return real;
    }catch{}
  }
  return null;
}

function cleanEnvironment(bin,repo,tree,empty){
  const pathParts=[path.dirname(bin)];
  const env={};
  for(const key of ['SystemRoot','TEMP','TMP','TMPDIR','WINDIR','COMSPEC','PATHEXT']){
    if(process.env[key])env[key]=process.env[key];
  }
  if(windows&&env.SystemRoot)pathParts.push(path.join(env.SystemRoot,'System32'),env.SystemRoot);
  if(!windows)pathParts.push('/usr/bin','/bin');
  return {
    ...env,
    PATH:pathParts.join(path.delimiter),
    LC_ALL:'C',LANG:'C',HOME:empty,USERPROFILE:empty,XDG_CONFIG_HOME:empty,
    GIT_CONFIG_GLOBAL:windows?'NUL':'/dev/null',GIT_CONFIG_NOSYSTEM:'1',GIT_ATTR_NOSYSTEM:'1',
    GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0',GIT_ALLOW_PROTOCOL:'',
    GIT_NO_REPLACE_OBJECTS:'1',GIT_NO_LAZY_FETCH:'1',GIT_PROTOCOL_FROM_USER:'0',
    GIT_DIR:repo,GIT_WORK_TREE:tree,GIT_LITERAL_PATHSPECS:'1',
    GIT_AUTHOR_NAME:'PlayCraft',GIT_COMMITTER_NAME:'PlayCraft',
    GIT_AUTHOR_EMAIL:'editor@playcraft.invalid',GIT_COMMITTER_EMAIL:'editor@playcraft.invalid',
  };
}

function validateRepo(repo,empty,bare=false){
  assert(fs.readdirSync(empty).length===0,'Git 的隔离配置目录已发生变化，请检查本地工作区',409);
  function visit(dir,prefix){
    for(const name of fs.readdirSync(dir)){
      const filename=path.join(dir,name),rel=prefix+name;
      assert(!/^(?:config\.worktree|objects\/info\/(?:alternates|http-alternates)|commondir|gitdir|info\/(?:attributes|grafts)|modules|worktrees|refs\/replace|\.git)$/i.test(rel),
        '不支持外部 Git 配置或对象，请检查工作区',409);
      if(bare)assert(!/^hooks(?:\/|$)/i.test(rel),'本机独立仓库不允许配置脚本钩子',409);
      const info=stat(filename);
      assert(info,'Git 存储正在变化，请重试',409);
      if(info.isDirectory())visit(filename,rel+'/');
    }
  }
  visit(repo,'');
  const config=path.join(repo,'config'),head=path.join(repo,'HEAD');
  if(!stat(head)){
    assert(fs.readdirSync(repo).length===0,'Git 初始化未完成，请检查本地版本目录',409);
    return false;
  }
  assert(stat(config)?.isFile()&&fs.readFileSync(config,'utf8')===(bare?bareConfig:gitConfig),'Git 配置已被更改，已停止执行命令',409);
  assert(/^ref: refs\/heads\/[^:\r\n]+\n?$/.test(fs.readFileSync(head,'utf8')),'当前版本没有可用分支',409);
  return true;
}

function open(id) {
  return openAt(id,name=>storeDir(id,name));
}

// Bundle verification never shares an object database with a live project.
// Git receives only an empty isolated directory and a validated pack on stdin.
function withValidationRepo(id,task){
  projectRoot(id);
  const parent=folder(cache,true);
  const isolated=fs.mkdtempSync(path.join(parent,'bundle-'));
  try{
    const repo=openAt(id,name=>folder(path.join(isolated,name),true));
    assert(repo.available,'恢复历史包需要先安装本机 Git',503);
    repo.initialize();
    return task(repo);
  }finally{
    assert(path.dirname(isolated)===cache&&/^bundle-[A-Za-z0-9_-]{6}$/.test(path.basename(isolated)),
      '临时校验目录异常',409);
    folder(home);folder(parent);folder(isolated);
    fs.rmSync(isolated,{recursive:true,maxRetries:3});
  }
}

function openAt(id,directory) {
  const bin=gitLocation();
  if(!bin)return {id,available:false,initialized:false};
  const repo=directory('git'),tree=directory('git-tree'),empty=directory('git-empty');
  const initialized=validateRepo(repo,empty);
  const env=cleanEnvironment(bin,repo,tree,empty);
  const bare=path.join(path.dirname(repo),'git-bare');
  const safePath=s=>s.replaceAll('\\','/');
  const options=[
    '--no-pager',
    '-c','core.hooksPath='+safePath(empty),
    '-c','core.attributesFile='+safePath(path.join(empty,'attributes')),
    '-c','core.excludesFile='+safePath(path.join(empty,'ignore')),
    '-c','core.fsmonitor=false','-c','core.protectNTFS=true','-c','core.quotePath=false',
    '-c','core.safecrlf=false','-c','core.autocrlf=false','-c','core.symlinks=false',
    '-c','credential.interactive=never','-c','commit.gpgSign=false','-c','protocol.allow=never',
    '-c','submodule.recurse=false','-c','gc.auto=0','-c','maintenance.auto=false',
    '-c','fetch.fsckObjects=true','-c','transfer.fsckObjects=true',
  ];
  // Program and options are controlled here; no shell command, user script,
  // credential helper, external transport, or remote URL is accepted.
  function execute(args,environment,{input,allow=[],message,maxBuffer=32*1024*1024}={},onClosedTimeout){
    // Large approved texture batches can contain thousands of distinct blobs.
    // Only the two NUL-delimited index operations get extra time.
    const bulk=Buffer.isBuffer(input)&&input.length>8192&&args.includes('--pathspec-from-file=-')&&
      args.includes('--pathspec-file-nul')&&(args[0]==='add'||args[0]==='restore'&&args.includes('--staged'));
    const result=spawnSync(bin,[...options,...args],{
      input,env:environment,cwd:tree,shell:false,windowsHide:true,timeout:bulk?90000:20000,maxBuffer,
      stdio:['pipe','pipe','pipe'],
    });
    const err=result.error;
    if(err?.code==='ENOBUFS')throw new AppError('Git 输出过大，请选择单个文件查看',413);
    if(err?.code==='ETIMEDOUT'){
      if(result.pid>0&&(Number.isInteger(result.status)||result.signal))onClosedTimeout?.();
      throw new AppError('Git 操作超时，请稍后重试',504);
    }
    if(err)throw new AppError('不能启动本机 Git，请检查安装和文件权限',503);
    if(result.status!==0&&!allow.includes(result.status)){
      const detail=result.stderr?.toString('utf8')||'';
      if(environment.GIT_ALLOW_PROTOCOL==='file'&&/NtCreateDirectoryObject\(.*msys-.*\).*0xC0000022/i.test(detail)){
        const blocked=new AppError('当前 Windows 运行环境禁止 Git for Windows 启动本机传输，可先下载历史备份。',503);
        blocked.localGitTransportBlocked=true;
        throw blocked;
      }
      if(/would be overwritten|not up to date/i.test(detail))throw new AppError('工程有尚未保存的更改，请先提交或还原',409);
      if(/index\.lock|cannot lock ref/i.test(detail))throw new AppError('版本库暂时被占用，请稍后重试',409);
      throw new AppError(message||'本地版本操作未完成，请检查 Git 版本、仓库状态和路径',409);
    }
    return {code:result.status,data:result.stdout,text:()=>result.stdout.toString('utf8')};
  }
  const run=(args,opts)=>execute(args,env,opts);
  // The temporary index lives beside, never in, the mirrored work tree.
  // Its name, lifetime and environment are entirely server-controlled.
  function withIndex(action){
    const file=path.join(path.dirname(repo),'git-index-'+shortId());
    const lock=file+'.lock';
    assert(!stat(file)&&!stat(lock),'临时索引被占用，请重试',409);
    try{
      return action((args,opts)=>{
        assert(!stat(lock),'临时索引被占用，请重试',409);
        return execute(args,{...env,GIT_INDEX_FILE:file},opts,()=>{
          // spawnSync has reported child exit. Never remove .git/index.lock,
          // a pre-existing lock or a lock for any other temporary index.
          if(stat(lock)?.isFile())fs.unlinkSync(lock);
        });
      });
    }finally{
      if(stat(file)?.isFile())fs.unlinkSync(file);
    }
  }
  const runBare=(args,opts)=>{
    const isolated={...env,GIT_DIR:bare};
    delete isolated.GIT_WORK_TREE;
    return execute(args,isolated,opts);
  };
  function bareReady(){
    assert(windows?/^[a-z]:[\\/]/i.test(bare):!bare.startsWith('//'),'只支持本机工作区中的独立仓库',409);
    if(!stat(bare))return false;
    folder(bare);
    return validateRepo(bare,empty,true);
  }
  function initBare(branch){
    validBranch(branch);
    assert(!bareReady(),'本工程已启用独立仓库',409);
    folder(bare,true);
    runBare(['init','--bare','--quiet','--initial-branch='+branch,'--template='+safePath(empty)],
      {message:'无法初始化独立仓库，请检查本机 Git 版本和写入权限'});
    const config=path.join(bare,'config');
    assert(stat(config)?.isFile(),'独立仓库初始化失败',409);
    atomicWrite(config,Buffer.from(bareConfig),sha(fs.readFileSync(config)));
    assert(bareReady(),'本机独立仓库尚未就绪',409);
  }
  function bareInfo(branch){
    const ref='refs/heads/'+validBranch(branch);
    if(!bareReady())return {initialized:false,remoteHead:null};
    const rows=runBare(['for-each-ref','--format=%(refname)%00%(objectname)%00%(objecttype)',ref]).text().trimEnd();
    const found=rows.split('\n').map(s=>s.split('\0')).find(r=>r[0]===ref);
    assert(!found||(found[2]==='commit'&&/^[a-f0-9]{40}$/.test(found[1])),'本机独立仓库分支记录不可用',409);
    return {initialized:true,remoteHead:found?.[1]||null};
  }
  // The only transport destination is a literal sibling of the controlled
  // mirror. Never derive the destination, Git options or executable from a
  // request. Neither project configuration nor user Git configuration is used.
  function pushBare(branch,head){
    const ref='refs/heads/'+validBranch(branch);
    assert(typeof head==='string'&&/^[a-f0-9]{40}$/.test(head),'请选择有效的本地提交');
    assert(bareReady(),'请先启用独立仓库',409);
    return execute(['push','--no-verify','--no-recurse-submodules','--atomic','--quiet','--','../git-bare',head+':'+ref],
      {...env,GIT_ALLOW_PROTOCOL:'file'},{message:'本机推送未完成，请获取最新提交，并检查分支是否需要合并'});
  }
  function fetchBare(branch){
    const ref='refs/heads/'+validBranch(branch);
    assert(bareReady(),'请先启用独立仓库',409);
    return execute(['fetch','--quiet','--no-tags','--no-recurse-submodules','--','../git-bare',ref],
      {...env,GIT_ALLOW_PROTOCOL:'file'},{message:'获取失败，请检查独立仓库分支和当前工作区状态'});
  }
  function initialize(){
    assert(!initialized,'本工程已初始化版本库',409);
    run(['init','--quiet','--initial-branch=main','--template='+safePath(empty)],{message:'初始化失败，请使用 Git 2.28 或更新版本'});
    const config=path.join(repo,'config');
    assert(stat(config)?.isFile(),'初始化失败，未找到本地仓库配置',409);
    atomicWrite(config,Buffer.from(gitConfig),sha(fs.readFileSync(config)));
    validateRepo(repo,empty);
  }
  return {id,bin,repo,tree,run,withIndex,initialize,available:true,initialized,initBare,bareInfo,pushBare,fetchBare};
}

function inspectMirror(tree){
  const files=new Map(),directories=new Map();
  function visit(dir,prefix){
    for(const name of fs.readdirSync(dir)){
      const file=path.join(dir,name),s=stat(file),rel=prefix+name;
      assert(s,'版本目录正在变化，请重试',409);
      if(s.isDirectory()){
        relative(rel,'directory');
        directories.set(rel,{path:rel,type:'directory',file});
        visit(file,rel+'/');
      }else{
        relative(rel,'file');
        const bytes=fs.readFileSync(file);
        files.set(rel,{path:rel,type:'file',file,etag:sha(bytes)});
      }
    }
  }
  visit(tree,'');
  return {files,directories};
}

function ensureParent(tree,rel){
  const parts=relative(rel,'file').split('/');
  let dir=tree;
  for(const part of parts.slice(0,-1))dir=folder(path.join(dir,part),true);
  return path.join(dir,parts.at(-1));
}

function hydrate(g){
  const current=inspectMirror(g.tree);
  const inventory=scan(g.id);
  const wanted=new Map(inventory.files.map(e=>[e.path,e]));
  for(const [name,old] of current.files){
    if(wanted.get(name)?.type!=='file')fs.unlinkSync(old.file);
  }
  for(const [name,old] of [...current.directories].reverse()){
    if(wanted.get(name)?.type!=='directory')fs.rmdirSync(old.file);
  }
  for(const entry of inventory.files){
    const {path:rel,etag}=entry;
    if(entry.type!=='file'||current.files.get(rel)?.etag===etag)continue;
    const file=ensureParent(g.tree,rel);
    const {data,entry:fresh}=getBytes(g.id,rel);
    assert(fresh.etag===etag,'文件已修改，请刷新后重试',409);
    atomicWrite(file,data,current.files.get(rel)?.etag||null);
  }
  g.source=inventory;
  return inventory;
}

function updateMirrorFile(g,rel,bytes){
  const {files}=inspectMirror(g.tree);
  const old=files.get(rel);
  if(bytes===null){
    if(old)fs.unlinkSync(old.file);
  }else{
    atomicWrite(ensureParent(g.tree,rel),bytes,old?.etag||null);
  }
}

// Git switches its private worktree first. A failed publish (for example a
// locked Windows file) must restore not only project bytes, but also the HEAD,
// index and in-progress merge state seen by the version panel.
function rememberControls(g,branch){
  const head='refs/heads/'+branch;
  const names=['HEAD',head,'logs/HEAD','logs/'+head,'index','ORIG_HEAD','AUTO_MERGE',
    'MERGE_HEAD','MERGE_MODE','MERGE_MSG','MERGE_AUTOSTASH','MERGE_RR','COMMIT_EDITMSG','SQUASH_MSG'];
  const original=new Map();
  for(const name of names){
    const file=path.join(g.repo,name);
    assert(file.startsWith(g.repo+path.sep),'版本目录无效',409);
    original.set(file,stat(file)?fs.readFileSync(file):null);
  }
  return ()=>{
    for(const [file,bytes] of original){
      const latest=stat(file)?fs.readFileSync(file):null;
      if(bytes===null){
        if(latest)fs.unlinkSync(file);
      }else if(!latest||!latest.equals(bytes)){
        atomicWrite(file,bytes,latest?sha(latest):null);
      }
    }
  };
}
function publish(g,saved){
  const before=new Map(saved.entries.filter(e=>e.type==='file').map(e=>[e.path,e]));
  const mirror=inspectMirror(g.tree);
  const changed=[...new Set([...mirror.files.keys(),...before.keys()])].filter(name=>
    before.get(name)?.etag!==mirror.files.get(name)?.etag);
  if(changed.length){
    for(const name of changed){
      const fresh=mirror.files.get(name);
      if(fresh){
        const data=fs.readFileSync(fresh.file);
        assert(sha(data)===fresh.etag,'版本目录正在变化，请重试',409);
        persistBlob(g.id,data);
      }
    }
    const wanted={entries:[...mirror.directories.values(),...mirror.files.values()]};
    applySelection(g.id,saved,wanted,changed);
  }
}

function reconcile(g,label,branch,change){
  const saved=capture(g.id,{label,kind:'git'});
  assert(g.source?.sourceHash===saved.sourceHash,'源码已改变，请刷新后重试',409);
  const rollback=rememberControls(g,branch);
  try{
    change();
    publish(g,saved);
  }catch(err){
    try{
      rollback();
      hydrate(g);
    }catch{
      throw new AppError('Git 工作区未能完全恢复，请检查版本目录及工程检查点 '+saved.id,409);
    }
    throw err;
  }
  return saved.id;
}

module.exports={open,hydrate,reconcile,updateMirrorFile,validBranch,withValidationRepo,gitLocation};
