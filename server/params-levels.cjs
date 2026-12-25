'use strict';
const { assert, AppError } = require('./project.cjs');
const ref = require('./params-reference.cjs');
const jelly = require('./params-jelly.cjs');
const io = require('./workfiles-io.cjs');
const {readLevelDocument,plainMessage,parseImport}=require('./params-documents.cjs');
const { open,check,save,record,encode,patchDocument } = require('./params-storage.cjs');

const generated='assets/scripts/data/levels.generated.ts';
const nameValid = value => typeof value==='string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) &&
  !['index','palette','level-editor','editor'].includes(value.toLowerCase());
const own = (obj,key) => Object.hasOwn(obj,key);
const scalar = value => value === null || ['number','boolean','string'].includes(typeof value);
const reason = {
  level_editor_grid_dimensions:'棋盘尺寸与数据不符',
  level_editor_grid_out_of_bounds:'格子超出棋盘范围',
  level_editor_grid_value:'画笔类型不在可用值中',
  level_editor_duplicate_cell:'同一操作不可重复涂写格子',
  level_editor_invalid_command_input:'操作内容不符合定义',
  level_editor_unknown_command:'当前关卡未定义此操作',
  level_editor_readonly:'字段为只读',
  level_editor_data_range:'数值超出关卡定义范围',
  level_editor_data_type:'字段类型不匹配',
  level_editor_data_enum:'选项不在允许范围内',
  level_editor_duplicate_item_identity:'对象标识重复',
  level_editor_path_cycle:'此连线会形成闭环',
  level_editor_path_dangling_edge:'存在未连接的边',
  level_editor_batch_budget:'本次操作过多，请分批保存',
};
function explain(code) {return reason[code] ? reason[code]+' ('+code+')' : code;}

function catalog(id) {
  const source=open(id), theme=source.activeTheme(), dir='src/theme/'+theme+'/levels/';
  const choices=[], game=jelly.parse(source.read(jelly.gameFile));
  if (game) choices.push({id:'jelly',name:'果冻消除 · 当前关卡',path:jelly.gameFile,mode:'jelly'});
  const index=source.parse(dir+'index.json',null);
  const order=Array.isArray(index?.levels) ? index.levels.map(String) : [];
  if (order.some(n=>!nameValid(n)) || new Set(order).size!==order.length) {
    source.errors.push({path:dir+'index.json',message:'关卡索引包含非法或重复的名称。'});
  }
  const native=[];
  for (const file of source.files) {
    if (/^(?:src|assets|resources)\/.*(?:\b|\/)(?:level[-.]editor|levelEditor)(?:\.definition)?\.json5?$/.test(file)) {
      choices.push({id:'editor:'+file,name:'关卡编辑器 · '+file,path:file,mode:'editor'});
    } else if (file.startsWith(dir) && file.endsWith('.json') && nameValid(file.slice(dir.length,-5))) {
      native.push(file.slice(dir.length,-5));
    }
  }
  for (const name of new Set([...order.filter(nameValid),...native])) {
    choices.push({id:'theme:'+name,name,path:dir+name+'.json',mode:'theme',included:!index || order.includes(name)});
  }
  return {source,theme,choices,game,dir,index,native};
}

function levelData(game) {
  return {rows:game.side,columns:game.side,cells:game.rows,goal:game.goal,turns:game.turns};
}
function isGrid(x) {
  return Array.isArray(x) && x.length>0 && Array.isArray(x[0]) && x[0].length>0 &&
    x.every(r=>Array.isArray(r) && r.length===x[0].length && r.every(scalar));
}

