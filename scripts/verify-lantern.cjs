'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {openBrowser}=require('./browser.cjs');
const {root,sha}=require('../server/project.cjs');
const {PNG}=require('playwright-core/lib/utilsBundle');
const tmp=path.join(root,'.local');
fs.mkdirSync(tmp,{recursive:true});
const dir=fs.mkdtempSync(path.join(tmp,'lantern-'));
const expected=require('../docs/evidence/p0/cases.json')[0].versions[1];
const file=path.join(root,'release/Lantern-playable.html');
async function verify(){
  const hash=sha(fs.readFileSync(file));assert.equal(hash,expected.previewHash);
  console.log(dir);
  const browser=await openBrowser();
  try{
    const results={sha256:hash,checks:[],errors:[],blocked:[]};
    for(const touch of [false,true]){
      const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:touch,locale:'zh-CN'});
      await context.route(/^https?:/i,r=>{results.blocked.push(new URL(r.request().url()).hostname);return r.abort()});
      const page=await context.newPage();
      page.on('pageerror',e=>results.errors.push(e.message.slice(0,140)));
      await page.addInitScript(()=>{
        window.captured=[];
        addEventListener('message',({data})=>{
          const e=data?.type==='trackingEvent'?data.event:data?.type;
          if(typeof e==='string'&&/^(?:CHALLENGE|CTA|ENDCARD|LOADING|LOADED|DISPLAYED|playcraft)/.test(e))captured.push(e);
        });
        window.open=()=>{captured.push('open');return null};
      });
      await page.goto(pathToFileURL(file).href);
      await page.waitForSelector('canvas',{timeout:16000});
      await page.waitForTimeout(2500);
      const files=[],mode=touch?'touch':'mouse';
      const shot=async n=>{
        const name=mode+'-'+n+'.png';
        const data=await page.screenshot({path:path.join(dir,name)});
        const ref=fs.readFileSync(path.join(root,'docs/evidence/p0/html/step-'+n+'.png'));
        const a=PNG.sync.read(data),b=PNG.sync.read(ref);
        assert.equal(a.width,b.width);assert.equal(a.height,b.height);
        let total=0;
        for(let i=0;i<a.data.length;i++)total+=Math.abs(a.data[i]-b.data[i]);
        const mean=total/a.data.length;
        files.push({name,meanPixelDifference:mean});
        assert(mean<3,'第 '+n+' 帧和已验证的游戏状态偏差过大 '+mean);
      };
      await shot(0);
      const taps=require('./reference-samples.cjs').captureOptions.actions;
      for(const [i,{x,y}] of taps.entries()){
        if(touch)await page.touchscreen.tap(x*390,y*844);
        else await page.mouse.click(x*390,y*844,{delay:95});
        await page.waitForTimeout(400);await shot(i+1);
      }
      const events=await page.evaluate(()=>captured);
      assert(events.includes('open'),'没有截获安装按钮');
      results.checks.push({mode,files,events});console.log(mode,files.length,events.join(' '));
      await context.close();
    }
    assert.deepEqual(results.errors,[]);assert.deepEqual(results.blocked,[]);
    fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(results,null,2)+'\n');
  }finally{await browser.close()}
}
verify().catch(e=>{console.error(e);process.exitCode=1});
