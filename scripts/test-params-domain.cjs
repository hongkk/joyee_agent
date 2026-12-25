'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const scratch=path.resolve(__dirname,'../.local/params');
fs.mkdirSync(scratch,{recursive:true});
process.env.PLAYCRAFT_HOME=fs.mkdtempSync(path.join(scratch,'domain-'));
const p=require('../server/project.cjs');
const io=require('../server/workfiles-io.cjs');
const history=require('../server/workfiles-history.cjs');
const service=require('../server/params.cjs');
const ref=require('../server/params-reference.cjs');
const jelly=require('../server/params-jelly.cjs');
const model=require('../server/params-models.cjs');
const {patchJson5}=require('../server/params-storage.cjs');
const JSON5=require('json5');
p.initialize();
function fixture(kind='jelly') {
  const project=p.makeProject('关卡及参数回归',kind);
  const dir=p.dirOf(project.id);
  return {dir,id:project.id,
    read:file=>fs.readFileSync(path.join(dir,file),'utf8'),
    put(file,data){const dest=path.join(dir,file);fs.mkdirSync(path.dirname(dest),{recursive:true});
      fs.writeFileSync(dest,typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data,null,2));},
    run(op,body,busy=false) {
      return service.handle({dir,project,op:op.split('?')[0],url:new URL('http://127.0.0.1/'+op),req:{method:body?'POST':'GET'},
        busy:()=>busy,json:x=>x,send:(mime,bytes)=>({mime,bytes}),body:async()=>body});
    }};
}
const set=(key,value,locale)=>({fieldPath:key.split('.'),value,...(locale?{locale}:{})});
const data=(s,changes)=>({sourceFingerprint:s.sourceFingerprint,changes});
const cmd=(commandId,input,selection={})=>({commandId,input,selection});

test('Public schema: visibility, labels, enum, step, readonly and reset',()=>{
  const schema={type:'object',properties:{
    mode:{type:'string',enum:['easy','hard'],default:'easy'},
    hot:{type:'number',minimum:1,maximum:3,step:0.2,default:1,xplatform:{showIf:{field:'mode',op:'eq',value:'hard'}}},
    unlocked:{type:'boolean',readOnly:true,default:true},
  }};
  const fields=ref.parameterCatalog(schema,{},{locale:'zh',platformI18n:{mode:{_self:{title:{zh:'模式'}}}}});
  assert.equal(fields[0].label,'模式');
  assert.equal(fields[1].visible,false);
  assert.equal(ref.parameterCatalog(schema,{mode:'hard'})[1].visible,true);
  assert.equal(ref.validateParameterChange(schema,{},set('mode','unknown')),'parameter_enum_invalid');
  assert.equal(ref.validateParameterChange(schema,{},set('hot',2.1)),'parameter_value_step');
  assert.equal(ref.validateParameterChange(schema,{},set('hot',2.2)),undefined);
  assert.equal(ref.validateParameterChange(schema,{},set('unlocked',false)),'parameter_field_readonly');
  assert.equal(ref.validateParameterChange(schema,{},set('__proto__.t','x')),'parameter_change_invalid');
});
test('JSON5 retains comments, untouched hex fields and source punctuation',()=>{
  const source='{\r\n  // comment\r\n  a:0xff, b:{keep:1, remove:true}, c:3\r\n}\r\n';
  const updated=patchJson5(source,[{fields:['b','remove']},{fields:['d','n'],value:'a"b'},{fields:['b','add'],value:false},{fields:['c']}]);
  assert.match(updated,/\/\/ comment\r\n/);assert.match(updated,/0xff/);
  assert.deepEqual(JSON5.parse(updated),{a:255,b:{keep:1,add:false},d:{n:'a"b'}});
});
test('Three-file save and checkpoint restore preserve source and runtime data',async()=>{
  const f=fixture(), l=await f.run('list'), before=p.snapshot(f.dir);
  assert.equal(l.locales.length,20);
  const draft=[set('jelly.goal',35),set('jelly.turns',15),set('jelly.prompt','新的引导','zh'),set('visual.primaryColor',0x996633)];
  const v=await f.run('verify',data(l,draft));
  assert.equal(v.valid,true);assert.equal(p.snapshot(f.dir),before);
  for (const change of draft) {
    const field=v.fields.find(f=>f.key===change.fieldPath.join('.'));
    assert.equal(field.value,change.value,'校验结果应返回未保存的候选值 '+field.key);
  }
  const r=await f.run('patch',data(l,draft));
  assert.equal(r.changed.length,3);assert.ok(r.checkpoint.id);assert.equal(r.translations.jelly_prompt.zh,'新的引导');
  assert.equal(jelly.parse(f.read(jelly.gameFile)).goal,35);assert.equal(jelly.parse(f.read(jelly.gameFile)).turns,15);
  const sdk=require('@playcraft/devkit/core/engines/cocos/theme-assets').loadThemePayload(f.dir,'default');
  assert.equal(sdk.mergedData.visual.primaryColor,0x996633);
  assert.equal(sdk.i18nOverride.jelly_prompt.zh,'新的引导');
  history.restore(f.id,r.checkpoint.id);
  assert.equal(p.snapshot(f.dir),before);
});
test('Stale, busy, duplicate, invalid paths and bounds are rejected before mutation',async()=>{
  const f=fixture(), l=await f.run('list'), before=p.snapshot(f.dir);
  for (const changes of [
    [set('jelly.goal',0)],[set('jelly.turns',2.5)],[set('jelly.moves','忘了数字','en')],
    [set('gameplay.difficulty',11)],[set('visual.primaryColor',-1)],[set('prototype.test',12)],
    [set('jelly.turns',88),set('jelly.turns',9)],[set('assets.buttonImage','./assets/absent.png')],
    [set('name','A'.repeat(4097))],
  ]) await assert.rejects(f.run('patch',data(l,changes)),p.AppError);
  const request=data(l,[set('jelly.goal',44)]);
  await assert.rejects(f.run('patch',request,true),e=>e.status===409);
  assert.equal(p.snapshot(f.dir),before);assert.equal(history.listCheckpoints(f.id).length,0);
  f.put(l.dataPath,f.read(l.dataPath)+'\n');
  await assert.rejects(f.run('patch',request),e=>e.status===409);
  assert.equal(jelly.parse(f.read(jelly.gameFile)).goal,28);
});

