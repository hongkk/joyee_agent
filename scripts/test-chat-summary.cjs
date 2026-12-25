'use strict';
// Independent browser checks for the local compaction extension.
// All data is disposable. No actual CLI, model account or build is used.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {once}=require('node:events');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {openBrowser}=require('./browser.cjs');
const {controlledTransport}=require('./test-chat-fixture.cjs');
const root=path.resolve(__dirname,'..');
const evidence=path.join(root,'docs','evidence','chat');
const work=path.join(root,'.local','chat');
fs.mkdirSync(work,{recursive:true});
const home=process.env.PLAYCRAFT_HOME=fs.mkdtempSync(path.join(work,'summary-'));
const {createStudio}=require('../server/index.cjs');
const {snapshot,dirOf}=require('../server/project.cjs');

async function until(check,reason) {
  const deadline=Date.now()+14000;
  while(Date.now()<deadline){if(await check())return;await delay(40);}
  throw new Error('等待超时 · '+reason);
}
async function main(){
  const browser=await openBrowser();
  const page=await browser.newPage({viewport:{width:1460,height:900},locale:'zh-CN',reducedMotion:'reduce'});
  page.setDefaultTimeout(10000);
  const runtime=controlledTransport();
  const app=createStudio({demo:false,agentOptions:{runtime}});
  const results=[],errors=[],streams=new Set(),sent=[],dimensions={};
  const test=async(name,run)=>{
    try {await run();assert.deepEqual(errors,[]);results.push({name,pass:true});console.log('OK',name);}
    catch(e){results.push({name,pass:false});throw e;}
  };
  app.on('request',(req,res)=>{
    if(!req.url.endsWith('/agent/events'))return;
    streams.add(res);res.on('close',()=>streams.delete(res));
  });
  page.on('pageerror',err=>errors.push(err.message));
  page.on('request',req=>{
    if(req.method()==='POST' && req.url().includes('/agent/'))
      sent.push({op:req.url().split('/').at(-1),sessionId:req.postDataJSON()?.sessionId});
  });
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const origin='http://127.0.0.1:'+app.address().port;
  const api=async(route,body)=>{
    const res=await fetch(origin+'/api/'+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    const data=await res.json();
    assert.ok(res.ok,data.error || String(res.status));
    return data;
  };
  let project,other,sessionId,initialHash,summary,previousTurns,recentCount;
  const state=async()=>api('projects/'+project+'/agent/state');
  const session=async()=>(await state()).sessions.find(s=>s.id===sessionId);
  const action=(op,body)=>api('projects/'+project+'/agent/'+op,body);
  const begin=async message=>{
    const index=runtime.rows.length;
    await action('turn',{requestId:randomUUID(),sessionId,message,mode:'read'});
    await until(()=>runtime.rows.length===index+1,'受控任务');
    return runtime.rows[index];
  };
  const finish=async(row,answer)=>{
    row.finish({answer});
    await until(async()=>(await session()).turns.at(-1).status==='completed','任务结束');
  };
  const history=row=>{
    const raw=row.input[0].text.split('\n\n').find(chunk=>chunk.startsWith('{"project":'));
    assert.ok(raw,'缺少服务端模型上下文');
    return JSON.parse(raw).previous;
  };
  const zipHash=()=>snapshot(dirOf(project));
  const ask=page.locator('#chat-input');
  const note=page.locator('.chat-history-note [data-action=summary]');
  const panel=page.locator('.chat-summary');
  const dialog=page.locator('[role=dialog]').filter({has:panel});
  const toggle=panel.locator('[data-uncompact]');
  const status=panel.locator('[role=status]');
  const pre=panel.locator('pre');
  const undoCount=()=>sent.filter(op=>op.op==='uncompact').length;
  const lang=async key=>{
    await page.locator('[data-pc=language]').first().click();
    await page.locator('.pc-popup [data-value='+key+']').click();
  };
  const shot=async name=>{
    await until(async()=>await page.locator('#notifications .pc-toast').count()===0,'等待临时提示淡出');
    dimensions[name]=await dialog.boundingBox();
    await dialog.screenshot({path:path.join(home,name+'.png')});
  };
  const compact=async()=>{
    await ask.fill('/compact');await ask.press('Enter');
    await note.waitFor({state:'attached'});
    await until(async()=>!!(await session()).compacted,'保存压缩的会话');
  };
  const first='目标是让小船沿河流前进并安全靠岸。';
  const extra='保留长按减速，检查方向提示。';
  // Keep each turn long enough to exercise both compaction and the later
  // history window. Different checks make the scroll position recognizable.
  const cases=[
    '起步时让船头朝向河心，指引只在第一次触摸前显示。',
    '在第一个转弯前留出两秒反应时间，岸边的方向标识不能遮挡小船。',
    '测试左手和右手操作，长按减速期间仍可改变船头方向。',
    '松开手指后逐渐恢复巡航速度，转向速度不要突然跳变。',
    '把浅滩的颜色调亮，石头边缘加一圈浅色水纹，方便提前看清路线。',
    '竖屏画面顶部显示剩余距离和目标码头，避开设备的安全区域。',
    '连续转弯后检查视野，确保前方至少能看到两个船身长度的河道。',
    '碰到浮木时轻微减速并保留转向，不直接结束本轮。',
    '短暂离开页面再回来，检查是否清除了此前按住不放的手势。',
    '进入码头区域后显示靠岸提示，低速贴近泊位两秒才算完成。',
    '靠岸成功后停住小船，等待玩家选择再来一次，再回到河道起点。',
    '记录首次上手、第一次转弯和靠岸三个阶段的实际操作结果。',
  ];
  const prose=(i,n)=>Array.from({length:n},(_,k)=>cases[(i+k)%cases.length]).join('');
  try {
    const make=async name=>(await api('projects',{name,kind:'starter',build:false})).project.id;
    project=await make('历史节选验收');other=await make('独立工程');
    initialHash=zipHash();
    sessionId=(await action('new',{title:'小船控制方案'})).currentId;
    for(let i=0;i<14;i++){
      const message=i===0?first:'第 '+(i+1)+' 轮检查。'+prose(i,23);
      const step=await begin(message);
      if(!i)await action('steer',{sessionId,turnId:(await session()).turns[0].id,requestId:randomUUID(),message:extra});
      await finish(step,i===0?'记录目标。保留字面标记 <b>起点</b>。':prose(i+7,49)+'阶段 '+(i+1)+' 完成。');
    }
    await page.goto(origin+'/agent?workspace='+other);
    await page.locator('.chat-project [data-action=select-project][data-value="'+project+'"]').click();
    await page.locator('.chat-heading').filter({hasText:'小船控制方案'}).waitFor();
    await test('M01 保留原 /compact 入口，仅已压缩聊天显示查看摘要',async()=>{
      assert.equal(await note.count(),0);
      const original=await session();
      await compact();
      const current=await session();
      assert.deepEqual(current.turns,original.turns);
      assert.equal(await note.count(),1);
      summary=current.summary;
      assert.ok(summary.length>8000 && summary.length<=10000);
      for(const phrase of [first,extra,'中间省略','阶段 14 完成。'])assert.ok(summary.includes(phrase));
      assert.equal(runtime.rows.length,14);
    });
    await test('M02 完整服务端摘要逐字一致，按纯文本显示并可滚到末行',async()=>{
      await ask.fill('等待我确认后继续');
      await note.click();
      assert.equal(await pre.textContent(),summary);
      assert.equal(await pre.locator('b').count(),0);
      assert.match(await panel.innerText(),/本机生成的聊天节选/);
      assert.match(await panel.innerText(),/不会删除聊天或改动项目文件/);
      await shot('desktop');
      assert.ok(await pre.evaluate(node=>{node.scrollTop=node.scrollHeight;return node.scrollTop>0;}));
      await page.keyboard.press('Escape');
      assert.equal(await ask.inputValue(),'等待我确认后继续');
      assert.equal(undoCount(),0);
    });
    await test('M03 英文窄屏正文不变、操作可达且无横向溢出',async()=>{
      await lang('en');await page.setViewportSize({width:390,height:768});
      if(!await ask.isVisible())await page.locator('.phone-bar [data-pc=mobile-chat]').click();
      assert.equal(await note.textContent(),'View summary');
      await note.click();
      assert.equal(await pre.textContent(),summary);
      assert.equal(await toggle.innerText(),'Undo compaction');
      assert.match(await panel.innerText(),/recent history window/);
      assert.ok(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
      const box=await toggle.boundingBox();
      assert.ok(box.x>=0 && box.x+box.width<=390 && box.y+box.height<=768,JSON.stringify(box));
      await shot('narrow');
      await panel.locator('[data-dismiss]').click();
      await page.setViewportSize({width:1460,height:900});await lang('zh');
      assert.equal(await ask.inputValue(),'等待我确认后继续');
    });
    await test('M04 SSE 断线时只读摘要，完整快照恢复后可操作',async()=>{
      await note.click();
      await until(()=>streams.size===1,'事件流');
      for(const stream of streams)stream.end();
      await status.filter({hasText:'连接断开'}).waitFor();
      assert.equal(await toggle.isDisabled(),true);
      assert.equal(await pre.textContent(),summary);
      assert.equal(undoCount(),0);
      await until(async()=>await toggle.isEnabled() && streams.size===1,'重新收到完整快照');
    });
    await test('M05 运行期间禁止解除，服务交给受控模型的历史包含完整摘要',async()=>{
      const step=await begin('核对摘要可用性');
      await status.filter({hasText:'本轮结束'}).waitFor();
      assert.equal(await toggle.isDisabled(),true);
      assert.equal(history(step).summary,summary);
      assert.deepEqual(history(step).recent,[]);
      await finish(step,'确认新回合完成。');
      await until(()=>toggle.isEnabled(),'执行结束后恢复按钮');
      previousTurns=(await session()).turns;
    });
    await test('M06 操作被拒绝时保留摘要、显示服务原因、可重试',async()=>{
      await page.route('**/agent/uncompact',r=>r.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'隔离测试中的状态冲突'})}),{times:1});
      await toggle.click();
      await status.filter({hasText:'隔离测试中的状态冲突'}).waitFor();
      assert.equal(await pre.textContent(),summary);
      assert.equal((await session()).summary,summary);
      assert.equal(await toggle.isEnabled(),true);
    });
    await test('M07 双击仅提交一次解除，原消息、草稿和工程完整保留',async()=>{
      const n=undoCount();
      let resume;
      const gate=new Promise(resolve=>{resume=resolve;});
      await page.route('**/agent/uncompact',async r=>{await gate;await r.continue();},{times:1});
      await toggle.evaluate(b=>{b.click();b.click();});
      try{
        await status.filter({hasText:'正在解除'}).waitFor();
        assert.equal(await toggle.isDisabled(),true);
      }finally{resume();}
      await panel.waitFor({state:'detached'});
      await until(async()=>!(await session()).compacted,'成功移除压缩状态');
      const current=await session();
      assert.equal(undoCount(),n+1);
      assert.equal(sent.at(-1).sessionId,sessionId);
      assert.equal(current.summary,undefined);assert.equal(current.compressedUntil,undefined);
      assert.deepEqual(current.turns,previousTurns);
      assert.equal(await note.count(),0);
      assert.equal(await ask.inputValue(),'等待我确认后继续');
      assert.equal(zipHash(),initialHash);
    });
    await test('M08 解除后新回合改用最近历史窗口，完整会话仍可查阅',async()=>{
      const step=await begin('验证未压缩的最近历史');
      const h=history(step);
      assert.equal(h.summary,undefined);
      recentCount=h.recent.length;
      assert.ok(recentCount>0 && recentCount<previousTurns.length);
      assert.equal(h.recent.at(-1).user,'核对摘要可用性');
      assert.ok(!h.recent.some(t=>t.user===first));
      await finish(step,'最近历史窗口验证完成。');
      assert.equal((await session()).turns[0].message,first);
    });
    await test('M09 同页切换工程时关闭摘要弹窗，原工程压缩状态不变',async()=>{
      await compact();await note.click();
      await panel.waitFor();
      const before=undoCount();
      await page.evaluate(()=>history.back());
      await page.locator('.chat-project.current[data-project-id="'+other+'"]').waitFor();
      assert.equal(await panel.count(),0);
      assert.equal(await note.count(),0);
      assert.equal(undoCount(),before);
      assert.ok((await session()).compacted);
      assert.equal(await ask.inputValue(),'');
      assert.equal(zipHash(),initialHash);
      assert.equal((await api('state')).jobs.length,0);
    });
    assert.equal(results.length,9);
    const report={
      scope:'独立浏览器、真实本机服务与临时工程，模型使用受控传输。M06 注入一次 409。未使用真实账号和编译。',
      checked:new Date().toISOString(),plan:9,passed:results.length,partial:0,failed:0,blocked:0,untested:0,
      summaryCharacters:summary.length,turnsBeforeUndo:previousTurns.length,recentAfterUndo:recentCount,
      modelRuns:runtime.rows.length,sourceUnchanged:true,dimensions,results,
    };
    fs.mkdirSync(evidence,{recursive:true});
    const sheet=await browser.newPage({viewport:{width:1200,height:1024}});
    const png=name=>'data:image/png;base64,'+fs.readFileSync(path.join(home,name+'.png')).toString('base64');
    await sheet.setContent('<meta charset="utf-8"><style>body{margin:0}main{display:flex;gap:15px;padding:15px;width:max-content;background:#0e1522;color:#dbeafe;font:14px Microsoft YaHei,sans-serif}h3{margin:0 0 12px}</style><main><div><h3>M02 · 完整本机节选，可滚动阅读</h3><img src="'+png('desktop')+'"></div><div><h3>M03 · 英文窄屏，原文保持不变</h3><img src="'+png('narrow')+'"></div></main>');
    await sheet.locator('main').screenshot({path:path.join(evidence,'summary.png')});
    fs.writeFileSync(path.join(evidence,'summary.json'),JSON.stringify(report,null,2)+'\n');
    console.log('摘要专项通过',report.passed,summary.length,recentCount);
  }catch(err){
    await page.screenshot({path:path.join(home,'failed.png')});
    console.error('截图目录',path.basename(home),errors);throw err;
  }finally{
    await browser.close();
    const closed=once(app,'close');app.stop();app.closeAllConnections();await closed;
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
