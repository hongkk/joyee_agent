'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const base=path.resolve(__dirname,'../.local/skills');
fs.mkdirSync(base,{recursive:true});
const home=fs.mkdtempSync(path.join(base,'test-'));
process.env.PLAYCRAFT_HOME=home;
const p=require('../server/project.cjs');
assert.equal(p.home,home,'技能测试需要 Node 独立进程');
const io=require('../server/workfiles-io.cjs');
const s=require('../server/skills.cjs');
const store=require('../server/skills-store.cjs');
const inspect=require('../server/skills-inspect.cjs');
const agent=require('../server/agent-tools.cjs');
const data=p.initialize();
function project(name,template) {
  const project=p.makeProject(name,template);
  data.projects.push(project);
  return project;
}
const main=project('技能测试'), other=project('空白模板','starter');
const guard='playable-template-guard', i18n='playable-multi-language';
const entity=(project,id)=>s.listSkills(project).skills.find(row=>row.id===id);
const hashes=project=>{
  const {declarationHash,lockHash,settingsHash}=s.listSkills(project);
  return {expectedDeclarationHash:declarationHash,expectedLockHash:lockHash,expectedSettingsHash:settingsHash};
};
async function route(project,op,options={}) {
  const url=new URL('http://127.0.0.1/skills/'+op);
  const ctx={op:op.split('?')[0],req:{method:options.input?'POST':'GET'},project,data,url,
    json:value=>value,body:async()=>options.input,busy:()=>!!options.busy,
    download:(name,bytes)=>({name,bytes})};
  return s.handle(ctx);
}
const update=(project,action,input={},extra={})=>route(project,'update',
  {input:{action,...hashes(project),...input},...extra});
