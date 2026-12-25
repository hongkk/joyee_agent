'use strict';
// A complete offline fixture. Imports a directory and a ZIP via the actual
// composer. No real model, external page or existing project is involved.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {once}=require('node:events');
const {zipSync}=require('fflate');
const parent=path.resolve(__dirname,'../.local/p0-package');
fs.mkdirSync(parent,{recursive:true});
const dest=fs.mkdtempSync(path.join(parent,'run-'));
const out=file=>path.join(dest,file);
process.env.PLAYCRAFT_HOME=out('workspace');
const {createStudio}=require('../server/index.cjs');
const store=require('../server/reference-store.cjs');
const {unpackPackage}=require('../server/reference-package.cjs');
const {openBrowser}=require('./browser.cjs');
const html='<!doctype html><meta charset=utf-8><link rel=stylesheet href="./ui/风格.css"><body><div>触摸换色</div><script src="js/play.js"></script></body>';
const css='html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#152d43}body.play{background:#24ad81}div{width:60%;padding:12% 0;text-align:center;font:bold 26px sans-serif;border-radius:30px;color:#152d43;background:#ffd080}';
const js='document.addEventListener("pointerdown",()=>document.body.classList.toggle("play"));';
const folder=out('按钮互动');
const data={'入口.html':Buffer.from(html),'ui/风格.css':Buffer.from(css),'js/play.js':Buffer.from(js)};
const extra={'padding.bin':Buffer.alloc(8*1024*1024,0x65),'auth.json':Buffer.from('{}'),'.ignore.txt':Buffer.from('skip'),'node_modules/skip.js':Buffer.from('skip'),'unrelated.exe':Buffer.from('not an exe')};
for(const [file,body] of Object.entries({...data,...extra})){
  const target=path.join(folder,file);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,body);
}
const results={checks:[],requests:[],errors:[]};
const ok=(name,detail)=>{console.log('OK',name,detail||'');results.checks.push({name,detail})};
async function run(){
  console.log(dest);
  const runtime={
    status:()=>({installed:true,authenticated:true,models:[{id:'package-test',image:true}]}),
    async inspect(){return this.status()},stop(){},release(){},async run(){throw Error('不应请求模型')}
  };
  const app=createStudio({demo:false,agentOptions:{runtime}});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const site='http://127.0.0.1:'+app.address().port;
  const browser=await openBrowser();
  const page=await browser.newPage({viewport:{width:1480,height:860},locale:'zh-CN'});
  const shot=name=>page.screenshot({path:out(name+'.png'),animations:'disabled'});
  page.setDefaultTimeout(65000);
  page.on('pageerror',e=>results.errors.push(e.message));
  page.on('request',r=>{
    if(r.url().includes('/references/')&&r.method()==='POST') results.requests.push(new URL(r.url()).pathname.split('/').at(-1));
  });
  try{
    const p=(await (await fetch(site+'/api/projects',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'目录与 ZIP 验证',kind:'starter',build:false})})).json()).project;
    const base=site+'/api/projects/'+p.id+'/references/';
    await page.goto(site+'/agent?workspace='+p.id);
    await page.locator('#chat-input').waitFor();
    const files=page.locator('input[data-upload-dir]');
    const chip=page.locator('.rf-chip');
    await files.setInputFiles(folder);
    await page.locator('.rf-chip,.chat-notices [role=alert]').first().waitFor();
    assert.equal(await chip.count(),1,await page.locator('.chat-notices').innerText());
    assert.deepEqual(results.requests,['init','part','part','complete']);
    const ref=(await (await fetch(base+'list')).json()).items[0];
    assert.equal(ref.fileCount,4);assert.equal(ref.entry,'入口.html');
    const raw=store.source(p.id,store.readMetadata(p.id,ref.id,'reference'));
    assert(raw.length>8388608);
    const pack=unpackPackage(raw);
    assert.deepEqual([...pack.files.keys()].sort(),['js/play.js','padding.bin','ui/风格.css']);
    assert.equal(pack.files.get('js/play.js').toString(),js);
    ok('普通目录被合并为一个可玩包，私有和非网页资料未发送，8 MiB 分片通过',{bytes:raw.length,resources:pack.files.size});
    assert.equal(ref.frames.length,4,ref.warnings.join(' '));
    const colors=await page.evaluate(async frames=>Promise.all(frames.map(async f=>{
      const im=new Image();im.src=f.url;await im.decode();
      const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
      ctx.drawImage(im,0,0);return Array.from(ctx.getImageData(10,10,1,1).data).slice(0,3);
    })),ref.frames);
    assert.deepEqual(colors,[[21,45,67],[36,173,129],[21,45,67],[36,173,129]]);
    ok('隔离浏览器读取中文目录中的 CSS，独立 JS 的三次点击均改变画面',colors);
    const source=await fetch(base+'source?id='+ref.id);
    assert.match(source.headers.get('content-type'),/json/);
    assert.equal((await source.json()).text,html);
    assert(store.sections(p.id,store.readMetadata(p.id,ref.id)).some(s=>s.text.includes('classList.toggle')));
    ok('预览只读取 HTML 文本，Agent 可检索独立脚本');
    await chip.locator('[data-action=reference-edit]').click();
    await page.locator('[data-rf=folder]').waitFor();
    await shot('folder');
    const chooser=page.waitForEvent('filechooser');
    await page.locator('[data-rf=folder]').click();
    await (await chooser).setFiles(folder);
    await page.locator('.rf-dialog[aria-busy="false"]').waitFor();
    assert.equal((await (await fetch(base+'list')).json()).items.length,2);
    ok('面板选择目录，重复分片上传完成');
    await page.keyboard.press('Escape');
    await page.locator('.rf-dialog').waitFor({state:'hidden'});
    const zip=Buffer.from(zipSync(data));
    await page.locator('input[data-upload]').setInputFiles({name:'静态资料.zip',mimeType:'application/zip',buffer:zip});
    await chip.nth(1).waitFor();
    const zipRef=(await (await fetch(base+'list')).json()).items.find(r=>r.name==='静态资料.zip');
    assert.equal(zipRef.frames.length,4);
    assert(store.source(p.id,store.readMetadata(p.id,zipRef.id)).equals(zip));
    ok('直接上传 ZIP 后原始字节与选中文件一致');
    await chip.nth(1).locator('[data-action=reference-edit]').click();
    await page.locator('[data-rf=folder]').waitFor();await shot('zip');
    await page.keyboard.press('Escape');
    await page.reload();await chip.nth(1).waitFor();
    assert.equal(await chip.count(),2);
    ok('刷新恢复两枚引用卡片');
    assert.deepEqual(results.errors,[]);
  }catch(e){results.errors.push(e.message);await shot('failed').catch(()=>{});throw e}
  finally{
    fs.writeFileSync(out('result.json'),JSON.stringify(results,null,2)+'\n');
    await browser.close();app.stop();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
