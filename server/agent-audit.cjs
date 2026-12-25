'use strict';
// A successful model turn or build does not establish the validity of a level.
// Validate the saved project independently. Never read a path from free text.
const {assert} = require('./project.cjs');
const labels = {parameters:'参数', level:'关卡'};
function taskKind(turn) {
  const s = String(turn.message || '').trimStart();
  if (s.startsWith('【参数任务】')) return 'parameters';
  if (s.startsWith('【关卡编辑器】')) return 'level';
  return null;
}
function selectedLevel(turn) {
  // Keep the edited selection even if the saved level was removed. The audit
  // reports a missing level instead of silently switching to the first one.
  const input = String(turn.message || '').trimStart();
  const selected = turn.files?.find(row=>row?.path && input.startsWith('【关卡编辑器】请检查并完善 '+row.path+'，'));
  if (!selected) return null;
  const file = selected.path;
  if(file==='assets/scripts/game/JellyBoard.ts')return 'jelly';
  const theme = /^src\/theme\/[^/]+\/levels\/([^/]+)\.json$/.exec(file);
  if(theme)return 'theme:'+theme[1];
  if(/(?:^|\/)(?:level[-.]editor|levelEditor)(?:\.definition)?\.json5?$/.test(file))return 'editor:'+file;
  return null;
}
function auditReport(project, kind, level) {
  assert(Object.hasOwn(labels,kind),'仅支持参数或关卡校验。');
  assert(level==null || (kind==='level'&&typeof level==='string'&&level.length<=300&&
    !/[\\\u0000-\u001f]/.test(level)&&!/(^|\/)\.\.?(\/|$)/.test(level)&&
    /^(?:jelly|theme:[^/]+|editor:[^/].+)$/.test(level)), '关卡标识无效。');
  const {audit} = require('./params-audit.cjs');
  return audit(project,kind,level?{level}:{});
}
function verifyTurn(project, turn) {
  const kind = taskKind(turn);
  if(!kind)return null;
  let result;
  try {
    result = auditReport(project,kind,kind==='level'?selectedLevel(turn):null);
  } catch {
    result={kind, status:'unavailable',summary:'没有取得当前工程的数据，请重新打开编辑器检查。',checks:[],sourceHash:''};
  }
  const expected=turn.afterHash||turn.beforeHash;
  if(expected&&result.sourceHash&&result.sourceHash!==expected) {
    return {kind,status:'unavailable',summary:'工程在回合结束前发生了变化，无法把本次校验归到该版本。',checks:[],sourceHash:''};
  }
  return result;
}
// A minimal valid declaration prevents a model from inventing name/value
// fields for the editor protocol. It is context, never auto-created files.
function levelExample(){
  return {
    'src/level-editor.json':{
      protocolVersion:1,editorId:'game-stage',dataContractVersion:1,
      documents:{stage:{path:'assets/resources/stage.json',schema:'assets/resources/stage.schema.json'}},
      collections:{},selections:{},
      bindings:{goal:{documentId:'stage',segments:[{field:'goal'}]}},
      commands:{setGoal:{operation:'field.set',target:'goal'}},
      view:{id:'main',component:'stack@1',children:[
        {id:'editor',component:'inspector@1',props:{fields:[{binding:'goal',command:'setGoal'}]}}
      ]}
    },
    'assets/resources/stage.json':{goal:12},
    'assets/resources/stage.schema.json':{type:'object',properties:{goal:{type:'integer',minimum:1,maximum:9999}},required:['goal']}
  };
}
module.exports={taskKind,selectedLevel,auditReport,verifyTurn,labels,levelExample};