test('Sparse Creator runtime languages preserve untouched locales, reset and add th',async()=>{
  const f=fixture('starter'), l=await f.run('list');
  assert.equal(l.jelly,null);assert.equal(l.fields.find(x=>x.key==='loading.appTitle').editable,true);
  const r=await f.run('patch',data(l,[set('loading.appTitle','开始','zh'),set('loading.appTitle','เริ่ม','th')]));
  let table=JSON5.parse(f.read(r.themePath)).loading_title;
  assert.equal(table.zh,'开始');assert.equal(table.en,'Playable');assert.equal(table.th,'เริ่ม');
  assert.equal(table.de,undefined);
  const reset=locale=>({op:'remove',fieldPath:['loading','appTitle'],locale});
  await f.run('patch',data(r,[reset('zh'),reset('th')]));
  assert.equal(JSON5.parse(f.read(r.themePath)).loading_title,undefined);
});
test('Copying an active theme and switching back does not change the original',async()=>{
  const f=fixture(), l=await f.run('list'),original=f.read(l.dataPath);
  const copied=await f.run('theme',{sourceFingerprint:l.sourceFingerprint,copy:true,name:'新主题',theme:'new-skin'});
  assert.equal(copied.theme,'new-skin');assert.equal(copied.data.name,'新主题');assert.equal(copied.data.id,'new-skin');
  const changed=await f.run('patch',data(copied,[set('visual.textColor','#abcd12')]));
  assert.equal(changed.data.visual.textColor,'#abcd12');
  const old=await f.run('theme',{sourceFingerprint:changed.sourceFingerprint,theme:'default'});
  assert.equal(old.theme,'default');assert.equal(f.read(l.dataPath),original);
  await assert.rejects(f.run('theme',{sourceFingerprint:old.sourceFingerprint,theme:'../escape',copy:true,name:'x'}),p.AppError);
});
test('Media binding validates image signatures and paths and supports clearing',async()=>{
  const f=fixture(), l=await f.run('list');
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const req={name:'test.png',field:'assets.buttonImage',sourceFingerprint:l.sourceFingerprint,base64:png};
  await assert.rejects(f.run('upload',{...req,base64:Buffer.from('not a valid image').toString('base64')}),p.AppError);
  await assert.rejects(f.run('upload',{...req,name:'../other.png'}),p.AppError);
  const up=await f.run('upload',req);
  const file=await f.run('asset?path='+encodeURIComponent(up.asset.path));
  assert.equal(file.mime,'image/png');assert.equal(file.bytes.toString('base64'),png);
  const bound=await f.run('patch',data(up,[set('assets.buttonImage',up.asset.value)]));
  assert.equal(bound.data.assets.buttonImage,up.asset.value);
  const cleared=await f.run('patch',data(bound,[{op:'remove',fieldPath:['assets','buttonImage']}]));
  assert.equal(cleared.data.assets.buttonImage,undefined);
  await assert.rejects(f.run('asset?path='+encodeURIComponent(jelly.gameFile)),e=>e.status===404);
});

