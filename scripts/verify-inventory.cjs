'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {sha,root}=require('../server/project.cjs');
// When an original work folder is explicitly supplied, only read static files.
// Do not evaluate any downloaded script, load remote URLs or run old analysis code.
const output=path.join(root,'docs/evidence/reference/inventory.json');
function extract(base){
  const hashes={};
  const read=rel=>{
    const bytes=fs.readFileSync(path.join(base,rel));
    hashes[rel]=sha(bytes);
    return bytes.toString('utf8').replace(/^\uFEFF/,'');
  };
  const ops=JSON.parse(read('web-operations.json'));
  const list=read('web-skills.cjs').split(/\r?\n/).slice(2,18).map((line,i)=>{
    const m=/^\s*\['([a-z\d-]+)',(?:null|'[^']*'),'([0-9a-f]{12})'/.exec(line);
    assert(m,'无法识别技能第 '+(i+3)+' 行');
    return {id:m[1],hash:m[2],line:i+3};
  });
  const formatModule='webjs/873ed46f8496399d.js';
  const formatSource=read(formatModule);
  const pivot=formatSource.indexOf('"DEVKIT_ZIP_PLATFORMS"');
  const start=formatSource.lastIndexOf('oa=new Set([',pivot);
  assert(start>0&&pivot-start<720&&formatSource.slice(start,pivot).includes('"playcanvas"===t?oo[e]:oa.has(e)?"zip":"html"'));
  const devkitZips=JSON.parse(formatSource.slice(start+11,formatSource.indexOf(')',start)));
  assert.equal(devkitZips.length,10);
  const channels=JSON.parse(read('web-facts.json')).channels.map(({id,format})=>({id,frontDefault:format,format:devkitZips.includes(id)?'zip':'html'}));
  for(const n of ['agent-zh.html','agent-public.html','web-analysis.cjs','web-labels.json'])read(n);
  const modules=fs.readdirSync(path.join(base,'webjs')).filter(n=>/^[\da-f]{16}\.js$/.test(n));
  const records=ops.map(({kind,mutatesWorkspace,executionSlot},i)=>{
    assert(/^[a-z.-]+$/.test(kind));return {line:3+i*5,kind,mutatesWorkspace,executionSlot,modules:[]};
  });
  for(const module of modules){
    const source=fs.readFileSync(path.join(base,'webjs',module),'utf8');
    for(const row of records){
      const start=source.indexOf('"'+row.kind+'"');if(start<0)continue;
      hashes['webjs/'+module]??=sha(source);row.modules.push({file:module,offset:start});
    }
  }
  return {version:1,operationSource:'work/web-operations.json',skillsSource:'work/web-skills.cjs',channelsSource:'work/web-facts.json',
    basis:'偏移为 JavaScript 文本从零计的 UTF-16 序号。只列每个脚本第一次出现的操作名。两项标志由旧站静态清单转录。',hashes,
    cocosSource:{file:formatModule,offset:start,module:462396},operations:records,skills:list,channels};
}
const data=process.argv[2]?extract(path.resolve(process.argv[2])):JSON.parse(fs.readFileSync(output));
const current=require('../skills/catalog.json'),delivery=require('../server/delivery-channels.cjs').deliveryChannels;
assert.equal(new Set(data.operations.map(x=>x.kind)).size,41);
assert.equal(new Set(data.skills.map(x=>x.id)).size,16);
assert.equal(new Set(data.channels.map(x=>x.id)).size,14);
for(const skill of data.skills)assert(current.some(r=>skill.id===r.id&&skill.hash===r.referenceHash),skill.id);
for(const channel of data.channels)assert(delivery.some(r=>channel.id===r.id&&channel.format===r.format),channel.id+' '+channel.format);
if(process.argv[2])fs.writeFileSync(output,JSON.stringify(data,null,2)+'\n');
console.log('41 项操作，其中 '+data.operations.filter(op=>op.modules.length).length+' 项找到字面量。16 项技能标识及摘要指纹一致，14 项渠道标识和 Cocos 分支格式一致，通用清单另有 '+data.channels.filter(c=>c.frontDefault!==c.format).length+' 项格式不同。');
