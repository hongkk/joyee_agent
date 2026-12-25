'use strict';
// A single real browser document stays open through process replacements and SSE cuts.
// Only a disposable PlayCraft home and the controlled model transport are used.
const fs=require('node:fs');
const path=require('node:path');
const {once}=require('node:events');
const {fork}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const assert=require('node:assert/strict');

async function worker(){
  const {createStudio}=require('../server/index.cjs');
  const {snapshot,dirOf}=require('../server/project.cjs');
  const {controlledTransport}=require('./test-chat-fixture.cjs');
  const runtime=controlledTransport();
  const app=createStudio({demo:false,agentOptions:{runtime}});
  const streams=new Set(),pending=new Map();
  let hold=false,opened=0,rejected=0,failOnce=false;
  // Keep all normal requests on the real handler. Only inject explicitly
  // requested transport-level conditions into the test's SSE subscription.
  const [serve]=app.listeners('request');
  app.removeListener('request',serve);
  app.on('request',(req,res)=>{
    if (/\/agent\/events$/.test(req.url)) {
      if (failOnce) {
        failOnce=false;rejected++;
        res.writeHead(503,{'content-type':'text/plain'});res.end('temporary outage');return;
      }
      opened++;
      streams.add(res);
      res.on('close',()=>{streams.delete(res);pending.delete(res);});
      const write=res.write.bind(res);
      res.write=(data,...args)=>{
        if (hold && String(data).includes('data: ')) {
          // The transport handshake has succeeded, but a fresh snapshot is
          // not yet available. No model, approval or receipt is manufactured.
          write(': waiting for state\n\n');
          pending.set(res,()=>write(data,...args));return true;
        }
        return write(data,...args);
      };
    }
    return serve.call(app,req,res);
  });
  app.listen(Number(process.argv[3]),'127.0.0.1');
  await once(app,'listening');
  process.on('disconnect',()=>process.exit(0));
  process.on('message',async({seq,op,value})=>{
    try {
      if (op==='crash') process.exit(0); // Simulates loss of the service without graceful shutdown.
      if (op==='stop') {
        const ended=once(app,'close');
        app.stop();app.closeAllConnections();await ended;process.exit(0);
      }
      if (op==='hold') hold=true;
      if (op==='release') {
        hold=false;
        for (const flush of pending.values()) flush();
        pending.clear();
      }
      if (op==='503') failOnce=true;
      if (op==='disconnect') for(const res of streams) res.end();
      if (op==='finish') runtime.rows.at(-1).finish(value);
      if (op==='delta') runtime.rows.at(-1).delta(value);
      const data={connections:streams.size,opened,pending:pending.size,rejected,
        calls:runtime.rows.length,steers:runtime.notes.length,active:runtime.rows.filter(row=>!row.done).length};
      if (op==='hash') data.hash=snapshot(dirOf(value));
      if (op==='input') data.includes=JSON.stringify(runtime.rows.at(-1).input).includes(value);
      process.send({seq,data});
    }catch(err){process.send({seq,error:err.message});}
  });
  process.send({ready:app.address().port});
}