test('Interrupted multi-file writes restore earlier files and keep their checkpoint',async()=>{
  const f=fixture(), l=await f.run('list'),before=p.snapshot(f.dir);
  const saveBytes=io.saveBytes;
  try {
    io.saveBytes=(id,file,bytes,expected)=>{
      if (file===l.dataPath) throw new p.AppError('Simulated IO failure');
      return saveBytes(id,file,bytes,expected);
    };
    await assert.rejects(f.run('patch',data(l,[set('jelly.goal',48),set('visual.textColor','#ccffaa')])),/Simulated IO/);
  } finally {io.saveBytes=saveBytes;}
  assert.equal(before,p.snapshot(f.dir));
  assert.equal(history.listCheckpoints(f.id).length,1);
});
test('Malformed source and readonly fields retain user bytes',async()=>{
  const f=fixture('starter'), l=await f.run('list');
  f.put(l.dataPath,'{broken');
  const b=await f.run('list'),before=p.snapshot(f.dir);
  assert.equal(b.status,'invalid');
  assert.equal((await f.run('verify',data(b,[]))).valid,false);
  await assert.rejects(f.run('patch',data(b,[set('name','x')])),p.AppError);
  assert.equal(before,p.snapshot(f.dir));
  f.put(l.dataPath,{assets:{buttonImage:24}});
  const wrong=await f.run('list');
  assert.equal(wrong.fields.find(x=>x.key==='assets.buttonImage').invalidValue,true);
  const check=await f.run('verify',data(wrong,[]));
  assert.equal(check.valid,false);
  assert.ok(check.errors.some(e=>e.path==='assets.buttonImage'));
  assert.equal(JSON5.parse(f.read(l.dataPath)).assets.buttonImage,24);
});
test('Jelly numeric updates preserve comments, inline literals and unrelated source',()=>{
  const input=fs.readFileSync(path.join(p.root,'templates/jelly/JellyBoard.ts'),'utf8')
    .replace('GOAL = 28','GOAL = /* keep */ 0x1c')+'\n// GOAL = 28\n';
  const game=jelly.parse(input);
  assert.equal(game.goal,28);assert.equal(game.bound,true);
  const next=game.write({goal:42,turns:21});
  assert.match(next,/GOAL = \/\* keep \*\/ 42/);assert.match(next,/\/\/ GOAL = 28/);
  assert.equal(jelly.parse(next).turns,21);
  assert.equal(jelly.parse(next.replace('TURNS = 21','TURNS = getTurns()')),null);
  assert.throws(()=>jelly.upgrade(next),p.AppError);
});
test('Board commands preview without persistence and reject impossible initial states',async()=>{
  const f=fixture(), l=await f.run('levels'), before=p.snapshot(f.dir);
  assert.equal(l.status,'ready');assert.equal(l.documents.level.rows,6);
  const paint=cells=>({sourceFingerprint:l.sourceFingerprint,level:'jelly',commands:[cmd('paint',{cells})]});
  const one={row:0,column:0,value:3}, preview=await f.run('levels/verify',paint([one]));
  assert.equal(preview.bindings.cells.value[0][0],3);assert.equal(p.snapshot(f.dir),before);
  for(const cells of [[one,one],[{...one,value:9}],[{...one,row:6}],
    Array.from({length:36},(_,i)=>({row:Math.floor(i/6),column:i%6,value:(Math.floor(i/6)+i)%2}))]) {
    await assert.rejects(f.run('levels/transaction',paint(cells)),p.AppError);
  }
  assert.equal(p.snapshot(f.dir),before);
  const result=await f.run('levels/transaction',paint([one]));
  assert.equal(result.documents.level.cells[0][0],3);assert.ok(result.checkpoint);
  await assert.rejects(f.run('levels/transaction',paint([one])),e=>e.status===409);
});
test('Devkit JSON level copy, generated module and activation in the sample',async()=>{
  const f=fixture(), base=await f.run('levels');
  const l=await f.run('levels/create',{level:'jelly',sourceFingerprint:base.sourceFingerprint,name:'trial',bridge:true});
  assert.equal(l.item.id,'theme:trial');assert.equal(l.bridge,true);
  const update=await f.run('levels/transaction',{level:l.item.id,sourceFingerprint:l.sourceFingerprint,
    commands:[cmd('set_goal',{value:38}),cmd('set_turns',{value:16})]});
  assert.equal(jelly.parse(f.read(jelly.gameFile)).goal,28);
  const packed=require('@playcraft/devkit/core/engines/cocos/theme-assets').loadThemePayload(f.dir,'default');
  assert.equal(packed.levels[0].goal,38);
  const result=await f.run('levels/activate',{level:l.item.id,sourceFingerprint:update.sourceFingerprint,commands:[]});
  assert.equal(result.documents.level.goal,38);assert.equal(result.documents.level.turns,16);
});
function customEditor(f) {
  const item={key:'id',selection:'current'};
  const collection={documentId:'world',segments:[{field:'stages'}],idField:'id'};
  const binding=key=>({documentId:'world',segments:[...collection.segments,{item},{field:key}]});
  const definition={
    protocolVersion:1,editorId:'demo',dataContractVersion:1,
    documents:{world:{path:'src/data/world.json5',schema:'src/data/world.schema.json'}},
    collections:{stages:collection},selections:{current:{collection:'stages',mode:'single'}},
    bindings:{title:binding('title'),x:binding('x'),y:binding('y'),edges:{documentId:'world',segments:[{field:'edges'}]}},
    commands:{
      rename:{operation:'field.set',target:'title'},
      duplicate:{operation:'collection.duplicate',collection:'stages',selection:'current'},
      reorder:{operation:'collection.reorder',collection:'stages',selection:'current'},
      remove:{operation:'collection.delete',collection:'stages',selection:'current'},
      move:{operation:'object.transform',bindings:{x:'x',y:'y'}},
      path:{operation:'path.edit',collection:'stages',selection:'current',xField:'x',yField:'y',
        edges:'edges',edgeIdField:'edge',fromField:'from',toField:'to',acyclic:true},
    },
    view:{id:'main',component:'stack@1',children:[
      {id:'stages',component:'collection@1',props:{collection:'stages',selection:'current',labelField:'title'},
        actions:{duplicate:'duplicate',delete:'remove',reorder:'reorder'}},
      {id:'title',component:'inspector@1',props:{fields:[{binding:'title',command:'rename'}]},when:{op:'exists',source:{selection:'current'}}},
      {id:'map',component:'paths2d@1',props:{collection:'stages',selection:'current'},actions:{edit:'path'}},
    ]},
  };
  f.put('src/level-editor.json',definition);
  f.put('src/data/world.schema.json',{type:'object',properties:{
    stages:{type:'array',items:{type:'object',required:['id','title','x','y'],properties:{
      id:{type:'string'},title:{type:'string',minLength:1},x:{type:'number',minimum:0},y:{type:'number'}}}},
    edges:{type:'array',items:{type:'object'}},
  }});
  f.put('src/data/world.json5','{ // sample\nstages:[{id:"a",title:"第一关",x:0,y:2},{id:"b",title:"第二关",x:6,y:8}],edges:[]}\n');
  return definition;
}
test('Original level editor definition, field.set, object.transform and collection commands',async()=>{
  const f=fixture('starter');customEditor(f);
  const l=await f.run('levels');
  assert.equal(l.status,'ready',JSON.stringify(l.diagnostics));
  assert.equal(l.components.title.visible,true);
  const selection={current:'a'};
  const r=await f.run('levels/transaction',{level:l.item.id,sourceFingerprint:l.sourceFingerprint,commands:[
    cmd('rename',{value:'起点'},selection),cmd('move',{x:32,y:21},selection),cmd('duplicate',{newId:'c'},selection),
    cmd('reorder',{beforeId:'a'},{current:'c'}),cmd('remove',{},{current:'b'}),
  ]});
  assert.equal(r.documents.world.stages.length,2);assert.equal(r.documents.world.stages[0].id,'c');
  assert.equal(r.documents.world.stages[1].x,32);assert.equal(r.documents.world.stages[1].title,'起点');
  assert.match(f.read('src/data/world.json5'),/\/\/ sample/);
});

