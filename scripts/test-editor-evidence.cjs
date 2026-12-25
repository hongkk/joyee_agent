'use strict';
// Save only reports and panel screenshots from isolated test projects.
// No diagnostics, account details, workspace paths or source archives.
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {openBrowser}=require('./browser.cjs');
const {output,assert}=require('./test-editor-host.cjs');
const root=path.resolve(__dirname,'..');
const refs=process.env.PLAYCRAFT_EDITOR_REFERENCE||path.join(root,'.local','reference');
const dest=path.join(root,'docs','evidence','editor');
const read=name=>fs.readFileSync(path.join(output,name));
const save=(name,body)=>fs.writeFileSync(path.join(dest,name),body);
const json=(name,data)=>save(name,JSON.stringify(data,null,2)+'\n');

async function compare(page,key,title){
  const original=fs.readFileSync(path.join(refs,key+'.jpg')).toString('base64');
  const replica=read(key+'-panel.png').toString('base64');
  await page.setContent(`<!doctype html><html lang="zh-CN"><meta charset=utf-8><title>${title}</title>
    <style>
      *{box-sizing:border-box}body{background:#101521;color:#c6cee3;display:flex;gap:20px;margin:0;padding:0 20px 20px}
      figure{margin:0;width:960px}figcaption{height:60px;display:flex;align-items:center;gap:18px;font:16px 'Microsoft YaHei UI',sans-serif}
      strong{color:#f7faff;font-weight:600}figcaption span{margin-left:auto;color:#96a8c1;font:14px monospace}
      div{position:relative;width:960px;height:1203px;overflow:hidden}img{display:block;position:absolute}
      #original{left:-8px;top:-52px}
    </style>
    <figure><figcaption><strong>PlayCraft 原站</strong>${title}<span>960 × 1203</span></figcaption>
      <div><img id="original" src="data:image/jpeg;base64,${original}" alt="原站内容面板"></div></figure>
    <figure><figcaption><strong>本机实现</strong>${title}<span>960 × 1203</span></figcaption>
      <div><img id="replica" src="data:image/png;base64,${replica}" alt="本机内容面板"></div></figure></html>`);
  await page.evaluate(()=>Promise.all(Array.from(document.images,i=>i.decode())));
  const stats=await page.evaluate(key=>{
    const [original,local]=document.images;
    const dims=Array.from(document.images,i=>[i.naturalWidth,i.naturalHeight]);
    const canvas=document.createElement('canvas');canvas.width=960;canvas.height=1203;
    const c=canvas.getContext('2d',{willReadFrequently:true});
    c.drawImage(original,-8,-52);const a=c.getImageData(0,0,960,1203).data;
    c.clearRect(0,0,960,1203);c.drawImage(local,0,0);const b=c.getImageData(0,0,960,1203).data;
    const measure=(x,y,w,h)=>{
      let total=0,delta=0;
      for(let line=y;line<y+h;line++)for(let col=x;col<x+w;col++){
        const i=4*(line*960+col);
        const dr=Math.abs(a[i]-b[i]),dg=Math.abs(a[i+1]-b[i+1]),db=Math.abs(a[i+2]-b[i+2]);
        total+=dr+dg+db;
        if(Math.max(dr,dg,db)>16)delta++;
      }
      return {x,y,w,h,meanAbsoluteRgbDelta:+(total/(w*h*3)).toFixed(3),pixelsAnyChannelOver16:delta,pixels:w*h};
    };
    return {dims,crop:{x:8,y:52,w:960,h:1203},full:measure(0,0,960,1203),
      controls:key==='files'?measure(0,0,260,330):measure(0,0,960,194),
      center:measure(440,532,340,148)};
  },key);
  assert.deepEqual(stats.dims,[[980,1274],[960,1203]]);
  await page.screenshot({path:path.join(dest,'compare-'+key+'.png')});
  return stats;
}

