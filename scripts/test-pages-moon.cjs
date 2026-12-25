'use strict';
// Exercise gallery, documentation and project actions through the production portal.
// All changes are made in the independent test fixture created before server startup.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const fixture=require('./test-pages-fixture.cjs');
const {dirOf,snapshot,home:projectHome,root}=require('../server/project.cjs');
const {openBrowser}=require('./browser.cjs');
const out=path.resolve(__dirname,'../.local/pages/evidence');
fs.mkdirSync(out,{recursive:true});
let browser,page,step;
const result={checks:[],layouts:[],errors:[],designSubmissions:0};
function begin(name){step=name;console.log('验证',name)}
function pass(){result.checks.push(step)}
async function main(){
  const {home,url,seed,job,request}=await fixture.setup();
  assert.equal(projectHome,home);
  assert.equal(path.dirname(home),path.resolve(__dirname,'../.local/pages'));
  assert.equal(path.dirname(dirOf(seed.id)),path.join(home,'projects'));
  const original=snapshot(dirOf(seed.id));
  const api=(route,body)=>request('/api/projects/'+seed.id+'/pages/'+route,body);
  const catalog=await api('list');
  assert.equal(catalog.items.length,1,'需独立的新单项目样例');
  browser=await openBrowser();
  page=await browser.newPage({viewport:{width:2552,height:1274},locale:'zh-CN',deviceScaleFactor:1});
  page.setDefaultTimeout(22000);
  page.on('pageerror',err=>result.errors.push(err.message));
  page.on('request',r=>{
    if(r.method()==='POST'&&r.url().includes('/design/'))result.designSubmissions++;
  });
  const q=selector=>page.locator(selector);
  const act=(key,value)=>q('[data-pg="'+key+'"]'+(value?'[data-key="'+value+'"]':'')).first();
  const dialog=()=>q('dialog.pg-dialog[open]').last();
  const shot=async name=>{
    await page.evaluate(async()=>{
      await document.fonts.ready;
      await Promise.all([...document.querySelectorAll('.pg-screen img')].map(img=>img.decode().catch(()=>{})));
    });
    await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});
  };
  const visit=async(route,hash='',id=seed.id)=>{
    await page.goto(url+'/'+route+'?workspace='+id+hash);
    await q('.pg-screen').waitFor();
  };
  const guide=async key=>{
    await visit('docs','#doc/'+key);
    const link=act('doc-action',key);
    await link.waitFor();
    return link;
  };

  begin('画廊无团队作品，保留推荐与新建入口');
  await api('update',{visibility:'private'});
  await visit('gallery');
  await q('.pg-results .pg-empty').waitFor();
  assert.equal(await q('.pg-results .pg-phone-card').count(),0);
  await shot('gallery-empty-2552');
  result.empty=await page.evaluate(()=>{
    const rect=css=>{
      const {x,y,width,height}=document.querySelector(css).getBoundingClientRect();
      return [x,y,width,height].map(Math.round);
    };
    return {filters:rect('.pg-gallery>.pg-filters'),empty:rect('.pg-results .pg-empty'),
      icon:rect('.pg-results .pg-empty svg'),action:rect('.pg-results .pg-empty button')};
  });
  console.log('空态布局',result.empty);
  await q('.pg-results [data-pg=create]').click();
  await dialog().getByText('创建新 Remix',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  result.layouts.push(step);

  begin('系统推荐三种模板，玩法筛选与月港点灯图标');
  await api('update',{visibility:'team'});
  for(const [width,height] of [[2552,1274],[1440,900],[390,844]]){
    await page.setViewportSize({width,height});
    await visit('gallery');
    await q('.pg-results .pg-phone-card').first().waitFor();
    assert.deepEqual(await q('[data-template]').evaluateAll(ns=>ns.map(n=>n.dataset.template)),['jelly','moon','starter']);
    const poster=q('[data-template=moon] img');
    await poster.waitFor();
    result.icon=await poster.evaluate(async img=>{await img.decode();return {url:img.getAttribute('src'),width:img.naturalWidth,height:img.naturalHeight}});
    assert.equal(result.icon.url,'/portal/brand/lighthouse.png');
    assert(result.icon.width>0);
    assert(await q('.pc-pages').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    await shot('gallery-team-'+width);
  }
  await page.setViewportSize({width:1440,height:900});
  await q('[name=recommendedKind]').selectOption('moon');
  assert.equal(await q('[data-template]:visible').count(),1);
  await q('[data-template=moon]').waitFor();
  await q('[name=recommendedKind]').selectOption('');
  await q('[data-filter=recommended]').fill('月港');
  assert.equal(await q('[data-template]:visible').count(),1);
  await act('templates').click();
  assert.equal(await dialog().locator('[data-pg=template]').count(),3);
  await dialog().locator('[data-pg=template][data-key=moon]').click();
  await dialog().getByText('月港点灯',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  pass();

  begin('文档检索月港点灯，跳转到正确的新建窗口');
  await visit('docs');
  await act('guide','start').click();
  await q('[data-filter=search]').fill('灯塔交互');
  await q('.pg-doc-nav button').first().click();
  await q('#pg-doc-moon').waitFor();
  await shot('docs-moon');
  await act('doc-action','moon').click();
  await dialog().getByText('月港点灯',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  pass();

  begin('MCP 指南打开当前工程的真实配置弹窗，不提交更改');
  const mcp=await guide('mcp');
  await mcp.click();
  await q('.pc-mcp-dialog').getByText('添加本地服务',{exact:true}).first().waitFor();
  await page.keyboard.press('Escape');
  await q('.pc-mcp-dialog').waitFor({state:'hidden'});
  pass();

  begin('备份指南打开版本面板和 .bundle 导入窗口');
  await (await guide('bundle')).click();
  await q('[data-ed=bundle-import]').first().click();
  await q('.ed-bundle-drop').waitFor();
  await page.keyboard.press('Escape');
  pass();

  begin('设计指南打开图片和音频，未授权时禁止提交');
  for(const mode of ['image','audio']){
    const action=await guide('design'+mode);
    if(mode==='image')await shot('docs-design');
    await action.click();
    const studio=q('.pm-design');
    await studio.waitFor();
    await studio.locator('[name=prompt]').fill(mode==='image'?'暖黄色的航灯':'点亮航灯的提示音');
    assert(!await studio.locator('[name=consent]').isChecked());
    assert(await studio.locator('[data-act=design-start]').isDisabled());
    assert.equal(await studio.locator(mode==='image'?'[name=height]':'[name=duration]').count(),1);
    await studio.locator('[data-act=close]').first().click();
    await studio.waitFor({state:'hidden'});
  }
  assert.equal(result.designSubmissions,0);
  pass();

  begin('从推荐卡创建月港点灯并编译，不改动原项目');
  await visit('gallery');
  const moon=q('[data-template=moon]');
  await moon.hover();
  await moon.locator('.pg-drawer [data-pg=template]').click();
  const form=dialog();
  await form.locator('[name=name]').fill('月港点灯 · 推荐测试');
  assert(await form.locator('[name=build]').isChecked());
  await shot('moon-create');
  const [response]=await Promise.all([
    page.waitForResponse(res=>res.url()===url+'/api/projects'&&res.request().method()==='POST'),
    form.locator('[type=submit]').click(),
  ]);
  const {project,job:queued}=await response.json();
  assert.equal(response.status(),201);
  assert.equal(project.kind,'moon');
  assert.notEqual(project.id,seed.id);
  assert.equal(path.dirname(dirOf(project.id)),path.join(home,'projects'));
  assert.equal(queued.mode,'preview');
  assert.equal(queued.projectId,project.id);
  await page.waitForURL(u=>u.pathname==='/agent'&&u.searchParams.get('workspace')===project.id);
  await q('#chat-input').waitFor();
  const scripts=path.join(dirOf(project.id),'assets/scripts/game');
  for(const script of ['GameRoot.ts','MoonHarbor.ts']){
    assert.deepEqual(fs.readFileSync(path.join(scripts,script)),fs.readFileSync(path.join(root,'templates','moon',script)));
  }
  assert(!fs.existsSync(path.join(scripts,'JellyBoard.ts')));
  const expires=Date.now()+12*60*1000;
  let current=queued;
  while(['queued','running'].includes(current.status)){
    if(Date.now()>expires)throw new Error('月港点灯预览编译超时');
    await new Promise(resolve=>setTimeout(resolve,1400));
    current=(await request('/api/state?brief')).jobs.find(item=>item.id===queued.id);
  }
  assert.equal(current.status,'success',current.error);
  const state=await request('/api/state');
  const previous=state.projects.find(item=>item.id===seed.id);
  const created=state.projects.find(item=>item.id===project.id);
  assert.equal(previous.previewId,job.id);
  assert.equal(previous.sourceHash,original);
  assert.deepEqual(previous.settings,seed.settings);
  assert.equal(created.previewId,current.id);
  assert.equal(created.sourceHash,current.sourceHash);
  assert.equal(state.projects.length,2);
  result.created={kind:created.kind,projectId:created.id,previewId:created.previewId,compiledHash:current.sourceHash,
    scripts:['GameRoot.ts','MoonHarbor.ts'],matched:true,status:current.status};
  result.source={before:original,after:previous.sourceHash,beforeBuild:job.id,afterBuild:previous.previewId,settingsUnchanged:true};
  await visit('gallery','',created.id);
  await q('.pg-results .pg-card-face[data-key="'+created.id+'"]').click();
  await dialog().frameLocator('iframe').locator('canvas').first().waitFor();
  // Sample the rendered route lights and buttons. An iframe with a canvas
  // alone does not prove the preview is interactive.
  const preview=dialog().locator('iframe');
  const tap=async(x,y)=>{
    const stage=await preview.boundingBox();
    await page.mouse.click(stage.x+stage.width*x,stage.y+stage.height*y,{delay:125});
    await page.waitForTimeout(400);
  };
  const capture=async()=>{
    const encoded=(await preview.screenshot()).toString('base64');
    return page.evaluate(async data=>{
      const image=new Image();
      image.src='data:image/png;base64,'+data;
      await image.decode();
      const canvas=document.createElement('canvas');
      canvas.width=image.naturalWidth; canvas.height=image.naturalHeight;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(image,0,0);
      const lit=(x,y)=>{
        const pixel=ctx.getImageData(Math.round(x*canvas.width/750)-2,Math.round(y*canvas.height/1334)-2,5,5).data;
        let count=0;
        for(let i=0;i<pixel.length;i+=4)if(pixel[i]>211&&pixel[i+1]>149&&pixel[i+2]<214)count++;
        return count>=12;
      };
      return {start:lit(250,1014),retry:lit(250,934),lights:Array.from({length:6},(_,n)=>+lit(225+60*n,450)).join('')};
    },encoded);
  };
  const frames=[];
  const verify=async(name,start,retry,n)=>{
    let sample;
    for(let i=0;i<20;i++){
      sample=await capture();
      if(sample.start===start&&sample.retry===retry&&(n===null||sample.lights==='1'.repeat(n)+'0'.repeat(6-n))){
        frames.push({name,...sample});
        return;
      }
      await page.waitForTimeout(200);
    }
    assert.fail('月港点灯试玩画面与预期不符 '+name+' '+JSON.stringify(sample));
  };
  await verify('home',true,false,null);
  await shot('moon-play');
  await tap(.5,.76);
  await verify('start',false,false,0);
  await tap(.75,.58);
  await verify('loss',false,true,0);
  await shot('moon-loss');
  await tap(.5,.70);
  await verify('retry',false,false,0);
  for(let i=1;i<=6;i++){
    await tap(i%2 ? .25 : .75,.53);
    await verify('tower-'+i,false,i===6,i);
  }
  await shot('moon-win');
  result.frames=frames;
  pass();
  assert.deepEqual(result.errors,[]);
  result.date=new Date().toISOString();
  fs.writeFileSync(path.join(out,'moon.json'),JSON.stringify(result,null,2)+'\n');
  console.log(result);
}
main().catch(async err=>{
  process.exitCode=1;
  console.error('失败',step,err,result.errors);
  if(page)await page.screenshot({path:path.join(out,'moon-failed.png'),animations:'disabled'}).catch(()=>{});
}).finally(async()=>{await browser?.close();await fixture.stop()});
