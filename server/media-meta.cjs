'use strict';
// Preserve Cocos sidecars as part of a directory. Renaming a standalone
// metadata file or copying the same UUID to a different path would break
// resource lookups even if all individual bytes were valid.
const {assert}=require('./project.cjs');
const maxBytes=2*1024*1024;
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const object=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
function parse(bytes,label){
  assert(bytes?.length&&bytes.length<=maxBytes,label+' 的 Cocos 元数据不能超过 2 MB',413);
  let data;
  try{data=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''))}catch{}
  assert(object(data)&&typeof data.uuid==='string'&&idPattern.test(data.uuid)&&
    typeof data.importer==='string'&&/^[\w.-]{1,80}$/.test(data.importer)&&
    (data.subMetas===undefined||object(data.subMetas)),label+' 不是受支持的 Cocos Creator 元数据',415);
  const ids=new Set([data.uuid.toLowerCase()]);
  for(const part of Object.values(data.subMetas||{})){
    assert(object(part)&&typeof part.uuid==='string',label+' 缺少子资源 UUID',415);
    const id=part.uuid.toLowerCase(),base=data.uuid.toLowerCase()+'@';
    assert((idPattern.test(id)||id.startsWith(base)&&/^[\w.-]{1,128}$/.test(id.slice(base.length)))&&!ids.has(id),label+' 子资源 UUID 无效或重复',415);
    ids.add(id);
  }
  return {ids,folder:data.importer==='directory'};
}
function inspect(){
  const owners=new Map(),existing=new Map();
  function check(rel,meta){
    for(const uuid of meta.ids){
      const used=owners.get(uuid);
      assert(!used||used===rel,'Cocos UUID 已在 '+used+' 使用，请先检查引用关系',409);
      owners.set(uuid,rel);
    }
  }
  function visit(entry,bytes){
    if(!entry.path.startsWith('assets/')||!entry.name.endsWith('.meta'))return;
    const data=parse(bytes,entry.path);
    existing.set(entry.path,data);check(entry.path,data);
  }
  function validate(plan){
    const names=new Set(plan.map(item=>item.rel));
    for(const item of plan){
      if(item.item.ext!=='meta')continue;
      const rel=item.rel;
      assert(rel.startsWith('assets/')&&rel.endsWith('.meta'),'Cocos 元数据仅可按原名导入 assets 子目录',415);
      const data=item.reuse?existing.get(rel):parse(item.data,rel);
      const source=rel.slice(0,-5);
      assert(data&&(data.folder?plan.some(p=>p.rel.startsWith(source+'/')):names.has(source)&&!source.endsWith('.meta')),
        '缺少与 '+item.item.name+' 配对的文件或目录，请检查目录结构',409);
      check(rel,data);
    }
  }
  return {visit,validate};
}
module.exports={inspect,parse,maxBytes};
