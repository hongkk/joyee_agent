'use strict';
// Test the actual ZIP and actual Windows launchers, never the owner's studio.
// Run each edition sequentially to avoid sharing an engine compilation cache.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const net=require('node:net'),{spawn,execFileSync}=require('node:child_process');
const {setTimeout:wait}=require('node:timers/promises');
const {verify,sourceZip,winZip,release,launchers}=require('./bundle.cjs');
const {verifyJelly}=require('./qa-jelly.cjs');
const {openBrowser}=require('./browser.cjs');
const {root,sha}=require('../server/project.cjs');
const version=require('../package.json').version;
assert.equal(process.platform,'win32','Windows 才能运行启动脚本验收');
const basename=process.argv.includes('--win')?winZip:sourceZip;
const win=basename===winZip;
const archive=path.join(release,basename);
const target=path.join(root,'.local');
fs.mkdirSync(target,{recursive:true});
const dir=fs.mkdtempSync(path.join(target,win?'i-win-':'i-src-'));
const folder=path.join(dir,'工作台 A');
const home=path.join(folder,'workspace');
fs.mkdirSync(folder);assert.equal(fs.realpathSync.native(folder),folder);
const summary={edition:win?'win-x64':'source',version,steps:[],browserErrors:[]};
const save=()=>fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify(summary,null,2)+'\n');
function pass(name){summary.steps.push(name);save();console.log(name)}
async function freePort(){
  const s=net.createServer();
  return new Promise((resolve,reject)=>{
    s.once('error',reject);
    s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))});
  });
}
async function poll(func,label,live,timeout=155000){
  const end=Date.now()+timeout;
  while(Date.now()<end){
    const ok=await func();if(ok)return ok;
    if(live&&live.ended)throw Error(label+'时启动进程已退出，退出码 '+live.code);
    await wait(420);
  }
  throw Error('等待超时 · '+label);
}
async function query(port,url='health'){
  try{
    const res=await fetch('http://127.0.0.1:'+port+'/api/'+url,{signal:AbortSignal.timeout(6500),headers:{connection:'close'}});
    if(res.ok)return await res.json();
  }catch{}
}
function extract(){
  const {files,result}=verify(archive,win);
  assert(fs.readFileSync(archive+'.sha256','utf8').startsWith(result.sha256+'  '));
  summary.fingerprint=result.sha256;
  summary.totals={dependencies:result.dependencies,files:result.files,bytes:result.bytes};
  for(const [name,bytes] of Object.entries(files)){
    const dest=path.resolve(folder,name);
    assert(dest.startsWith(folder+path.sep));fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,bytes,{flag:'wx'});
  }
  assert(!fs.existsSync(home));assert(!fs.existsSync(path.join(folder,'.local')));
  assert.equal(fs.existsSync(path.join(folder,'node_modules')),win);
}
let item=0;
function launch(index,port,which=home){
  const name=launchers[index];
  assert(name&&/^[\u4e00-\u9fff]+\.cmd$/.test(name));
  assert(which===home||which.startsWith(path.join(folder,'.local','restored')+path.sep));
  const env={...process.env,PLAYCRAFT_HOME:which,PLAYCRAFT_PORT:String(port),
    PLAYCRAFT_NO_OPEN:'1',PLAYCRAFT_NO_PAUSE:'1',npm_config_offline:'true',npm_config_update_notifier:'false'};
  for(const key of Object.keys(env))if(/^PLAYCRAFT_MCP_/i.test(key))delete env[key];
  const child=spawn(path.join(process.env.SystemRoot,'System32','cmd.exe'),['/d','/c',name],{
    cwd:folder,env,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']
  });
  const op={text:'',name,ended:false},seq=++item;
  const log=chunk=>{op.text+=chunk};
  child.stdout.setEncoding('utf8').on('data',log);
  child.stderr.setEncoding('utf8').on('data',log);
  child.once('error',e=>{op.ended=true;op.code=-1;log(e.message)});
  child.once('close',code=>{
    op.ended=true;op.code=code;
    fs.writeFileSync(path.join(dir,String(seq)+'-'+name+'.txt'),op.text);
  });
  return op;
}
async function complete(proc,code=0){
  await poll(()=>proc.ended,proc.name,null,120000);
  assert.equal(proc.code,code,proc.name+' 返回 '+proc.code+'。详情仅保存在独立安装目录。');
  return proc.text;
}
async function stop(op,port,which){
  if(!op||op.ended)return;
  const server=await query(port,'state?brief');
  if(server?.home!==which)return;
  if(server.jobs.some(j=>['running','queued'].includes(j.status)))await poll(async()=>{
    const now=await query(port,'state?brief');return now&&!now.jobs.some(j=>['running','queued'].includes(j.status));
  },'等待构建结束',op);
  assert.match(await complete(launch(1,port,which)),/关闭当前工作区/);
  await complete(op);
  assert(!await query(port));
}
async function run(){
  console.log('独立安装',path.basename(dir),basename);
  extract();
  pass('校验成品 SHA-256 和每个文件，解压至含中文和空格的新路径，工作区为空');
  const port=await freePort(),other=await freePort();
  assert.notEqual(port,other);
  let live,restored,backupPort,backupHome,browser;
  try{
    const lock=path.join(folder,'package-lock.json'),before=sha(fs.readFileSync(lock));
    const health=await complete(launch(4,port));
    assert(health.includes('已登录 ChatGPT'));assert(!health.includes('[!]'));
    summary.doctor=health.split(/\r?\n/).filter(x=>x.startsWith('[OK]')).length;
    assert(summary.doctor>=24);
    assert.equal(sha(fs.readFileSync(lock)),before);
    if(win)assert(!health.includes('正在根据 package-lock.json'));
    else assert(health.includes('正在根据 package-lock.json'));
    const docs=execFileSync(process.execPath,[path.join(folder,'scripts/verify-docs.cjs')],{
      cwd:folder,windowsHide:true,shell:false,encoding:'utf8',timeout:90000,stdio:['ignore','pipe','pipe']
    });
    summary.contents=JSON.parse(docs.split(/\r?\n/)[0]);
    assert.equal(summary.contents.pairedScreens,34);
    assert.equal(summary.contents.channels,14);
    assert.equal(summary.contents.records,51);
    pass(win?'附带依赖可直接用，本机环境检查通过，未走 npm 安装':'使用 npm 本机缓存离线安装，锁文件未改，环境检查全部通过');
    live=launch(0,port);
    const status=await poll(()=>query(port),'工作台',live);
    assert.equal(status.app,'playcraft-local-studio');assert.equal(status.version,version);
    const data=await query(port,'state');
    assert.equal(data.home,home);assert.equal(data.projects.length,1);
    assert.equal(data.jobs.length,1);
    const p=data.projects[0];
    assert.equal(p.kind,'jelly');
    const repo=async port=>query(port,'projects/'+p.id+'/workfiles/git/status');
    const initial=await repo(port);
    assert(initial?.initialized&&initial.available);
    assert.match(initial.head,/^[0-9a-f]{40}$/);
    assert.deepEqual(initial.files,[]);
    pass('双击入口对应的启动脚本建立回环服务，空工作区只创建一个示例和一项构建');
    assert.match(await complete(launch(0,port)),/工作台正在运行/);
    const conflict=await complete(launch(0,other),1);
    assert.match(conflict,/工作区已有服务/);
    assert(!await query(other));
    pass('同端口再次启动重用实例，另一端口不能重复写同一工作区');
    const job=await poll(async()=>{
      const s=await query(port,'state?brief');const job=s?.jobs[0];
      return job&&!['queued','running'].includes(job.status)&&job;
    },'首轮编译',live,260000);
    assert.equal(job.status,'success',job.error);
    assert.equal(job.sourceHash,p.sourceHash);summary.buildMs=job.ended-job.started;
    assert.equal(job.gitCommit,initial.head);
    browser=await openBrowser();
    const page=await browser.newPage({viewport:{width:1600,height:930},locale:'zh-CN'});
    page.setDefaultTimeout(25000);
    page.on('pageerror',e=>summary.browserErrors.push(e.name));
    const visit=async(port,label)=>{
      await page.goto('http://127.0.0.1:'+port+'/agent');
      await page.locator('#chat-input').waitFor();
      const frame=page.locator('iframe[data-job-id="'+job.id+'"][data-ready=true]').first();
      await frame.waitFor();
      const hud=await verifyJelly(page,{frame,goal:28,turns:12,dir,prefix:label});
      assert.equal(hud.remaining,11);
      const cli=await poll(async()=>{
        const c=(await query(port,'projects/'+p.id+'/agent/state'))?.cli;
        return c?.authenticated&&c.models?.length&&c;
      },'读取模型目录',null,45000);
      summary.models=cli.models.length;
      await page.screenshot({path:path.join(dir,label+'.png')});
    };
    await visit(port,'agent');
    await page.locator('input[data-upload]').setInputFiles(path.join(folder,'test','fixtures','lantern-playable.html'));
    await page.locator('.rf-chip').first().waitFor({timeout:65000});
    const references=async port=>(await query(port,'projects/'+p.id+'/references/list')).items;
    const [ref]=await references(port);
    assert.equal(ref.frames.length,4);
    await page.locator('.rf-chip [data-action=reference-edit]').first().click();
    await page.locator('.rf-dialog [data-source]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.rf-dialog').waitFor({state:'hidden'});
    pass('自动 Git 与首构建一致，已读取登录目录，实际试玩 28 颗 12 步后剩 11 步，HTML 导入 4 帧');
    assert.match(await complete(launch(2,port)),/已完成工作区备份/);
    const stash=path.join(folder,'.local','backups');
    const copies=fs.readdirSync(stash);assert.equal(copies.length,1);
    const manifest=JSON.parse(fs.readFileSync(path.join(stash,copies[0],'manifest.json'),'utf8'));
    assert.equal(manifest.projects,1);assert.equal(manifest.jobs,1);
    summary.backupFiles=manifest.count;assert(manifest.count>60);
    pass('已在新安装目录备份源码、历史构建和工程记录，文件清单存在');
    restored=launch(3,port);
    backupPort=Number(await poll(()=>restored.text.match(/127\.0\.0\.1:(\d+)\/agent/)?.[1],'从备份打开副本',restored));
    assert.notEqual(port,backupPort);
    const second=await query(backupPort,'state');
    backupHome=second.home;
    assert.equal(path.dirname(backupHome),path.join(folder,'.local','restored'));
    assert.equal(second.jobs.length,1);assert.equal(second.projects[0].sourceHash,p.sourceHash);
    assert.equal((await repo(backupPort)).head,initial.head);
    assert.deepEqual(await references(backupPort),[ref]);
    const source=await query(backupPort,'projects/'+p.id+'/references/source?id='+ref.id);
    assert.equal(source.text,fs.readFileSync(path.join(folder,'test','fixtures','lantern-playable.html'),'utf8'));
    await visit(backupPort,'restored');
    pass('副本独立启动，保留 Git、参考文件、采样计划与预览，无额外编译，真实点击再次通过');
    await stop(restored,backupPort,backupHome);
    assert.equal((await query(port,'state')).home,home);
    const latest=await query(port,'state');
    assert.equal(latest.projects[0].sourceHash,p.sourceHash);assert.deepEqual(latest.jobs,[job]);
    pass('关闭副本不影响原服务。真实游戏源码与历史记录未改变');
    await browser.close();browser=null;
    await stop(live,port,home);
    live=launch(0,port);
    const reboot=await poll(()=>query(port,'state'),'重启',live);
    assert.equal(reboot.projects[0].sourceHash,p.sourceHash);assert.deepEqual(reboot.jobs,[job]);
    assert.equal((await repo(port)).head,initial.head);
    assert.deepEqual(await references(port),[ref]);
    await stop(live,port,home);
    assert.deepEqual(summary.browserErrors,[]);
    pass('原工作台安全停止、重启、恢复后再停止，未重建项目，未发生页面脚本错误');
  }finally{
    await browser?.close();
    if(backupPort&&backupHome)await stop(restored,backupPort,backupHome);
    await stop(live,port,home);
  }
}
run().catch(e=>{summary.error=e.message.slice(0,400);save();console.error(e.stack.slice(0,550));process.exitCode=1});
