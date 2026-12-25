'use strict';
// Lock snapshots live outside the executable project. A file edit alone never
// changes what can be used as a skill. Only an explicit sync updates the lock.
const fs = require('node:fs');
const path = require('node:path');
const {isUtf8} = require('node:buffer');
const {root,home,sha,assert,AppError,jsonWrite,readJSON} = require('./project.cjs');
const io = require('./workfiles-io.cjs');
const bundles = require('./skills-package.cjs');
const source = require('../skills/catalog.json');
const SLUG = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const RESERVED = /^(con|prn|aux|nul|lpt[0-9]|com[0-9])(?:\.|$)|\.$/i;
const DIGEST = /^[a-f0-9]{64}$/;
const MAX_SOURCE = 32 * 1024;
const MAX_SKILLS = 128;
function slug(value) {
  assert(typeof value === 'string' && SLUG.test(value) && !RESERVED.test(value),
    '技能名称仅允许小写字母、数字、._-，长度不超过 128 个字符，且须以字母或数字开头。');
  return value;
}
function limited(value,max,label,required=true) {
  assert(typeof value==='string' && value.isWellFormed() && !/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value),
    label+'格式无效。');
  assert(!required || value.trim(),label+'不能为空。');
  assert(value.length<=max,label+'最多 '+max+' 个字符。',413);
  return value.trim();
}
function strings(v,max=24) {
  const arr=typeof v==='string'?v.split(/[,，\n、]/).map(s=>s.trim()).filter(Boolean):v;
  assert(Array.isArray(arr)&&arr.length<=max,'列表最多允许 '+max+' 项。');
  return [...new Set(arr.map(v=>limited(v,128,'列表项')))];
}
function markdown(content,expectedName) {
  limited(content,MAX_SOURCE,'SKILL.md');
  assert(Buffer.byteLength(content)<=MAX_SOURCE,'SKILL.md 不能超过 32 KiB。',413);
  const text=content.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n');
  const prefix=/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  assert(!/^---[ \t]*\n/.test(text)||prefix,'请用 --- 结束 SKILL.md 的文件头。');
  const meta=Object.create(null);
  if (prefix) {
    for(const line of prefix[1].split('\n')) {
      const m=/^(name|description|title|keywords|dependencies|version):\s*(.*)$/.exec(line);
      if(!m) continue;
      assert(!Object.hasOwn(meta,m[1]),'技能文件头含有重复字段 '+m[1]);
      meta[m[1]]=m[2].trim().replace(/^(['"])(.*)\1$/,'$2');
    }
  }
  const body=text.slice(prefix?.[0].length||0).trim();
  assert(body.length,'SKILL.md 必须包含非空的正文。');
  if(meta.name!==undefined) assert(slug(meta.name)===expectedName,'SKILL.md 中的 name 与技能名称不一致。');
  return {meta,body};
}
const sourcePath=id=>'SKILL/skills/'+slug(id)+'/SKILL.md';
function custom(data) {
  const id=slug(data.id);
  assert(!source.some(s=>s.id===id),'该名称已保留给内置技能。',409);
  const content=data.content;
  const {meta,body}=markdown(content,id);
  const title=limited(data.title||meta.title||id,160,'技能标题');
  const description=limited(data.description||meta.description||body.split('\n')[0].replace(/^#+\s*/,'').slice(0,160)||title,4096,'技能描述');
  const keywords=strings(data.keywords??meta.keywords??'');
  const dependencies=strings(data.dependencies??meta.dependencies??'',8).map(slug);
  const example=limited(data.example||'按 '+title+' 的约定检查当前工程，给出证据与修改建议。',1000,'示例要求');
  const references=bundles.references(data.references,content);
  return {id,title,description,keywords,dependencies,example,content,...(references.length?{references}:{}),
    kind:'custom',version:null,category:'自定义',action:'custom'};
}
function makeEntry(row,enabled=true) {
  const id=slug(row.id), contentHash=sha(row.content);
  const artifactHash=sha(JSON.stringify(row));
  const source=row.kind==='registry'
    ? {kind:'registry',skillRef:'remix/'+id,version:row.version}
    : {kind:'repository',root:row.kind==='custom'?pathPrefix(id):'skills/'+id,skillRef:'local/'+id};
  return {row,enabled,source,artifactHash,contentHash};
}
function pathPrefix(id){return path.posix.dirname(sourcePath(id))}
function builtin(row) {
  assert(row,'请选择可导入的内置技能。');
  const content=fs.readFileSync(path.join(root,'skills',slug(row.id),'SKILL.md'),'utf8');
  markdown(content,row.id);
  return {...row,dependencies:[],content};
}
const builtins=source.map(builtin);
function initial() {
  return {schema:1,settings:{autoRecommend:true,disabledTools:[]},
    entries:builtins.filter(row=>!row.optional).map(row=>makeEntry(row))};
}
function validate(state) {
  assert(state?.schema===1&&Array.isArray(state.entries)&&state.entries.length<=MAX_SKILLS
    &&typeof state.settings?.autoRecommend==='boolean'&&Array.isArray(state.settings.disabledTools),
    '技能配置无效，请从备份恢复。',409);
  const byId=new Map();
  for(const entry of state.entries) {
    const {row,source,contentHash,artifactHash,enabled}=entry;
    const id=slug(row.id);
    assert(!byId.has(id)&&typeof enabled==='boolean'&&Array.isArray(row.dependencies),
      '无效或重复的技能 '+id,409);
    const expected=makeEntry(row,enabled);
    assert(expected.artifactHash===artifactHash&&expected.contentHash===contentHash&&
      JSON.stringify(expected.source)===JSON.stringify(source),'技能锁内容校验失败 '+id,409);
    byId.set(id,entry);
  }
  const visiting=new Set(),done=new Set();
  function visit(id){
    if(done.has(id))return;
    assert(!visiting.has(id),'检测到循环依赖 '+id,409);
    const entry=byId.get(id);
    assert(entry,'缺少技能依赖 '+id,409);
    visiting.add(id);
    for(const dep of entry.row.dependencies) {
      visit(dep);
      assert(!entry.enabled||byId.get(dep).enabled,'技能 '+id+' 依赖 '+dep+'，请先启用依赖或停用使用它的技能。',409);
    }
    visiting.delete(id);done.add(id);
  }
  for(const id of byId.keys())visit(id);
  return byId;
}
function store(project) {
  const id=project.id;
  io.projectRoot(id);
  return io.folder(path.join(io.folder(path.join(home,'skills'),true),id),true);
}
function readStored(project,name,fallback){
  const file=path.join(store(project),name+'.json'), stat=io.stat(file);
  if(!stat)return fallback;
  assert(stat.isFile()&&stat.size<16*1024*1024,'技能配置文件不可读取。',409);
  try{return readJSON(file)}
  catch{throw new AppError('技能配置无法解析，请检查备份。',409)}
}
function writeStored(project,name,value){
  const file=path.join(store(project),name+'.json');
  io.stat(file);
  jsonWrite(file,value);
}
function load(project) {
  let state=readStored(project,'state',null);
  if(!state){state=initial();validate(state);writeStored(project,'state',state)}
  validate(state);
  return state;
}
function revisionOf(e) {
  const info={skillRef:e.source.skillRef,artifactHash:e.artifactHash,contentHash:e.contentHash};
  return e.source.kind==='registry'
    ? {...info,kind:'release',version:e.source.version}
    : {...info,kind:'source',sourceRevision:'src-v1-sha256:'+e.contentHash};
}
// A chat pin must expire if a transitive dependency changes, even when the
// selected markdown itself stays byte-for-byte identical.
function pins(state) {
  const byId=new Map(state.entries.map(e=>[e.row.id,e]));
  const revisions=new Map(),hashes=new Map();
  function revision(id) {
    if(revisions.has(id))return revisions.get(id);
    const entry=byId.get(id),dependencies=entry.row.dependencies.map(revision);
    const dependencyLockHash=sha(JSON.stringify(dependencies));
    hashes.set(id,dependencyLockHash);
    const value=dependencies.length?sha(entry.artifactHash+dependencyLockHash):entry.artifactHash;
    revisions.set(id,value);
    return value;
  }
  for(const id of byId.keys())revision(id);
  return {revisions,hashes};
}
function lockInfo(state) {
  const declaration={schemaVersion:1,entries:state.entries.map(e=>({
    entryKey:e.row.id,source:e.source,enabled:e.enabled,surface:'sandbox-agent'
  }))};
  const declarationHash=sha(JSON.stringify(declaration));
  const {hashes}=pins(state);
  const lock={lockVersion:4,declarationHash,entries:state.entries.map(e=>{
    const dependencies=e.row.dependencies;
    return {entryKey:e.row.id,revision:revisionOf(e),dependencies,
      ...(e.source.kind==='repository'?{sourceTreeHash:e.contentHash}:{}),
      dependencyLockHash:hashes.get(e.row.id)};
  })};
  const lockHash=sha(JSON.stringify(lock));
  const settingsHash=sha(JSON.stringify(state.settings));
  return {declaration,lock,declarationHash,lockHash,settingsHash};
}
function publicRow(entry,lockHash,pin) {
  const {content,references,...row}=entry.row;
  const id=row.id, revision=pin||entry.artifactHash;
  return {...row,name:id,entryKey:id,enabled:entry.enabled,revision,lockHash,
    surface:'sandbox-agent',source:entry.source,lockRevision:revisionOf(entry),
    ...(row.kind==='custom'?{path:sourcePath(id),fileCount:1+(references?.length||0)}:{})};
}
function present(state) {
  const hashes=lockInfo(state);
  const {revisions}=pins(state);
  const skills=state.entries.map(e=>publicRow(e,hashes.lockHash,revisions.get(e.row.id)));
  const available=builtins.filter(row=>!skills.some(s=>s.id===row.id)).map(({content,...s})=>({...s,name:s.id}));
  return {skills,available,settings:state.settings,...hashes};
}
function readEntry(state,ref,enabled=true) {
  const id=slug(typeof ref==='string'?ref:(ref?.id??ref?.entryKey));
  const entry=state.entries.find(e=>e.row.id===id);
  assert(entry,'所选技能暂不可用，请检查 Skills 管理。',404);
  assert(!enabled||entry.enabled,'所选技能未启用，请检查 Skills 管理。',409);
  if(ref?.revision!==undefined) assert(ref.revision===pins(state).revisions.get(id),'技能锁定版本已更新，请重新选择技能。',409);
  if(ref?.lockHash!==undefined) assert(ref.lockHash===lockInfo(state).lockHash,'技能锁定版本已更新，请重新选择技能。',409);
  return entry;
}
function diskSource(project,id) {
  const rel=sourcePath(id);
  const loc=io.location(project.id,rel,{kind:'file'});
  assert(loc.stat,'未找到自定义技能源文件 '+rel,404);
  assert(loc.stat.size<=MAX_SOURCE,'SKILL.md 不能超过 32 KiB。',413);
  const bytes=fs.readFileSync(loc.file);
  assert(isUtf8(bytes),'SKILL.md 必须为 UTF-8 文本。');
  return {content:bytes.toString('utf8'),hash:sha(bytes)};
}
function verify(project,state) {
  const items=state.entries.map(e=>{
    const id=e.row.id;
    try{
      const src=e.row.kind==='custom'?diskSource(project,id).content:builtin(source.find(s=>s.id===id)).content;
      markdown(src,id);
      return {id,changed:sha(src)!==e.contentHash,revision:e.artifactHash,contentHash:sha(src)};
    }catch(error){return {id,error:error instanceof AppError?error.message:'无法读取技能源文件。',
      canRecover:e.row.kind==='custom'&&error instanceof AppError&&error.status===404}}
  });
  return {items,valid:items.every(i=>!i.error&&!i.changed),lockHash:lockInfo(state).lockHash};
}
function previousRevisions(state,id,hash) {
  const current=readEntry(state,id,false);
  assert(current.row.kind==='custom','只能查询自定义技能的历史版本。');
  const rows=(state.history||[]).filter(e=>e.row.id===id&&e.artifactHash!==current.artifactHash);
  if(hash!==undefined){
    const record=rows.find(v=>v.artifactHash===hash);
    assert(record,'本机未保留这个历史版本。',404);
    assert(record.row.kind==='custom'&&sha(JSON.stringify(record.row))===hash,'历史版本校验失败。',409);
    custom(record.row);
    return record;
  }
  return rows.map(({at,row,artifactHash})=>({at,revision:artifactHash,title:row.title,bytes:Buffer.byteLength(row.content),
    fileCount:1+(row.references?.length||0),dependencies:row.dependencies}));
}
function archiveChanges(state,original) {
  let history=state.history||[];
  const active=new Map(state.entries.map(e=>[e.row.id,e.artifactHash]));
  for(const old of original){
    if(old.row.kind!=='custom'||old.artifactHash===active.get(old.row.id))continue;
    const record={at:Date.now(),row:old.row,artifactHash:old.artifactHash};
    history=[record,...history.filter(h=>h.artifactHash!==record.artifactHash)].slice(0,64);
  }
  if(history.length)state.history=history;
}
function expect(hash,provided) {
  assert(typeof provided==='string'&&DIGEST.test(provided),'请先刷新技能配置。',428);
  assert(hash===provided,'技能配置已变化，请刷新后重试。',409);
}
function update(project,body,toolIds=[]) {
  assert(body&&typeof body==='object'&&!Array.isArray(body),'技能修改请求无效。');
  const state=load(project);
  const original=state.entries.slice();
  const {declarationHash,lockHash,settingsHash}=lockInfo(state);
  const action=body.action;
  let file;
  if(action==='settings'){
    expect(settingsHash,body.expectedSettingsHash);
    const next=body.settings;
    assert(next&&typeof next==='object'&&!Array.isArray(next)&&
      Object.keys(next).every(k=>['autoRecommend','disabledTools'].includes(k)),
      '仅允许配置本机已注册的工具与自动推荐。');
    if(next.autoRecommend!==undefined){
      assert(typeof next.autoRecommend==='boolean','自动推荐参数无效。');
      state.settings.autoRecommend=next.autoRecommend;
    }
    if(next.disabledTools!==undefined) {
      assert(Array.isArray(next.disabledTools)&&next.disabledTools.every(id=>toolIds.includes(id)),'仅可配置已注册的本机工具。');
      state.settings.disabledTools=[...new Set(next.disabledTools)].sort();
    }
  }else {
    expect(declarationHash,body.expectedDeclarationHash);
    if(action!=='set-enabled'||body.expectedLockHash!==undefined)expect(lockHash,body.expectedLockHash);
    if(action==='set-enabled') {
      const entry=readEntry(state,body.entryKey,false);
      assert(typeof body.enabled==='boolean','请指定启用状态。');
      entry.enabled=body.enabled;
    }else if(action==='import-builtins') {
      assert(Array.isArray(body.names)&&body.names.length>=1&&body.names.length<=MAX_SKILLS,'请选择要导入的技能。');
      for(const id of body.names){
        assert(!state.entries.some(e=>e.row.id===slug(id)),String(id)+' 与已有技能冲突。',409);
        const row=builtins.find(row=>row.id===id&&row.optional);
        assert(row,'没有此可选技能。',404);
        state.entries.push(makeEntry(row,false));
      }
    }else if(action==='create'||action==='edit') {
      const row=custom(body);
      const current=state.entries.find(e=>e.row.id===row.id);
      if(action==='create') {
        assert(!current,'同名技能已存在。',409);
        state.entries.push(makeEntry(row,false));
      }else {
        assert(current?.row.kind==='custom','请仅编辑自定义技能。',409);
        state.entries[state.entries.indexOf(current)]=makeEntry(row,current.enabled);
      }
      file={path:sourcePath(row.id),bytes:Buffer.from(row.content),expected:current?.contentHash||null};
    }else if(action==='restore'){
      const current=readEntry(state,body.entryKey,false);
      const {row}=previousRevisions(state,current.row.id,body.revision||'');
      state.entries[state.entries.indexOf(current)]=makeEntry(row,current.enabled);
      file={path:sourcePath(row.id),bytes:Buffer.from(row.content),expected:current.contentHash};
    }else if(action==='recover'){
      const current=readEntry(state,body.entryKey,false);
      assert(current.row.kind==='custom','仅支持恢复缺失的自定义源文件。');
      file={path:sourcePath(current.row.id),bytes:Buffer.from(current.row.content),expected:null};
    }else if(action==='sync'){
      state.entries=state.entries.map(entry=>{
        const old=entry.row;
        if(old.kind!=='custom')return makeEntry(builtin(source.find(s=>s.id===old.id)),entry.enabled);
        const src=diskSource(project,old.id);
        if(src.hash===entry.contentHash)return entry;
        const {meta}=markdown(src.content,old.id);
        const row=custom({...old,...meta,content:src.content});
        return makeEntry(row,entry.enabled);
      });
    }else if(action==='remove'){
      const current=readEntry(state,body.entryKey,false);
      assert(current.row.kind==='custom'||current.row.optional,'请停用内置技能，保留其锁定版本。',409);
      assert(!current.enabled,'请先停用该技能。',409);
      state.entries.splice(state.entries.indexOf(current),1);
    }else if(action==='register'){
      const id=slug(body.id);
      assert(!state.entries.some(e=>e.row.id===id),'同名技能已存在。',409);
      const src=diskSource(project,id);
      expect(src.hash,body.expectedSourceHash);
      const last=state.history?.find(h=>h.row.id===id&&h.row.content===src.content&&sha(JSON.stringify(h.row))===h.artifactHash);
      state.entries.push(makeEntry(custom(last?.row||{id,content:src.content}),false));
    }else throw new AppError('不支持的技能操作。');
  }
  validate(state);
  archiveChanges(state,original);
  assert(Buffer.byteLength(JSON.stringify(state,null,2))<15*1024*1024,'项目技能及历史快照超出本机存储上限，请精简自定义技能。',413);
  if(file)io.saveBytes(project.id,file.path,file.bytes,file.expected);
  writeStored(project,'state',state);
  return {...present(state),...(file?{written:file.path}:{})};
}
function appendEvent(project,items) {
  if(!items.length)return;
  const events=readStored(project,'events',[]);
  writeStored(project,'events',[...items.map(e=>({...e,at:Date.now()})),...events].slice(0,200));
}
module.exports={source,builtins,custom,slug,load,present,pins,publicRow,readEntry,lockInfo,update,verify,diskSource,appendEvent,readStored,writeStored,previousRevisions};
