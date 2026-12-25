'use strict';
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const assert=require('node:assert/strict');
const scratch=path.resolve(__dirname,'../.local/audit-tests');
fs.mkdirSync(scratch,{recursive:true});
const home=process.env.PLAYCRAFT_HOME=fs.mkdtempSync(path.join(scratch,'linked-'));
const P=require('../server/project.cjs');
const actions=require('../server/agent-actions.cjs');
const {projectTools}=require('../server/agent-tools.cjs');
const {taskKind,selectedLevel,verifyTurn,auditReport,levelExample}=require('../server/agent-audit.cjs');
const levels=require('../server/params-levels.cjs');
const files=require('../server/workfiles.cjs');
const {buildInputs}=require('../server/agent-context.cjs');
P.initialize();
test.after(()=>{
  assert.equal(path.dirname(home),scratch);assert.match(path.basename(home),/^linked-[\w-]{6}$/);
  assert.equal(fs.realpathSync.native(home),home);
  fs.rmSync(home,{recursive:true,maxRetries:3});
});
const make=kind=>P.makeProject('关卡接线'+P.shortId(),kind);
const declare='src/level-editor.json';
const init='【关卡编辑器】请为当前工程初始化关卡编辑器';
const selected=file=>({message:'【关卡编辑器】请检查并完善 '+file+'，识别游戏的原生数据',files:[{path:file}]});
test('只识别由参数、关卡面板生成的前缀，按选中的文件定位关卡',()=>{
  assert.equal(taskKind({message:'  【参数任务】检查'}),'parameters');
  assert.equal(taskKind({message:init}),'level');
  assert.equal(taskKind({message:'请解释【参数任务】'}),null);
  assert.equal(selectedLevel(selected('assets/scripts/game/JellyBoard.ts')),'jelly');
  assert.equal(selectedLevel(selected('src/theme/default/levels/test02.json')),'theme:test02');
  assert.equal(selectedLevel(selected(declare)),'editor:'+declare);
  const s=selected(declare);
  assert.equal(selectedLevel({...s,files:[]}),null);
  assert.equal(selectedLevel({...s,files:[{path:'src/level'}]}),null);
});
test('从模型模板生成完整声明，写入前不触碰工程，落盘后打开检查并撤销',()=>{
  const project=make('starter'),id=project.id,dir=P.dirOf(id),orig=P.snapshot(dir);
  const changes=Object.entries(levelExample()).map(([path,value])=>({path,before:'',after:JSON.stringify(value,null,2)}));
  const plan=actions.planEdits(id,changes,orig);
  assert.equal(plan.rows.length,3);assert.equal(P.snapshot(dir),orig);
  const update=actions.applyEdits(id,plan,'a123456789ab',{message:init,id:'aabc12345678'});
  assert.notEqual(update.afterHash,orig);
  const catalog=levels.snapshot(levels.openLevel(id,'editor:'+declare),{});
  assert.equal(catalog.status,'ready',JSON.stringify(catalog.diagnostics));
  assert.equal(catalog.documents.stage.goal,12);
  const report=verifyTurn(project,{...selected(declare),...update});
  assert.equal(report.status,'passed',JSON.stringify(report));
  assert.equal(report.sourceHash,update.afterHash);
  const restored=files.restore(id,update.checkpointId,{expectedHash:update.afterHash});
  assert.equal(restored.sourceHash,orig);
  assert.equal(fs.existsSync(path.join(dir,declare)),false);
  assert.equal(verifyTurn(project,{...selected(declare),...update}).status,'unavailable');
});
test('无效声明、工程自定义模块和非许可的 src 文件必须在写入前拒绝',()=>{
  const project=make('starter'),id=project.id,dir=P.dirOf(id),before=P.snapshot(dir);
  const send=(path,value)=>actions.planEdits(id,[{path,before:'',after:JSON.stringify(value)}],before);
  assert.throws(()=>send(declare,{unknown:true}),/无效的关卡编辑声明/);
  const schema=levelExample()[declare];schema.extensions={validators:[{module:'src/private.js'}]};
  assert.throws(()=>send(declare,schema),/关卡编辑声明|自定义/);
  for(const path of ['src/level-editor.js','src/level-editor.json.js','src/stage.json','src/secret.json','src/json/level-editor.json'])
    assert.equal(files.canWriteProjectPath(path),false);
  assert(files.canWriteProjectPath(declare+'5'));assert.equal(P.snapshot(dir),before);
});
test('读取工程时可选校验。错误关卡不回落到果冻当前关卡，返回受控信息',()=>{
  const project=make('jelly'),data={projects:[project],jobs:[]},log=[];
  const tools=projectTools(project,data,'请求',(...args)=>log.push(args));
  const before=P.snapshot(P.dirOf(project.id));
  assert(!('audit' in JSON.parse(tools.call('get_project',{}))));
  const valid=JSON.parse(tools.call('get_project',{check:'parameters'}));
  assert.equal(valid.audit.status,'passed');
  const missing=JSON.parse(tools.call('get_project',{check:'level',level:'theme:absent'}));
  assert.equal(missing.audit.status,'failed');
  assert(!JSON.stringify(missing.audit).includes(home));
  assert.throws(()=>tools.call('get_project',{check:'credentials'}),/仅支持/);
  assert.throws(()=>auditReport(project,'level','editor:../../foreign.json'),/标识无效/);
  assert.equal(P.snapshot(P.dirOf(project.id)),before);
  assert.equal(log.at(-1)[3],'failed');
});
test('初始化任务只给模型提供声明样例，已有工程和只读回合不注入示例',()=>{
  const project=make('starter');
  const tools=projectTools(project,{projects:[project],jobs:[]},init,()=>{});
  function prompt(mode,message) {
    const turn={id:'01',mode,message,workMode:'execute',files:[],conversationIds:[],skills:[],attachments:[]};
    return buildInputs({project,turn,session:{turns:[turn]},db:{sessions:[]},tools,fresh:true})[0].text;
  }
  assert.match(prompt('edit',init),/levelDefinitionExample/);
  assert.doesNotMatch(prompt('read',init),/levelDefinitionExample/);
  assert.doesNotMatch(prompt('edit','【关卡编辑器】请检查并完善数据'),/levelDefinitionExample/);
  assert.match(prompt('read','【参数任务】分析'),/check="parameters"/);
});