async function main(){
  fs.mkdirSync(dest,{recursive:true});
  const counted=[];
  for(const [name,count] of [['files',16],['git',15],['integration',13],['shell',7],['batch',8],['sync',10],['bundle',10]]){
    const file=name+'-results.json';
    const list=JSON.parse(read(file));
    assert.equal(list.length,count);
    for(const item of list){
      assert.equal(item.status,'pass',item.title);
      assert(!item.error);
    }
    json(file,list);counted.push(...list);
  }
  const units=execFileSync(process.execPath,['--test','--test-reporter=spec','scripts/test-editor-rules.cjs','test/importer.test.cjs'],
    {cwd:root,windowsHide:true,timeout:180000,encoding:'utf8',env:{...process.env,NO_COLOR:'1'}});
  const results=units.split(/\r?\n/).flatMap(line=>{
    const match=line.match(/^[^\w]*([RP]\d{2} .+) \(([\d.]+)ms\)$/);
    return match?[{title:match[1],ms:Number(match[2]),status:'pass'}]:[];
  }).sort((a,b)=>a.title.localeCompare(b.title));
  assert.equal(results.length,20,'未识别到 20 项单元和接口检查');
  counted.push(...results);json('unit-results.json',results);
  const preview=JSON.parse(read('import-preview.json'));
  assert.equal(preview.status,'success');
  assert.equal(preview.goal,35);assert.equal(preview.turns,15);
  assert.notEqual(preview.boardBefore,preview.boardAfter);
  assert.deepEqual([preview.boardBefore.length,preview.boardAfter.length],[36,36]);
  json('import-preview.json',preview);
  counted.push({title:'B01 ZIP 导入后手动生成预览，并在 Chrome 点击消除',status:'pass',ms:preview.durationMs});
  const bundle=JSON.parse(read('git-bundle-proof.json'));
  assert.equal(bundle.format,'# v2 git bundle');
  assert(bundle.verified&&bundle.unchangedWorkingCopy&&bundle.uncommittedExcluded);
  assert(bundle.allBranchTipsMatch&&bundle.checkoutVerified);
  assert(bundle.branches>=4&&bundle.bytes>0&&bundle.bytes<=128*1048576);
  assert.match(bundle.restoredCommit,/^[a-f0-9]{40}$/);
  json('git-bundle-proof.json',bundle);
  const restored=JSON.parse(read('git-bundle-web-proof.json'));
  assert(restored.allBranchTipsMatch&&restored.allCommitIdsMatch&&restored.unchangedOriginal);
  assert.equal(restored.branches,2);assert.equal(restored.commits,3);assert.equal(restored.builds,0);
  assert.notEqual(restored.defaultBranch,restored.selectedBranch);
  assert.match(restored.head,/^[a-f0-9]{40}$/);
  assert.match(restored.hash,/^[a-f0-9]{64}$/);
  assert.match(restored.tree,/^[a-f0-9]{64}$/);
  assert.equal(restored.tree,restored.restoredTree);
  json('git-bundle-web-proof.json',restored);
  const planned=100;
  assert.equal(new Set(counted.map(r=>r.title.slice(0,3))).size,planned);
  for(const name of [
    'files-panel','git-panel','files-loaded','files-code','edit-conflict','assets-list-narrow','assets-narrow',
    'assets-search','assets-image','assets-audio','assets-video','assets-model','assets-light','assets-history',
    'assets-inspector','git-split','git-unified','git-conflict','git-graph','git-checkpoint','git-binary-narrow',
    'assets-task','assets-batch','import-before','import-after',
    'git-sync-initial','git-sync-review','git-sync-ready','git-sync-fetched','git-sync-diff','git-sync-diverged','git-sync-narrow',
    'git-import-empty','git-import-choice','git-import-confirm','git-import-narrow','git-import-opened'
  ])save(name+'.png',read(name+'.png'));
  const browser=await openBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1980,height:1283},locale:'zh-CN'});
    const comparisons={};
    for(const [key,title] of [['files','资产 · 文件加载中'],['git','版本 · 已备份且无更改']])comparisons[key]=await compare(page,key,title);
    json('visual.json',comparisons);
    const external=[
      {title:'X01 远程 Git 服务推送与拉取',reason:'本地备份、独立裸仓库和可携带备份均已验证。未启用外部 Git 网络传输。'},
      {title:'X02 从远端仓库创建项目',reason:'支持本机项目复制、源码 ZIP 和完整 Git 备份恢复。未接入网络仓库读取服务。'},
      {title:'X03 公网 HTTPS 文件导入',reason:'浏览器和文件服务限制在本机，未配置受控下载代理'},
      {title:'X04 云盘选择器导入',reason:'没有云盘授权或服务商适配器'}
    ].map(item=>({...item,status:'blocked'}));
    json('summary.json',{scope:'本机用例',planned,passed:counted.length,partial:0,failed:0,blocked:0,untested:0,
      includingExternal:{planned:planned+external.length,passed:counted.length,partial:0,failed:0,blocked:external.length,untested:0,external},
      browser:browser.version(),node:process.version,cases:counted});
    console.log('已归档 '+planned+' 项及两组 960 × 1203 原站、本机对照');
    console.log(JSON.stringify(comparisons));
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