async function until(test,label,timeout=14000){
  const end=Date.now()+timeout;
  while(Date.now()<end){
    if(await test())return;
    await delay(50);
  }
  throw new Error('等待超时 · '+label);
}
async function main(){
  const {openBrowser}=require('./browser.cjs');
  const root=path.resolve(__dirname,'..');
  const scratch=path.join(root,'.local','chat');
  const evidence=path.join(root,'docs','evidence','chat');
  fs.mkdirSync(scratch,{recursive:true});
  const home=fs.mkdtempSync(path.join(scratch,'reconnect-'));
  const browser=await openBrowser();
  const page=await browser.newPage({viewport:{width:1480,height:940},locale:'zh-CN',reducedMotion:'reduce'});
  page.setDefaultTimeout(14000);
  const posts=[],errors=[],results=[],events=[],images=[],history=[];
  const counter={loads:0,documents:0,processes:0,stops:0,crashes:0,cuts:0};
  let proc,port=0,seq=0,origin,project,marker,first,second,initialHash,other;
  const pending=new Map();
  const start=async()=>{
    const child=proc=fork(__filename,['--worker',String(port)],{
      env:{...process.env,PLAYCRAFT_HOME:home,PLAYCRAFT_NO_OPEN:'1'},
      stdio:['ignore','ignore','inherit','ipc'],
    });
    child.on('message',m=>{
      const slot=pending.get(m.seq);
      if(slot){pending.delete(m.seq);m.error?slot.reject(new Error(m.error)):slot.resolve(m.data);}
    });
    const firstMessage=new Promise((resolve,reject)=>{
      child.once('exit',code=>reject(new Error('测试服务提前退出 '+code)));
      child.once('message',m=>resolve(m.ready));
    });
    const bound=await firstMessage;
    if(port)assert.equal(bound,port);
    port=bound;origin='http://127.0.0.1:'+bound;counter.processes++;
  };
  const call=(op='stats',value)=>new Promise((resolve,reject)=>{
    const id=++seq;
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error('测试服务未响应 '+op));},6500);
    pending.set(id,{resolve:v=>{clearTimeout(timer);resolve(v);},reject:e=>{clearTimeout(timer);reject(e);}});
    proc.send({seq:id,op,value});
  });
  const shutdown=async(op,record=true)=>{
    if(!proc || proc.exitCode!==null)return;
    if(record) {
      history.push(await call());
      if(op==='stop')counter.stops++;else counter.crashes++;
    }
    const done=once(proc,'exit');
    proc.send({op});
    await done;
  };
  const api=async (route,body)=>{
    const res=await fetch(origin+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    assert.ok(res.ok,'HTTP '+res.status+' '+route.split('/').at(-1));return res.json();
  };
  const state=()=>api('/api/projects/'+project+'/agent/state');
  const active=db=>db.sessions.find(s=>s.id===db.currentId);
  const last=async()=>active(await state()).turns.at(-1);
  const hash=async()=>(await call('hash',project)).hash;
  const count=op=>posts.filter(p=>p.op===op).length;
  const ask=page.locator('#chat-input');
  const send=page.locator('#chat-send');
  const notices=page.locator('.chat-notices');
  const offline=notices.filter({hasText:'连接断开'});
  const turn=page.locator('.chat-turn').last();
  const question=turn.locator('.chat-approval textarea');
  const approval=turn.locator('.chat-approval');
  const choose=async id=>{
    await page.locator('.chat-session-row [data-action=select][data-value="'+id+'"]').click();
    await until(()=>new URL(page.url()).searchParams.get('sessionId')===id,'切换会话');
  };
  const create=async()=>{
    const previous=new URL(page.url()).searchParams.get('sessionId');
    await page.locator('.chat-project.current [data-action=new]').first().click();
    await until(()=>new URL(page.url()).searchParams.get('sessionId')!==previous,'新会话');
    await page.locator('.chat-welcome').waitFor();
    return new URL(page.url()).searchParams.get('sessionId');
  };
  const sameDocument=async()=>{
    assert.equal(counter.loads,1);assert.equal(counter.documents,1);
    assert.equal(await page.evaluate(()=>window.pageMarker),marker);
    assert.equal(await page.evaluate(()=>performance.getEntriesByType('navigation').length),1);
  };
  const status=async expected=>{
    await until(async()=>await turn.getAttribute('data-status')===expected,'页面回合 '+expected);
    const data=await last();
    assert.equal(data.status,expected);return data;
  };
  const running=async()=>{
    await until(async()=>(await call()).active===1,'运行时就绪');
    return status('running');
  };
  const prompt=async text=>{
    const n=count('turn');
    await ask.fill(text);
    await send.click();
    const t=await running();
    assert.equal(count('turn'),n+1);
    assert.equal(t.message,text);
    return t;
  };
  const supplement=async text=>{
    const before=await call(),n=count('steer');
    const old=await last();
    await ask.fill(text);await send.click();
    await turn.locator('.chat-slot-supplements').filter({hasText:text}).waitFor();
    await until(async()=>await ask.inputValue()==='' && await ask.isEnabled(),'清空已送达的补充');
    const after=await last(),received=posts.filter(p=>p.op==='steer').at(-1);
    assert.equal((await call()).steers,before.steers+1);
    assert.equal(count('steer'),n+1);
    assert.equal(after.id,old.id);assert.equal(received.turnId,old.id);
    assert.equal(after.supplements.at(-1),text);
    assert.equal(after.supplementRequestIds.at(-1),received.requestId);
  };
  const drop=async()=>{
    const before=await call('disconnect');
    counter.cuts++;
    await offline.waitFor();
    return before;
  };
  const reconnect=async label=>{
    await until(async()=>(await call()).connections===1,'恢复 SSE '+label);
    await offline.waitFor({state:'hidden'});
    await sameDocument();
    events.push(label);
  };
  const restart=async(op,failedAttempt=false)=>{
    const startAt=Date.now();
    const n=posts.length;
    await shutdown(op);
    await offline.waitFor();
    if(failedAttempt) {
      // Let an actual SSE retry reach the closed port before starting a new process.
      await until(()=>counter.failedSSE>0,'至少一次连接被拒绝');
    }
    await start();
    await reconnect(op);
    assert.equal(posts.length,n,'服务恢复不应自行提交请求');
    assert.equal((await call()).calls,0,'新进程不应重放旧任务');
    assert.equal(await hash(),initialHash);
    console.log('  恢复用时',Date.now()-startAt,'ms');
  };
  const guard=async text=>{
    await ask.fill(text);
    assert.equal(await send.isDisabled(),true,'断线时应禁用发送');
    const before=posts.length;
    await ask.press('Enter');
    assert.equal(await ask.inputValue(),text);
    assert.equal(posts.length,before);
  };
  const picture=async(title,locator)=>{
    const png=await locator.screenshot();
    images.push({title,png});
  };
  const test=async(name,fn)=>{
    const started=Date.now();
    try{
      await fn();await sameDocument();assert.deepEqual(errors,[]);
      results.push({name,pass:true,elapsedMs:Date.now()-started});
      console.log('OK',name);
    }catch(e){results.push({name,pass:false,error:e.message});throw e;}
  };
  page.on('pageerror',err=>errors.push(err.message));
  page.on('load',()=>counter.loads++);
  page.on('request',req=>{
    if(req.isNavigationRequest() && req.frame()===page.mainFrame())counter.documents++;
    if(req.method()==='POST' && req.url().includes('/agent/')){
      const {turnId,sessionId,requestId}=req.postDataJSON()||{};
      posts.push({op:req.url().split('/').at(-1),turnId,sessionId,requestId});
    }
  });
  counter.failedSSE=0;
  page.on('requestfailed',req=>{if(req.url().endsWith('/agent/events') && /CONNECTION_REFUSED/.test(req.failure()?.errorText))counter.failedSSE++;});
  try {
    await start();
    project=(await api('/api/projects',{name:'断线恢复隔离测试',kind:'starter',build:false})).project.id;
    other=(await api('/api/projects',{name:'第二隔离工程',kind:'starter',build:false})).project.id;
    initialHash=await hash();
    await page.goto(origin+'/agent?workspace='+project,{waitUntil:'load'});
    marker=await page.evaluate(()=>window.pageMarker=crypto.randomUUID());
    await page.locator('.chat-model').filter({hasText:'浏览器隔离测试'}).waitFor();
    await until(async()=>(await call()).connections===1,'首次连接');

    await test('R01 两个独立草稿与附件，仅断开事件流后原页恢复',async()=>{
      first=await create();
      await ask.fill('会话甲的附件草稿');
      await page.locator('[data-upload]').setInputFiles({name:'甲.txt',mimeType:'text/plain',buffer:Buffer.from('private-draft-a')});
      await page.locator('.chat-upload').waitFor();
      second=await create();
      assert.equal(await page.locator('.chat-upload').count(),0);
      await ask.fill('会话乙的文字草稿');
      await drop();
      await guard('会话乙断线时写下的文字');
      await picture('R01 · 只断开事件流，草稿仍在',page.locator('.chat-bottom'));
      await reconnect('draft');
      assert.equal(await ask.inputValue(),'会话乙断线时写下的文字');
      assert.equal(await send.isEnabled(),true);
      assert.equal(count('turn'),0);
    });
    await test('R02 等待一次端口拒绝后重启真实服务，原页恢复并隔离草稿',async()=>{
      await restart('stop',true);
      assert.equal(await ask.inputValue(),'会话乙断线时写下的文字');
      await choose(first);
      assert.equal(await ask.inputValue(),'会话甲的附件草稿');
      await page.locator('.chat-upload').filter({hasText:'甲.txt'}).waitFor();
      await choose(second);
      assert.equal(await ask.inputValue(),'会话乙断线时写下的文字');
      assert.equal(await page.locator('.chat-upload').count(),0);
      assert.equal(count('turn'),0);
    });
    await test('R03 事件流握手已完成，持有首个状态快照时仍阻止误发',async()=>{
      await call('hold');
      await drop();
      try{
        await until(async()=>(await call()).pending>0,'首个状态快照待发');
        await delay(240);
        assert.equal(await offline.isVisible(),true,'尚未收到会话快照时不能向用户显示已恢复');
        await guard('等待会话核验的草稿');
      } finally {await call('release');}
      await reconnect('held-first-frame');
      assert.equal(await send.isEnabled(),true);
      assert.equal(count('turn'),0);
    });
    await test('R04 事件流暂时返回 503 后自动重试且不刷新页面',async()=>{
      await call('503');await drop();
      await until(async()=>(await call()).rejected===1,'SSE 返回 503');
      assert.equal(await offline.isVisible(),true);
      await reconnect('503');
      assert.equal(await ask.inputValue(),'等待会话核验的草稿');
      assert.equal(count('turn'),0);
    });
    await test('R05 执行中断开事件流，同回合续接增量且补充只处理一次',async()=>{
      const t=await prompt('执行中的第一轮');
      await drop();
      assert.equal(await send.isDisabled(),true,'断线时应暂时禁用停止按钮');
      await guard('第一轮补充');
      await call('delta','断线期间的增量');
      await reconnect('running');
      await turn.locator('.chat-md').filter({hasText:'断线期间的增量'}).waitFor();
      assert.equal((await last()).id,t.id);
      assert.equal(await ask.inputValue(),'第一轮补充');
      assert.equal(await send.getAttribute('aria-label'),'发送补充');
      await supplement('第一轮补充');
      assert.equal((await call()).calls,1);
    });
    await test('R06 后端执行中突然退出，旧回合结束、补充不丢、不自动重放',async()=>{
      const prior=await last();
      await ask.fill('离线前尚未发送的补充');
      await page.mouse.move(1,1);
      await send.hover();
      await page.locator('#chat-control-hint').filter({hasText:'发送补充'}).waitFor();
      await restart('crash');
      const after=await status('failed');
      assert.equal(prior.requestId,after.requestId);
      assert.deepEqual(after.supplements,['第一轮补充']);
      assert.deepEqual(after.supplementRequestIds,prior.supplementRequestIds);
      assert.match(await turn.innerText(),/未自动重发/);
      assert.equal(await ask.inputValue(),'离线前尚未发送的补充');
      assert.equal(await send.getAttribute('aria-label'),'发送');
      assert.match(await notices.innerText(),/发送将开始新任务/);
      assert.equal(await page.locator('#chat-control-hint:visible').filter({hasText:'发送补充'}).count(),0);
      await page.mouse.move(1,1);
      assert.equal(count('turn'),1);assert.equal(count('steer'),1);
      await picture('R06 · 服务进程意外退出后，明确提示未自动重发',turn.locator('.chat-failure'));
      await picture('R06 · 未发送的草稿保留在原会话',page.locator('.chat-bottom'));
    });
    await test('R07 恢复后新消息使用新请求编号，新补充只绑定新回合',async()=>{
      const prior=await last();
      await ask.evaluate(el=>{const form=el.closest('form');form.requestSubmit();form.requestSubmit();});
      const t=await running();
      assert.notEqual(t.id,prior.id);assert.notEqual(t.requestId,prior.requestId);
      assert.equal(t.message,'离线前尚未发送的补充');
      assert.equal(count('turn'),2);
      await supplement('第二轮独有的补充');
      await call('finish',{answer:'第二轮已完成'});
      const final=await status('completed');
      assert.deepEqual(final.supplements,['第二轮独有的补充']);
      assert.deepEqual(active(await state()).turns[0].supplements,['第一轮补充']);
      assert.equal((await call()).calls,1);
    });
    const proposal=async text=>{
      const t=await prompt(text);
      assert.equal(t.mode,'edit');
      await call('finish',{answer:'请求修改',changes:[{path:'assets/scripts/game/Proposed.ts',before:'',after:'export const proposal=1;'}]});
      const pending=await status('approval');
      assert.equal(pending.approval.id,await approval.getAttribute('data-id'));
      return pending;
    };
    await test('R08 修改审批中仅断开事件流，暂禁确认，恢复后拒绝只提交一次',async()=>{
      await page.locator('.chat-permission').click();await page.locator('#chat-menu [data-value=edit]').click();
      const before=await proposal('第一份拟议修改');
      await drop();
      for(const action of ['approve','reject'])assert.equal(await approval.locator('[data-action='+action+']').isDisabled(),true);
      await picture('R08 · 事件流断开时暂时禁用修改审批',approval);
      await guard('等待确认时保留文字');
      await reconnect('approval');
      const after=await status('approval');
      assert.equal(after.approval.id,before.approval.id);
      assert.equal(await ask.inputValue(),'等待确认时保留文字');
      await approval.locator('[data-action=reject]').click();
      assert.equal((await status('cancelled')).rejected,true);
      assert.equal(count('respond'),1);
      assert.equal(await hash(),initialHash);
    });
    await test('R09 等待修改审批期间服务退出，过期审批消失且补丁未应用',async()=>{
      const original=await proposal('第二份拟议修改');
      await ask.fill('审批时的独立草稿');
      await restart('crash');
      const t=await status('failed');
      assert.equal(t.requestId,original.requestId);
      assert.equal(t.approval,undefined);assert.equal(t.proposedChanges,undefined);
      assert.equal(await page.locator('.chat-approval,.chat-proposed').count(),0);
      assert.equal(count('respond'),1);
      assert.equal(await ask.inputValue(),'审批时的独立草稿');
      assert.equal(await hash(),initialHash);
      await choose(first);assert.equal(await ask.inputValue(),'会话甲的附件草稿');
      await choose(second);assert.equal(await ask.inputValue(),'审批时的独立草稿');
    });
    await test('R10 追问期间事件流恢复原问题与未提交答案，回答只触发一次续答',async()=>{
      await prompt('请询问画面方向');
      await call('finish',{question:'画面朝向？'});
      const t=await status('approval');
      await question.fill('竖屏');
      await drop();await question.fill('竖屏并保留安全区域');
      await reconnect('question');
      assert.equal((await last()).approval.id,t.approval.id);
      assert.equal(await question.inputValue(),'竖屏并保留安全区域');
      await approval.locator('[data-action=approve]').click();
      await running();
      assert.equal((await call('input','竖屏并保留安全区域')).includes,true);
      await call('finish',{answer:'收到画面方向'});
      const end=await status('completed');
      assert.deepEqual(end.supplements,['竖屏并保留安全区域']);
      assert.equal(end.codexTurnIds.length,2);
      assert.equal(count('respond'),2);
    });
    await test('R11 服务已接收新任务但 HTTP 回执丢失，重启后按编号核对且不重复',async()=>{
      await call('hold');
      await page.route('**/agent/turn',async route=>{
        const response=await route.fetch();
        if(!response.ok())errors.push('测试提交失败 '+response.status());
        await route.abort('failed');
      },{times:1});
      await ask.fill('确认送达之前断线');await send.click();
      await notices.filter({hasText:'待确认'}).waitFor();
      await until(async()=>(await call()).active===1,'服务收到任务');
      assert.equal(await ask.inputValue(),'确认送达之前断线');
      const turnRequest=(await last()).requestId;
      await restart('crash');
      const recovered=await status('failed');
      assert.equal(recovered.requestId,turnRequest);
      assert.equal(await ask.inputValue(),'');
      assert.doesNotMatch(await notices.innerText(),/待确认|Failed to fetch/);
      assert.equal(active(await state()).turns.filter(t=>t.requestId===turnRequest).length,1);
    });
    await test('R12 正常关闭执行中的服务后恢复，新请求可完成且旧会话无重复执行',async()=>{
      const prior=await prompt('正常关停中的任务');
      await restart('stop');
      const after=await status('cancelled');
      assert.equal(after.requestId,prior.requestId);
      assert.match(await turn.innerText(),/停止|中断/);
      const t=await prompt('正常关停后的最终任务');
      await supplement('最终回合补充');
      await call('finish',{answer:'最终任务完成'});
      assert.equal((await status('completed')).id,t.id);
      const db=await state(),all=db.sessions.flatMap(s=>s.turns);
      const requests=posts.filter(p=>p.op==='turn' || p.op==='steer');
      assert.equal(count('turn'),8);assert.equal(count('steer'),3);
      assert.ok(requests.every(p=>p.sessionId===second&&p.requestId));
      assert.equal(new Set(requests.map(p=>p.requestId)).size,requests.length);
      assert.equal(all.length,count('turn'));
      assert.equal(db.sessions.find(s=>s.id===first).turns.length,0);
      assert.equal((await api('/api/state')).jobs.length,0);assert.equal(await hash(),initialHash);
      const stats=[...history,await call()];
      assert.equal(stats.reduce((n,s)=>n+s.calls,0),9);
      assert.equal(stats.reduce((n,s)=>n+s.steers,0),3);
      assert.equal(await offline.isVisible(),false);
    });
    await test('R13 只收到握手和心跳时，20 秒后自动重新请求会话快照',async()=>{
      await ask.fill('等待完整快照');
      const before=posts.length;
      await call('hold');await drop();
      await until(async()=>(await call()).pending>0,'初始快照被延迟');
      const firstOpen=(await call()).opened,started=Date.now();
      await until(async()=>{
        const current=await call();
        return current.pending===1 && current.opened>firstOpen;
      },'20 秒首帧超时后重新订阅',28500);
      counter.snapshotTimeoutMs=Date.now()-started;
      assert.ok(counter.snapshotTimeoutMs>=19000);
      assert.equal(await offline.isVisible(),true);
      assert.equal(await send.isDisabled(),true);
      await call('release');
      await reconnect('snapshot-timeout');
      assert.equal(await ask.inputValue(),'等待完整快照');
      assert.equal(posts.length,before);
    });
    await test('R14 重连退避期间切换工程，旧工程定时器不能干扰新会话',async()=>{
      const select=id=>page.locator('.chat-project [data-action=select-project][data-value="'+id+'"]').click();
      const before=await call('503');
      await drop();
      await until(async()=>(await call()).rejected===before.rejected+1,'工程切换前的 503');
      await call('hold');await select(other);
      await until(async()=>(await call()).pending===1,'工程切换后的首次快照');
      await until(()=>new URL(page.url()).searchParams.get('workspace')===other,'第二工程网址生效');
      await notices.filter({hasText:'正在连接对话'}).waitFor();
      assert.equal(await ask.inputValue(),'');
      await guard('仅第二工程可见');
      await delay(1850);
      const stats=await call();
      assert.equal(stats.connections,1);
      assert.equal(stats.opened,before.opened+1);
      await call('release');await reconnect('switch-project');
      await until(async()=>await send.isEnabled(),'第二工程的输入恢复');
      assert.equal(await ask.inputValue(),'仅第二工程可见');
      await select(project);
      await until(()=>new URL(page.url()).searchParams.get('workspace')===project,'切回原工程');
      await until(async()=>await send.isEnabled() && await ask.inputValue()==='等待完整快照','原工程草稿还原');
      assert.equal(await page.locator('.chat-upload').count(),0);
      assert.equal(count('turn'),8);
    });
    await test('R15 模拟 pagehide 和缓存 pageshow 事件，关闭旧流并仅重建一次',async()=>{
      const before=await call();
      const lifecycle=name=>page.evaluate(name=>window.dispatchEvent(new PageTransitionEvent(name,{persisted:true})),name);
      await lifecycle('pagehide');
      await offline.waitFor();
      await until(async()=>(await call()).connections===0,'隐藏页面释放 SSE');
      await lifecycle('pageshow');
      await reconnect('pageshow');
      assert.equal((await call()).opened,before.opened+1);
      assert.equal(await ask.inputValue(),'等待完整快照');
      assert.equal(await send.isEnabled(),true);
      assert.equal(count('turn'),8);
      assert.equal(await hash(),initialHash);
    });
    const stats=[...history,await call()];
    const sum=key=>stats.reduce((n,s)=>n+s[key],0);
    const report={
      scope:'独立故障专项。同一个网页文档、真实服务进程与临时工程，模型采用受控测试传输。无真实 CLI 调用或编译。',
      checked:new Date().toISOString(),plan:15,passed:results.length,partial:0,failed:0,blocked:0,untested:0,
      counters:{...counter,reloads:counter.documents-1,submitted:count('turn'),supplements:count('steer'),
        responses:count('respond'),modelRuns:sum('calls'),modelSteers:sum('steers'),sseOpen:sum('opened'),temporary503:sum('rejected')},
      reconnects:events,sourceUnchanged:true,results,
    };
    assert.equal(report.passed,report.plan);
    fs.mkdirSync(evidence,{recursive:true});
    const sheet=await browser.newPage({viewport:{width:1024,height:1800}});
    const markup=images.map(({title,png})=>'<h3>'+title+'</h3><img src="data:image/png;base64,'+png.toString('base64')+'">').join('');
    await sheet.setContent('<meta charset="UTF-8"><style>body{margin:0}main{display:grid;width:max-content;background:#0e1522;color:#dbeafe;padding:16px;gap:10px;font:14px Microsoft YaHei,sans-serif}h3{margin:6px 0}</style><main>'+markup+'</main>');
    await sheet.locator('main').screenshot({path:path.join(evidence,'reconnect.png')});
    fs.writeFileSync(path.join(evidence,'reconnect.json'),JSON.stringify(report,null,2)+'\n');
    console.log('断线专项通过',report.passed,report.counters);
  } catch(err){
    await page.screenshot({path:path.join(home,'failed.png')}).catch(()=>{});
    fs.writeFileSync(path.join(home,'failed.json'),JSON.stringify({counter,results,errors},null,2));
    console.error('失败记录',path.basename(home),counter,errors);
    throw err;
  } finally {
    await browser.close();await shutdown('stop',false);
  }
}
(process.argv[2]==='--worker'?worker():main()).catch(e=>{console.error(e);process.exit(1);});