// Adapt the built-in board and simple Devkit level files to the original
// declarative editor protocol. Real editor definitions bypass this adapter.
function nativeDefinition(data, item, game) {
  const sample=item.mode==='jelly', cells=['cells','grid','tiles','board'].find(k=>isGrid(data[k]));
  const doc=structuredClone(data), colors=game?.colors??[];
  const children=[], props={}, bindings={}, commands={}, fields=[];
  const bind = name => {bindings[name]={documentId:'level',segments:[{field:name}]};return name;};
  const labelMap={goal:'通关目标',turns:'步数上限',rows:'行数',columns:'列数',name:'名称',id:'标识',title:'标题',moves:'移动次数'};
  const labels={zh:labelMap};
  const derived=[];
  if (cells) {
    if (doc.rows===undefined) {doc.rows=doc[cells].length;derived.push('rows');}
    if (doc.columns===undefined) {doc.columns=doc[cells][0].length;derived.push('columns');}
    const isJelly = sample || (game && doc.rows===game.side && doc.columns===game.side && doc[cells].flat().every(v=>Number.isInteger(v)&&v>=0&&v<5));
    const values = isJelly ? colors.map(c=>c.value) : [...new Set(doc[cells].flat())];
    if (values.length===1 && values[0]===0) values.push(1);
    assert(values.length<=256 && doc[cells].length*doc[cells][0].length<=16384, '该棋盘过大，请拆分后再编辑。');
    const brushes=values.map((value,i)=>{
      const titleKey='brush'+i;
      labelMap[titleKey]=(isJelly?colors[i]?.name:null)??String(value);
      return {value,titleKey};
    });
    commands.paint={operation:'grid.paint',target:bind(cells),dimensions:{rows:bind('rows'),columns:bind('columns')},values};
    props[cells]={type:'array',items:{type:'array',items:{enum:values}}};
    children.push({id:'palette',component:'palette@1',props:{brushes}});
    children.push({id:'grid',component:'grid2d@1',props:{brushes,cellSize:44},bind:{cells,rows:'rows',columns:'columns'},actions:{paint:'paint'}});
  }
  for (const [key,v] of Object.entries(doc)) {
    if (key===cells || !scalar(v) || key.length>128 || !key.length) continue;
    const fixed = key==='id' || cells && (key==='rows'||key==='columns');
    const schema={type:v===null?'null':typeof v};
    if (sample && ['goal','turns'].includes(key)) Object.assign(schema,{type:'integer',minimum:1,maximum:key==='goal'?9999:999});
    const field={binding:bind(key),titleKey:key};
    if (fixed) schema.readOnly=true;
    else {
      field.command='set_'+key;
      commands[field.command]={operation:'field.set',target:key};
    }
    fields.push(field);
    props[key]=schema;
  }
  if (fields.length) children.push({id:'inspector',component:'inspector@1',props:{fields}});
  const definition={
    protocolVersion:1,editorId:'local-level',dataContractVersion:1,
    documents:{level:{path:sample?'src/levels/jelly.json':item.path,schema:'src/levels/inline.schema.json'}},
    collections:{},selections:{},bindings,commands,labels,
    view:{id:'editor',component:'stack@1',children},
  };
  return {definition,documents:{level:doc},schemas:{level:{type:'object',properties:props}},derived};
}

