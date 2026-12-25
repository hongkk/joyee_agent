'use strict';
// Static browser exercise. Only the real route parser and event evaluator run
// on the server side. No model, project workspace or long playtest is needed.
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {once}=require('node:events');
const assert=require('node:assert/strict');
const root=path.join(__dirname,'..');
const folder=path.join(root,'.local','p0reference-ui');
fs.mkdirSync(folder,{recursive:true});
const home=fs.mkdtempSync(path.join(folder,'routes-'));
process.env.PLAYCRAFT_HOME=home;
const {normalize,evaluate}=require('../server/replica-routes.cjs');
const {openBrowser}=require('./browser.cjs');
const {samplePng}=require('./test-reference-media.cjs');

const projectId='011111111111',refId='022222222222',jobId='033333333333',other='099999999999';
const base='/api/projects/'+projectId+'/references/';
const ref={id:refId,kind:'html',name:'方块跳跃.html',width:360,height:640,actions:[],
  frames:[{atMs:0,url:base+'file?id='+refId+'&file=frame-0.png'}],
  replica:{textureCount:1,moduleCount:1,sceneCount:1,soundCount:1}};
const raw=[
  {goal:'progress',width:360,height:640,readyMs:1000,untilMs:60000,
    actions:[{type:'drag',atMs:500,x:.5,y:.45,toX:.4,toY:.45,durationMs:400},{type:'tap',atMs:2500,x:.3,y:.82}],
    snapshots:[3000,1200,1200]},
  {goal:'timeout',width:640,height:360,readyMs:1200,untilMs:61000,timeoutMs:58000,
    actions:[{type:'tap',atMs:400,x:.45,y:.6}]},
];
const canonical=normalize(raw);
function result(r,i) {
  const events=[{source:'trackingEvent',channel:'applovin',name:'CHALLENGE_STARTED',at:r.readyMs+r.actions[0].atMs}];
  if (!i) events.push({...events[0],name:'CHALLENGE_PASS_25',at:r.readyMs+3200});
  const trace=r.actions.map((a,j)=>({action:a.type,step:j+1,at:r.readyMs+a.atMs,end:r.readyMs+a.atMs+(a.durationMs||110)}));
  trace.push(...r.snapshots.map((ms,j)=>({action:'snapshot',passed:true,snapshot:{},step:j+3,at:r.readyMs+ms})));
  return evaluate(r,{id:i?'055555555555':'044444444444',ok:true,trace,events,durationMs:r.untilMs+r.readyMs});
}
const manual={id:'066666666666',referenceId:refId,projectId,jobId,createdAt:Date.UTC(2026,11,24,8,0),origin:'user',ok:false,
  routes:canonical,results:canonical.map(result)};
manual.results[0].baselineId='088888888888';
manual.results[0].note='某帧存在时间误差。';
manual.results[0].score=37.5;
Object.assign(manual.results[0].snapshots[0],{referenceIndex:0,sourceAtMs:1420,score:13.2});
Object.assign(manual.results[0].snapshots[1],{referenceIndex:12,score:100});
manual.results[0].snapshots.push({step:0,atMs:5000},{step:241,atMs:5500});
const model={...manual,id:'077777777777',origin:'model',ok:true,routes:[canonical[0]],results:[{
  ...manual.results[0],baselineId:null,events:[...manual.results[0].events,{atMs:4000,name:'<img src=x onerror="window.evil=true">'}],
}]};
const shell=`<!doctype html><html lang="zh-CN" class="dark"><meta charset="utf-8">
  <link rel="stylesheet" href="/portal/shell.css"><link rel="stylesheet" href="/portal/chat.css">
  <link rel="stylesheet" href="/portal/reference.css"><script src="/lucide.js"></script>
  <body><div class="pc-chat"><div class="chat-bubble"></div></div></body></html>`;