function bindFile(f,spec,filename,data,descriptor) {
  const doc={path:filename,schema:'src/data/world.schema.json'};
  if (descriptor) {
    doc.provider={module:'src/data/world.provider.json5'};
    f.put(doc.provider.module,descriptor);
  } else doc.format='yaml';
  spec.documents.world=doc;
  f.put('src/level-editor.json',spec);
  f.put(filename,data);
  return doc;
}
const ymlText='# 场景数据\r\nstages:\r\n  - id: a\r\n    title: 第一关 # 关卡名称\r\n    x: 0\r\n    y: 2\r\n'+
  '  - id: b\r\n    title: 第二关 # 备用\r\n    x: 6\r\n    y: 8\r\nedges: []\r\n';
const editLevel=(f,l,commands,op='transaction')=>f.run('levels/'+op,{level:l.item.id,sourceFingerprint:l.sourceFingerprint,commands});
test('YAML scalar save preserves Unicode, comments, CRLF and ambiguous strings',async()=>{
  const f=fixture('starter'), d=customEditor(f);
  const {path}=bindFile(f,d,'src/data/world.yaml',ymlText);
  const before=p.snapshot(f.dir),l=await f.run('levels');
  assert.equal(l.status,'ready',JSON.stringify(l.diagnostics));
  assert.equal(l.formats.world.format,'yaml');
  const commands=[cmd('rename',{value:'false'},{current:'a'}),cmd('move',{x:18,y:9},{current:'b'})];
  const draft=await editLevel(f,l,commands,'verify');
  assert.equal(draft.documents.world.stages[0].title,'false');
  assert.equal(p.snapshot(f.dir),before);
  const saved=await editLevel(f,l,commands);
  assert.equal(saved.documents.world.stages[1].x,18);
  assert.equal(f.read(path),ymlText.replace('第一关','"false"').replace('x: 6','x: 18').replace('y: 8','y: 9'));
  history.restore(f.id,saved.checkpoint.id);assert.equal(p.snapshot(f.dir),before);
});
test('YAML collection edits keep annotations with items across reorder and cloning',async()=>{
  const f=fixture('starter'), d=customEditor(f);
  const {path}=bindFile(f,d,'src/data/world.yml',ymlText);
  const l=await f.run('levels');
  const saved=await editLevel(f,l,[cmd('reorder',{beforeId:'a'},{current:'b'}),
    cmd('duplicate',{newId:'c'},{current:'a'}),cmd('rename',{value:'第三关'},{current:'c'})]);
  assert.equal(saved.status,'ready');
  assert.deepEqual(saved.documents.world.stages.map(x=>x.id),['b','a','c']);
  const raw=f.read(path);
  assert.match(raw,/第二关 # 备用/);
  assert.match(raw,/第一关 # 关卡名称/);
  assert.ok(raw.indexOf('备用')<raw.indexOf('关卡名称'));
  assert.ok(raw.includes('\r\n'));
});
test('Level imports validate YAML and JSON5 without touching the project or loading unsafe types',async()=>{
  const f=fixture('starter'), before=p.snapshot(f.dir);
  const yaml=await f.run('levels/import',{format:'yaml',content:ymlText});
  assert.equal(yaml.data.stages.length,2);
  const j=await f.run('levels/import',{format:'json5',content:'{ name:"试验", // A\n count:0x12, }'});
  assert.equal(j.data.count,18);
  for(const content of ['a: 0\na: 1','v: &a [1,2]\nb: *a','v: !custom str','a: .nan','k: [1,2','length: 5\n---\nx: 1',
    'prototype: {}','!!str object: test','arr: [!!timestamp 2020-10-10]']) {
    await assert.rejects(f.run('levels/import',{format:'yaml',content}),p.AppError,content);
  }
  await assert.rejects(f.run('levels/import',{format:'json5',content:'{v:process.version}'}),p.AppError);
  assert.equal(p.snapshot(f.dir),before);
});
test('Local TypeScript provider edits only declared literal and detects descriptor changes',async()=>{
  const f=fixture('starter'),d=customEditor(f);
  const file='assets/scripts/data/Stages.ts',data='// note\nthrow new Error("must not run");\n'+
    'export const STAGES = {extra:0xff, payload:{stages:[{id:"a",title:"第一关",x:0,y:2}],edges:[]}} as const;\n'+
    'const unrelated = "第一关";\n';
  const descriptor={protocolVersion:1,kind:'level-data',format:'typescript',constant:'STAGES',root:['payload']};
  const doc=bindFile(f,d,file,data,descriptor);
  const l=await f.run('levels');
  assert.equal(l.status,'ready',JSON.stringify(l.diagnostics));
  const change=[cmd('rename',{value:'改名'},{current:'a'})];
  const saved=await editLevel(f,l,change);
  assert.equal(f.read(file),data.replace('title:"第一关"','title:"改名"'));
  f.put(doc.provider.module,JSON.stringify(descriptor)+'\n');
  await assert.rejects(editLevel(f,saved,change),e=>e.status===409);
  f.put(file,data.replace('title:"第一关"','title:getTitle()'));
  assert.equal((await f.run('levels')).status,'invalid');
});
test('CSV provider preserves typed columns and handles quoting, multiline data and checkpoints',async()=>{
  const f=fixture('starter'),d=customEditor(f);
  delete d.commands.path;delete d.bindings.edges;d.view.children.pop();
  const file='src/data/levels.csv',input='id,title,x,y\r\na,"第一,关",3,6\r\nb,"第二""关",18,22\r\n';
  bindFile(f,d,file,input,{protocolVersion:1,kind:'level-data',format:'csv',rows:'stages',
    columns:{id:'string',title:'string',x:'integer',y:'number'}});
  const l=await f.run('levels');
  assert.equal(l.status,'ready',JSON.stringify(l.diagnostics));
  assert.equal(l.documents.world.stages[1].title,'第二"关');
  const selection={current:'a'};
  await assert.rejects(editLevel(f,l,[cmd('move',{x:2.5,y:10},selection)]),p.AppError);
  assert.equal(f.read(file),input);
  const saved=await editLevel(f,l,[cmd('rename',{value:'新关卡,\n含"引号"'},selection),cmd('move',{x:4,y:8.75},selection)]);
  assert.equal(saved.documents.world.stages[0].y,8.75);
  assert.match(f.read(file),/a,"新关卡,\n含""引号""",4,8\.75\r\n/);
  history.restore(f.id,saved.checkpoint.id);assert.equal(f.read(file),input);
});
test('Provider declarations never load executable modules or write outside their chosen subtree',async()=>{
  const f=fixture('starter'),d=customEditor(f),file='src/data/scene.json';
  const config={protocolVersion:1,kind:'level-data',format:'json',root:['group']};
  const source={group:{stages:[{id:'a',title:'第一关',x:2,y:1}],edges:[]},other:{x:0}};
  bindFile(f,d,file,source,config);
  const l=await f.run('levels');
  assert.equal(l.status,'ready',JSON.stringify(l.diagnostics));
  const updated=await editLevel(f,l,[cmd('move',{x:24,y:30},{current:'a'})]);
  assert.equal(updated.bindings.x.value,24);assert.deepEqual(JSON.parse(f.read(file)).other,source.other);
  const module='src/data/adapter.js';
  f.put(module,'throw new Error("should never run")');
  d.documents.world.provider={module}; f.put('src/level-editor.json',d);
  const hash=p.snapshot(f.dir),invalid=await f.run('levels');
  assert.equal(invalid.status,'invalid');
  assert.match(invalid.diagnostics[0].message,/可执行的数据提供器/);
  assert.equal(p.snapshot(f.dir),hash);
});
test('Multi-document transactions save YAML and JSON together and reject stale source hashes',async()=>{
  const f=fixture('starter'),d=customEditor(f);
  d.documents.meta={path:'src/data/meta.json',schema:'src/data/meta.schema.json'};
  d.bindings.reward={documentId:'meta',segments:[{field:'reward'}]};
  d.commands.award={operation:'field.set',target:'reward'};
  f.put(d.documents.meta.path,{reward:5});
  f.put(d.documents.meta.schema,{type:'object',properties:{reward:{type:'integer',minimum:0}}});
  const {path}=bindFile(f,d,'src/data/world.yml',ymlText);
  const l=await f.run('levels');
  assert.equal(l.status,'ready',JSON.stringify(l.diagnostics));
  const change=[cmd('rename',{value:'同一批'},{current:'a'})];
  await assert.rejects(editLevel(f,l,[...change,cmd('award',{value:-1})]),p.AppError);
  assert.equal(f.read(path),ymlText);
  const both=[...change,cmd('award',{value:12})];
  const saved=await editLevel(f,l,both);
  assert.equal(saved.changed.length,2);
  assert.equal(JSON.parse(f.read(d.documents.meta.path)).reward,12);
  assert.match(f.read(path),/同一批/);
  f.put(d.documents.meta.path,{reward:26});
  await assert.rejects(editLevel(f,saved,both),e=>e.status===409);
  assert.equal(JSON.parse(f.read(d.documents.meta.path)).reward,26);
});

test('Paths reject cycles and reserved protocol extensions report the limitation',async()=>{
  const f=fixture('starter'),d=customEditor(f), l=await f.run('levels');
  const pathCmd=(from,to)=>cmd('path',{action:'connect',item:{edge:from+'-'+to,from,to}},{current:from});
  const apply=commands=>f.run('levels/verify',{level:l.item.id,sourceFingerprint:l.sourceFingerprint,commands});
  const next=await apply([pathCmd('a','b')]);
  assert.equal(next.documents.world.edges.length,1);
  await assert.rejects(apply([pathCmd('a','b'),pathCmd('b','a')]),/level_editor_path_cycle/);
  d.extensions={validators:[{id:'custom',module:'src/data/validator.js'}]};
  f.put('src/level-editor.json',d);
  const unsupported=await f.run('levels');
  assert.equal(unsupported.status,'invalid');
  assert.match(unsupported.diagnostics[0].message,/自定义验证器/);
});
test('Asset-picker changes require matching files in the same project',async()=>{
  const f=fixture('starter'), d=customEditor(f);
  d.view.children.push({id:'asset',component:'asset-picker@1',props:{mimeType:'image/png'},
    bind:{value:'title'},actions:{change:'rename'}});
  f.put('src/level-editor.json',d);
  f.put('assets/resources/fixture.png',Buffer.from('89504e470d0a1a0a','hex'));
  const l=await f.run('levels');
  assert.equal(l.status,'ready',JSON.stringify(l.diagnostics));
  const assign=value=>f.run('levels/verify',{level:l.item.id,sourceFingerprint:l.sourceFingerprint,
    commands:[cmd('rename',{value},{current:'a'})]});
  await assert.rejects(assign('assets/resources/missing.png'),/已经导入/);
  await assert.rejects(assign('src/level-editor.json'),/资源类型/);
  assert.equal((await assign('assets/resources/fixture.png')).bindings.title.value,'assets/resources/fixture.png');
});
test('Static discovery reports parameter candidates and references without executing scripts',async()=>{
  const f=fixture('starter');
  f.put('assets/scripts/game/Speed.ts','const SPEED=210;\nthrow Error("do not execute");\nexport const v=SPEED*3;\n');
  const list=await f.run('candidates');
  const hit=list.candidates.find(x=>x.key==='SPEED');
  assert.equal(hit.value,210);assert.deepEqual(hit.references,[3]);
});
test('Draft requests require a current build from the same project',async()=>{
  const f=fixture(), id=f.id, l=await f.run('list'), before=p.snapshot(f.dir);
  const ctx={dir:f.dir,project:{id,previewId:'current'},op:'draft',req:{method:'POST'},
    body:async()=>({kind:'params',...data(l,[set('jelly.goal',90)])}),json:x=>x};
  for (const job of [{id:'current',projectId:'other',status:'success',sourceHash:before},
    {id:'current',projectId:id,status:'success',sourceHash:'changed'}]) {
    await assert.rejects(service.handle({...ctx,data:{jobs:[job]}}),e=>e.status===409);
  }
  assert.equal(p.snapshot(f.dir),before);
});
test('Packed glTF embeds dependencies, checks hashes and keeps versions scoped',async()=>{
  const f=fixture(), file='src/assets/scene/item.gltf';
  const points=Buffer.from(new Float32Array([0,0,0,1,0,0,0,1,0]).buffer);
  f.put('src/assets/scene/data.bin',points);
  const source={asset:{version:'2.0'},buffers:[{byteLength:36,uri:'data.bin'}],bufferViews:[{buffer:0,byteLength:36}],
    accessors:[{bufferView:0,count:3,type:'VEC3',componentType:5126}],meshes:[{primitives:[{attributes:{POSITION:0}}]}]};
  f.put(file,source);
  const r=await f.run('model/prepare',{path:file});
  assert.equal(r.stats.triangles,1);assert.equal(r.sourceFiles.length,2);
  const endpoint='model/content?path='+encodeURIComponent(file)+'&packedHash='+r.packedHash;
  const {bytes}=await f.run(endpoint);
  assert.equal(ref.readModelSourceDocument(bytes).document.buffers[0].uri,undefined);
  assert.equal(p.sha(bytes),r.packedHash);
  const request={path:file,packedHash:r.packedHash};
  const first=await f.run('model/adopt',request);
  assert.equal(first.changed.length,1);assert.deepEqual((await f.run('model/adopt',request)).changed,[]);
  const imported={name:'来自素材库.glb',base64:bytes.toString('base64')};
  const copied=await f.run('model/import',imported);
  assert.ok(copied.checkpoint.id);assert.equal(copied.changed.length,1);
  assert.equal((await f.run('model/import',imported)).changed.length,0);
  assert.equal((await model.prepare(f.id,copied.path)).meta.packedHash,r.packedHash);
  const repeated=await f.run('model/adopt',{path:copied.path,packedHash:r.packedHash});
  assert.equal(repeated.path,copied.path);
  assert.deepEqual(repeated.changed,[]);
  for(const problem of [{name:'../bad.glb'},{name:'test.txt'},{base64:'invalid'},{base64:points.toString('base64')}]) {
    await assert.rejects(f.run('model/import',{...imported,...problem}),p.AppError);
  }
  const appearance={color:'#cf5634',scale:1,yaw:0,pitch:0,exposure:1,wireframe:false,grid:true,spin:false};
  await f.run('model/version',{...request,appearance});
  assert.equal((await f.run('model/prepare',{path:file})).versions.length,1);
  f.put('src/assets/scene/data.bin',Buffer.alloc(36));
  await assert.rejects(f.run(endpoint),e=>e.status===409);
  assert.equal((await f.run('model/prepare',{path:file})).versions.length,0);
  for (const uri of ['https://invalid.invalid/data.bin','../../outside.bin','other.ts']) {
    source.buffers[0].uri=uri;f.put(file,source);
    await assert.rejects(model.prepare(f.id,file),p.AppError);
  }
});
