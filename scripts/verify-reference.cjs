'use strict';
// Local evidence export only. Does not access a remote site or load its scripts.
// Use the original captured page sizes and opaque UI masks to omit account and project data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {openBrowser}=require('./browser.cjs');
const folder=path.resolve(__dirname,'../.local/reference');
const dest=path.resolve(__dirname,'../docs/evidence/reference');
const names=['inspiration-full','gallery-full','docs-full','remix-full','playables-full','library-full','feedback-full',
 'library-image','library-audio','home-hq','dist-panel','batch','delivery','files','git','params','levels','aigc','tasks',
 'new-project-panel','attach','attach-bottom','tab-select','permission-panel','model-popup','env-main','env-connect','env-resources',
 'settings-info','settings-tools','settings-runtime','settings-more','skills-panel','project-menu'];
function zones(name,w,h) {
  const rect=[];
  if(w===2552){
    rect.push([19,62,180,44],[6,h-197,240,151]);
    if(name==='home-hq'){
      rect.push([301,127,218,1130],[568,19,475,27],[1660,62,404,80],[1014,187,307,38]);
    }
    if(name==='playables-full'){
      rect.push([293,128,2209,104],[350,381,2050,662]);
    }
    if(name==='library-full'){
      rect.push([298,313,230,124],[312,1096,213,82]);
      for(let y of [553,966,1379])rect.push([650,y,1781,136]);
    }
    if(name==='remix-full'){
      rect.push([294,253,230,65]);
      for(let j=0;j<2;j++)for(let i=0;i<5;i++)rect.push([575+i*382,243+j*512,368,486]);
    }
    if(name==='gallery-full')for(let i=0;i<6;i++)rect.push([288+i*373,210,359,475]);
    if(name==='inspiration-full'){
      for(let j=0;j<3;j++)for(let i=0;i<5;i++)rect.push([296+i*445,297+j*388,415,350]);
    }
  }
  if(name==='tab-select')rect.push([0,50,187,117]);
  if(name==='env-main')rect.push([10,188,335,34]);
  if(name==='env-connect')rect.push([126,146,322,101],[0,326,117,314]);
  if(name==='env-resources')rect.push([8,118,330,29],[0,501,122,139]);
  if(name.startsWith('settings-'))rect.push([17,50,340,34]);
  if(name==='settings-info')rect.push([30,194,365,36]);
  if(name==='settings-runtime')rect.push([19,221,372,30]);
  return rect;
}
(async()=>{
  const history=[];
  fs.mkdirSync(dest,{recursive:true});
  const browser=await openBrowser();
  try{
    const page=await browser.newPage({deviceScaleFactor:1});
    for(const name of names){
      const bytes=fs.readFileSync(path.join(folder,name+'.jpg'));
      await page.setContent('<style>body{margin:0}img{display:block}i{position:absolute;background:repeating-linear-gradient(130deg,#202838,#202838 9px,#222c3f 9px,#222c3f 18px);border-radius:4px}</style><img src="data:image/jpeg;base64,'+bytes.toString('base64')+'">');
      const [width,height]=await page.evaluate(async()=>{const i=document.images[0];await i.decode();return[i.naturalWidth,i.naturalHeight]});
      assert(width<=2600&&height<=1400);
      const masks=zones(name,width,height);
      await page.setViewportSize({width,height});
      await page.evaluate(list=>list.forEach(([x,y,w,h])=>{
        const block=document.createElement('i');
        Object.assign(block.style,{top:y+'px',left:x+'px',width:w+'px',height:h+'px'});
        document.body.append(block);
      }),masks);
      const output=path.join(dest,name+'.jpg');
      if(!masks.length)fs.writeFileSync(output,bytes);
      else await page.screenshot({path:output,quality:96});
      history.push({name,width,height,masks});
    }
    fs.writeFileSync(path.join(dest,'mask.json'),JSON.stringify(history,null,2));
    console.log('页面与局部面板截图',history.length);
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