async function main() {
  assert.equal(manual.results[0].ok,true);
  assert.equal(manual.results[1].ok,false);
  assert.throws(()=>normalize([{...raw[0],snapshots:[501]}]),/快照时间|快照/);
  assert.throws(()=>normalize([{...raw[0],actions:[raw[0].actions[0],{...raw[0].actions[1],atMs:600}]}]),/动作/);
  assert.throws(()=>normalize(Array(3).fill({...raw[0],untilMs:90000})),/210/);
  assert.equal(normalize([raw[0],raw[0]]).length,2);
  if (process.argv.includes('--logic')) {console.log('路线契约与事件判断通过');return}
  const server=http.createServer((req,res)=>{res.writeHead(404);res.end()});
  server.listen(0,'127.0.0.1');
  const errors=[],unexpected=[],requests=[],checks=[],images=[];
  const ok=name=>{checks.push(name);console.log('OK',name)};
  let browser,page,shotBytes,badRun=false;
  try {
    await once(server,'listening');
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await openBrowser({showScrollbars:true});
    page=await browser.newPage({viewport:{width:1280,height:860},acceptDownloads:true});
    page.setDefaultTimeout(7000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const req=route.request(), {pathname,origin:address,search}=new URL(req.url());
      if (address!==origin) {unexpected.push(req.url());return route.abort()}
      if (pathname==='/') return route.fulfill({contentType:'text/html; charset=utf-8',body:shell});
      if (pathname==='/lucide.js') return route.fulfill({path:path.join(root,'node_modules/lucide/dist/umd/lucide.js')});
      if (/^\/portal\/(?:[\w-]+\/)*[\w.-]+\.(?:js|css|woff2)$/.test(pathname))
        return route.fulfill({path:path.join(root,pathname.slice(1))});
      if (pathname===base+'file' && /^\?id=[0-9a-f]{12}&file=frame-0\.png$/.test(search))
        return route.fulfill({contentType:'image/png',body:samplePng()});
      if (pathname==='/api/projects/'+projectId+'/playtest/runs/044444444444/step-3.jpg' ||
          pathname==='/api/projects/'+projectId+'/playtest/runs/044444444444/step-4.jpg')
        return route.fulfill({contentType:'image/jpeg',body:shotBytes});
      if (pathname===base+'routes' && req.method()==='GET' && search==='?id='+refId) {
        requests.push({history:true});
        return route.fulfill({json:{items:[manual,model,{...manual,projectId:other},{...manual,referenceId:other},
          {...manual,results:[{...manual.results[0],runId:'../../outside'}]}]}});
      }
      if ([base+'validate',base+'routes'].includes(pathname) && req.method()==='POST') {
        const body=req.postDataJSON();
        requests.push({op:pathname.slice(base.length),body});
        try {
          assert.equal(body.id,refId);
          const routes=normalize(body.routes);
          if (pathname===base+'validate') return route.fulfill({json:{routes}});
          assert.equal(body.jobId,jobId);
          assert.deepEqual(routes,canonical);
          return route.fulfill({json:badRun?{...manual,jobId:other}:manual});
        } catch(error) {return route.fulfill({status:400,json:{error:error.message}})}
      }
      unexpected.push(pathname);
      return route.abort();
    });
    await page.goto(origin+'/');
    const encoded=await page.evaluate(async project=>{
      const ui=await import('/portal/ui.js'), mod=await import('/portal/reference.js');
      const ctx={...ui,...ui.bus(),project,agent:{currentId:'session-A'},api:op=>'/api/projects/'+ctx.project.id+'/'+op};
      const saved=[];
      function open(args) {
        if (args.turn) document.querySelector('.chat-bubble').innerHTML=mod.referenceCard(args.turn);
        return void mod.openReferences(ctx,{...args,onSave:(refs,options)=>{saved.push({refs,options})}});
      }
      Object.assign(window,{ctx,saved,openReference:open});
      const canvas=document.createElement('canvas');
      canvas.width=160;canvas.height=90;
      const g=canvas.getContext('2d');
      g.fillStyle='#183669';g.fillRect(0,0,160,90);g.fillStyle='#68ebc5';g.fillRect(12,8,95,9);
      g.fillStyle='#ffc454';g.fillRect(74,51,24,24);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    },{id:projectId,previewId:jobId});
    shotBytes=Buffer.from(encoded,'base64');
    const open=(args={refs:[ref]})=>page.evaluate(args=>openReference(args),args);
    const close=()=>page.keyboard.press('Escape');
    const loc=selector=>page.locator(selector);
    const button=attr=>loc('[data-route-'+attr+']');
    const routeOpen=()=>loc('[data-routes-open]').click();
    const save=async()=>{await loc('[data-rf=save]').click();return page.evaluate(()=>saved.at(-1).options)};
    const capture=async key=>{
      const file=key+'.png';images.push(file);
      await page.screenshot({path:path.join(home,file),animations:'disabled'});
    };
    const checkFit=async()=>{
      const overflow=await loc('.rf-route-body,.rf-route-row,.rf-route-results,.rf-route-options,.rf-route-attach,.rf-sub,.rf-route-evidence').evaluateAll(nodes=>
        nodes.filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.scrollWidth,el.clientWidth]));
      assert.deepEqual(overflow,[]);
    };
    const file=payload=>button('file').setInputFiles({name:'路线.json',mimeType:'application/json',buffer:Buffer.from(payload)});
    const download=async button=>{
      const ready=page.waitForEvent('download');await button.click();
      const item=await ready;
      assert.match(item.suggestedFilename(),/\.json$/);
      return JSON.parse(fs.readFileSync(await item.path(),'utf8'));
    };

    await open();
    assert.equal(await button('ai').isChecked(),true);
    const defaults=await save();
    assert.equal(defaults.useRoutes,true);assert.ok(!('routes' in defaults));
    for (const alternate of [{...ref,frames:[]},{...ref,kind:'image'}]) {
      await open({refs:[alternate]});
      assert.equal(await loc('[data-routes-open]').count(),0);
      await close();
    }
    ok('仅带采样帧的 HTML 显示入口，默认允许 AI，不自动附加路线');

    const options={primaryId:refId,compare:true,recordReplica:false,importSounds:false,importTextures:true};
    await open({refs:[ref],options});
    await routeOpen();
    assert.deepEqual(normalize(await download(button('example'))).map(r=>r.goal),['progress']);
    assert.equal(requests.length,0);
    await file('{bad');
    await loc('.rf-route-message').getByText('无法解析 JSON',{exact:false}).waitFor();
    await file(JSON.stringify([{...raw[0],snapshots:[520]}]));
    await loc('.rf-route-message').getByText(/快照/).waitFor();
    assert.equal(await button('run').isDisabled(),true);
    await file(JSON.stringify(raw));
    await loc('.rf-route-preview strong').getByText(/2 条/).waitFor();
    assert.deepEqual(await download(button('export')),canonical);
    assert.match(await button('attached').innerText(),/未选择/);
    await checkFit();await capture('routes');
    ok('下载示例、错误 JSON、快照冲突、规范化往返与可选超时字段');

    badRun=true;
    await button('run').click();
    await loc('.rf-route-message').getByText(/构建不符/).waitFor();
    badRun=false;
    await button('run').click();
    await loc('.rf-route-results').waitFor();
    assert.match(await loc('.rf-route-results').innerText(),/未通过/);
    assert.match(await loc('.rf-route-results').innerText(),/未收到失败事件/);
    assert.equal(await button('shot').count(),2);
    assert.match(await loc('.rf-route-results').innerText(),/时间误差/);
    assert.match(await loc('.rf-route-results').innerText(),/画面相似度 37\.5 分/);
    assert.equal(await button('shot').first().locator('img').count(),2);
    assert.equal(await button('shot').nth(1).locator('img').count(),1);
    assert.equal(await loc('.rf-route-events img').count(),0);
    assert.equal(await page.evaluate(()=>window.evil),undefined);
    await checkFit();await capture('route-report');
    await button('shot').first().click();
    assert.match(await loc('.rf-route-large img').first().getAttribute('src'),/references\/file\?id=088888888888&file=frame-0\.png$/);
    assert.match(await loc('.rf-route-large img').last().getAttribute('src'),/step-3\.jpg$/);
    assert.match(await loc('.rf-route-large').innerText(),/原件 · 1\.42 秒/);
    assert.match(await loc('.rf-zoom [role=status]').innerText(),/13\.2 分/);
    await capture('paired-snapshot');
    await button('image').nth(1).click();
    assert.match(await loc('.rf-route-large img').getAttribute('src'),/step-4\.jpg$/);
    await close();
    await button('tab=plan').click();
    assert.match(await button('attached').innerText(),/未选择/);
    await close();
    assert.equal((await save()).routes,undefined);
    ok('手动执行绑定构建，失败、事件、有效快照与大图可查，运行不改对话路线');

    await open({refs:[ref],options});
    await routeOpen();
    await button('tab=history').click();
    await button('history').first().waitFor();
    assert.equal(await button('history').count(),2);
    await button('history').nth(1).click();
    assert.match(await loc('.rf-route-results').innerText(),/所选 1 条路线通过/);
    assert.match(await loc('.rf-route-results').innerText(),/window\.evil/);
    assert.equal(await loc('.rf-route-events img').count(),0);
    assert.equal(await page.evaluate(()=>window.evil),undefined);
    assert.equal(await button('shot').first().locator('img').count(),1);
    await button('load').filter({visible:true}).click();
    await button('attach').click();
    assert.match(await button('attached').innerText(),/已选 1 条/);
    await button('clear').click();
    await file(JSON.stringify(raw));
    await loc('.rf-route-preview strong').getByText(/2 条/).waitFor();
    await button('attach').click();
    await close();
    await button('ai').uncheck();
    await loc('[data-rf=reset]').click();
    const attached=await save();
    assert.deepEqual(attached.routes,canonical);
    assert.equal(attached.useRoutes,false);
    assert.equal(attached.recordReplica,false);
    assert.equal(attached.importSounds,false);
    assert.equal(attached.importTextures,true);
    ok('历史筛选、手动优先于 AI、撤选与重置保持音频、录像和路线独立');

    await open({refs:[ref,{...ref,id:other}],options:attached});
    await loc('[data-rf=select]').nth(1).click();
    await loc('[data-rf=primary]').click();
    assert.match(await button('selection').innerText(),/未选/);
    await loc('[data-rf=select]').first().click();
    await loc('[data-rf=primary]').click();
    assert.match(await button('selection').innerText(),/已选 2/);
    await loc('[data-compare]').uncheck();
    await routeOpen();
    assert.equal(await button('attach').isDisabled(),true);
    assert.equal(await button('run').isEnabled(),true);
    await close();
    const off=await save();
    assert.equal(off.routes,undefined);assert.equal(off.useRoutes,undefined);
    await open({refs:[{...ref,id:other}],options:attached});
    assert.match(await button('selection').innerText(),/未选/);
    assert.equal((await save()).routes,undefined);
    ok('切换主参考严格区分选择，关闭自动对比不发送路线且能独立运行');

    await open({refs:[ref],options:attached});
    await routeOpen();
    await loc('.rf-route-code summary').click();
    await loc('.rf-route-code textarea').fill(JSON.stringify([raw[0]]));
    assert.equal(await button('run').isDisabled(),true);
    await button('validate').click();
    await loc('.rf-route-preview strong').getByText(/1 条/).waitFor();
    await page.evaluate(()=>{ctx.project.previewId='099999999999';ctx.emit('state')});
    assert.equal(await button('run').isDisabled(),true);
    await page.evaluate(()=>{ctx.project.id='099999999999';ctx.emit('state')});
    assert.equal(await loc('.pc-dialog').count(),0);
    await page.evaluate(project=>{ctx.project=project},{id:projectId,previewId:jobId});
    ok('粘贴改写需重验，构建变更禁用执行，切换工程关闭所有层');

    const entry={id:other,referenceId:refId,jobId,score:100,usable:true,pairs:[]};
    const turn={id:other,references:[ref],referenceOptions:options,comparisonState:'matched',comparisons:[entry]};
    await open({turn,readOnly:true});
    assert.match(await loc('.rf-route-evidence').innerText(),/暂无整局验收/);
    assert.match(await loc('.rf-card').innerText(),/暂无整局验收/);
    await close();
    entry.routeReport={...model,referenceId:other};
    await open({turn,readOnly:true});
    assert.match(await loc('.rf-route-evidence').innerText(),/不匹配/);
    assert.equal(await button('report').count(),0);
    await close();
    entry.routeReport=manual;
    await open({turn,readOnly:true});
    assert.match(await loc('.rf-card').innerText(),/未通过/);
    await button('report').click();
    assert.equal(await button('load').count(),0);
    assert.deepEqual(await download(button('download')),canonical);
    await page.setViewportSize({width:320,height:640});
    await checkFit();await capture('routes-narrow');
    await close();await close();
    await open({refs:[ref],options:attached});
    await routeOpen();await checkFit();
    await button('tab=history').click();
    await button('history').first().waitFor();await checkFit();
    await close();await close();
    ok('100 分无整局记录提示、错版拦截、只读报告及 320 像素窄屏');

    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(home,'routes-ui.json'),JSON.stringify({checks,images,requests,unexpected,errors},null,2));
    console.log(home);
  } catch(error) {
    console.error(home,errors,unexpected);
    await page?.screenshot({path:path.join(home,'failed.png')}).catch(()=>{});
    throw error;
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});
