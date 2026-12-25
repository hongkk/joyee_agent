'use strict';
// These tests use a temporary, local-only project. The synthetic reply
// transport never sees an account or starts a model process.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, sample } = require('../scripts/qa-shares.cjs');

test('分享快照 · 真实 HTTP、会话存储和服务重启', {timeout:160000}, async t => {
  const env = await fixture();
  t.after(env.stop);
  const project = await env.project();
  const other = await env.project();
  const {first,second,third,cancelled,sessionId} = await env.seed(project);
  const {share,agent} = project;
  const snapshot = {sessionId,title:sample.title,turnIds:[third,first]};
  const file = id => path.join(env.home,'.agent','shares',project.id,id+'.json');
  const created = await share('create',snapshot,201);
  const view = id => share('view/'+id);
  const saved = await view(created.id);
  await t.test('选择两轮按原顺序保存，含用户补充，不带未选消息、附件、权限和运行日志', async () => {
    assert.match(created.id,/^[a-f0-9]{32}$/);
    assert.deepEqual(created,{id:created.id,created:saved.created,path:'/share/'+project.id+'/'+created.id,
      title:sample.title,count:2});
    const {count,...head} = created;
    assert.deepEqual(saved,{...head,turns:[
      {question:sample.message+'\n'+sample.supplement,answer:sample.answer},
      {question:sample.last,answer:sample.lastAnswer},
    ]});
    assert.deepEqual(JSON.parse(fs.readFileSync(file(created.id),'utf8')), saved);
    assert.deepEqual((await share('list')).items, [created]);
    const raw = JSON.stringify(saved);
    for (const omitted of [sessionId,first,second,third,cancelled,'LOCAL_FIXTURE',sample.attachment,sample.privateBody,sample.skipped])
      assert(!raw.includes(omitted));
  });
  await t.test('独立页面和依赖可加载，页面与正文均禁止缓存', async () => {
    const page = await fetch(env.origin+created.path);
    assert.equal(page.status,200);
    assert.equal(page.headers.get('cache-control'),'no-store');
    const markup = await page.text();
    assert.match(markup,/\/portal\/share-view\.js/);
    assert(!markup.includes(sample.message));
    const data = await fetch(env.origin+project.prefix+'shares/view/'+created.id);
    assert.equal(data.status,200);
    assert.equal(data.headers.get('cache-control'),'no-store');
    assert.deepEqual(await data.json(),saved);
    assert.deepEqual(await share('status/'+created.id),{available:true});
    for(const path of ['/portal/share-view.js','/portal/shares.css','/vendor/marked.js','/vendor/purify.js']){
      const response = await fetch(env.origin+path);
      assert.equal(response.status,200,path);
      await response.arrayBuffer();
    }
  });
  await t.test('无效选择、重复、超量、中断、空标题与错误类型均不生成快照',async()=>{
    for (const turnIds of [undefined,'all',[],[first,first],[cancelled],[first,cancelled],
      [first,'unknown'], [null], Array.from({length:201},()=>first)])
      await share('create',{...snapshot,turnIds},400);
    for (const title of ['    ',{},17,'测'.repeat(101)]) await share('create',{...snapshot,title},400);
    assert.deepEqual((await share('list')).items,[created]);
  });
  await t.test('项目隔离和操作范围，错误目标不影响原快照',async()=>{
    await other.share('create',snapshot,404);
    await other.share('view/'+created.id,undefined,404);
    await other.share('status/'+created.id,undefined,404);
    await other.share('revoke',{id:created.id},404);
    await share('view/not-an-id',undefined,404);
    await share('revoke',undefined,404);
    await share('revoke',{id:[created.id]},404);
    await share('revoke',{id:'invalid'},404);
    assert.deepEqual((await other.share('list')).items,[]);
    assert.deepEqual(await view(created.id),saved);
  });
  await t.test('生成后追加、改名、归档和服务重启均不改变旧快照',async()=>{
    const added = await project.turn(sample.newer, '后续答复不会写回旧分享。');
    assert.equal(added.sessionId,sessionId);
    await agent('rename',{sessionId,title:'会话已更名'});
    await agent('archive',{sessionId});
    await share('create',snapshot,404);
    assert.deepEqual(await view(created.id),saved);
    await env.stop(); await env.start();
    assert.deepEqual(await view(created.id),saved);
    assert.deepEqual((await share('list')).items,[created]);
    const original = await agent('restoreSession',{sessionId});
    assert.equal(original.sessions.find(s=>s.id===sessionId).title,'会话已更名');
  });
  await t.test('标题、问题与答案统一脱敏，保留普通项目文字',async()=>{
    const turn=await project.turn('参考 task-list 文件。api_key = EXAMPLE_PLACEHOLDER',
      'Bearer EXAMPLE_PLACEHOLDER\naccess_token: EXAMPLE_PLACEHOLDER');
    const item=await share('create',{sessionId,title:'记录 sk-EXAMPLE_PLACEHOLDER',turnIds:[turn.turnId]},201);
    const data=await view(item.id);
    assert(!JSON.stringify(data).includes('EXAMPLE_PLACEHOLDER'));
    assert.match(data.title,/已隐藏/);
    assert.match(data.turns[0].question,/task-list/);
    assert.match(data.turns[0].question,/已隐藏/);
    assert.equal(data.turns[0].answer.match(/已隐藏/g)?.length,2);
    await share('revoke',{id:item.id});
  });
  await t.test('附件专用轮次不把默认文件名作为标题或正文公开',async()=>{
    const turn=await other.turn('', '文件描述已记录。',{file:true});
    const item=await other.share('create',{sessionId:turn.sessionId,turnIds:[turn.turnId]},201);
    const data=await other.share('view/'+item.id);
    assert(item.title.trim());
    assert(!JSON.stringify(data).includes(sample.attachment));
    assert(!JSON.stringify(data).includes(sample.privateBody));
    await other.share('revoke',{id:item.id});
  });
  await t.test('只有显式选择才能发布本轮附件，不能跨轮、跨分享或指定其他构建',async()=>{
    const {turnId,row} = await project.turn('本轮资源。','附有一份文本和一张图片。',{resources:true});
    const body = {sessionId,turnIds:[turnId]};
    const plain = await share('create',body,201);
    assert.equal((await view(plain.id)).turns[0].resources,undefined);
    const text = turnId+':attachment:0', image = turnId+':attachment:1';
    for (const resourceIds of [[first+':attachment:0'],[turnId+':attachment:2'],[text,text],[17],{},['other']])
      await share('create',{...body,resourceIds},400);
    await share('create',{...body,resourceIds:[turnId+':preview']},409);
    await share('create',{...body,resourceIds:[turnId+':changes']},409);
    const one = await share('create',{...body,resourceIds:[image]},201);
    const oneResource = (await view(one.id)).turns[0].resources;
    assert.deepEqual(oneResource.map(a=>a.name),[row.attachments[1].name]);
    const both = await share('create',{...body,resourceIds:[text,image]},201);
    const resources = (await view(both.id)).turns[0].resources;
    assert.equal(both.resourceCount,2);
    const url = (id,key) => 'content/'+id+'/'+key;
    for (const [i,resource] of resources.entries()) {
      assert.deepEqual(Object.keys(resource).sort(),['bytes','id','kind','name']);
      const route = url(both.id,resource.id);
      const response=await fetch(env.origin+project.prefix+'shares/'+route);
      assert.equal(response.status,200);
      assert.match(response.headers.get('content-security-policy'),/sandbox/);
      assert.equal(response.headers.get('cache-control'),'no-store');
      assert.equal(response.headers.get('content-type'),i===0?'text/plain; charset=utf-8':'image/png');
      const bytes=Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.length,resource.bytes);
      assert.equal(require('../server/project.cjs').sha(bytes),row.attachments[i].key);
      await share(url(one.id,resource.id),undefined,404);
      await other.share(route,undefined,404);
    }
    await share('forget',{id:both.id},404);
    await share('revoke',{id:both.id});
    for (const resource of resources) {
      await share(url(both.id,resource.id),undefined,404);
      assert(!fs.existsSync(path.join(path.dirname(file(both.id)),both.id+'-'+resource.id+'.bin')));
    }
    const marker=(await share('list')).revoked.find(s=>s.id===both.id);
    assert.deepEqual(Object.keys(marker).sort(),['id','revokedAt']);
    await share('forget',{id:both.id});
    assert(!(await share('list')).revoked?.some(s=>s.id===both.id));
    for (const item of [plain,one]) await share('revoke',{id:item.id});
  });
  await t.test('损坏一份文件仍可读取其他快照，并能撤销损坏项',async()=>{
    const item = await share('create',snapshot,201);
    assert(file(item.id).startsWith(env.home+path.sep));
    fs.writeFileSync(file(item.id),'{"unfinished"','utf8');
    const list=await share('list');
    assert.equal(list.unavailable,1);
    assert.deepEqual(list.items,[created]);
    await share('view/'+item.id,undefined,409);
    assert.deepEqual(await share('revoke',{id:item.id}),{id:item.id,revoked:true});
  });
  await t.test('撤销仅删除目标分享，旧链接重启后仍失效，源会话可读',async()=>{
    const keep=await share('create',{sessionId,turnIds:[third]},201);
    assert.notEqual(keep.id,created.id);
    const list=(await share('list')).items;
    assert.deepEqual(list,[keep,created]);
    assert.deepEqual(await share('revoke',{id:created.id}),{id:created.id,revoked:true});
    assert.equal(fs.existsSync(file(created.id)),false);
    await share('status/'+created.id,undefined,404);
    await share('view/'+created.id,undefined,404);
    await share('revoke',{id:created.id},404);
    await env.stop(); await env.start();
    await share('view/'+created.id,undefined,404);
    assert.deepEqual((await share('list')).items,[keep]);
    assert.equal((await view(keep.id)).turns[0].answer,sample.lastAnswer);
    assert((await agent('state')).sessions.find(s=>s.id===sessionId).turns.some(t=>t.id===first));
  });
});
