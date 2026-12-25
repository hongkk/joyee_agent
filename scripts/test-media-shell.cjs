'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {openBrowser}=require('./browser.cjs');
const {waitForMedia}=require('./test-media-wait.cjs');
const temp=path.resolve(__dirname,'../.local/media');
fs.mkdirSync(temp,{recursive:true});
const home=fs.mkdtempSync(path.join(temp,'shell-'));
process.env.PLAYCRAFT_HOME=home;
delete process.env.PLAYCRAFT_MEDIA_ENDPOINT;
delete process.env.PLAYCRAFT_MEDIA_TOKEN;
const {createStudio}=require('../server/index.cjs');
const {sha}=require('../server/project.cjs');
const app=createStudio({demo:false,agentOptions:{file:null}});
const groups=[],errors=[],httpErrors=[],metrics={};
let browser,page,base,project;
const img=(name)=>page.screenshot({path:path.join(temp,'shell-'+name+'.png')});
async function check(name,run){await run();groups.push(name);console.log('✓ '+name)}
async function send(url,body){
  const response=await fetch(base+url,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
  const json=await response.json();
  assert.ok(response.ok,json.error||url);return json;
}
const api=(op,body)=>send('/api/projects/'+project.id+'/media/'+op,body);
const act=name=>page.locator('#subpage [data-act="'+name+'"]').first();
const popup=()=>page.locator('[role="dialog"]').last();
const bounds=async selector=>{
  const v=await page.locator(selector).first().boundingBox();
  if(!v)return null;
  return [v.x,v.y,v.width,v.height].map(Math.round);
};
async function capture(name,targets){
  await page.evaluate(()=>document.fonts.ready);
  await page.mouse.move(16,16);
  const measures=[];
  for(const [selector,reference] of Object.entries(targets)){
    const actual=await bounds(selector);
    const delta=actual&&actual.map((x,i)=>x-reference[i]);
    measures.push({selector,reference,actual,delta});
  }
  metrics[name]=measures;
  console.log(name,measures.map(m=>m.selector+' '+m.delta).join(' · '));
  await img(name);
}
async function compare(){
  // Use a clipped, local side-by-side view. Exclude the account sidebar and
  // uploader rows. No server request, personal account data or source JPEG is
  // placed in the redistributable evidence folder.
  const sheet=await browser.newPage({viewport:{width:2112,height:764}});
  for(const name of ['library','image','audio']){
    const file=path.join(temp,'../reference/library-'+(name==='library'?'full':name)+'.jpg');
    if(!fs.existsSync(file))continue;
    const before='data:image/jpeg;base64,'+fs.readFileSync(file).toString('base64');
    const after='data:image/png;base64,'+fs.readFileSync(path.join(temp,'shell-'+name+'.png')).toString('base64');
    const height=name==='library'?268:552;
    await sheet.setViewportSize({width:2112,height:height+76});
    const frame=(src,title)=>'<section><h2>'+title+'</h2><div><img src="'+src+'"></div></section>';
    await sheet.setContent('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>body{margin:0;padding:16px;background:#131923;color:#dbe5fa;display:flex;gap:16px;font:14px system-ui}h2{font-size:16px;line-height:28px;margin:0 0 12px}section{width:1032px}div{height:'+height+'px;width:1032px;overflow:hidden}img{display:block;width:1146px;margin-left:-115px}</style>'+
      frame(before,'原站素材库 · '+name)+frame(after,'本机工作台 · '+name+' · 独立测试数据')+'</html>');
    await sheet.evaluate(()=>Promise.all([...document.images].map(x=>x.decode())));
    await sheet.screenshot({path:path.join(temp,'comparison-'+name+'.png')});
  }
  const original=path.join(temp,'../reference/aigc.jpg');
  if(fs.existsSync(original)){
    const frame=(file,title)=>'<section><h2>'+title+'</h2><div><img src="data:image/'+(file.endsWith('.jpg')?'jpeg':'png')+';base64,'+fs.readFileSync(file).toString('base64')+'"></div></section>';
    await sheet.setViewportSize({width:1616,height:1055});
    await sheet.setContent('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>body{margin:0;padding:16px;background:#131923;color:#dbe5fa;display:flex;gap:16px;font:14px system-ui}h2{font-size:16px;line-height:28px;margin:0 0 12px}section{width:784px}div{height:983px;width:784px;overflow:hidden}img{display:block;width:784px;margin-top:-42px}</style>'+
      frame(original,'原站 · AIGC 图片空态')+frame(path.join(temp,'shell-aigc-crop.png'),'本机工作台 · AIGC 图片空态')+'</html>');
    await sheet.evaluate(()=>Promise.all([...document.images].map(x=>x.decode())));
    await sheet.screenshot({path:path.join(temp,'comparison-aigc.png')});
  }
  await sheet.close();
}
async function run(){
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+app.address().port;
  project=(await send('/api/projects',{name:'素材工作室整体验收',kind:'starter',build:false})).project;
  const font=fs.readFileSync(path.join(__dirname,'../portal/brand/manrope_latin-s.p.df202f3d.woff2'));
  await api('folders',{paths:['项目资产/界面字体']});
  for(let i=0;i<23;i++)await api('upload',{path:'项目资产/界面字体',name:'测试字体_'+String(23-i).padStart(2,'0')+'.woff2',data:font.toString('base64'),duplicate:'copy'});
  browser=await openBrowser();
  page=await browser.newPage({viewport:{width:2552,height:1274},locale:'zh-CN',colorScheme:'dark'});
  page.setDefaultTimeout(16000);
  page.on('pageerror',e=>{errors.push(e.message);console.log('浏览器异常 '+e.message)});
  page.on('response',res=>{if(res.status()>=400)httpErrors.push([res.status(),new URL(res.url()).pathname])});
  await page.goto(base+'/agent?workspace='+project.id+'&view=aigc');
  await check('AIGC 图片空态、目录与六个媒体标签',async()=>{
    await page.getByText('还没有生成记录。').waitFor();
    assert.equal(await page.locator('#tool-content .pm-task-modes [data-kind]').count(),6);
    assert.match(await page.locator('.pm-task-dir').getAttribute('title'),/^assets\/resources\/aigc\/images$/);
    await capture('aigc-initial',{
      '.pm-task-modes [data-kind=image]':[1594,104,70,32],
      '.pm-task-filters [data-filter=scope]':[1596,157,144,32],
      '.pm-task-filters [data-filter=source]':[1748,157,98,32],
      '.pm-task-filters [data-filter=query]':[1905,157,499,32],
      '.pm-task-filters [data-filter=status]':[2412,157,72,32],
      '.pm-task-body .pm-empty svg':[2048,691,24,24]
    });
    await page.screenshot({path:path.join(temp,'shell-aigc-crop.png'),clip:{x:1572,y:0,width:980,height:1274}});
  });
  await page.goto(base+'/asset-library?workspace='+project.id);
  await check('真实工作台入口、20 项分页、团队和目录',async()=>{
    await page.locator('.pm-card').nth(19).waitFor();
    assert.equal(await page.locator('.pm-card').count(),20);
    await capture('library',{
      '.pm-top h1':[288,24,368,32],'.pm-scope .pm-tabstrip':[288,99,121,42],
      '.pm-search input':[288,154,384,36],'[data-filter=tag]':[684,154,150,36],
      '[data-filter=sort]':[846,154,150,36],'.pm-categories':[288,203,2232,46],
      '.pm-tree-card':[300,278,231,821],'.pm-usage':[300,1111,231,88],
      '.pm-grid .pm-card':[659,298,334,399],'.pm-pages':[544,1155,1976,56]
    });
    const parentFolder=page.locator('.pm-folder[data-path="项目资产"]'),nestedFolder=page.locator('.pm-folder[data-path="项目资产/界面字体"]');
    assert.equal(await nestedFolder.count(),0);
    assert.equal(await parentFolder.locator('small').textContent(),'(23)');
    await parentFolder.locator('[data-act=toggle]').click();
    assert.equal(await nestedFolder.locator('small').textContent(),'(23)');
    await parentFolder.locator('[data-act=toggle]').click();
    assert.equal(await nestedFolder.count(),0);
    await act('next').click();assert.equal(await page.locator('.pm-card').count(),3);
    await act('prev').click();await page.locator('.pm-card').nth(19).waitFor();
    const url=await api('list?limit=1');
    assert.equal(url.total,23);assert.equal(url.items[0].hash,sha(font));
  });
  await check('侧栏内生图和音频页、素材保存与新任务',async()=>{
    await page.setViewportSize({width:2552,height:1227});
    await act('studio-image').click();
    await page.locator('.pm-studio').waitFor();
    await capture('image',{
      '.pm-studio-head h1':[308,32,262,32],'.pm-studio-controls':[288,132,360,1039],
      '.pm-studio [name=prompt]':[308,180,319,98],'.pm-studio [name=alpha]':[308,326,176,36],
      '.pm-ratio-group button':[308,437,59,67],'.pm-studio .pm-drop':[308,660,319,120],
      '.pm-studio [data-act=generate]':[308,868,319,36]
    });
    await page.locator('.pm-studio [name=prompt]').fill('绿色游戏按钮“再来一局”');
    const [saved]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/media/local')),act('generate').click()]);
    const reply=await saved.json();
    assert.equal(reply.items[0].mime,'image/png');
    await page.locator('.pm-studio .pm-saved').getByText('已保存到素材库').or(page.getByText('已保存到素材库')).first().waitFor();
    await img('generated');
    await act('back').click();
    await act('studio-audio').click();
    await page.locator('.pm-sound-card').nth(1).waitFor();
    await capture('audio',{
      '.pm-studio-head h1':[288,32,305,32],'.pm-sound-card':[312,148,320,383],
      '.pm-sound-card:nth-child(2)':[312,547,320,325],'.pm-studio-empty':[648,148,1838,250],
      '.pm-studio [name=prompt]':[329,225,286,78]
    });
    await act('back').click();
  });
  await check('素材库卡片复制到当前工程并出现在真实聊天草稿',async()=>{
    await page.locator('[data-category=image]').click();
    await page.locator('.pm-card').first().waitFor();
    assert.equal(await page.locator('.pm-card').count(),1);
    await page.locator('.pm-card').first().hover();
    await act('select').click();await act('compose').click();
    await popup().locator('[data-act=accept]').click();
    await page.waitForURL(/\/agent/);
    await page.locator('#conversation').getByText(/图片\.png/).first().waitFor();
    await img('compose');
    assert.ok(fs.existsSync(path.join(project.directory,'assets/resources/playcraft/图片.png')));
  });
  await check('作品面板 AIGC、刷新后历史恢复与窄屏素材页',async()=>{
    await page.goto(base+'/agent?workspace='+project.id+'&view=aigc');
    await page.locator('#tool-content .pm-task-grid article').first().waitFor();
    await page.locator('.pm-task-modes [data-kind=video]').click();
    await page.getByText('还没有生成记录。').waitFor();
    await img('aigc-empty');
    await page.locator('.pm-task-modes [data-kind=image]').click();
    await page.locator('#tool-content .pm-task-grid article').first().waitFor();
    await img('aigc');
    await page.setViewportSize({width:390,height:760});
    await page.goto(base+'/asset-library?workspace='+project.id);
    await page.locator('.pm-card').first().waitFor();
    await img('narrow');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    await act('upload').click();
    await popup().locator('[data-files]').setInputFiles({name:'示意图.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
    await popup().locator('.pm-queue tbody tr').waitFor();
    await popup().locator('[data-act=recommend]').click();
    await waitForMedia(page,()=>document.querySelector('.pm-queue [data-field=tags]')?.value.includes('1×1'),16000);
    await img('narrow-upload');
    const fits=async selector=>page.locator(selector).first().evaluate(el=>({visible:el.clientWidth,content:el.scrollWidth}));
    const uploadSize=await fits('.pm-upload .pm-dialog-body');
    assert.ok(uploadSize.content<=uploadSize.visible+1,'上传弹窗横向溢出 '+JSON.stringify(uploadSize));
    const uploadQueue=await fits('.pm-upload .pm-queue');
    assert.ok(uploadQueue.content<=uploadQueue.visible+1,'上传队列横向溢出 '+JSON.stringify(uploadQueue));
    await page.keyboard.press('Escape');
    await page.locator('.pm-upload').waitFor({state:'detached'});
    await act('studio-image').click();
    await page.locator('.pm-studio [name=prompt]').fill('紫色星星');
    await img('narrow-image');
    for(const selector of ['.pm-studio-head','.pm-studio-main','.pm-studio-controls']){
      const size=await fits(selector);
      assert.ok(size.content<=size.visible+1,selector+' 横向溢出 '+JSON.stringify(size));
    }
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/media/local')),act('generate').click()]);
    assert.equal(response.status(),200);
    await waitForMedia(page,()=>document.querySelector('.pm-stage img')?.naturalWidth===512,16000);
    await page.locator('.pm-stage img').scrollIntoViewIfNeeded();
    await img('narrow-result');
    await act('back').click();
    await act('studio-audio').click();
    await page.locator('.pm-studio [name=prompt]').fill('清脆跳跃声');
    await img('narrow-audio');
    for(const selector of ['.pm-studio-head','.pm-studio-main','.pm-studio-controls']){
      const size=await fits(selector);
      assert.ok(size.content<=size.visible+1,selector+' 音频页横向溢出 '+JSON.stringify(size));
    }
    await act('back').click();
  });
  assert.deepEqual(errors,[]);
  assert.equal(httpErrors.filter(x=>x[1].includes('media')).length,0);
  await check('真实分片上传、二进制范围读取、数据一致性与完整下载',async()=>{
    const file=Buffer.alloc(3*1024*1024+48,0x58);
    file.write('PlayCraft',2*1024*1024-4);file.write('done',file.length-4);
    let state={offset:0};
    while(state.offset<file.length){
      state=await api('chunk',{...state,data:file.subarray(state.offset,state.offset+2*1024*1024).toString('base64')});
    }
    const {item}=await api('upload',{name:'多块数据.bin',uploadId:state.id,size:file.length,hash:sha(file)});
    const url=base+'/api/projects/'+project.id+'/media/file?id='+item.id;
    const middle=await fetch(url,{headers:{Range:'bytes=2097148-2097156'}});
    assert.equal(middle.status,206);assert.equal(await middle.text(),'PlayCraft');
    const tail=await fetch(url,{headers:{Range:'bytes=-4'}});
    assert.equal(tail.status,206);assert.equal(await tail.text(),'done');
    const full=await fetch(url+'&download=1');
    assert.equal(full.status,200);assert.match(full.headers.get('content-disposition'),/attachment/);
    assert.equal(sha(Buffer.from(await full.arrayBuffer())),item.hash);
  });
  await compare();
}
run().catch(async e=>{
  console.error(e);process.exitCode=1;
  if(page){await img('failure').catch(()=>{});console.log(await page.evaluate(()=>document.body.innerText.slice(-850)).catch(()=>''))}
}).finally(async()=>{
  if(browser)await browser.close();
  if(app.listening)app.stop();
  fs.writeFileSync(path.join(temp,'shell-report.json'),JSON.stringify({groups,metrics,errors,httpErrors},null,2));
  if(fs.realpathSync(path.dirname(home))===fs.realpathSync(temp)&&/^shell-\w+$/.test(path.basename(home)))fs.rmSync(home,{recursive:true,force:true,maxRetries:3});
});
