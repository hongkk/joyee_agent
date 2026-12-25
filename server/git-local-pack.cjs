'use strict';
// The import path accepts standalone Git bundle v2 backups produced by this
// studio. It never sends a file name, URL, ref expression or uploaded config
// to a clone, checkout or transport command.
const {isUtf8}=require('node:buffer');
const {inflateSync}=require('node:zlib');
const {assert,AppError}=require('./project.cjs');
const {validBranch,withValidationRepo}=require('./git-local-repo.cjs');
const {relative,UPLOAD_LIMIT}=require('./workfiles-io.cjs');

const MiB=1024*1024;
const maxBundle=128*MiB, maxHistory=256*MiB, maxObjects=32768;
const bad='Git 备份格式无效或内容不完整，请重新导出。';
const limit='历史包最多 128 MiB、64 个分支、1024 次提交和 256 MiB 的历史对象。';
const unsupported='只支持本机导出的完整 Git v2 历史包，必须包含 HEAD 和本机分支。';

function header(bytes){
  assert(Buffer.isBuffer(bytes)&&bytes.length>0,bad);
  assert(bytes.length<=maxBundle,limit,413);
  const end=bytes.subarray(0,65536).indexOf('\n\n');
  assert(end>0&&isUtf8(bytes.subarray(0,end)),unsupported,415);
  const lines=bytes.toString('utf8',0,end).split('\n');
  assert(lines.shift()==='# v2 git bundle',unsupported,415);
  assert(lines.length<=65,limit,413);
  const names=new Set(),folders=new Map(),branches=[];
  let head;
  for(const line of lines){
    const m=/^([a-f0-9]{40}) (HEAD|refs\/heads\/(.+))$/.exec(line);
    assert(m,unsupported,415);
    if(m[2]==='HEAD'){
      assert(!head,bad);
      head=m[1];
      continue;
    }
    const name=validBranch(m[3]);
    const key=name.normalize('NFC').toLowerCase();
    assert(!names.has(key)&&!folders.has(key),'Git 分支名称重复或冲突。',409);
    let prefix='';
    for(const part of name.split('/').slice(0,-1)){
      prefix=prefix?prefix+'/'+part:part;
      const pathKey=prefix.normalize('NFC').toLowerCase();
      assert(!names.has(pathKey)&&(!folders.has(pathKey)||folders.get(pathKey)===prefix),
        'Git 分支路径存在冲突。',409);
      folders.set(pathKey,prefix);
    }
    names.add(key);
    branches.push({name,head:m[1]});
  }
  const matches=branches.filter(b=>b.head===head);
  assert(matches.length,unsupported,415);
  const first=matches.find(b=>b.name==='main')||matches[0];
  return {head,branches,defaultBranch:first.name,pack:bytes.subarray(end+2)};
}

// Inspect the declared and reconstructed sizes before Git materializes any
// objects. Delta streams can be small even when the resulting files are large.
function preflight(pack){
  assert(pack.length>32&&pack.subarray(0,4).equals(Buffer.from('PACK'))&&pack.readUInt32BE(4)===2,bad);
  const count=pack.readUInt32BE(8),end=pack.length-20;
  assert(count&&count<=maxObjects,limit,413);
  let cursor=12,expanded=0,encoded=0;
  const byte=()=>{assert(cursor<end,bad);return pack[cursor++]};
  for(let i=0;i<count;i++){
    const start=cursor;
    let code=byte(),size=code&15,scale=16;
    const type=(code>>4)&7;
    assert([1,2,3,6,7].includes(type),'不支持的 Git 对象类型。',415);
    while(code&128){
      code=byte();size+=(code&127)*scale;scale*=128;
      assert(scale<=2**39,bad);
    }
    assert(size<=UPLOAD_LIMIT+65536&&(encoded+=size)<=maxHistory,limit,413);
    if(type===6){
      let offset=(code=byte())&127;
      while(code&128){
        code=byte();offset=(offset+1)*128+(code&127);
        assert(offset<=start,bad);
      }
      assert(offset&&offset<=start-12,bad);
    }else if(type===7)cursor+=20;
    assert(cursor<end,bad);
    let decoded;
    try{
      decoded=inflateSync(pack.subarray(cursor,end),{info:true,maxOutputLength:Math.max(size,1)});
    }catch{throw new AppError(bad)}
    const consumed=decoded.engine.bytesWritten;
    assert(decoded.buffer.length===size&&consumed>0&&cursor+consumed<=end,bad);
    cursor+=consumed;
    if(type===6||type===7){
      let index=0;
      function deltaLength(){
        let next,total=0,multiple=1;
        do{
          assert(index<size&&multiple<=2**28,bad);
          next=decoded.buffer[index++];total+=(next&127)*multiple;multiple*=128;
        }while(next&128);
        return total;
      }
      assert(deltaLength()<=UPLOAD_LIMIT,limit,413);
      size=deltaLength();
    }
    assert(size<=UPLOAD_LIMIT,'历史包中单个文件不能超过 16 MiB。',413);
    expanded+=size;
    assert(expanded<=maxHistory,limit,413);
  }
  assert(cursor===end,bad);
  return {count,expanded};
}

