'use strict';
// Optional argument is a local, already-generated test build. Copy its public
// game bytes into the isolated fixture. Never run the user's live workspace.
const path = require('node:path');
const fs = require('node:fs');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { fixture } = require('./qa-playtest-fixture.cjs');
const { project, job, home, state } = fixture();
const p = require('../server/project.cjs');
const { createStudio } = require('../server/index.cjs');
const { openBrowser } = require('./browser.cjs');
const { verifyJelly } = require('./qa-jelly.cjs');
if (process.argv[2] && process.argv[2] !== 'release') {
  const localRoot = fs.realpathSync(path.join(p.root, '.local'));
  const build = fs.realpathSync(process.argv[2]);
  assert.ok(build.startsWith(localRoot + path.sep) && path.basename(path.dirname(build)) === 'builds');
  const manifest = p.readJSON(path.join(build,'manifest.json'));
  const item = manifest.previews.find(a=>a.id==='applovin') || manifest.artifacts.find(a=>a.id==='applovin');
  assert.ok(item && /^[\w.-]+\.(html|zip)$/.test(item.filename));
  const src = path.join(build, manifest.previews.includes(item)?'preview':'files',item.filename);
  const data=fs.readFileSync(src);
  assert.equal(p.sha(data),item.sha256);
  job.artifacts = [];
  job.previews=[item];
  job.sourceHash = manifest.sourceHash;
  const dir=path.join(p.buildDir(job.id),'preview');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,item.filename),data);
  p.jsonWrite(p.stateFile,state);
}
(async()=>{
  const app=createStudio({demo:false});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  const base='http://127.0.0.1:'+app.address().port;
  const browser=await openBrowser();
  console.log('Evidence:',home);
  try {
    const page=await browser.newPage({viewport:{width:1150,height:900}});
    await page.route(base+'/qa-jelly',route=>route.fulfill({contentType:'text/html;charset=utf-8',body:'<!doctype html><style>body{margin:0;background:#1e293b}iframe{border:none;display:block;transform-origin:top left}</style><iframe sandbox="allow-scripts"></iframe>'}));
    for(const [width,height,scale] of [[390,844,1],[375,734,0.6985],[375,734,.532],[844,390,1]]) {
      await page.goto(base+'/qa-jelly');
      const frame=page.locator('iframe');
      await frame.evaluate((el,{width,height,scale,src})=>{
        el.style.cssText='width:'+width+'px;height:'+height+'px;margin-left:23.45px;margin-top:41.2px;transform:scale('+scale+')';
        el.src=src;
      }, {width,height,scale,src:base+'/api/projects/'+project.id+'/works/view?job='+job.id+'&channel=applovin'});
      const result=await verifyJelly(page,{frame,goal:Number(process.argv[3])||undefined,
        turns:Number(process.argv[4])||undefined,dir:home,prefix:'jelly-'+width+'-'+scale,
        mode:width===390&&process.argv[5]?process.argv[5]:'start'});
      console.log(width,height,scale,'goal',result.goal,'remaining',result.remaining,result.results);
    }
  } finally {await browser.close();app.stop();}
})().catch(e=>{console.error(e);process.exitCode=1;});