function openLevel(id,wanted) {
  const state=catalog(id);
  const {source,choices,game}=state;
  const item=wanted ? choices.find(c=>c.id===wanted) : choices[0];
  assert(!wanted || item,'关卡已变更，请重新打开。',409);
  if (!item) return state;
  state.item=item;
  if (item.mode==='editor') {
    const raw=source.parse(item.path,{});
    const result=ref.validateLevelEditorDefinition(raw);
    if (!result.ok) {
      source.errors.push(...result.diagnostics.map(d=>({...d,message:explain(d.code)+' · '+d.message,path:item.path+' '+(d.path||[]).join('.')})));
      return state;
    }
    state.definition=result.definition;
    const extensions=state.definition.extensions;
    if (extensions?.validators?.length || Object.keys(extensions?.views??{}).length) {
      source.errors.push({path:item.path,message:'本机编辑器不会运行来自工程的自定义验证器或视图模块。请在源码中检查。'});
    }
    state.documents={}; state.schemas={}; state.formats={}; state.adapters=new Map();
    const all=Object.values(state.definition.documents);
    assert(all.length<=64,'单个编辑声明最多绑定 64 个数据文档。',413);
    let inputBytes=0;
    for (const [key,spec] of Object.entries(state.definition.documents)) {
      try {
        assert(/^(?:src|assets\/(?:resources|scripts)|resources)\/.+\.json5?$/.test(spec.schema)&&source.files.has(spec.schema),
          '需要已存在的工程 JSON 或 JSON5 校验规则。');
        assert(spec.path!==item.path && !all.some(d=>d.schema===spec.path||d.provider?.module===spec.path),
          '编辑声明、校验规则、提供器与数据文件必须分开。');
        const keys=Object.values(state.definition.collections).filter(x=>x.documentId===key).map(x=>x.idField);
        const adapter=readLevelDocument(source,spec,keys);
        state.schemas[key]=source.parse(spec.schema,{});
        inputBytes+=Buffer.byteLength(JSON.stringify([adapter.value,state.schemas[key]]));
        assert(inputBytes<=8*1024*1024,'关卡文档与规则合计超过 8 MiB，请拆分后编辑。',413);
        state.adapters.set(key,adapter);
        state.documents[key]=adapter.value;
        state.formats[key]=adapter.meta;
      } catch(error) {
        source.errors.push({path:spec.path,message:plainMessage(error)});
        if (inputBytes>8*1024*1024) break;
      }
    }
  } else {
    const data=item.mode==='jelly'?levelData(game):source.parse(item.path,null);
    if (!data) {
      source.errors.push({path:item.path,message:'找不到关卡，或文件不是 JSON 对象。'});
      return state;
    }
    Object.assign(state,nativeDefinition(data,item,game));
  }
  if (!source.errors.length) {
    const ready=ref.validateLevelEditorDefinition(state.definition,state.schemas);
    const problems=ready.ok ? ref.validateLevelEditorDocuments(state.definition,state.documents,state.schemas) : ready.diagnostics;
    source.errors.push(...problems.map(d=>({...d,path:(d.path||[]).join('.'),message:explain(d.code)+(d.message!==d.code?' · '+d.message:'')})));
  }
  return state;
}
function inspect(state,selection={}) {
  assert(record(selection) && ref.isLevelEditorJson(selection),'无效的选中对象。');
  const {definition,documents,schemas}=state;
  const choices={}, selected={}, bindings={}, components={};
  // Selections may be nested. Resolve independent lists first.
  const todo=Object.entries(definition.selections);
  for (let pass=0;todo.length && pass<32;pass++) {
    let progressed=false;
    for (let i=todo.length-1;i>=0;i--) {
      const [key,{collection}]=todo[i], spec=definition.collections[collection];
      if (spec.segments.some(seg=>seg.item && !own(selected,seg.item.selection))) continue;
      let list;
      try {list=ref.resolveLevelEditorCollection(definition,documents,collection,selected).value;} catch {continue;}
      choices[key]=list;
      if (list.length) selected[key]=list.some(a=>a[spec.idField]===selection[key])?selection[key]:list[0][spec.idField];
      todo.splice(i,1);
      progressed=true;
    }
    if (!progressed) break;
  }
  for (const name of Object.keys(definition.bindings)) {
    try {
      const field=ref.resolveLevelEditorBinding(definition,documents,name,selected);
      const {schema,readOnly}=ref.levelEditorSchemaAtPath(schemas[field.documentId],field.path);
      bindings[name]={...field,schema,readOnly};
    } catch { /* An empty collection has no selected binding. */ }
  }
  function visit(node) {
    const evaluate=cond=>!cond || ref.evaluateLevelEditorCondition(cond,definition,documents,selected);
    components[node.id]={visible:evaluate(node.when),enabled:evaluate(node.enabledWhen)};
    for (const child of node.children??[]) visit(child);
  }
  visit(definition.view);
  return {choices,selection:selected,bindings,components};
}
function snapshot(state,selection) {
  const {source,theme,game,item,choices,definition,documents}=state;
  const info={theme,levels:choices,item,colors:game?.colors??[],hasGame:!!game,live:!!game?.live,
    bridge:source.files.has(generated),sourceFingerprint:source.fingerprint(),diagnostics:source.errors,
    status:source.errors.length?'invalid':item?'ready':'absent'};
  if (info.status!=='ready') return info;
  return {...info,definition,documents,formats:state.formats,...inspect(state,selection)};
}
function apply(state,commands) {
  assert(Array.isArray(commands) && commands.length<=64 && Buffer.byteLength(JSON.stringify(commands))<=ref.LEVEL_EDITOR_TRANSACTION_MAX_BYTES,
    '每次保存限制为 64 个操作和 256 KiB。');
  if (!commands.length) return new Map();
  const assets=new Map();
  function visit(node) {
    if (node.component==='asset-picker@1'&&node.actions?.change) assets.set(node.actions.change,node.props??{});
    for (const child of node.children??[]) visit(child);
  }
  visit(state.definition.view);
  for (const command of commands) {
    const spec=assets.get(command?.commandId);
    if (!spec) continue;
    const file=command.input?.value;
    if (file==='') continue;
    assert(typeof file==='string' && state.source.files.has(file),'请选择已经导入工程的资源。');
    const mime=io.classify(file,Buffer.alloc(0)).mime;
    if (spec.mimeType) {
      assert(spec.mimeType.split(',').some(t=>t.trim()===mime || t.trim().endsWith('/*') && mime.startsWith(t.trim().slice(0,-1))),
        '资源类型不符合字段要求。');
    }
  }
  let batch;
  try {batch=ref.applyLevelEditorCommandBatch(state.definition,state.documents,commands,state.schemas);}
  catch (e) {
    if (e instanceof ref.LevelEditorError) throw new AppError(explain(e.code));
    throw e;
  }
  const changes=new Map();
  for (const result of batch.results) {
    state.documents[result.documentId]=result.data;
    if (state.item.mode==='jelly') {
      changes.set(jelly.gameFile,state.game.write(result.data));
    } else {
      const file=state.definition.documents[result.documentId].path;
      const data=structuredClone(result.data);
      for (const key of state.derived??[]) delete data[key];
      changes.set(file,state.adapters?state.adapters.get(result.documentId).write(data):patchDocument(state.source,file,data));
    }
  }
  return changes;
}
function newLevel(state,body) {
  const {item,source,dir,native,index,documents}=state;
  const name=body.name;
  assert(nameValid(name),'关卡标识可用 1 至 64 位英文字母、数字、下划线或短横线。');
  assert(!native.some(x=>x.toLowerCase()===name.toLowerCase()),'已有同名关卡。',409);
  const data=body.data ?? (item?.mode!=='editor'?documents?.level:null) ?? {
    rows:8,columns:8,cells:Array.from({length:8},()=>Array(8).fill(0)),goal:20,turns:10,
  };
  assert(record(data) && ref.isLevelEditorJson(data),'请导入 JSON 格式的关卡对象。');
  const next={...data,id:name};
  const candidate=nativeDefinition(next,{mode:'theme',path:dir+name+'.json'},state.game);
  const valid=ref.validateLevelEditorDefinition(candidate.definition,candidate.schemas);
  assert(valid.ok && !ref.validateLevelEditorDocuments(candidate.definition,candidate.documents,candidate.schemas).length,
    '待导入的关卡不符合结构要求，请检查棋盘行列与字段。');
  const changes=new Map([[dir+name+'.json',encode(next)]]);
  if (index) {
    assert(Array.isArray(index.levels),'请先修复关卡索引。');
    changes.set(dir+'index.json',encode({...index,levels:[...index.levels,name]}));
  }
  if (body.bridge && !source.files.has(generated)) {
    changes.set(generated,'// Generated from src/theme on build. Do not edit.\nexport const THEME_LEVELS = [] as Record<string, unknown>[];\n');
  }
  return changes;
}

