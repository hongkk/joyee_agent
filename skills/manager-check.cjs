
'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {chromium}=require('playwright-core');

// The default headless flag suppresses the actual scrollbar even for a
// scrolled native dialog. Keep Chromium's platform scrollbar in this test.
function managerBrowser(){
  const executablePath=[process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium','/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    chromium.executablePath()].find(p=>p&&fs.existsSync(p));
  if(!executablePath)throw Error('设置 CHROME_PATH 为本机浏览器路径');
  return chromium.launch({headless:true,executablePath,ignoreDefaultArgs:['--hide-scrollbars'],
    args:['--disable-background-networking','--disable-dev-shm-usage']});
}

// Compare every pixel at native resolution, without masks, resampling or
// alignment. The source JPEG includes a hover tooltip and lossy compression.
async function compareManager(page,png){
  const source=['../.local/reference/skills-panel.jpg','../docs/evidence/skills/skills-panel.jpg']
    .map(file=>path.resolve(__dirname,file)).find(file=>fs.existsSync(file));
  if(!source)return null;
  const inputs=[source,png].map(file=>fs.readFileSync(file));
  const result=await page.evaluate(async buffers=>{
    async function image(url){
      const photo=new Image();
      photo.src=url;
      await photo.decode();
      const canvas=document.createElement('canvas');
      canvas.width=photo.width;
      canvas.height=photo.height;
      const context=canvas.getContext('2d');
      context.drawImage(photo,0,0);
      return context.getImageData(0,0,photo.width,photo.height);
    }
    const [original,current]=await Promise.all(buffers.map(image));
    if(original.width!==current.width||original.height!==current.height)throw Error('两张技能面板截图尺寸不同，不能直接比较。');
    const {width,height}=original;
    let sum=0,count=0;
    const threshold=20;
    for(let i=0;i<original.data.length;i+=4){
      const difference=(Math.abs(original.data[i]-current.data[i])+Math.abs(original.data[i+1]-current.data[i+1])
        +Math.abs(original.data[i+2]-current.data[i+2]))/3;
      sum+=difference;
      if(difference<=threshold)count++;
    }
    return {width,height,threshold,pixels:width*height,withinThreshold:count,rgbMeanAbsoluteError:sum/(width*height)};
  },inputs.map((bytes,i)=>'data:image/'+(i?'png':'jpeg')+';base64,'+bytes.toString('base64')));
  const hash=b=>require('node:crypto').createHash('sha256').update(b).digest('hex');
  return {reference:'skills-panel.jpg',output:path.basename(png),referenceHash:hash(inputs[0]),outputHash:hash(inputs[1]),...result};
}
module.exports={managerBrowser,compareManager};
