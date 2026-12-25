'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {openBrowser}=require('./browser.cjs');
const root=path.resolve(__dirname,'../.local'), run=process.argv[2]||'';
assert.match(run,/^shell-[A-Za-z0-9_-]+$/,'Pass the local shell test evidence directory name.');
const home=path.join(root,'params',run);
const report={};
function image(file,type) {
  return 'data:image/'+type+';base64,'+fs.readFileSync(file).toString('base64');
}
async function compare() {
  const browser=await openBrowser();
  try {
    const page=await browser.newPage({viewport:{width:1940,height:1291}});
    for (const name of ['params','levels']) {
      const source=path.join(root,'reference',name+'.jpg'),local=path.join(home,name+'-empty.png');
      await page.setContent(`<style>*{box-sizing:border-box}body{margin:0;background:#030712;display:flex;gap:20px;color:white;font:16px/48px system-ui;text-align:center}section{width:960px}div{width:960px;height:1243px;position:relative;overflow:hidden}img{display:block;position:absolute;left:0;top:0}#original{top:-12px;left:-8px}</style>
        <section>PlayCraft 原站 · 作品面板<div><img id="original" src="${image(source,'jpeg')}"></div></section>
        <section>本机 Agent · 作品面板<div><img id="local" src="${image(local,'png')}"></div></section>`);
      report[name]=await page.evaluate(async()=>{
        const [left,right]=document.images;
        await Promise.all([left.decode(),right.decode()]);
        const w=right.naturalWidth,h=right.naturalHeight;
        const canvas=document.createElement('canvas');
        canvas.width=w;canvas.height=h;
        const ctx=canvas.getContext('2d');
        ctx.drawImage(left,-8,-12);const a=ctx.getImageData(0,0,w,h).data;
        ctx.clearRect(0,0,w,h);ctx.drawImage(right,0,0);const b=ctx.getImageData(0,0,w,h).data;
        const metric=(y0,y1)=>{
          let n=0,total=0,max=0;
          for (let i=y0*w*4;i<y1*w*4;i+=4) {
            const delta=[0,1,2].map(k=>Math.abs(a[i+k]-b[i+k]));
            total+=delta[0]+delta[1]+delta[2];n++;
            if (Math.max(...delta)>20) max++;
          }
          return {pixels:n,meanAbsoluteChannelError:+(total/(n*3)).toFixed(3),pixelsOver20:max};
        };
        return {source:[left.naturalWidth,left.naturalHeight],local:[w,h],cropOrigin:[8,12],full:metric(0,h),belowToolbar:metric(94,h)};
      });
      assert.deepEqual(report[name].local,[960,1243]);
      await page.screenshot({path:path.join(home,name+'-comparison.png')});
    }
    fs.writeFileSync(path.join(home,'comparison.json'),JSON.stringify(report,null,2));
    console.log(report);
  } finally {await browser.close();}
}
compare().catch(e=>{console.error(e);process.exitCode=1;});
