'use strict';
const test=require('node:test');
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {PNG}=require('playwright-core/lib/utilsBundle');
const root=path.resolve(__dirname,'../.local/replica-workflow');
fs.mkdirSync(root,{recursive:true});
const home=process.env.PLAYCRAFT_HOME=fs.mkdtempSync(path.join(root,'case-'));
const P=require('../server/project.cjs'),store=require('../server/reference-store.cjs');
const tools=require('../server/agent-tools.cjs'),plan=require('../server/reference-plan.cjs');
const modules=require('../server/replica-modules.cjs'),art=require('../server/replica-art.cjs');
const survey=require('../server/replica-survey.cjs'),flow=require('../server/replica-workflow.cjs');
const {planEdits,applyEdits}=require('../server/agent-actions.cjs');
const {buildInputs}=require('../server/agent-context.cjs');
const io=require('../server/workfiles-io.cjs');
P.initialize();
const fixture=Buffer.from('<html><title>Test</title><body>Subject</body></html>');
function texture(i=0){
  const p=new PNG({width:22,height:18});
  for(let j=0;j<p.data.length;j+=4)p.data.writeUInt32BE((0x102030ff+i*0x14090000)>>>0,j);
  return PNG.sync.write(p);
}
function make({kind='manual',mode='auto',message='帮我复刻这个可玩广告',copy,wide=false,quantity=4}={}){
  const project=P.makeProject('单页复刻测试 '+P.shortId(),'starter');
  const source='System.register("chunks:///_virtual/GridGame.ts",[],function(){function onTouchEnd(){checkGrid()} return {}});';
  const folder='ref-'+P.sha(fixture).slice(0,12),t=require('../server/reference-textures.cjs').planTextures({
    images:Array.from({length:quantity},(_,i)=>({path:'assets/'+i+'.png',mime:'image/png',bytes:texture(i),name:'piece-'+i,width:22,height:18}))},{folder});
  const sections=[{name:'[S] 场景',text:'{"children":2}'},...modules.moduleSections([{path:'assets/main/index.js',text:source}])];
  const png=texture();
  const saved=store.saveReference(project.id,{name:'non-executed.html'},fixture,{
    width:450,height:800,frames:kind==='static'?[]:[{atMs:0,bytes:png},{atMs:830,bytes:png}],
    actions:[],assets:[{name:'raw.png',mime:'image/png',bytes:png}],sections,textures:t.textures,
    summary:'fixture',replicaVersion:1,replica:{version:1,format:'Cocos',textureCount:quantity,folder,sceneCount:1,clips:[],summary:'4 个精灵'},
    sampling:kind,survey:wide?[{width:960,height:640,orientation:'wide',atMs:0,bytes:png}]:[],
    catalogs:require('../server/replica-catalog.cjs').catalogs(t.textures)});
  const workMode='execute';
  const selected=plan.forTurn(project.id,{referenceIds:[saved.id],referenceOptions:{importTextures:copy},mode,workMode});
  const turn={...selected,message,mode,workMode,skills:[],files:[],attachments:[],conversationIds:[],activity:[],jobIds:[],id:P.shortId(),changes:[]};
  return {project,turn,saved,id:project.id,hash:()=>P.snapshot(P.dirOf(project.id))};
}
test.after(()=>{
  assert.equal(path.dirname(home),root);assert.equal(fs.realpathSync.native(home),home);
  assert.match(path.basename(home),/^case-[a-zA-Z0-9_-]{6}$/);
  fs.rmSync(home,{recursive:true,maxRetries:3});
});
async function open(opts){
  const s=make(opts),logs=[],record=(...args)=>logs.push(args);
  const pipeline=await flow.begin(s.project,s.turn,record);
  const api=tools.projectTools(s.project,{jobs:[]},s.turn.message,record,{writable:s.turn.mode!=='read',turn:s.turn,references:s.turn.references,pipeline});
  return {...s,api,pipeline,logs};
}
test('复刻意图取决于本轮文字和权限，不由附件名称、源码或选项越权触发',()=>{
  for(const [msg,want] of [['帮我复刻这个可玩广告',true],['根据 HTML 做一份',true],['recreate this',true],['如何复刻',false],
    ['请只分析怎么复刻',false],['不用原图，按规则仿制',false],['复刻原画，不要导入音频',true],
    ['Recreate this, do not use canvas',true],['Rebuild it, do not import audio',true],
    ['看看代码',false],['请解释这份原件',false]]){
    const turn={mode:'auto',workMode:'execute',message:msg};
    assert.equal(flow.intent(turn),want,msg);
    assert.equal(flow.intent({...turn,mode:'read',referenceOptions:{importTextures:true}}),false);
    assert.equal(flow.intent({...turn,workMode:'review'}),false);
    assert.equal(flow.intent({...turn,referenceOptions:{importTextures:false}}),false);
  }
  assert(flow.importOnly('只提取原始贴图到当前目录'));
});
test('模块分段保留游戏源码边界，优先交互方法，索引不执行附件指令',()=>{
  const high='System.register("chunks:///_virtual/Board.ts",[],function(){function onTouchEnd(){};globalThis.Bad=true;});';
  const low='System.register("chunks:///_virtual/AudioManager.ts",[],function(){});';
  const ms=modules.moduleSections([{path:'assets/main/index.js',text:low+high},{path:'cocos-js/engine.js',text:'bad'}]);
  assert.equal(ms.length,2);assert.equal(ms[0].text,high);assert.equal(ms[0].gameModule.offset,low.length);assert.equal(globalThis.Bad,undefined);
  assert.equal(modules.indexSections([{name:'capture'},...ms])[0].section,1);
});
test('只有整件复刻或明确要求沿用原声的回合才批量采用原音频',()=>{
  const ref={sounds:[{name:'input'}]};
  for(const [message,count] of [['帮我复刻这个可玩广告',1],['只提取图片',0],['复刻游戏但保持静音',0],
    ['复制原有贴图',0],['原样复刻，不要音效',0],['完整复刻，去掉背景音乐',0],
    ['recreate without audio',0],['recreate this playable',1],['rebuild, skip sounds',0]]){
    const turn={message};
    assert.equal(flow.chooseSounds(ref,turn,true).length,count,message);
    assert.deepEqual(flow.chooseSounds(ref,turn,false),[]);
    assert.deepEqual(flow.chooseSounds(ref,{...turn,referenceOptions:{importSounds:false}},true),[]);
  }
  assert.throws(()=>plan.normalized({kind:'html',frames:[],actions:[]},{importSounds:'yes'}),/音频/);
});
test('可玩 ZIP 外置 MP3 仅送入静态解析，不在预览文件表公开',()=>{
  const bytes=Buffer.from('corrupt-mp3-not-a-clip');
  const zip=Buffer.from(require('fflate').zipSync({'index.html':fixture,'assets/sound.mp3':bytes}));
  const external=new Map();
  const {bundle}=require('../server/reference-package.cjs').parsePackage(zip,'case.zip',external);
  assert.equal(bundle.files.has('assets/sound.mp3'),false);
  assert.deepEqual(external.get('assets/sound.mp3'),bytes);
  assert.equal(require('../server/reference-sound.cjs').validateMp3(bytes),false);
});
test('随附件的 AudioClip 和贴图共用审批、检查点及原始摘要，不接纳越权或篡改', {skip:!process.env.PLAYCRAFT_COCOS_HTML},async()=>{
  const bytes=fs.readFileSync(process.env.PLAYCRAFT_COCOS_HTML);
  const project=P.makeProject('音画复刻测试','starter'),id=project.id;
  const analysis=await require('../server/reference-parser.cjs').parse(bytes,'input.html');
  assert(analysis.sounds?.length>0);
  Object.assign(analysis,{sampling:'static',width:450,height:800,frames:[]});
  const ref=store.saveReference(id,{name:'input.html'},bytes,analysis);
  const copy=plan.forTurn(id,{referenceIds:[ref.id],workMode:'execute',mode:'ask'});
  const turn={...copy,workMode:'execute',mode:'ask',message:'帮我复刻这个可玩广告',skills:[],files:[],attachments:[],
    conversationIds:[],activity:[],jobIds:[],id:P.shortId(),changes:[]};
  const pipeline=await flow.begin(project,turn,()=>{});
  const hash=()=>P.snapshot(P.dirOf(id)),before=hash();
  const list=art.prepare(id,ref,pipeline.sounds);
  const first=list.find(x=>x.kind==='audio');
  assert.equal(list.filter(x=>x.kind==='audio').length,analysis.sounds.length);
  assert(!Object.hasOwn(first,'bytes'));
  const original=store.sound(id,ref,0);
  assert.deepEqual(original.bytes,analysis.sounds[0].bytes);
  assert.throws(()=>store.sound(P.shortId(),ref,0));
  assert.throws(()=>store.sound(id,ref,-1));
  const batch=require('../server/reference-batch.cjs');
  for(const override of [{bytes:Buffer.alloc(original.bytes.length)},{path:original.path.replace('/audio/','/scripts/')},
    {path:'../outside.mp3'},{key:'invalid'},{index:999}]){
    assert.throws(()=>batch.planTextureBatch(id,{id:ref.id,textures:[],sounds:[{...original,...override}]}));
  }
  assert.throws(()=>planEdits(id,[],before,list.filter(x=>x!==first)));
  assert.throws(()=>planEdits(id,[],before,[{...first}]));
  const planned=planEdits(id,[{path:'assets/scripts/game/AudioCase.ts',before:'',after:'export const enabled = true;'}],before,list);
  assert.match(planned.changes.find(r=>r.path===first.path).diff,/原音频/);
  assert.equal(hash(),before);
  Object.assign(turn,applyEdits(id,planned,'sample',turn));
  flow.imported(id,pipeline,true,()=>{});
  assert.equal(turn.replica.importedSounds,ref.sounds.length);
  for(const item of ref.sounds){
    assert.equal(io.getBytes(id,item.path).entry.etag,item.sha256);
    assert.equal(JSON.parse(io.getBytes(id,item.path+'.meta').data).importer,'audio-clip');
  }
  assert.equal(art.prepare(id,ref,pipeline.sounds).length,0);
  require('../server/workfiles.cjs').restore(id,turn.checkpointId,{expectedHash:hash()});
  assert.equal(hash(),before);
});
test('原始纹理、旧单图索引和新目录共用同一份内容，读取按工程与摘要授权',()=>{
  const {saved:r,id}=make();
  const other=P.makeProject('另一个参考测试','starter');
  assert.equal(r.textures[0].assetIndex,0);
  assert.equal(r.files['texture-0.bin'],undefined);
  assert.deepEqual(store.texture(id,r,0).bytes,texture(0));
  assert.throws(()=>store.texture(other.id,r,0));
  assert.throws(()=>store.texture(id,r,-1));
  assert.throws(()=>store.texture(id,r,1.5));
  assert.throws(()=>store.texture(id,{...r,textures:[{...r.textures[0],sha256:'f'.repeat(64)}]},0));
  assert.equal(r.replica.modules[0].section,1);
});
test('参考上下文包含实际锁定的技能、编号表、图像和模板保护，不推荐用 Graphics 替代原图',async()=>{
  const s=await open();
  const inputs=buildInputs({project:s.project,turn:s.turn,session:{turns:[s.turn]},db:{sessions:[]},tools:s.api,fresh:true,inputHash:s.hash()});
  assert.match(inputs[0].text,/loadArt/);assert.match(inputs[0].text,/GridGame/);
  assert.doesNotMatch(inputs[0].text,/用 Cocos Graphics、Label/);
  assert.equal(inputs.filter(x=>x.type==='image').length,3);
  for(const id of ['playable-template-guard','playable-ad-pipeline','playcraft-replica-validation','playcraft-playtest-recording','playable-ui-adaptation'])assert(s.turn.replica.skills.includes(id));
  assert(!s.api.tools.some(t=>t.name==='prepare_reference_image'));
  assert.throws(()=>s.api.call('read_reference_module',{id:'111111111111',name:'dummy'}),e=>e.status===403);
  const call=async(name,args={})=>s.api.call(name,{id:s.saved.id,...args});
  const reply=await call('list_reference_textures');
  assert.equal(JSON.parse(reply.text).textures.length,4);
  assert.equal(survey.toolPictures(reply).contentItems[1].type,'inputImage');
  assert(!survey.toolPictures({pictures:[texture()],text:'not an approved tool response'}));
  const mod=JSON.parse(await call('read_reference_module',{name:'GridGame.ts'}));
  assert.match(mod.text,/onTouchEnd/);assert.deepEqual(s.turn.replica.readModules,['GridGame.ts']);
  assert.equal(s.hash(),P.snapshot(P.dirOf(s.project.id)));
});
test('可见性观察使用构建快照原始摘要，支持改名，拒绝同名替代及快照篡改',()=>{
  const {id,saved}=make();
  const bind=require('../server/reference-usage.cjs').bindTextures;
  const job={id:P.shortId(),hasSource:true};
  const source=path.join(P.buildDir(job.id),'source');
  P.snapshot(P.dirOf(id),source);
  const put=(rel,bytes)=>{
    const file=path.join(source,rel);
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);
  };
  put(saved.textures[0].path,texture(1));
  put('assets/resources/remapped/one.png',texture(1));
  put('assets/resources/remapped/two.png',texture(1));
  put('assets/resources/sub/image.png',texture(3));
  job.sourceHash=P.snapshot(source);
  const rows=bind(job,saved.textures);
  assert.deepEqual(rows.map(r=>r.index),[1,3]);
  assert.equal(rows[0].aliases.length,2);
  assert.deepEqual(bind({...job,hasSource:false},saved.textures),[]);
  put(saved.textures[0].path,texture(0));
  assert.throws(()=>bind(job,saved.textures),/源码已变化/);
});
test('只读、静态分析与显式不复用分别约束工具和落盘，手动标记不可由模型改写',async()=>{
  for(const opt of [{mode:'read'},{copy:false},{kind:'static'},{kind:'manual'}]){
    const s=await open(opt);
    assert(!s.api.tools.some(t=>t.name==='survey_reference'));
    if(opt.copy===false||opt.mode==='read'){
      assert(!s.pipeline.copy);assert(!s.api.tools.some(t=>t.name==='prepare_reference_textures'));
    }
    assert(!fs.existsSync(path.join(P.dirOf(s.id),s.saved.textures[0].path)));
  }
});
test('缺少原逻辑或用绘制模板绕过复用时，在审批或落盘前阻止该方案',async()=>{
  const {id,turn,saved,api,pipeline,hash}=await open();
  const original=hash();
  const output={changes:[{path:'assets/scripts/game/Fake.ts',before:'',after:'// art(frame)\nexport const fake = "spriteFrame";'}]};
  assert.throws(()=>flow.planInputs(id,pipeline,turn,output,api),/read_reference_module/);
  await api.call('read_reference',{id:saved.id,section:1});
  const {changes,pending,first}=flow.planInputs(id,pipeline,turn,output,api);
  const plan=planEdits(id,changes,original,pending);
  assert.throws(()=>flow.checkPlan(plan,pipeline,first),/未识别到/);
  assert.equal(hash(),original);
});
test('同批预审原图、目录、元数据、精灵助手和真实游戏调用，可在一次检查点恢复',async()=>{
  const {project,id,turn,saved,api,pipeline,hash}=await open();
  const original=hash(),helper=art.kit(saved);
  buildInputs({project,turn,session:{turns:[turn]},db:{sessions:[]},tools:api,fresh:true,inputHash:original});
  await api.call('read_reference_module',{id:saved.id,name:'GridGame.ts'});
  const output={changes:[{path:'assets/scripts/game/UseArt.ts',before:'',after:
    "import {art,loadArt} from '"+helper.module+"';\nexport async function demo(p:any){await loadArt();art(p,0,3,2);art(p,1,0,2);}"}]};
  const {changes,pending,first}=flow.planInputs(id,pipeline,turn,output,api);
  const pre=planEdits(id,changes,original,pending);
  flow.checkPlan(pre,pipeline,first);
  assert.equal(hash(),original);assert.equal(pre.changes.length,11);
  Object.assign(turn,applyEdits(id,pre,'demo',turn));
  flow.imported(id,pipeline,true,()=>{});
  assert.equal(turn.replica.importedCount,4);assert.equal(turn.replica.staticCount,2);
  assert.equal(io.readProjectFile(id,helper.path).content,helper.source);
  for(const t of saved.textures)assert.equal(io.getBytes(id,t.path).entry.etag,t.sha256);
  assert.equal(art.prepare(id,saved).length,0);
  const h=hash();
  const receipt=require('../server/replica-receipt.cjs');
  Object.assign(turn,{status:'completed',beforeHash:original,afterHash:h});
  receipt.persist(project,turn,pipeline);
  const {sha256,size}=turn.replica.receipt;
  const bytes=receipt.download(project,turn.id,sha256);
  assert.equal(size,bytes.length);assert.equal(P.sha(bytes),sha256);
  const files=require('fflate').unzipSync(bytes);
  const text=k=>Buffer.from(files[k]).toString();
  assert.match(text('AGENTS.md'),/read_reference_module/);
  assert.doesNotMatch(text('AGENTS.md'),/GridGame/);
  assert(text('.playcraft/skills/playable-template-guard/SKILL.md'));
  assert.equal(JSON.parse(text('.playcraft/source/modules.json'))[0].read,true);
  assert.equal(JSON.parse(text('.playcraft/source/textures.json')).length,4);
  assert.equal(JSON.parse(text('playcraft.config.json')).afterHash,h);
  assert(!Object.keys(files).some(n=>/\.(html?|png|zip|js)$/.test(n)));
  for(const line of text('SHA256SUMS.txt').trim().split('\n')){
    const [key,file]=line.split('  ');
    assert.equal(P.sha(Buffer.from(files[file])),key);
  }
  assert.throws(()=>receipt.download({id:P.shortId()},turn.id,sha256));
  assert.throws(()=>receipt.download(project,turn.id,'a'.repeat(64)));
  assert.throws(()=>receipt.download(project,'../foo',sha256));
  assert.throws(()=>receipt.make({id:P.shortId()},turn,pipeline));
  assert.equal(hash(),h);
  require('../server/workfiles.cjs').restore(id,turn.checkpointId,{expectedHash:h});
  assert.equal(hash(),original);assert.equal(project.id,id);
});
test('双屏实测分数和运行用量分开，次屏失败或无可见主体纹理不可判定成功',async()=>{
  const {id,turn,saved}=await open({kind:'automatic',wide:true,quantity:8});
  assert(survey.forComparison(turn).length===1);
  const primary=await survey.compareViews(async(_,job,opts)=>{
    const r=survey.readSurvey(id,saved,opts);
    return {id:r.id,score:r.width>700?44:99,usable:true,textureUsage:{observed:true,indices:[0]},reviewReasons:[]};
  },id,{id:'p'},turn,new AbortController().signal,()=>{});
  assert.equal(primary.views[0].score,44);assert.equal(primary.usageCount,1);
  assert(primary.reviewReasons.some(t=>t.includes('横屏')));
  assert(primary.reviewReasons.some(t=>t.includes('仅观察到')));
  turn.status='completed';turn.comparisonState='review';turn.comparisons=[primary];
  flow.finalize(turn);
  assert.equal(turn.replica.state,'review');assert.match(turn.warning,/未通过/);
});
test('探查严格限定像素、时间、动作顺序和证据，不写入人工采样',()=>{
  for(const v of [{width:5000},{readyMs:30000},{actions:[{type:'tap',x:2,y:0,atMs:0}]},
    {actions:[{type:'tap',x:.3,y:.2,atMs:700}],times:[0,600]},
    {times:[1,2,3,4,5,6]}])assert.throws(()=>survey.optionsFor(v));
  const a=survey.optionsFor({actions:[{type:'drag',x:.1,y:.5,toX:.3,toY:.4,atMs:300}]});
  assert.equal(a.times[0],0);assert(a.times.at(-1)>750);
});
test('录制继承最终选用的主视口及手势，不重复录制或覆盖用户禁用选择',()=>{
  const main={width:450,height:800,frames:[{}],readyMs:5200,actions:[]};
  const turn={referenceOptions:{compare:true},message:'复刻这个广告',comparisons:[{score:55}],
    replica:{importRequested:true,surveys:[{...main,orientation:'tall',selected:true,actions:[
      {type:'drag',x:0.2,y:0.7,toX:0.6,toY:0.5,atMs:650,durationMs:370},
      {type:'tap',x:0.6,y:0.5,atMs:2700}]}]}};
  const record=survey.recordingPlan(turn,main);
  assert.equal(record.width,450);assert.equal(record.height,800);
  assert.deepEqual(record.steps.map(a=>a.action),['wait','drag','wait','tap','wait']);
  assert.equal(record.steps[0].ms,4650);assert.equal(record.steps[1].x2,0.6);
  assert.equal(record.steps[2].ms,1680);
  for(const opts of [{playtest:{status:'completed'}},{message:'请不要自动录制'},{message:'replicate without video'},
    {referenceOptions:{compare:false}},{referenceOptions:{compare:true,recordReplica:false}}])
    assert(!survey.recordingPlan({...turn,...opts},main));
});
