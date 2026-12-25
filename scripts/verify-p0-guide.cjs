'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL,fileURLToPath}=require('node:url');
const {openBrowser}=require('./browser.cjs');
const {root,sha}=require('../server/project.cjs');
const {verify}=require('./verify-p0.cjs');
const reports=path.join(root,'docs/evidence/p0'),base=path.join(root,'.local');
fs.mkdirSync(base,{recursive:true});
const out=fs.mkdtempSync(path.join(base,'guide-p0-'));
const cases=JSON.parse(fs.readFileSync(path.join(reports,'cases.json')));
async function run(){
  const {kitHash}=verify();
  const browser=await openBrowser();
  console.log(out);
  try{
    const report={sizes:[],errors:[],external:[],kitHash};
    for(const [width,height] of [[1440,960],[390,844],[320,640]]){
      const page=await browser.newPage({viewport:{width,height},locale:'zh-CN',acceptDownloads:true});
      page.setDefaultTimeout(15000);
      page.on('pageerror',e=>report.errors.push(e.message));
      page.on('console',m=>{if(m.type()==='error')report.errors.push(m.text().slice(0,150))});
      await page.route(/^https?:/,route=>{report.external.push(new URL(route.request().url()).host);return route.abort()});
      await page.goto(pathToFileURL(path.join(root,'docs/P0验收.html')).href);
      const el=s=>page.locator(s);
      const check=async()=>{
        await page.evaluate(()=>Promise.all([...document.images].map(i=>i.decode())));
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      };
      await check();
      const links=await page.evaluate(()=>[...document.links].map(a=>a.href));
      for(const href of links){
        if(href==='http://127.0.0.1:4380/agent')continue;
        const target=fileURLToPath(href);
        assert(target.startsWith(root+path.sep)&&fs.statSync(target).isFile(),target);
      }
      await page.screenshot({path:path.join(out,'start-'+width+'.png')});
      let sets=0;
      for(const {kind,versions,commit} of cases){
        await el('[data-case="'+kind+'"]').click();
        assert.equal(await el('#commit').textContent(),commit.slice(0,10));
        assert(fs.statSync(fileURLToPath(await el('#input').evaluate(a=>a.href))).size>0);
        for(const [i,row] of versions.entries()){
          await el('[data-version="'+i+'"]').click();
          assert.equal(await el('#job').textContent(),row.jobId);
          assert.equal(await el('#rating').textContent(),row.score.toFixed(2));
          if(i===1)assert(await el('#next').isDisabled());
          for(let n=0;n<row.frames;n++){
            if(n>0)await el(i?'#prev':'#next').click();
            const at=i?row.frames-1-n:n;
            await check();
            const names=await el('.images img').evaluateAll(images=>images.map(img=>new URL(img.src).pathname.split('/').at(-1)));
            assert.deepEqual(names,['source-'+at+'.png','actual-'+i+'-'+at+'.png','diff-'+i+'-'+at+'.png']);
            const t=(await el('#timeline').textContent());
            assert(t.includes((at+1)+' / '+row.frames+' · '));
            sets++;
          }
        }
      }
      const receive=page.waitForEvent('download');
      await el('a[download]').click();
      const download=await receive;
      assert.equal(sha(fs.readFileSync(await download.path())),kitHash);
      report.sizes.push({width,height,sets,links:links.length,download:download.suggestedFilename()});
      console.log('OK',width,sets,links.length);
      await page.close();
    }
    assert.deepEqual(report.external,[]);assert.deepEqual(report.errors,[]);
    fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2)+'\n');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