function indexPack(repo,pack){
  try{
    repo.run(['index-pack','--stdin','--strict','--fsck-objects','--threads=1','--max-input-size='+maxBundle],
      {input:pack,message:bad});
  }catch(e){
    if(e instanceof AppError&&e.status===409)throw new AppError(bad);
    throw e;
  }
}
function readObjects(repo,limits){
  const data=repo.run(['cat-file','--batch','--batch-all-objects','--unordered'],{
    maxBuffer:limits.expanded+limits.count*96+256,message:bad,
  }).data;
  let offset=0,total=0;
  const all=new Map();
  while(offset<data.length){
    const eol=data.indexOf(10,offset);
    assert(eol>=offset&&eol-offset<=80,bad);
    const entry=/^([a-f0-9]{40}) (tree|blob|commit) (\d{1,10})$/.exec(data.toString('ascii',offset,eol));
    assert(entry&&!all.has(entry[1]),bad);
    const size=Number(entry[3]);
    assert(size<=UPLOAD_LIMIT,bad);
    const end=eol+1+size;
    assert(end<data.length&&data[end]===10,bad);
    all.set(entry[1],{type:entry[2],bytes:data.subarray(eol+1,end)});
    total+=size;offset=end+1;
  }
  assert(total===limits.expanded&&all.size===limits.count,bad);
  return all;
}

function commitInfo(bytes){
  assert(bytes.length<=1024*1024&&isUtf8(bytes)&&!bytes.includes(0),bad);
  const split=bytes.indexOf('\n\n');
  assert(split>=0,bad);
  const fields=bytes.toString('utf8',0,split).split('\n');
  const tree=/^tree ([a-f0-9]{40})$/.exec(fields[0]);
  const parents=fields.filter(s=>s.startsWith('parent ')).map(s=>s.slice(7));
  assert(tree&&parents.length<=64&&parents.every(id=>/^[a-f0-9]{40}$/.test(id)),bad);
  const stamp=fields.find(line=>line.startsWith('committer '))?.match(/ (\d{1,11}) [+-]\d{4}$/);
  const subject=bytes.toString('utf8',split+2).split('\n',1)[0].replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,160);
  return {tree:tree[1],parents,subject,created:stamp?Number(stamp[1])*1000:undefined};
}

function visit(info,objects,validate,selected){
  let visits=0;
  const seen=new Set(),commits=new Map(),checked=new Set();
  const pending=info.branches.map(b=>b.head);
  const get=(id,type)=>{
    const obj=objects.get(id);
    assert(obj?.type===type,bad);
    seen.add(id);
    return obj.bytes;
  };
  while(pending.length){
    const id=pending.pop();
    if(commits.has(id))continue;
    assert(commits.size<1024,limit,413);
    const detail=commitInfo(get(id,'commit'));
    commits.set(id,detail);pending.push(...detail.parents);
  }
  function children(tree,prefix,level,files){
    assert(level<=48,'备份中的工程目录层级过深。',413);
    const bytes=get(tree,'tree');
    assert(bytes.length>0,bad);
    let pos=0;
    while(pos<bytes.length){
      const space=bytes.indexOf(32,pos),nul=bytes.indexOf(0,pos);
      assert(space>pos&&space-pos<8&&space+1<nul&&nul+21<=bytes.length,bad);
      const mode=bytes.toString('ascii',pos,space);
      assert(mode==='40000'||mode==='100644'||mode==='100755','Git 备份不能包含链接、子模块或特殊对象。',415);
      const name=bytes.subarray(space+1,nul);
      assert(isUtf8(name)&&!name.includes(47),'请使用有效的 UTF-8 工程路径。',415);
      const key=prefix+name.toString('utf8');
      const hash=bytes.toString('hex',nul+1,nul+21);
      pos=nul+21;
      assert(++visits<=400000,'历史中包含过多文件版本，请精简历史包。',413);
      if(mode==='40000'){
        relative(key,'directory');
        children(hash,key+'/',level+1,files);
      }else{
        relative(key,'file');
        assert(!files.has(key),bad);
        assert(files.size<4096,'单次提交最多支持 4096 个文件。',413);
        files.set(key,get(hash,'blob'));
      }
    }
  }
  let entries;
  for(const {tree} of commits.values()){
    if(checked.has(tree))continue;
    checked.add(tree);
    const files=new Map();
    children(tree,'',1,files);
    validate(files);
    if(selected&&commits.get(selected)?.tree===tree)entries=files;
  }
  assert(objects.size===seen.size,'历史包含有未被使用的额外对象。',415);
  const branches=info.branches.map(({name,head})=>{
    const {created,subject}=commits.get(head);
    return {name,head,created,subject};
  });
  return {branches,entries,commits:commits.size};
}

function inspectPack(id,bytes,validate,selected){
  const info=header(bytes);
  const limits=preflight(info.pack);
  return withValidationRepo(id,repo=>{
    indexPack(repo,info.pack);
    const objects=readObjects(repo,limits);
    const visited=visit(info,objects,validate,selected);
    return {...info,...visited};
  });
}
module.exports={maxBundle,indexPack,inspectPack};
