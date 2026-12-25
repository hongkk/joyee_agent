'use strict';
// Shared browser host for integrated editor tests. Boot the actual studio on an
// ephemeral loopback port and mount the native module with the shell contract.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {openBrowser}=require('./browser.cjs');
const {controlledTransport}=require('./test-chat-fixture.cjs');
const local=path.resolve(__dirname,'..','.local');
const output=path.resolve(local,process.env.PLAYCRAFT_EDITOR_TEST_DIR||'editor');
const relative=path.relative(local,output);
assert(relative&&!path.isAbsolute(relative)&&!relative.startsWith('..'),'编辑器测试输出需位于 .local 的子目录');
const html=`<!doctype html><html lang="zh-CN" class="dark"><meta charset="utf-8">
<title>代码和版本回归</title>
<style>
*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;display:flex;overflow:hidden}
body.pc-workspace{background:var(--workspace-inspector-surface);color:var(--text)}
</style>
<link rel="stylesheet" href="/portal/shell.css">
<link rel="stylesheet" href="/portal/editor.css">
<link rel="stylesheet" href="/portal/media.css">
<link rel="stylesheet" href="/portal/params.css">
<script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/examples/jsm/"}}</script>
</head><body class="pc-workspace"><main id="host" class="pc-editor"></main>
<script src="/vendor/lucide.js"></script><script type="module" src="/__editor-host.js"></script></body></html>`;
const hostScript=`import {mount} from '/portal/editor.js';
const listeners=new Map();
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
function icon(name,size=16){
  const key=name.split('-').map(p=>p.charAt(0).toUpperCase()+p.slice(1)).join('');
  const item=lucide.icons[key]||lucide.icons.File;
  const el=lucide.createElement(item);
  el.setAttribute('width',size);el.setAttribute('height',size);el.setAttribute('aria-hidden','true');
  return el.outerHTML;
}
async function request(url,body){
  const res=await fetch(url,body===undefined?{}:{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}});
  const result=await res.json();
  if(!res.ok){const error=Error(result.error);error.status=res.status;throw error;}
  return result;
}
window.notices=[];window.events=[];
const ctx={project:__PROJECT__,api:op=>'/api/projects/'+ctx.project.id+'/'+op,esc,icon,request,
  toast:(text,tone)=>window.notices.push({text,tone}),
  on(name,cb){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(cb);return ()=>listeners.get(name).delete(cb);},
  emit(name,detail){window.events.push([name,name==='fileChanged'?detail.path:detail]);listeners.get(name)?.forEach(cb=>cb(detail));},
  async refresh(){const data=await request('/api/state?brief=1');ctx.data=data;ctx.project=data.projects.find(p=>p.id===ctx.project.id);ctx.emit('state',data);},
  open(view,detail={}){window.mounted?.destroy();ctx.view=view;ctx.detail=detail;window.mounted=mount(document.getElementById('host'),ctx);}
};
window.app=ctx;
ctx.open(new URLSearchParams(location.search).get('view')||'files');`;

async function setup({width=960,height=720,gitUnavailableOnCreate=false}={}) {
  fs.mkdirSync(output,{recursive:true});
  process.env.PLAYCRAFT_HOME=fs.mkdtempSync(path.join(output,'home-'));
  const {createStudio}=require('../server/index.cjs');
  const server=createStudio({demo:false,agentOptions:{runtime:controlledTransport()}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const site='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    async function call(op,body) {
      const r=await fetch(site+op,body===undefined?{}:{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}});
      const json=await r.json();
      if(!r.ok)throw Error(op+' '+r.status+' '+json.error);
      return json;
    }
    // Exercise the real manual-init fallback by making Git unavailable only
    // during creation in this isolated process. Never remove a repository.
    const bin=process.env.PLAYCRAFT_GIT_BIN;
    let project;
    try{
      if(gitUnavailableOnCreate)process.env.PLAYCRAFT_GIT_BIN=path.join(process.env.PLAYCRAFT_HOME,'missing-git');
      project=(await call('/api/projects',{name:'代码回归',kind:'jelly',build:false})).project;
    }finally{
      if(bin===undefined)delete process.env.PLAYCRAFT_GIT_BIN;
      else process.env.PLAYCRAFT_GIT_BIN=bin;
    }
    const endpoint='/api/projects/'+project.id+'/workfiles/';
    const api=(op,body)=>call(endpoint+op,body);
    const source=path.join(process.env.PLAYCRAFT_HOME,'projects',project.id);
    const pageErrors=[],consoleErrors=[],outside=[];
    browser=await openBrowser();
    const page=await browser.newPage({viewport:{width,height},acceptDownloads:true,locale:'zh-CN'});
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>pageErrors.push(e.stack||e.message));
    page.on('console',msg=>{if(msg.type()==='error'&&!/resource: the server responded/.test(msg.text()))consoleErrors.push(msg.text());});
    const csp=(await fetch(site+'/portal/editor.js')).headers.get('content-security-policy');
    await page.route('**/*',route=>{
      const url=route.request().url();
      if(!url.startsWith(site+'/')){outside.push(url);return route.abort();}
      const name=new URL(url).pathname;
      if(name==='/__editor')return route.fulfill({contentType:'text/html; charset=utf-8',headers:{'content-security-policy':csp},body:html});
      if(name==='/__editor-host.js')return route.fulfill({contentType:'application/javascript; charset=utf-8',body:hostScript.replace('__PROJECT__',JSON.stringify(project))});
      return route.continue();
    });
    const snap=async name=>page.screenshot({path:path.join(output,name+'.png'),animations:'disabled'});
    const start=async (view='files')=>{
      await page.goto(site+'/__editor?view='+view);
      await page.locator('#host > .ed-'+view).waitFor();
    };
    const open=async(view,detail={})=>page.evaluate(({view,detail})=>window.app.open(view,detail),{view,detail});
    const button=(key,scope=page)=>scope.locator('button[data-ed="'+key+'"]:visible').first();
    const click=async(key,scope)=>button(key,scope).click();
    const row=name=>page.locator('[data-file-row="'+name+'"]').first();
    const write=async(name,content)=>{
      const old=(await api('tree')).files.find(f=>f.path===name);
      return api('write',{path:name,content,etag:old?.etag??null});
    };
    const read=name=>fs.readFileSync(path.join(source,name),'utf8');
    async function close(){await browser.close();server.stop();}
    return {page,site,project,source,call,api,output,snap,start,open,button,click,row,write,read,close,pageErrors,consoleErrors,outside};
  }catch(error){if(browser)await browser.close();server.stop();throw error;}
}

async function runSuite(name,tests,options={}) {
  const report=tests.map(([title])=>({title,status:'not-run'}));
  const save=()=>fs.writeFileSync(path.join(output,name+'-results.json'),JSON.stringify(report,null,2));
  const h=await setup({height:1203,...options});
  try{
    for(const [index,[title,run]] of tests.entries()){
      const t=Date.now();
      try{
        await run(h);
        report[index].status='pass';report[index].ms=Date.now()-t;
        console.log('PASS',title);
      }catch(err){
        console.error('FAIL',title,err);
        report[index].status='failed';report[index].error=err.message;
        await h.snap(name+'-failed');
        console.error(await h.page.evaluate(()=>window.notices?.slice(-3)),h.pageErrors,h.consoleErrors);
        process.exitCode=1;
        break;
      }finally{save();}
    }
    console.log(name,report.filter(item=>item.status==='pass').length+'/'+tests.length);
  }finally{await h.close();}
}
module.exports={setup,runSuite,output,assert};
