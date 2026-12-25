
import { ACCEPT } from '../reference/data.js';

const CHUNK=8388608, MAX=100000000;
const video=name=>/\.(mp4|webm|mov)$/i.test(name);
export const referenceFile=f=>ACCEPT.split(',').includes(f?.name?.toLowerCase().match(/\.\w+$/)?.[0]);
export function referenceSettings(ref,options){
  if(!ref)return null;
  if(options?.primaryId===ref.id)return options;
  const times=ref.frames.map(f=>f.atMs);
  return {primaryId:ref.id,compare:!!times.length,iterations:times.length?1:0,target:85,times,actions:ref.actions||[],
    ...(ref.kind==='video'?{inferActions:true}:{})};
}
export function compactRefs(items){
  const first=(list,n)=>Array.isArray(list)?list.slice(0,n):[];
  const replica=({clips,modules,...meta})=>({...meta,modules:first(modules,16)});
  return items.map(item=>({...item,sections:first(item.sections,20),assets:first(item.assets,20),
    ...(item.replica?{replica:replica(item.replica)}:{}),
    ...(item.textures?{textures:first(item.textures,12)}:{}),
    summary:typeof item.summary==='string'?item.summary.slice(0,1800):''}));
}
function asBase64(blob,signal){
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    const reader=new FileReader();
    const cancel=()=>reader.abort();
    signal?.addEventListener('abort',cancel,{once:true});
    reader.onloadend=()=>signal?.removeEventListener('abort',cancel);
    reader.onabort=()=>reject(new DOMException('已停止读取','AbortError'));
    reader.onerror=()=>reject(new Error('素材读取失败。请重新选择文件。'));
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(blob);
  });
}
async function post(base,path,body,signal){
  const response=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(body),signal,redirect:'error',credentials:'same-origin'});
  const value=await response.json().catch(()=>null);
  if(!response.ok||!value)throw new Error(value?.error||'本机工作台无法解析这份参考素材。');
  return value;
}
export async function uploadReferences(ctx,items,{signal,onProgress,staticOnly=false}={}){
  const base=ctx.api('references/'),files=Array.from(items);
  const total=files.reduce((n,file)=>n+file.size,0);
  if(files.length>8)throw new Error('一次最多添加 8 个参考素材。');
  for(const file of files){
    if(!(file instanceof File)||!referenceFile(file))throw new Error('请选择图片、HTML、可玩 ZIP 或视频。');
    if(file.size>MAX||!file.size)throw new Error(file.name+' · 素材须在 1 至 100,000,000 字节之间。');
  }
  const results=[];
  let sent=0;
  for(const file of files){
    signal?.throwIfAborted();
    const {name,size}=file;
    const progress=(amount,stage)=>onProgress?.({name,loaded:sent+amount,total,stage});
    progress(0,'读取素材');
    const stage=video(name)?'本机抽取关键帧':/\.(?:html?|zip)$/i.test(name)?
      staticOnly?'静态解析 HTML':'解析 HTML 并隔离试玩':'读取图片与配色';
    let item;
    if(size<=CHUNK){
      const data=await asBase64(file,signal);
      progress(size,stage);
      item=await post(base,video(name)?'video':'upload',{name,size,data,staticOnly},signal);
    }else{
      const {uploadId,chunkSize}=await post(base,'init',{name,size},signal);
      try{
        if(chunkSize!==CHUNK)throw new Error('分片版本已更新，请刷新页面。');
        for(let offset=0;offset<size;offset+=chunkSize){
          const data=await asBase64(file.slice(offset,offset+chunkSize),signal);
          const index=offset/chunkSize;
          const receipt=await post(base,'part',{uploadId,index,data},signal);
          if(receipt.received!==Math.min(offset+chunkSize,size))throw new Error('分片上传不完整。');
          progress(receipt.received,'分片上传 '+(index+1)+' / '+Math.ceil(size/chunkSize));
        }
        progress(size,stage);
        item=await post(base,'complete',{uploadId,staticOnly},signal);
      }catch(e){
        void post(base,'cancel',{uploadId},AbortSignal.timeout(3000)).catch(()=>{});
        throw e;
      }
    }
    sent+=size;results.push(item);
  }
  return results;
}
