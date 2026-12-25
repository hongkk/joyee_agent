import {MAX_COUNT,MAX_TOTAL,MAX_UPLOAD,validPath,parents} from './rules.js';

const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let value=i;
  for(let b=0;b<8;b++)value=(value>>>1)^((value&1)?0xedb88320:0);
  return value>>>0;
});
function crc(bytes){
  let value=0xffffffff;
  for(const b of bytes)value=(value>>>8)^crcTable[(value^b)&255];
  return (value^0xffffffff)>>>0;
}
function requireValid(ok,message='ZIP 文件不完整或格式无效，请重新压缩后重试。'){
  if(!ok)throw Error(message);
}
async function unpack(bytes,method,length) {
  if(!method) {
    requireValid(bytes.length===length);
    return bytes;
  }
  let stream;
  try {stream=new DecompressionStream('deflate-raw');}
  catch {throw Error('当前浏览器不支持解压，请先在本机解压后上传文件夹。');}
  const reader=new Blob([bytes]).stream().pipeThrough(stream).getReader(),out=new Uint8Array(length);
  let offset=0;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      requireValid(offset+value.byteLength<=length);
      out.set(value,offset);offset+=value.byteLength;
    }
    requireValid(offset===length);
    return out;
  }finally {await reader.cancel().catch(()=>{});}
}

// Only ordinary, single-volume ZIP entries are accepted. Read and validate the
// full directory before allocating output buffers. Do not write paths to disk.
export async function readArchive(file,report=()=>{}) {
  const limits='压缩包上限 128 MB，单文件 16 MB，解压总量 128 MB，最多 512 项。';
  requireValid(file.size<=MAX_TOTAL,limits);
  const bytes=new Uint8Array(await file.arrayBuffer()), view=new DataView(bytes.buffer);
  const u16=p=>view.getUint16(p,true),u32=p=>view.getUint32(p,true);
  let eocd=-1;
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--){
    if(u32(i)===0x06054b50 && i+22+u16(i+20)===bytes.length){eocd=i;break;}
  }
  requireValid(eocd>=0);
  requireValid(!u16(eocd+4) && !u16(eocd+6) && u16(eocd+8)===u16(eocd+10),'暂不支持分卷压缩包。');
  const count=u16(eocd+10), start=u32(eocd+16);
  requireValid(count>0,'压缩包内没有可导入的文件。');
  requireValid(count<=MAX_COUNT,limits);
  requireValid(start+u32(eocd+12)===eocd,'请选择标准 ZIP 压缩包，暂不支持 ZIP64。');
  const entries=[], seen=new Map(), decoder=new TextDecoder('utf-8',{fatal:true});
  let offset=start,total=0;
  function readName(from,len) {
    try {return decoder.decode(bytes.subarray(from,from+len));}
    catch {throw Error('请使用 UTF-8 文件名重新压缩。');}
  }
  for(let i=0;i<count;i++) {
    requireValid(offset+46<=eocd && u32(offset)===0x02014b50);
    const flags=u16(offset+8),method=u16(offset+10),checksum=u32(offset+16),packed=u32(offset+20),length=u32(offset+24);
    const nameLength=u16(offset+28),attributes=u32(offset+38),loc=u32(offset+42);
    requireValid(!(flags&1),'暂不支持加密压缩包。');
    requireValid(method===0||method===8,'仅支持存储及 Deflate 压缩方式。');
    requireValid((attributes>>>28)!==10,'压缩包包含符号链接，请替换为普通文件。');
    const full=readName(offset+46,nameLength),directory=full.endsWith('/'),name=directory?full.slice(0,-1):full;
    requireValid(validPath(name) && !/["<>|?*]/.test(name),'压缩包内有不支持的路径，请移除后重试。');
    const key=name.toLowerCase();
    requireValid(!seen.has(key),'压缩包包含重复路径，请处理重复项后重新压缩。');
    seen.set(key,directory);
    total+=length;
    requireValid(length<=MAX_UPLOAD && total<=MAX_TOTAL,limits);
    requireValid(length<=Math.max(1024*1024,packed*500),'解压比例超过限制，请先在本机解压。');
    requireValid(loc+30<=start && u32(loc)===0x04034b50 && u16(loc+8)===method && !(u16(loc+6)&1));
    const nameLen=u16(loc+26),position=loc+30+nameLen+u16(loc+28);
    requireValid(position+packed<=start && readName(loc+30,nameLen)===full && (!directory||!length));
    entries.push({name,position,directory,method,packed,length,checksum});
    offset+=46+nameLength+u16(offset+30)+u16(offset+32);
  }
  requireValid(offset===eocd);
  const result=[];
  for (const item of entries) {
    const {name,directory,method,position,packed,length,checksum}=item;
    requireValid(!parents(name).some(p=>seen.get(p.toLowerCase())===false),'文件和目录路径冲突。');
    report(result.length+1,count);
    if(directory){result.push({name,directory,group:true});continue;}
    const data=await unpack(bytes.subarray(position,position+packed),method,length);
    requireValid(crc(data)===checksum,'解压文件完整性校验失败，请重新压缩后重试。');
    result.push({name,blob:new Blob([data]),group:true});
  }
  return result;
}
