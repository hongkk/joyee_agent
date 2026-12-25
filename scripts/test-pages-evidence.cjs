'use strict';
// Compare matched full desktop screenshots offline. Content, workspace names and
// thumbnails are intentionally different. Only fixed layout landmarks count.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {openBrowser}=require('./browser.cjs');

const base=path.resolve(__dirname,'..');
const source=path.join(base,'.local','pages','evidence');
const destination=path.join(base,'docs','evidence','pages');
const read=name=>JSON.parse(fs.readFileSync(path.join(source,name),'utf8'));
const plan=[
  ['inspiration','灵感',[96,138],[269,321],[301,128]],
  ['gallery','Remix 画廊',[143,176],[199,238],[313,167]],
  ['docs','文档入口',[104,162],[238,293],[607,194]],
  ['remixes','我的 Remixes',[92,123],[217,283],[407,210]],
  // The center of the stats card contains redacted account data in the reference.
  ['playables','我的 Playables',[252,285],[316,360],[611,121]],
  ['feedback','我的反馈',[102,140],[180,225],[460,274]],
];
function reference(id) {
  const filename=(id==='remixes'?'remix':id)+'-full.jpg';
  // Prefer the public, redacted images. Only coordinates are exported here.
  return [path.join(base,'docs','evidence','reference'),path.join(base,'.local','reference')]
    .map(folder=>path.join(folder,filename)).find(file=>fs.existsSync(file));
}
async function measure(page,file,row) {
  const mime=file.endsWith('.png')?'image/png':'image/jpeg';
  const image='data:'+mime+';base64,'+fs.readFileSync(file).toString('base64');
  return page.evaluate(async({image,row})=>{
    const input=new Image();
    input.src=image;
    await input.decode();
    const canvas=document.createElement('canvas');
    canvas.width=input.width;
    canvas.height=input.height;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(input,0,0);
    const pixels=ctx.getImageData(0,0,input.width,input.height).data;
    const rgb=(x,y)=>Array.from(pixels.slice(4*(input.width*y+x),4*(input.width*y+x)+3));
    const [id,,filterArea,contentArea,sample]=row;
    const title=[];
    for(let y=24;y<70;y++)for(let x=276;x<610;x++){
      if(rgb(x,y)[1]>170)title.push([x,y]);
    }
    if(!title.length)throw new Error('标题无法识别 '+id);
    const boundary=([min,max],falling=false)=>{
      // Detect a horizontal contrast edge where most of a span differs from
      // the page background. Use the shifted column after the folders panel.
      const left=id==='remixes'?600:310;
      for(let y=min;y<max;y++){
        let count=0;
        for(let x=left;x<left+118;x++)if(rgb(x,y)[1]>=20)count++;
        if(falling ? count<=65 : count>65)return y;
      }
      return null;
    };
    const titleX=title.map(x=>x[0]),titleY=title.map(x=>x[1]);
    return {size:[input.width,input.height],points:[Math.min(...titleX),Math.min(...titleY),
      Math.max(...titleX),boundary(filterArea),boundary(contentArea,id==='docs')],sample:rgb(...sample)};
  },{image,row});
}
async function main() {
  const result=read('result.json');
  assert.equal(result.mode,'evidence');
  assert.equal(result.failed,null);
  assert.deepEqual(result.errors,[]);
  assert.equal(Object.keys(result.geometry).length,18);
  const video=read('video.json'),history=read('history.json'),quick=read('quick.json'),touch=read('touch.json');
  assert.equal(touch.checks.length,6);
  assert.deepEqual(touch.errors,[]);
  assert(touch.dialogs.every(item=>item.inside && item.overflow<=1));
  assert.equal(video.durations.length,3);
  assert.deepEqual(video.errors,[]);
  assert.equal(history.verified,true);
  assert.equal(quick.status,'success');
  const moon=read('moon.json');
  assert.equal(moon.checks.length,6);
  assert.equal(moon.layouts.length,1);
  assert.equal(moon.designSubmissions,0);
  assert.deepEqual(moon.errors,[]);
  assert.equal(moon.created.status,'success');
  assert.equal(moon.created.kind,'moon');
  assert.equal(moon.source.before,moon.source.after);
  assert.equal(moon.source.beforeBuild,moon.source.afterBuild);
  assert.equal(moon.source.settingsUnchanged,true);
  assert.equal(moon.frames.find(x=>x.name==='loss').retry,true);
  assert.equal(moon.frames.find(x=>x.name==='retry').retry,false);
  assert.equal(moon.frames.at(-1).lights,'111111');
  const galleryEmpty={
    labels:['左缘 X','顶缘 Y','宽','高'],
    method:'原站脱敏截图人工取整，和相同窗口下本机 DOM 边界对照。表格仅列本次空态，不重复计入六页测点。',
    reference:{filters:[288,776,2222,36],empty:[288,845,2222,385],icon:[1351,925,96,96],action:[1313,1114,172,36]},
    local:moon.empty,tolerance:4,
  };
  galleryEmpty.maxDelta=Math.max(...Object.entries(galleryEmpty.reference).flatMap(([key,box])=>
    box.map((v,i)=>Math.abs(v-galleryEmpty.local[key][i]))));
  assert(galleryEmpty.maxDelta<=galleryEmpty.tolerance,'请复核画廊空态与参考图的差距');
  const units=fs.readFileSync(path.join(source,'unit.log'),'utf8');
  assert.match(units,/fail 0/);
  const testCount=Number(units.match(/tests (\d+)/)?.[1]);
  assert(testCount&&units.includes('pass '+testCount));
  const samples=[];
  const browser=await openBrowser();
  try{
    const page=await browser.newPage();
    for(const row of plan) {
      const [id,name,,,at]=row;
      const ref=reference(id);
      assert(ref,'缺少 2552×1274 参考图 '+id);
      const original=await measure(page,ref,row);
      const file=id==='gallery'?'gallery-empty-2552.png':id+'-2552.png';
      const historical=id==='playables'&&fs.existsSync(path.join(destination,file));
      const local=await measure(page,path.join(historical?destination:source,file),row);
      for(const it of [original,local]) {
        assert.deepEqual(it.size,[2552,1274]);
        assert(!it.points.includes(null),'无法检测边界 '+id+' '+JSON.stringify(it));
      }
      const difference=(key)=>local[key].map((p,i)=>p-original[key][i]);
      const delta=difference('points');
      const colorError=Math.max(...difference('sample').map(Math.abs));
      samples.push({id,name,original,local,delta,within4px:delta.filter(n=>Math.abs(n)<=4).length,
        at,colorError,within5rgb:colorError<=5});
      console.log(id,original.points,local.points,'RGB 最大通道差',colorError);
    }
  }finally{await browser.close()}
  const metrics={
    viewport:[2552,1274],scale:1,
    labels:['标题左缘 X','标题顶缘 Y','标题右缘 X','筛选栏顶缘 Y（文档为卡片上沿）','首项顶缘 Y（文档为卡片下沿）'],
    method:'按标题亮色文字边界和面板横向对比边缘测量。色值单点取样。不同数据源、字体渲染和内容图片未纳入。仅用于布局核对。',
    layout:{measured:samples.length*5,tolerance:4,passed:samples.reduce((s,x)=>s+x.within4px,0)},
    colors:{measured:samples.length,tolerance:5,passed:samples.filter(x=>x.within5rgb).length},
    checks:{units:testCount,layouts:Object.keys(result.geometry).length+moon.layouts.length,
      browser:result.checks.length-Object.keys(result.geometry).length+moon.checks.length,
      touch:touch.checks.length,dedicated:['history','quick','video']},
    galleryEmpty,
    samples,
  };
  console.log(metrics.layout,metrics.colors,metrics.checks);
  if(process.argv.includes('--check'))return;
  fs.mkdirSync(destination,{recursive:true});
  const screens=plan.flatMap(([id])=>[2552,1440,390].map(width=>id+'-'+width+'.png'));
  const walkthrough=['annotations','calendar','docs-guide','feedback-list','feedback-new','folder','history','idea-detail',
    'quick','reference','reference-draft','idea-draft','save-remix','video-detail','video-list',
    'gallery-empty-2552','gallery-team-2552','gallery-team-1440','gallery-team-390','docs-moon','docs-design',
    'moon-create','moon-play','moon-loss','moon-win'];
  for(const file of [...screens,...walkthrough.map(x=>x+'.png'),'result.json','history.json','video.json','quick.json','moon.json','touch.json','touch-detail.png','unit.log']){
    const src=path.join(source,file);
    // Keep the earlier gallery and single-group Playables samples. The new
    // captures are generated by test-pages-moon.cjs and test-pages-groups.cjs.
    if(/^(gallery|playables)-\d+\.png$/.test(file)&&fs.existsSync(path.join(destination,file)))continue;
    assert(fs.lstatSync(src).isFile(),file);
    fs.copyFileSync(src,path.join(destination,file));
  }
  fs.writeFileSync(path.join(destination,'metrics.json'),JSON.stringify(metrics,null,2)+'\n');
}
main().catch(err=>{console.error(err);process.exitCode=1});