function handle(ctx,body) {
  if (ctx.op==='levels/import') return ctx.json({format:body.format,data:parseImport(body.content,body.format)});
  const requested=body.level || ctx.url.searchParams.get('level');
  const state=openLevel(ctx.project.id,requested);
  const {source,item,game}=state;
  if (ctx.op==='levels') return ctx.json(snapshot(state));
  check(source,body.sourceFingerprint);
  assert(!source.errors.length,'请先修复关卡定义或数据。');
  let changed, nextKey = item?.id;
  if (ctx.op==='levels/create') {
    changed=newLevel(state,body);
    nextKey='theme:'+body.name;
  } else {
    assert(item,'尚未检测到关卡。');
    changed=apply(state,body.commands??[]);
    if (ctx.op==='levels/verify') {
      return ctx.json({...snapshot(state,body.selection),files:[...changed.keys()]});
    }
    if (ctx.op==='levels/activate') {
      const doc=state.documents.level;
      assert(item.mode==='theme' && game && doc?.cells && Number.isSafeInteger(doc.goal) && Number.isSafeInteger(doc.turns),
        '请选择包含 cells、goal 与 turns 的 6×6 果冻关卡。');
      changed.set(jelly.gameFile,game.write(doc));
      nextKey='jelly';
    } else if (ctx.op==='levels/transaction') {
      assert(changed.size,'没有需要保存的关卡更改。');
    } else throw new AppError('未找到关卡操作。',404);
  }
  const result=save(ctx,source,changed,'编辑关卡前','levels');
  return ctx.json({...result,...snapshot(openLevel(ctx.project.id,nextKey),body.selection)});
}
module.exports={openLevel,snapshot,apply,handle};
