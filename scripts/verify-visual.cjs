'use strict';
// Runs offline. The reference JPEGs are already privacy-masked. No pixels are
// modified here. Resizing is not allowed when measuring the matched regions.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {createHash}=require('node:crypto');
const {openBrowser}=require('./browser.cjs');
const dir=path.resolve(__dirname,'../docs/evidence');
const read=p=>fs.readFileSync(path.join(dir,p));
const sha=b=>createHash('sha256').update(b).digest('hex');
const pairs=JSON.parse(read('reference/pairs.json')),index=JSON.parse(read('reference/mask.json'));
async function main(){
  assert.equal(pairs.length,index.length);assert.equal(new Set(pairs.map(p=>p.ref)).size,index.length);
  const browser=await openBrowser();
  const rows=[];
  try{
    const page=await browser.newPage();
    for(const {ref,path:local,label} of pairs){
      const original=read('reference/'+ref+'.jpg'),png=read(local);
      const spec=index.find(x=>x.name===ref),{width,height,masks}=spec;
      assert.equal(png.readUInt32BE(16),width,ref+' 宽度');
      assert.equal(png.readUInt32BE(20),height,ref+' 高度');
      const stats=await page.evaluate(async({a,b,width,height,masks})=>{
        const pixels=async url=>{
          const im=new Image();im.src=url;await im.decode();
          if(im.naturalWidth!==width||im.naturalHeight!==height)throw Error('参考图尺寸不符');
          const c=document.createElement('canvas');c.width=width;c.height=height;
          const g=c.getContext('2d');g.drawImage(im,0,0);
          return g.getImageData(0,0,width,height).data;
        };
        const ignore=new Uint8Array(width*height);
        for(const [x,y,w,h] of masks){
          for(let v=Math.max(0,y);v<Math.min(y+h,height);v++)
            ignore.fill(1,v*width+Math.max(0,x),v*width+Math.min(width,x+w));
        }
        const before=await pixels(a),after=await pixels(b);
        let used=0,sum=0,deltaBelow20=0,deltaAbove60=0;
        for(let i=0;i<ignore.length;i++){
          if(ignore[i])continue;
          const pos=i*4;
          const d=(Math.abs(before[pos]-after[pos])+Math.abs(before[pos+1]-after[pos+1])+Math.abs(before[pos+2]-after[pos+2]))/3;
          used++;sum+=d;if(d<=20)deltaBelow20++;if(d>60)deltaAbove60++;
        }
        return {used,excluded:ignore.length-used,meanAbsRGB:+(sum/used).toFixed(3),deltaBelow20,deltaAbove60};
      },{a:'data:image/jpeg;base64,'+original.toString('base64'),b:'data:image/png;base64,'+png.toString('base64'),width,height,masks});
      rows.push({ref,label,width,height,originalHash:sha(original),localHash:sha(png),...stats});
    }
    const report={definition:'按固定坐标读取原尺寸像素，排除 mask.json 里的原站遮盖矩形。每像素三通道绝对差平均后再求均值。deltaBelow20 含 20。数字受 JPEG、文字抗锯齿、滚动条和数据差异影响，不能代表界面复刻百分比。',rows};
    const file=path.join(dir,'reference/metrics.json');
    if(process.argv.includes('--check'))assert.deepEqual(report,JSON.parse(fs.readFileSync(file,'utf8')));
    else fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');
    console.log('同尺寸原图与本机截图',rows.length,'组。全尺寸 RGB 通道绝对差最大的 5 组');
    console.log(rows.slice().sort((a,b)=>b.meanAbsRGB-a.meanAbsRGB).slice(0,5).map(s=>s.ref+' '+s.meanAbsRGB));
    const view=path.join(dir,'../界面对照.html');
    if(process.argv.includes('--metrics-only'))return;
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('非本机资料请求')});
    await page.goto(pathToFileURL(view).href);
    page.setDefaultTimeout(5000);
    for(const entry of rows){
      await page.locator('nav [data-ref="'+entry.ref+'"]').click();
      await page.locator('main[data-loaded="'+entry.ref+'"]').waitFor();
      const dims=await page.locator('main img').evaluateAll(els=>els.map(el=>[el.naturalWidth,el.naturalHeight]));
      assert.deepEqual(dims,[[entry.width,entry.height],[entry.width,entry.height]]);
    }
    await page.locator('nav [data-ref="home-hq"]').click();
    await page.locator('[data-mode=wipe]').click();
    await page.locator('input[type=range]').fill('68');
    assert.equal(await page.locator('input[type=range]').inputValue(),'68');
    await page.locator('#next').click();
    await page.locator('main[data-loaded="project-menu"]').waitFor();
    await page.locator('#prev').click();
    await page.locator('main[data-loaded="home-hq"]').waitFor();
    await page.locator('[data-mode=side]').click();
    for(const [width,height] of [[1680,980],[1080,720],[390,844]]){
      await page.setViewportSize({width,height});
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
      if(width===1680&&!process.argv.includes('--check'))await page.screenshot({path:path.join(dir,'reference/gallery.png')});
    }
    assert.deepEqual(errors,[]);
    console.log('离线对照逐页读取、并排、滑块、翻页与窄屏均通过。');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e.stack.slice(0,680));process.exitCode=1});
