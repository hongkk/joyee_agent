'use strict';
// A skill package is data, never code. Extract text into memory only and keep
// the manifest integrity checks separate from project writes and execution.
const {isUtf8}=require('node:buffer');
const {gunzipSync}=require('node:zlib');
const {unzipSync,zipSync}=require('fflate');
const {assert,AppError,sha}=require('./project.cjs');
const MAX_UPLOAD=1024*1024;
const MAX_TEXT=32*1024;
const MAX_FILES=24;
const MAX_TOTAL=128*1024;
function safeName(name){
  assert(typeof name==='string'&&name.length<=300&&name.trim()===name&&name.isWellFormed()
    &&!/[\\:*?"<>|\x00-\x1f\x7f]/.test(name)
    &&name.split('/').every(p=>p&&p!=='.'&&p!=='..'&&!p.startsWith('.')&&!p.endsWith('.')
      &&!/^(?:aux|prn|nul|con|lpt[0-9]|com[0-9])(?:\.|$)/i.test(p)),
    '技能包包含不支持的文件路径。');
  return name;
}
function textFile(name,bytes) {
  assert(isUtf8(bytes)&&!bytes.includes(0),name+' 必须为 UTF-8 文本。');
  return bytes.toString('utf8');
}
function references(files,content) {
  if(files===undefined)return [];
  assert(Array.isArray(files)&&files.length<=MAX_FILES,'技能的参考文件过多。');
  const used=new Set();
  let total=0;
  const rows=files.map(f=>{
    const name=safeName(f?.path);
    assert(/^(references|docs|examples)\/.+\.(md|txt|json|json5|csv|ya?ml)$/i.test(name),'只支持 references、docs 或 examples 目录中的文本参考文件。');
    const lower=name.toLowerCase();
    assert(!used.has(lower),'参考文件重名 '+name);
    used.add(lower);
    assert(typeof f.content==='string'&&f.content.isWellFormed()&&!f.content.includes('\0'),'参考文件内容无效。');
    total+=Buffer.byteLength(f.content);
    const hash=sha(f.content);
    if(f.sha256!==undefined)assert(hash===f.sha256,'参考文件与声明的哈希值不一致。');
    return {path:name,content:f.content,sha256:hash};
  });
  assert(total+Buffer.byteLength(content)<=MAX_TEXT,'技能正文和文本参考合计不能超过 32 KiB。',413);
  return rows;
}
function tar(buffer,add){
  const raw=gunzipSync(buffer,{maxOutputLength:MAX_TOTAL+128*1024});
  const str=(offset,len)=>raw.subarray(offset,offset+len).toString('utf8').replace(/\0.*$/s,'').trim();
  function oct(offset,len){
    const text=str(offset,len);
    assert(/^[0-7]+$/.test(text),'TAR 文件头格式无效。');
    return parseInt(text,8);
  }
  for(let off=0;off+512<=raw.length;){
    const header=raw.subarray(off,off+512);
    if(header.every(byte=>!byte))break;
    let sum=0;
    for(let i=0;i<header.length;i++)sum+=i>=148&&i<156?32:header[i];
    assert(oct(off+148,8)===sum,'TAR 文件头校验失败。');
    const type=raw[off+156],size=oct(off+124,12),prefix=str(off+345,155);
    const name=(prefix?prefix+'/':'')+str(off,100);
    assert(type===0||type===48||type===53,'TAR 仅支持普通文件与目录。');
    assert(off+512+size<=raw.length,'技能包数据已截断。');
    if(type!==53)add(name,raw.subarray(off+512,off+512+size));
    off+=512+Math.ceil(size/512)*512;
  }
}
function unpack(input){
  assert(input&&typeof input.data==='string'&&/^[a-z0-9+/]+={0,2}$/i.test(input.data),'请输入有效的技能包文件。');
  const bytes=Buffer.from(input.data,'base64');
  assert(bytes.length&&bytes.length<=MAX_UPLOAD,'技能包压缩文件不能超过 1 MiB。',413);
  const files=new Map(),used=new Set();
  let count=0,total=0;
  const register=(name,size)=>{
    name=safeName(name.replace(/^(\.\/)+/,''));
    const lower=name.toLowerCase().normalize('NFC');
    assert(!used.has(lower),'技能包包含重复文件。');
    used.add(lower);
    total+=size;
    assert(++count<=MAX_FILES+2&&size<=MAX_TEXT&&total<=MAX_TOTAL,'技能包文件数量或总大小超过限制。',413);
    return name;
  };
  try{
    if(bytes[0]===31&&bytes[1]===139)tar(bytes,(file,bytes)=>files.set(register(file,bytes.length),bytes));
    else if(bytes[0]===80&&bytes[1]===75){
      const names=new Map();
      const archive=unzipSync(bytes,{filter(entry){
        if(entry.name.endsWith('/'))return false;
        assert(entry.compression===0||entry.compression===8,'技能包压缩格式不受支持。');
        names.set(entry.name,register(entry.name,entry.originalSize));
        return true;
      }});
      for(const [name,data] of Object.entries(archive)){
        assert(names.has(name)&&data.length<=MAX_TEXT,'压缩文件数据无效。');
        files.set(names.get(name),Buffer.from(data));
      }
      assert(names.size===files.size,'技能包存在无法读取的文件。');
    }else throw new AppError('请上传 ZIP、.tar.gz 或 .tgz 技能包。');
  }catch(e){if(e instanceof AppError)throw e;throw new AppError('无法解压技能包，请检查文件是否完整。')}
  const mains=[...files.keys()].filter(n=>/(^|\/)SKILL\.md$/.test(n));
  assert(mains.length===1,'技能包必须包含唯一的 SKILL.md 文件。');
  const prefix=mains[0].slice(0,-8),entries=new Map();
  for(const [name,bytes] of files){
    assert(name.startsWith(prefix),'技能包内所有文件应位于同一个技能目录中。');
    entries.set(name.slice(prefix.length),bytes);
  }
  const content=textFile('SKILL.md',entries.get('SKILL.md'));
  assert(content.trim(),'SKILL.md 不能为空。');
  let manifest={};
  if(entries.has('manifest.json')){
    try{manifest=JSON.parse(textFile('manifest.json',entries.get('manifest.json')))}
    catch{throw new AppError('技能清单 JSON 无效。')}
    assert(manifest&&typeof manifest==='object'&&!Array.isArray(manifest),'技能清单无效。');
    if(manifest.version!==undefined)assert(typeof manifest.version==='string'&&/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(manifest.version),'技能版本请使用 major.minor.patch 格式。');
    if(manifest.skillRef!==undefined)assert(typeof manifest.skillRef==='string'&&/^[a-z0-9][a-z0-9_-]{0,95}\/[a-z0-9][a-z0-9._-]{0,127}$/.test(manifest.skillRef),'技能引用格式应为 namespace/slug。');
    if(manifest.files!==undefined){
      assert(Array.isArray(manifest.files),'清单 files 应为包含 path 和 sha256 的数组。');
      const seen=new Set();
      for(const file of manifest.files){
        const name=safeName(file?.path);
        assert(name!=='manifest.json'&&entries.has(name)&&!seen.has(name),'技能清单包含重复或缺失的文件 '+name);
        seen.add(name);
        assert(file.sha256===sha(entries.get(name)),'文件与清单哈希不一致 '+name);
      }
      assert(seen.size===entries.size-1,'技能包包含未登记的文件。');
    }
  }
  const header=/^\ufeff?---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1]||'';
  const frontName=/^name:[ \t]*(.+)$/m.exec(header)?.[1].trim().replace(/^(['"])(.*)\1$/,'$2');
  const ids=[manifest.skillRef?.split('/')[1],manifest.id,frontName].filter(Boolean);
  assert(!ids.length||new Set(ids).size===1,'技能清单与 SKILL.md 的名称不一致。');
  const id=ids[0]||prefix.split('/').at(-2);
  assert(typeof id==='string'&&id,'请在 SKILL.md 或 manifest.json 提供技能名称。');
  entries.delete('SKILL.md');entries.delete('manifest.json');
  const refs=references([...entries].map(([name,bytes])=>({path:name,content:textFile(name,bytes)})),content);
  return {id,title:manifest.title,description:manifest.description,keywords:manifest.keywords,example:manifest.example,
    dependencies:manifest.dependencies,content,references:refs};
}
function archive(row) {
  const files={'SKILL.md':Buffer.from(row.content)};
  for(const item of references(row.references,row.content))files[item.path]=Buffer.from(item.content);
  const manifest={schemaVersion:1,skillRef:'local/'+row.id,version:row.version||'1.0.0',
    title:row.title,description:row.description,keywords:row.keywords,dependencies:row.dependencies,example:row.example,
    files:Object.entries(files).map(([path,bytes])=>({path,sha256:sha(bytes)}))};
  files['manifest.json']=Buffer.from(JSON.stringify(manifest,null,2)+'\n');
  return Buffer.from(zipSync(files,{level:6}));
}
module.exports={unpack,archive,references};