const toggle=(project,entryKey,enabled)=>update(project,'set-enabled',{entryKey,enabled});
const failure=status=>error=>error instanceof p.AppError&&error.status===status;
test('16 项默认技能和 4 项选装技能使用本机版本锁，不借用历史摘要',()=>{
  const list=s.listSkills(main);
  assert.equal(list.skills.length,16);assert.equal(list.available.length,4);
  assert.equal(list.lock.lockVersion,4);assert.equal(list.declaration.schemaVersion,1);
  assert.equal(list.declarationHash,p.sha(JSON.stringify(list.declaration)));
  assert.equal(list.lockHash,p.sha(JSON.stringify(list.lock)));
  assert.equal(new Set(list.skills.map(r=>r.id)).size,16);
  assert.equal(list.skills.filter(r=>r.kind==='repository').length,7);
  for(const row of list.skills){
    assert.ok(row.enabled);assert.equal(row.surface,'sandbox-agent');
    const detail=s.readSkill(main,{id:row.id,revision:row.revision});
    assert.equal(detail.lockRevision.contentHash,p.sha(detail.content));
    assert.ok(detail.content.includes('name: '+row.id));
    assert.ok(detail.content.includes(row.title));
    assert.notEqual(row.revision.slice(0,12),row.referenceHash);
    assert.ok(s.buildContext(main,[{id:row.id,revision:row.revision}],'').includes(detail.content.trim()));
    assert.ok(s.buildContext(main,[{entryKey:row.id,lockHash:list.lockHash}],'').includes(row.id));
  }
});
test('推荐按本地任务关键词排序，显式选择优先，自动推荐可以关闭',async()=>{
  const {ids}=await route(main,'recommend',{input:{prompt:'多语言翻译与横竖屏适配'}});
  assert.equal(ids[0],i18n);assert.ok(ids.includes('playable-ui-adaptation'));
  assert.match(s.buildContext(main,[],'为小游戏添加音效和背景音乐'),/playcraft-audio-generation/);
  assert.doesNotMatch(s.buildContext(main,[guard],'添加音效'),/playcraft-audio-generation/);
  assert.equal(s.buildContext(main,[],'你好'),'');
  await update(main,'settings',{settings:{autoRecommend:false}});
  assert.equal(s.buildContext(main,[],'多语言翻译'),'');
  assert.ok(s.buildContext(main,[i18n],'').includes(i18n));
  assert.deepEqual(s.recommend(main,'多语言翻译').ids,[i18n]);
  await update(main,'settings',{settings:{autoRecommend:true}});
});
test('消息技能数量、无效名称、失效修订以及未知技能被拒绝',()=>{
  assert.throws(()=>s.buildContext(main,Array(9).fill(i18n),''),failure(400));
  assert.throws(()=>s.buildContext(main,[{id:i18n,revision:'0'.repeat(64)}],''),failure(409));
  assert.throws(()=>s.readSkill(main,'not-a-skill'),failure(404));
  for(const id of ['','..','x/y','x\\y','x:foo','con','nul.md','a.',null])assert.throws(()=>s.readSkill(main,id),failure(400));
});
test('启停跨重载保持、项目隔离、忙碌锁、并发修订冲突和原站 lockHash 兼容',async()=>{
  const stale=hashes(main);
  await assert.rejects(update(main,'set-enabled',{entryKey:guard,enabled:false},{busy:true}),failure(409));
  assert.ok(entity(main,guard).enabled);
  await toggle(main,guard,false);
  assert.equal(entity(main,guard).enabled,false);
  assert.equal(entity(other,guard).enabled,true);
  assert.throws(()=>s.readSkill(main,guard),failure(409));
  assert.throws(()=>s.buildContext(main,[{entryKey:i18n,lockHash:stale.expectedLockHash}],''),failure(409));
  assert.ok(!s.recommend(main,'模板保护').ids.includes(guard));
  await assert.rejects(update(main,'set-enabled',{entryKey:guard,enabled:true,...stale}),failure(409));
  await assert.rejects(route(main,'update',{input:{action:'set-enabled',entryKey:guard,enabled:true}}),failure(428));
  await toggle(main,guard,true);
});
test('四个额外本机技能按需导入、启用、检查和移除',async()=>{
  const names=s.listSkills(main).available.map(s=>s.id);
  await assert.rejects(update(main,'import-builtins',{names:[names[0],names[0]]}),failure(409));
  assert.equal(s.listSkills(main).skills.length,16);
  const list=await update(main,'import-builtins',{names});
  assert.equal(list.skills.length,20);
  assert.equal(list.available.length,0);
  for(const id of names){
    assert.equal(entity(main,id).enabled,false);
    assert.throws(()=>s.readSkill(main,id),failure(409));
    await toggle(main,id,true);
    const chosen=entity(main,id);
    const body=s.readSkill(main,chosen).content.trim();
    assert.ok(body.includes('name: '+id));
    assert.ok(s.buildContext(main,[chosen],'').includes(body));
    assert.ok(s.inspectSkill(main,id).checks.length);
    await assert.rejects(update(main,'remove',{entryKey:id}),failure(409));
    await toggle(main,id,false);
    await update(main,'remove',{entryKey:id});
  }
  assert.equal(s.listSkills(main).skills.length,16);
});
test('手工编辑源文件不会改变锁定正文，同步后拒绝旧会话修订',async()=>{
  const id='local-skill',content='---\nname: local-skill\ndescription: 试验用规则\n---\n检查本地规则 A';
  const state=await update(main,'create',{id,content,keywords:'独有触发词'});
  assert.equal(state.written,'SKILL/skills/local-skill/SKILL.md');
  const original=(await route(main,'detail?id='+id));
  assert.equal(original.enabled,false);
  assert.equal(original.description,'试验用规则');
  assert.equal(entity(other,id),undefined);
  await toggle(main,id,true);
  assert.equal(s.buildContext(main,[],'独有触发词'),'');
  const pin={id,revision:original.revision};
  const text2=content.replace('规则 A','规则 B');
  io.saveBytes(main.id,state.written,Buffer.from(text2),p.sha(content));
  assert.match(s.buildContext(main,[pin],''),/规则 A/);
  assert.equal((await route(main,'verify')).valid,false);
  await assert.rejects(update(main,'edit',{id,content:'覆盖'}),failure(409));
  await update(main,'sync');
  assert.throws(()=>s.buildContext(main,[pin],''),failure(409));
  assert.match(s.buildContext(main,[id],''),/规则 B/);
  assert.equal((await route(main,'verify')).valid,true);
  const file=await route(main,'download?id='+id);
  assert.equal(file.bytes.toString(),text2);
  await toggle(main,id,false);
  await update(main,'remove',{entryKey:id});
  assert.equal(entity(main,id),undefined);
  const src=await route(main,'source?id='+id);
  await assert.rejects(update(main,'register',{id,expectedSourceHash:original.revision}),failure(409));
  await update(main,'register',{id,expectedSourceHash:src.hash});
  assert.equal((await route(main,'detail?id='+id)).content,text2);
});
test('依赖按顺序只加载一次，检查循环和停用冲突，传递依赖改动会使固定技能失效',async()=>{
  await update(other,'create',{id:'a-rule',content:'服务 A'});
  await update(other,'create',{id:'b-rule',content:'服务 B',dependencies:['a-rule']});
  await update(other,'create',{id:'c-rule',content:'服务 C',dependencies:['b-rule','a-rule']});
  await assert.rejects(toggle(other,'b-rule',true),failure(409));
  for(const id of ['a-rule','b-rule','c-rule'])await toggle(other,id,true);
  const prev=entity(other,'c-rule');
  const text=s.buildContext(other,[{id:prev.id,revision:prev.revision}],'');
  assert.ok(text.indexOf('服务 A')<text.indexOf('服务 B')&&text.indexOf('服务 B')<text.indexOf('服务 C'));
  assert.equal(text.match(/服务 A/g).length,1);
  await assert.rejects(toggle(other,'a-rule',false),failure(409));
  await assert.rejects(update(other,'edit',{id:'a-rule',content:'循环',dependencies:['c-rule']}),failure(409));
  await update(other,'edit',{id:'a-rule',content:'服务 A2'});
  assert.throws(()=>s.buildContext(other,[{id:prev.id,revision:prev.revision}],''),failure(409));
  assert.ok(s.buildContext(other,['c-rule'],'').includes('服务 A2'));
});
test('坏正文、同名覆盖、错误路径、超长正文和缺少依赖均不写入项目',async()=>{
  const old=p.snapshot(p.dirOf(main.id));
  for(const fields of [
    {id:'malformed',content:'---\nname: malformed\n'},
    {id:'mismatch',content:'---\nname: not-mine\n---\nbody'},
    {id:'../outside',content:'body'},
    {id:i18n,content:'body'},
    {id:'unknown-dep',content:'body',dependencies:['missing']},
    {id:'huge',content:'字'.repeat(13000)},
    {id:'empty',content:'\n  '},
  ])await assert.rejects(update(main,'create',fields),p.AppError);
  assert.equal(p.snapshot(p.dirOf(main.id)),old);
  await assert.rejects(update(main,'edit',{id:guard,content:'禁止修改内置'}),failure(409));
  await assert.rejects(route(main,'unknown'),failure(404));
  assert.equal((await route(main,'validate',{input:{id:'test-doc',content:'# 正文'}})).id,'test-doc');
});
test('本地工具开关对新一轮和已获取的工具实例都生效，不接受任意命令/服务',async()=>{
  const events=[];
  const run=agent.projectTools(main,data,'多语言翻译',(...args)=>events.push(args));
  assert.ok(JSON.parse(run.call('list_skills')).some(skill=>skill.id===guard));
  assert.equal(JSON.parse(run.call('read_skill',{id:guard})).id,guard);
  assert.equal(JSON.parse(run.call('inspect_skill',{id:i18n})).id,i18n);
  assert.equal(events.length,3);
  const stale=hashes(main);
  await update(main,'settings',{settings:{disabledTools:['read_skill']}});
  assert.ok(!s.enabledTools(main).includes('read_skill'));
  assert.ok(s.enabledTools(other).includes('read_skill'));
  assert.throws(()=>run.call('read_skill',{id:guard}),failure(403));
  const next=agent.projectTools(main,data,'',()=>{});
  assert.ok(!next.tools.some(t=>t.name==='read_skill'));
  await assert.rejects(update(main,'settings',{...stale,settings:{disabledTools:[]}}),failure(409));
  for(const settings of [{command:'foo'},{url:'https://example.com'},{disabledTools:['other-tool']},{autoRecommend:'false'}])
    await assert.rejects(update(main,'settings',{settings}),failure(400));
  await update(main,'settings',{settings:{disabledTools:[]}});
  assert.ok((await route(main,'tools')).tools.every(t=>t.enabled));
});
test('图片和音频工具遵守只读与项目开关，候选内容只有提交后才写入工程',async()=>{
  const game=project('本机候选');
  const before=p.snapshot(p.dirOf(game.id));
  const prompt='生成金币图标和金币音效';
  const read=agent.projectTools(game,data,prompt,()=>{});
  const writable=agent.projectTools(game,data,prompt,()=>{},{writable:true});
  const tools=['prepare_image','prepare_audio'];
  const pending=[];
  for(const tool of tools){
    const args={name:'coin',prompt,preset:'coin',...(tool==='prepare_image'?{width:64,height:64}:{duration:.25})};
    assert.ok(!read.tools.some(t=>t.name===tool));
    assert.throws(()=>read.call(tool,args),failure(403));
    const info=JSON.parse(writable.call(tool,args));
    assert.equal(info.staged,true);
    assert.ok(info.path.startsWith('assets/resources/aigc/'));
    assert.ok(!fs.existsSync(path.resolve(p.dirOf(game.id),info.path)));
    pending.push(info);
  }
  assert.equal(p.snapshot(p.dirOf(game.id)),before);
  assert.equal(writable.pending.size,2);
  for(const info of pending){
    const receipt=writable.pending.get(info.path).commit();
    assert.equal(receipt.hash,info.hash);
    const bytes=io.getBytes(game.id,info.path).data;
    assert.equal(bytes.length,info.size);
    assert.equal(p.sha(bytes),info.hash);
    assert.equal(bytes.subarray(0,4).toString('hex'),info.kind==='image'?'89504e47':'52494646');
  }
  await update(game,'settings',{settings:{disabledTools:tools}});
  for(const tool of tools){
    assert.throws(()=>writable.call(tool,{name:'coin',prompt}),failure(403));
    assert.ok(!s.enabledTools(game).includes(tool));
    assert.ok(s.enabledTools(other).includes(tool));
  }
});
test('16 种内置技能均可检查当前 Cocos 工程，未构建状态不冒充已验证',async()=>{
  const fresh=project('16 项全量检查');
  const ids=s.listSkills(fresh).skills.map(row=>row.id);
  const hash=p.snapshot(p.dirOf(fresh.id));
  for(const id of ids){
    const result=await route(fresh,'inspect',{input:{id,prompt:'多语言翻译、录屏、音频'}});
    assert.equal(result.id,id);assert.equal(result.sourceHash,hash);
    assert.equal(result.buildId,null);assert.equal(result.current,false);
    assert.ok(result.checks.length>=1);
    if(id==='playcraft-skill-recommender')assert.ok(result.details.suggestions.some(s=>s.id===i18n));
    if(id===guard)assert.ok(result.details.lifecycle.every(l=>l.locations.length));
    if(id==='playcraft-playtest-recording')assert.deepEqual(result.details.runs,[]);
  }
  assert.equal(p.snapshot(p.dirOf(fresh.id)),hash);
  assert.equal((await route(fresh,'history')).events.filter(e=>e.event==='inspect').length,16);
  await assert.rejects(route(fresh,'measure',{input:{id:'playable-render-density',index:1}}),failure(409));
});
test('语言扫描识别 17 种语言的缺失项、占位符、镜像差异和硬编码位置',()=>{
  const view=s.inspectSkill(main,i18n);
  const {tables,mirrorDifferences,literalLocations}=view.details;
  assert.equal(tables[0].metrics.length,17);
  assert.equal(tables[0].metrics.find(m=>m.code==='zh').missing.length,0);
  assert.ok(tables[0].metrics.find(m=>m.code==='de').missing.includes('title'));
  assert.ok(mirrorDifferences.includes('loading_text.ar'));
  assert.ok(literalLocations.some(f=>f.includes('JellyBoard.ts')));
  const file='src/theme/default/theme.i18n.runtime.json5';
  io.saveBytes(main.id,file,Buffer.from('{title:{en:"Hello {player}",zh:"你好"}}'),io.readProjectFile(main.id,file).etag);
  assert.ok(s.inspectSkill(main,i18n).details.tables[0].metrics.find(m=>m.code==='zh').placeholderMismatch.includes('title'));
});
test('模板保护识别 SDK 方法和配置差异，忽略只在注释里出现的调用',()=>{
  const temp=project('模板检查');
  const file='assets/scripts/game/JellyBoard.ts';
  const src=io.readProjectFile(temp.id,file);
  io.saveBytes(temp.id,file,Buffer.from(src.content.replace('sdk.playcraftInstall();','void 0; // sdk.playcraftInstall();')),src.etag);
  const config='build-configs/web-mobile.json';
  const item=io.readProjectFile(temp.id,config);
  io.saveBytes(temp.id,config,Buffer.from(item.content+'\n'),item.etag);
  const report=s.inspectSkill(temp,guard);
  assert.equal(report.details.lifecycle.find(r=>r.method==='playcraftInstall').locations.length,0);
  assert.deepEqual(report.details.changed,[config]);
});
test('真实工程素材索引按格式、指纹和大小统计，忽略非游戏图片及其他工程',()=>{
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
  const base='assets/resources/textures/';
  for(const file of ['one.png','two.png','private/not-for-report.png'])io.saveBytes(main.id,base+file,bytes,null);
  const media=s.inspectSkill(main,'playcraft-image-generation').details;
  assert.equal(media.fileCount,2);assert.equal(media.totalBytes,2*bytes.length);
  assert.equal(media.duplicateFiles.length,1);
  assert.equal(media.files[0].info.width,1);
  assert.equal(s.inspectSkill(other,'playcraft-image-processing').details.fileCount,0);
  assert.equal(s.inspectSkill(main,'playcraft-build-optimizer').details.bytesByType.image,2*bytes.length);
  assert.equal(inspect.wavInfo(Buffer.from('no wav')),null);
  assert.ok(inspect.modelInfo(Buffer.from('{}'),'bad.glb').warning);
  const model=inspect.modelInfo(Buffer.from('{"asset":{"version":"2.0"},"meshes":[{}],"images":[{"uri":"../a.png"}]}'),'a.gltf');
  assert.equal(model.meshes,1);assert.equal(model.external,1);
});
test('预览与交付包分开，保留旧源码标记、解压大小与渠道边界',()=>{
  const cap=5*1024*1024;
  const preview={id:'preview',sourceHash:'now',status:'success',mode:'preview',
    previews:[{id:'applovin',format:'html',bytes:cap}],artifacts:[]};
  const old={id:'previous',sourceHash:'before',status:'success',mode:'export',artifacts:[
    {id:'applovin',format:'html',bytes:cap-10},
    {id:'google',format:'zip',bytes:cap},
    {id:'snapchat',format:'zip',bytes:cap/2,expandedBytes:cap+1000},
    {id:'custom',format:'zip',bytes:cap+1000}
  ]};
  const checks=[];
  const report=inspect.packaging([preview,{...old,status:'failed'},old],preview,'now',(...args)=>checks.push(args));
  assert.equal(report.previews.length,1);
  assert.ok(report.previews[0].sameSource&&report.previews[0].over);
  assert.equal(report.channels.length,4);
  assert.ok(report.channels.every(r=>!r.sameSource&&r.jobId===old.id));
  assert.deepEqual(report.channels.map(f=>f.over),[false,false,true,null]);
  assert.ok(report.channels[2].advisory&&report.channels[2].expanded);
  assert.equal(report.channels[2].measuredBytes,cap+1000);
  assert.ok(checks.some(row=>row[2].includes('旧源码')));
  const onlyPreview=inspect.packaging([preview],preview,'now',()=>{});
  assert.equal(onlyPreview.channels.length,0);
});
test('DPR 低于设备密度触发提示，丢失报告不会产生虚假测量',()=>{
  const checks=[];
  const result=inspect.rendering([{ok:true,id:'test',viewport:{width:390,height:844,dpr:3,canvasWidth:780,canvasHeight:1688,
    canvasRect:{width:390,height:844},frameWidth:390,frameHeight:844}}],(...c)=>checks.push(c));
  assert.equal(result[0].effectiveX,2);assert.ok(checks.some(c=>c[0]==='warn'));
  assert.deepEqual(inspect.rendering([{ok:false}],()=>{}),[]);
});
test('下载版本锁可以独立核验，损坏的制品拒绝使用',async()=>{
  const temp=project('离线版本锁');
  const {name,bytes}=await route(temp,'lock');
  assert.equal(name,'skills.lock.json');
  const {declaration,lock,lockHash}=JSON.parse(bytes);
  assert.equal(lock.declarationHash,p.sha(JSON.stringify(declaration)));
  assert.equal(lockHash,p.sha(JSON.stringify(lock)));
  const state=store.load(temp);
  state.entries[0].row.content+='changed';
  store.writeStored(temp,'state',state);
  assert.throws(()=>s.listSkills(temp),failure(409));
});
test('自定义技能 ZIP 跨项目复用，将文本参考附加到明确选择的技能',async()=>{
  const id='packed-local',content='---\nname: packed-local\n---\n检查积分';
  const references=[{path:'references/data.json',content:'{"score":123}'}];
  await update(main,'create',{id,content,references,keywords:['积分']});
  const {name,bytes}=await route(main,'bundle?id='+id);
  assert.equal(name,id+'.zip');
  const parsed=await route(other,'package',{input:{data:bytes.toString('base64')}});
  assert.equal(parsed.content,content);
  assert.equal(parsed.references[0].sha256,p.sha(references[0].content));
  assert.equal(entity(other,id),undefined);
  await update(other,'create',parsed);
  await toggle(other,id,true);
  assert.ok(s.buildContext(other,[id],'').includes('123'));
  assert.equal(entity(other,id).references,undefined);
  assert.deepEqual(s.readSkill(other,id).references,parsed.references);
});
test('拒绝无正文、可执行文件、越界路径、清单摘要错误、超量和重复文件的压缩包',async()=>{
  const {zipSync}=require('fflate');
  const doc=Buffer.from('---\nname: valid\n---\nbody');
  const bad=async files=>assert.rejects(route(main,'package',{input:{data:Buffer.from(zipSync(files)).toString('base64')}}),p.AppError);
  await bad({'docs/notes.md':doc});
  for(const extra of ['code.js','../out.md','references/../out.md','references/secret.exe','docs/x.exe','/outside','docs/con.md'])
    await bad({'SKILL.md':doc,[extra]:doc});
  await bad({'SKILL.md':doc,'manifest.json':Buffer.from('{"files":[{"path":"SKILL.md","sha256":"bad"}]}')});
  await bad({'SKILL.md':doc,'manifest.json':Buffer.from('{"skillRef":"local/other"}')});
  await bad({'SKILL.md':doc,'references/note.md':doc,'references/NOTE.md':doc});
  await bad({'SKILL.md':doc,'docs/huge.md':Buffer.alloc(64*1024,65)});
  await bad({'SKILL.md':doc,'docs/binary.md':Buffer.alloc(32)});
  await assert.rejects(route(main,'package',{input:{data:'AAAA'}}),p.AppError);
  assert.equal(entity(main,'valid'),undefined);
});
test('读取包含 SKILL.md 与文本引用的 TGZ，验证 TAR 文件头与大小',async()=>{
  const {gzipSync}=require('node:zlib');
  function part(name,content){
    const header=Buffer.alloc(512);
    header.write(name);header.write(content.length.toString(8).padStart(11,'0'),124);
    header.fill(32,148,156);header[156]=48;
    header.write(header.reduce((x,y)=>x+y,0).toString(8).padStart(6,'0')+'\0 ',148);
    return Buffer.concat([header,Buffer.from(content),Buffer.alloc(512-content.length)]);
  }
  const tar=Buffer.concat([part('test-tar/SKILL.md','# title'),part('test-tar/references/notes.md','text'),Buffer.alloc(1024)]);
  const read=()=>route(main,'package',{input:{data:gzipSync(tar).toString('base64')}});
  const result=await read();
  assert.equal(result.id,'test-tar');assert.equal(result.references[0].content,'text');
  tar[0]=65;
  await assert.rejects(read(),p.AppError);
});
test('恢复历史修订、恢复缺失文件，并在磁盘已变化时拒绝覆盖',async()=>{
  const temp=project('技能历史'),id='revision-check',v1='版本 A',v2='版本 B';
  const created=await update(temp,'create',{id,content:v1});
  const original=entity(temp,id).revision;
  await toggle(temp,id,true);
  await update(temp,'edit',{id,content:v2});
  const second=entity(temp,id).revision;
  const versions=await route(temp,'versions?id='+id);
  assert.equal(versions.length,1);
  assert.equal(versions[0].revision,original);
  assert.equal((await route(temp,'versions?id='+id+'&revision='+original)).row.content,v1);
  await update(temp,'restore',{entryKey:id,revision:original});
  assert.equal(s.readSkill(temp,id).content,v1);
  assert.equal(io.readProjectFile(temp.id,created.written).content,v1);
  const source=io.location(temp.id,created.written,{kind:'file'}).file;
  assert.ok(source.startsWith(home+path.sep));
  fs.renameSync(source,source+'.bak');
  const check=await route(temp,'verify');
  assert.ok(check.items.find(s=>s.id===id).canRecover);
  await update(temp,'recover',{entryKey:id});
  assert.equal(io.readProjectFile(temp.id,created.written).content,v1);
  io.saveBytes(temp.id,created.written,Buffer.from('外部修改'),p.sha(v1));
  await assert.rejects(update(temp,'restore',{entryKey:id,revision:second}),failure(409));
  await assert.rejects(update(temp,'recover',{entryKey:id}),failure(409));
  assert.equal(io.readProjectFile(temp.id,created.written).content,'外部修改');
  assert.equal(s.readSkill(temp,id).content,v1);
});
