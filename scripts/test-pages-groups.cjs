'use strict';
// One real isolated project. Each row is a distinct single-channel export.
// --prepare builds only, --verify=groups-XXXXXX reopens that test workspace.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {once}=require('node:events');
const {unzipSync}=require('fflate');
const root=path.resolve(__dirname,'..');
const sandbox=path.join(root,'.local','pages');
fs.mkdirSync(sandbox,{recursive:true});
assert.equal(fs.realpathSync(sandbox).toLowerCase(),sandbox.toLowerCase());
const flag=process.argv[2]||'';
const reuse=flag.match(/^--verify=(groups-[A-Za-z0-9_-]{6})$/)?.[1];
assert(!flag||flag==='--prepare'||reuse,'只允许从本专项独立目录复查');
const home=reuse?path.join(sandbox,reuse):fs.mkdtempSync(path.join(sandbox,'groups-'));
const marker=path.join(home,'group-test-marker.txt');
const name='月港点灯 · 分组测试';
assert.equal(path.dirname(home),sandbox);
assert(!fs.lstatSync(home).isSymbolicLink());
if(reuse){
  assert.equal(fs.readFileSync(marker,'utf8'),name);
  for(const entry of ['studio.json','builds','projects'])assert(!fs.lstatSync(path.join(home,entry)).isSymbolicLink());
}else fs.writeFileSync(marker,name,{flag:'wx'});
process.env.PLAYCRAFT_HOME=home;
const {createStudio}=require('../server/index.cjs');
const {dirOf,snapshot,home:projectHome}=require('../server/project.cjs');
const {openBrowser}=require('./browser.cjs');
assert.equal(home,projectHome);
const server=createStudio({demo:false});
const report={checks:[],errors:[],builds:[],selections:[],filters:[],viewports:[]};
let base,page,browser,step;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const hash=buf=>createHash('sha256').update(buf).digest('hex');
async function request(route,body){
  const options=body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)};
  const response=await fetch(base+route,options);
  const data=await response.json();
  if(!response.ok)throw new Error('HTTP '+response.status+' '+(data.error||route));
  return data;
}
const state=()=>request('/api/state?brief');
const config=i=>({channels:[i%2?'applovin':'google'],buildName:'月港点灯 · 引航 '+String(i).padStart(2,'0'),version:'1.0.'+i});
const active=job=>['queued','running'].includes(job.status);
const start=label=>{step=label;console.log('验证',step)};
const pass=()=>report.checks.push(step);
async function prepare(){
  start('同一独立工程单渠道导出 11 次，逐个核对下载的文件与构建报告');
  const initial=await state();
  let project;
  if(reuse){
    assert.equal(initial.projects.length,1);
    project=initial.projects[0];
    assert.equal(project.name,name);
    assert.equal(project.kind,'moon');
    assert.equal(initial.jobs.length,11);
  }else{
    assert.equal(initial.projects.length,0);
    assert.equal(initial.jobs.length,0);
    project=(await request('/api/projects',{name,kind:'moon',build:false})).project;
  }
  assert.equal(path.dirname(dirOf(project.id)),path.join(home,'projects'));
  const original=snapshot(dirOf(project.id));
  for(let i=1;i<=11;i++){
    const settings=config(i);
    let job=reuse?initial.jobs[11-i]:await request('/api/projects/'+project.id+'/build',{mode:'export',settings});
    const until=Date.now()+12*60*1000;
    while(active(job)){
      assert(Date.now()<until,'导出超时 '+job.id);
      await delay(900);
      job=(await state()).jobs.find(val=>val.id===job.id);
    }
    assert.equal(job.projectId,project.id);
    assert.equal(job.mode,'export');
    assert.equal(job.status,'success',job.error);
    assert.equal(job.artifacts.length,1);
    assert(!job.partial);
    assert.equal(job.sourceHash,original);
    assert.equal(job.settings.buildName,settings.buildName);
    assert.equal(job.settings.version,settings.version);
    assert.deepEqual(job.settings.channels,settings.channels);
    const file=job.artifacts[0];
    assert.equal(file.id,settings.channels[0]);
    const response=await fetch(base+'/api/jobs/'+job.id+'/download/'+file.id);
    assert(response.ok);
    const buffer=Buffer.from(await response.arrayBuffer());
    assert.equal(buffer.length,file.bytes);
    assert.equal(hash(buffer),file.sha256);
    assert(file.bytes>1024);
    if(file.format==='zip')assert(Object.keys(unzipSync(buffer)).some(file=>/\.html$/i.test(file)));
    else assert(/<html/i.test(buffer.toString('utf8')));
    report.builds.push({number:i,id:job.id,created:job.created,channel:file.id,buildName:settings.buildName,
      version:settings.version,format:file.format,bytes:file.bytes,sha256:file.sha256,reused:!!job.reused});
    console.log(i,job.id,file.id,file.bytes,job.reused?'复用已编译的游戏':'编译游戏');
  }
  const last=await state();
  assert.equal(last.projects.length,1);
  assert.equal(last.jobs.length,11);
  assert.equal(snapshot(dirOf(project.id)),original);
  const ids=report.builds.map(item=>item.id);
  assert.equal(new Set(ids).size,11);
  assert.deepEqual(last.jobs.map(job=>job.id),ids.slice().reverse());
  report.project={kind:project.kind,sourceHash:original,settingsUsed:11,uniqueJobIds:new Set(ids).size,
    sha256Checked:report.builds.length,cacheReused:report.builds.filter(row=>row.reused).length,
    totalBytes:report.builds.reduce((n,item)=>n+item.bytes,0)};
  pass();
  return project;
}
async function verify(project){
  const recent=report.builds.slice().reverse();
  const top=recent.slice(0,10);
  const jobIds=rows=>rows.map(row=>row.id);
  const keys=rows=>rows.map(row=>row.id+':'+row.channel);
  const q=sel=>page.locator(sel);
  const act=(key,value)=>q('[data-pg="'+key+'"]'+(value?'[data-key="'+value+'"]':''));
  const byGroup=r=>q('[data-group="'+r.id+'"]');
  const thead=()=>q('[data-all]');
  const title=r=>q('.pg-group-title[data-key="'+r.id+'"]');
  const groupIds=()=>q('[data-group]').evaluateAll(nodes=>nodes.map(n=>n.dataset.group));
  const expanded=()=>q('[data-select]').evaluateAll(nodes=>nodes.map(n=>n.dataset.select));
  const selected=()=>q('[data-group]:checked').evaluateAll(nodes=>nodes.map(n=>n.dataset.group));
  const same=(a,b)=>assert.deepEqual([...a].sort(),[...b].sort());
  const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const expectRows=async(rows,count=rows.length)=>{
    await q('.pg-playables').waitFor();
    assert.deepEqual(await groupIds(),jobIds(rows));
    assert.equal(Number(await q('.pg-build-summary strong').innerText()),count);
    assert.equal(Number(await q('.pg-count-success strong').innerText()),count);
    assert.equal(await act('more').count(),count>rows.length?1:0);
    assert.deepEqual(await q('.pg-group-title b').allTextContents(),rows.map(row=>row.buildName));
  };
  const selection=async rows=>{
    same(await selected(),jobIds(rows));
    if(rows.length)assert.equal(await act('zip').innerText(),'下载选中 ('+rows.length+')');
    else assert.equal(await act('zip').count(),0);
  };
  const loadAll=async()=>{
    await act('more').click();
    await expectRows(recent);
  };
  const download=async(label,rows)=>{
    await selection(rows);
    const [item]=await Promise.all([page.waitForEvent('download'),act('zip').click()]);
    assert.equal(await item.failure(),null);
    const archive=unzipSync(fs.readFileSync(await item.path()));
    const manifest=JSON.parse(Buffer.from(archive['manifest.json']).toString());
    assert.equal(manifest.length,rows.length);
    assert.equal(Object.keys(archive).length,rows.length+1);
    same(manifest.map(entry=>entry.jobId),jobIds(rows));
    for(const entry of manifest){
      const expected=rows.find(row=>row.id===entry.jobId);
      assert.equal(entry.projectId,project.id);
      assert.equal(entry.channel,expected.channel);
      assert(entry.file.startsWith(expected.id+'/'));
      assert.equal(entry.sha256,expected.sha256);
      assert.equal(hash(archive[entry.file]),expected.sha256);
      assert.equal(archive[entry.file].length,expected.bytes);
    }
    report.selections.push({label,count:rows.length,jobs:jobIds(rows),matchingDigests:rows.length});
    await item.delete();
  };
  const visit=async(width=2552,height=1274)=>{
    await page.setViewportSize({width,height});
    await page.goto(base+'/builds?workspace='+project.id,{waitUntil:'domcontentloaded'});
    await q('.pg-build-table').waitFor();
    await page.evaluate(()=>document.fonts.ready);
    await frame();
  };
  const shot=async file=>page.screenshot({path:path.join(home,file),animations:'disabled'});
  const filters=async(label,rows)=>{
    await expectRows(rows.slice(0,10),rows.length);
    report.filters.push({label,total:rows.length,first:await groupIds(),expanded:await expanded()});
  };
  browser=await openBrowser();
  async function newPage(width,height,touch=false){
    if(page)await page.close();
    page=await browser.newPage({viewport:{width,height},locale:'zh-CN',deviceScaleFactor:1,acceptDownloads:true,
      isMobile:touch,hasTouch:touch});
    page.setDefaultTimeout(13000);
    page.on('pageerror',err=>report.errors.push(err.message));
    page.on('response',r=>{if(r.status()>=400)report.errors.push('HTTP '+r.status()+' '+new URL(r.url()).pathname)});
  }
  await newPage(2552,1274);
  start('首屏总数 11，按新到旧展示 10 组，只展开最新组和唯一的渠道行');
  await visit();
  await expectRows(top,11);
  assert.deepEqual(await expanded(),keys([top[0]]));
  await selection([]);
  await shot('playables-groups-2552.png');
  report.layout=await page.evaluate(()=>{
    const one=css=>document.querySelector(css);
    const rect=node=>{
      const {x,y,width,height}=node.getBoundingClientRect();
      return [x,y,width,height].map(Math.round);
    };
    return {
      viewport:[innerWidth,innerHeight],zoom:devicePixelRatio,stats:rect(one('.pg-stats')),filters:rect(one('.pg-playables .pg-filters')),
      table:rect(one('.pg-build-table')),header:rect(one('.pg-build-table thead')),first:rect(one('.pg-build-header')),
      file:rect(one('.pg-build-file')),groups:[...document.querySelectorAll('.pg-build-header')].map(rect),
      more:rect(one('[data-pg=more]')),footer:rect(one('.pg-footer span')),
      panel:rect(one('.pg-builds')),columns:[...document.querySelectorAll('.pg-build-table th')].map(n=>rect(n)[0]),
      horizontalOverflow:one('.pc-pages').scrollWidth-one('.pc-pages').clientWidth,
      tableOverflow:one('.pg-build-wrap').scrollWidth-one('.pg-build-wrap').clientWidth,
    };
  });
  console.log('布局',report.layout);
  report.firstPage={jobs:await groupIds(),shown:top.length,expanded:await expanded(),total:recent.length,hasMore:true};
  assert.equal(report.layout.horizontalOverflow,0);
  assert.equal(report.layout.tableOverflow,0);
  assert(report.layout.more[1]+report.layout.more[3]<1274);
  const reference={
    stats:[288,115,2222,130],filters:[288,270,2222,36],header:[288,331,2222,47],
    first:[288,378,2222,57],file:[288,435,2222,66],more:[1354,1070,90,36],
    panel:[288,331,2222,807],columns:[288,356,697,975,1192,1340,1464,1637,1835,1959,2108,2331,2430],
  };
  const delta=Object.fromEntries(Object.entries(reference).map(([label,box])=>
    [label,box.map((n,i)=>report.layout[label][i]-n)]));
  const within=Object.values(delta).flat().map(n=>Math.abs(n));
  report.geometry={reference:'docs/evidence/reference/playables-full.jpg',method:'脱敏原图人工读数与 Chromium 1 倍缩放取整后 DOM 外框对照',
    labels:['左缘 X','上沿 Y','宽','高'],columns:'13 列左缘 X',source:reference,delta,
    tolerance:4,measured:within.length,passed:within.filter(x=>x<=4).length,maxDelta:Math.max(...within),
    excluded:'原站第六、第九组带重跑图标，影响后续行位置。不同状态及遮挡区域未纳入测点。'};
  assert(report.geometry.maxDelta<=4,'请核对表格与加载更多的同尺寸布局');
  pass();

  start('首屏全选下载恰好包含已加载的 10 组');
  await thead().check();
  await download('首屏全选',top);
  pass();

  start('加载更多后无重复或缺失，原 10 组保持勾选，新增组默认未选');
  await loadAll();
  assert.deepEqual(await expanded(),keys([top[0]]));
  await selection(top);
  assert(await thead().evaluate(el=>el.indeterminate));
  assert(!await byGroup(recent[10]).isChecked());
  await byGroup(recent[10]).check();
  assert(await thead().isChecked());
  await download('全部加载后勾选末组',recent);
  await thead().uncheck();
  await selection([]);
  report.loaded={jobs:await groupIds(),shown:11,distinct:new Set(await groupIds()).size,hasMore:false};
  pass();

  start('分组与渠道行勾选同步，折叠后仍能跨首尾下载');
  await byGroup(recent[0]).check();
  assert(await q('[data-select]').first().isChecked());
  await title(recent[10]).click();
  await q('[data-select="'+keys([recent[10]])[0]+'"]').check();
  await title(recent[0]).click();
  await title(recent[10]).click();
  assert.deepEqual(await expanded(),[]);
  await download('首尾两组折叠', [recent[0],recent[10]]);
  await act('clear-selection').click();
  pass();

  start('渠道筛选排除已隐藏选择，导出清单与筛选范围一致');
  const google=recent.filter(r=>r.channel==='google');
  const app=recent.filter(r=>r.channel==='applovin');
  await byGroup(app[0]).check();
  await byGroup(google[0]).check();
  await q('[name=platform]').selectOption('google');
  await filters('Google',google);
  assert.deepEqual(await expanded(),keys([google[0]]));
  await download('保留筛选内一组',[google[0]]);
  await thead().check();
  await download('全部 Google',google);
  await q('[name=platform]').selectOption('applovin');
  await filters('AppLovin',app);
  await selection([]);
  await q('[name=platform]').selectOption('');
  await filters('全部渠道',recent);
  pass();

  start('同渠道筛选后的本机分享只包含剩余选择，撤回后列表为空');
  await byGroup(app[0]).check();
  await byGroup(google[0]).check();
  await q('[name=platform]').selectOption('applovin');
  await selection([app[0]]);
  const dialog=()=>q('dialog.pg-dialog[open]').last();
  const submit=()=>dialog().locator('[type=submit]').click();
  const shares=async()=>(await request('/api/projects/'+project.id+'/pages/shares')).shares;
  assert.deepEqual(await shares(),[]);
  await act('share').click();
  assert.equal(await dialog().locator('.pg-list > span').count(),1);
  await submit();
  await dialog().locator('[aria-label=本机分享链接]').waitFor();
  const records=await shares();
  assert.equal(records.length,1);
  assert.equal(records[0].items.length,1);
  assert.equal(records[0].items[0].jobId,app[0].id);
  assert.equal(records[0].items[0].channel,app[0].channel);
  await page.keyboard.press('Escape');
  await act('shares').click();
  await act('revoke').click();
  await submit();
  await dialog().getByText('暂无分享').waitFor();
  await page.keyboard.press('Escape');
  assert.deepEqual(await shares(),[]);
  report.localShare={count:1,channel:app[0].channel,jobId:app[0].id,revoked:true};
  await q('[name=platform]').selectOption('');
  pass();

  start('按名称和构建编号查找未加载的第 11 组，组合条件和清除后总量正确');
  const oldest=recent.at(-1);
  await q('[data-filter=name]').fill(oldest.buildName);
  await filters('完整创意名',[oldest]);
  assert.deepEqual(await expanded(),keys([oldest]));
  await q('[data-filter=search]').fill(oldest.id);
  await filters('创意名和构建编号',[oldest]);
  await q('[name=platform]').selectOption('google');
  await filters('不匹配的渠道',[]);
  await q('.pg-builds .pg-empty').waitFor();
  await act('reset').click();
  await filters('清除筛选',recent);
  pass();

  start('统计按钮与状态过滤联动，切换工作区范围恢复十组分页');
  await act('stats','failed').click();
  await filters('失败',[]);
  await act('stats','success').click();
  await filters('成功',recent);
  await act('stats','success').click();
  await loadAll();
  await byGroup(recent[10]).check();
  await act('scope','team').click();
  await filters('团队构建',recent);
  await selection([]);
  await act('scope','mine').click();
  await loadAll();
  await filtersWithRefresh();
  pass();

  start('网格模式按独立创意名称识别 11 组，切回表格后保留首尾选择');
  const cache=path.join(home,'playtest',project.id);
  const cached=fs.existsSync(cache)?fs.readdirSync(cache).filter(f=>/^cover-.*\.jpg$/.test(f)).length:0;
  const fetching=new Set(),seen=new Set();
  let peak=0;
  page.on('request',r=>{
    const url=new URL(r.url());
    if(!url.pathname.endsWith('/playtest/cover'))return;
    fetching.add(r);
    seen.add(url.searchParams.get('job'));
    peak=Math.max(peak,fetching.size);
  });
  page.on('requestfinished',r=>fetching.delete(r));
  page.on('requestfailed',r=>fetching.delete(r));
  await act('view','grid').click();
  const grid=q('.pg-build-card');
  assert.deepEqual(await grid.locator('h3').allTextContents(),recent.map(row=>row.buildName));
  assert.deepEqual(await grid.locator('[data-select]').evaluateAll(nodes=>nodes.map(n=>n.dataset.select)),keys(recent));
  await grid.first().locator('[data-select]').check();
  await grid.last().locator('[data-select]').check();
  const pendingWhenLeaving=fetching.size;
  await act('view','table').click();
  await expectRows(recent);
  const started=performance.now();
  await download('网格切换后首尾组',[recent[0],oldest]);
  const elapsedMs=Math.round(performance.now()-started);
  await act('clear-selection').click();
  pass();

  start('真实封面队列并发不超过两张，切换过程中允许下载，回到网格可读到全部 11 张');
  await act('view','grid').click();
  await grid.locator('.pg-build-cover img').nth(10).waitFor({state:'visible',timeout:120000});
  assert(await grid.locator('.pg-build-cover img').evaluateAll(nodes=>nodes.every(n=>n.complete&&n.naturalWidth>0)));
  const imageJobs=await grid.locator('.pg-build-cover img').evaluateAll(nodes=>nodes.map(n=>new URL(n.src).searchParams.get('job')));
  assert.deepEqual(imageJobs,jobIds(recent));
  assert(peak>0&&peak<=2,'峰值并发 '+peak);
  assert.equal(seen.size,11);
  report.thumbnails={cachedAtStart:cached,peak,pendingWhenLeaving,selectedZipMs:elapsedMs,rendered:imageJobs.length,matchingJobs:imageJobs};
  console.log('封面并发',report.thumbnails);
  await act('view','table').click();
  await expectRows(recent);
  pass();

  async function filtersWithRefresh(){
    const pending=page.waitForResponse(res=>new URL(res.url()).pathname.endsWith('/pages/list'));
    await act('refresh').click();
    await pending;
    await frame();
    await expectRows(recent);
    await selection([]);
  }

  start('桌面与触屏宽度下表格独立横向滚动，加载更多、切换展开和打开详情均保持对应记录');
  for(const [width,height] of [[1440,900],[390,844]]){
    const touch=width===390;
    if(touch)await newPage(width,height,true);
    const hit=async node=>touch?node.tap():node.click();
    await visit(width,height);
    await expectRows(top,11);
    const wrap=q('.pg-build-wrap');
    const metrics=await page.evaluate(()=>{
      const area=document.querySelector('.pc-pages'),table=document.querySelector('.pg-build-wrap');
      return {viewport:[innerWidth,innerHeight],touchPoints:navigator.maxTouchPoints,pageOverflow:area.scrollWidth-area.clientWidth,tableOverflow:table.scrollWidth-table.clientWidth};
    });
    assert(metrics.tableOverflow>0);
    assert.equal(metrics.pageOverflow,0);
    await wrap.evaluate(el=>{el.scrollLeft=el.scrollWidth});
    await frame();
    if(touch)assert(metrics.touchPoints>0);
    await hit(act('more'));
    await expectRows(recent);
    metrics.offsetAfterLoad=await wrap.evaluate(el=>el.scrollLeft);
    assert(Math.abs(metrics.offsetAfterLoad-metrics.tableOverflow)<=1,'加载更多丢失横向位置');
    await wrap.evaluate(el=>{el.scrollLeft=0});
    await hit(title(oldest));
    assert.deepEqual(await expanded(),keys([top[0],oldest]));
    const row=q('.pg-build-file').last();
    await hit(row.locator('[data-pg=details]').last());
    const modal=q('dialog.pg-dialog[open]').last();
    await modal.getByText('构建详情',{exact:true}).waitFor();
    await modal.getByText(oldest.id,{exact:true}).waitFor();
    await modal.getByText(oldest.sha256,{exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await hit(title(oldest));
    assert.deepEqual(await expanded(),keys([top[0]]));
    report.viewports.push(metrics);
  }
  pass();

  assert.deepEqual(report.errors,[]);
  assert.equal((await state()).jobs.length,11);
  report.checkedAt=new Date().toISOString();
  const out=path.join(root,'docs','evidence','pages');
  fs.mkdirSync(out,{recursive:true});
  fs.copyFileSync(path.join(home,'playables-groups-2552.png'),path.join(out,'playables-groups-2552.png'));
  fs.writeFileSync(path.join(out,'group-test.json'),JSON.stringify(report,null,2)+'\n');
}
async function main(){
  console.log('独立工作区',path.basename(home));
  const ready=once(server,'listening');
  server.listen(0,'127.0.0.1');
  await ready;
  base='http://127.0.0.1:'+server.address().port;
  const project=await prepare();
  if(flag!=='--prepare')await verify(project);
  console.log('完成',path.basename(home),report.checks.length,'项');
}
main().catch(async err=>{
  console.error('失败',step,err,report.errors);
  if(page)await page.screenshot({path:path.join(home,'group-failure.png'),animations:'disabled'}).catch(()=>{});
  process.exitCode=1;
}).finally(async()=>{
  await browser?.close();
  if(server.listening){const closed=once(server,'close');server.stop();server.closeIdleConnections();await closed}
});
