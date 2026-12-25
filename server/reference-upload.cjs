
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {cache,home,assert,shortId,sha}=require('./project.cjs');
const {stat,folder}=require('./workfiles-io.cjs');
const {descriptor,checkId,CHUNK}=require('./reference-store.cjs');
const pending=new Map(),TTL=60*60*1000;
function directory(){
  folder(home);folder(cache,true);
  return folder(path.join(cache,'reference-uploads'),true);
}
function removePart(token){
  const file=path.join(directory(),checkId(token)+'.part');
  if(stat(file)?.isFile())fs.unlinkSync(file);
  pending.delete(token);
}
function collect(){
  const dir=directory();
  for(const name of fs.readdirSync(dir)){
    if(!/^[0-9a-f]{12}\.part$/.test(name))continue;
    const id=name.slice(0,12);
    if(pending.get(id)?.running)continue;
    const file=stat(path.join(dir,name));
    if(file&&file.mtimeMs<Date.now()-TTL)removePart(id);
  }
}
function decode(value,max=CHUNK){
  assert(typeof value==='string'&&value.length>0&&value.length<=4*Math.ceil(max/3)&&value.length%4===0,
    '分片大小无效。',413);
  const bytes=Buffer.from(value,'base64');
  assert(bytes.length>0&&bytes.length<=max&&bytes.toString('base64')===value,'分片数据不完整。',400);
  return bytes;
}
function start(project,{name,size}){
  const info=descriptor(name,size);
  collect();
  assert(pending.size<18,'并发上传过多，请稍后重试。',429);
  const token=shortId();
  fs.writeFileSync(path.join(directory(),token+'.part'),Buffer.alloc(0),{flag:'wx'});
  pending.set(token,{project,info,offset:0,hashes:[]});
  return {uploadId:token,chunkSize:CHUNK};
}
function part(project,{uploadId}){
  const row=pending.get(checkId(uploadId));
  assert(row?.project===project,'分片上传不存在或已过期，请重新上传。',404);
  assert(!row.running,'参考素材已提交解析。',409);
  const file=path.join(directory(),uploadId+'.part');
  const s=stat(file);
  assert(s?.isFile()&&s.size===row.offset,'分片文件已发生变化，请重新提交。',409);
  return {file,row};
}
function append(project,body){
  const {file,row}=part(project,body);
  const index=body.index;
  assert(Number.isInteger(index)&&index>=0&&index<=row.hashes.length,'请按顺序上传分片。',409);
  const bytes=decode(body.data);
  const hash=sha(bytes);
  if(index<row.hashes.length)assert(row.hashes[index]===hash,'重复的分片与原内容不同。',409);
  else{
    assert(bytes.length===Math.min(row.info.size-row.offset,CHUNK),'分片长度不符合声明的文件大小。');
    fs.appendFileSync(file,bytes);
    row.hashes.push(hash);row.offset+=bytes.length;
  }
  return {received:row.offset,index};
}
function cancel(project,body){
  part(project,body);
  removePart(body.uploadId);
  return {cancelled:true};
}
async function finish(project,body,work){
  const {file,row}=part(project,body);
  assert(row.offset===row.info.size,'分片尚未全部上传。',409);
  row.running=true;
  try{
    const bytes=fs.readFileSync(file);
    assert(bytes.length===row.offset&&row.hashes.every((hash,i)=>sha(bytes.subarray(i*CHUNK,(i+1)*CHUNK))===hash),
      '分片校验未通过，请重新添加。',409);
    return await work(row.info,bytes);
  }finally{removePart(body.uploadId)}
}
module.exports={decode,start,append,finish,cancel};
