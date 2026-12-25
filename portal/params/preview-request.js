const limit=64*1024*1024;
const tooLarge=()=>Error('文件超过 64 MB。');

// Stream both browser File objects and HTTP bodies. Cancel unread chunks on
// abort, including responses with no length header and oversized responses.
async function readBytes(stream,length,signal,progress) {
  if (length>limit) {stream?.cancel().catch(()=>{});throw tooLarge();}
  if (!stream) throw Error('文件为空或响应中没有可读取的模型。');
  const reader=stream.getReader(),pieces=[];
  let size=0;
  const stop=()=>reader.cancel().catch(()=>{});
  signal.addEventListener('abort',stop,{once:true});
  try {
    signal.throwIfAborted();
    while(true) {
      const {done,value}=await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size+=value.byteLength;
      if (size>limit) throw tooLarge();
      pieces.push(value);
      progress?.(size,length);
    }
    if (!size) throw Error('模型文件为空。');
    if (pieces.length===1&&pieces[0].byteLength===pieces[0].buffer.byteLength) return pieces[0].buffer;
    const bytes=new Uint8Array(size);
    let offset=0;
    for(const part of pieces) {bytes.set(part,offset);offset+=part.length;}
    return bytes.buffer;
  } catch(e) {
    stop();throw e;
  } finally {
    signal.removeEventListener('abort',stop);
    reader.releaseLock();
  }
}

export function previewRequest(ctx) {
  const controller=new AbortController(),{signal}=controller;
  const previewId=crypto.randomUUID();
  // Capture the project URL now. In particular, a late destroy after a project
  // switch must never send the cancellation to the newly active project.
  const base=ctx.api('params/model');
  const endpoint=new URL(base,location.origin);
  if(endpoint.origin!==location.origin||!endpoint.pathname.startsWith('/api/')) throw Error('本机预览请求地址无效。');
  let pending=false;
  const jsonPost=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  async function perform(url,option={}) {
    const response=await fetch(url,{...option,signal,redirect:'error',cache:'no-store'});
    if (signal.aborted) {
      response.body?.cancel().catch(()=>{});
      signal.throwIfAborted();
    }
    if (!response.ok) {
      const message=response.headers.get('content-type')?.includes('application/json')?
        await response.json().then(d=>d.error).catch(()=>null):null;
      throw Error(message||'模型读取失败 ('+response.status+')，请重新准备。');
    }
    return response;
  }
  return {
    signal,
    async list() {
      return (await perform(base)).json();
    },
    async prepare(path) {
      pending=true;
      return (await perform(base+'/prepare',jsonPost({path,previewId}))).json();
    },
    async read({file,url,meta},progress) {
      signal.throwIfAborted();
      if(file) return readBytes(file.stream(),file.size,signal,progress);
      if (url) {
        const dest=new URL(url,location.href);
        if(dest.origin!==location.origin || dest.pathname!==ctx.api('works/artifact')) throw Error('只允许打开当前工程中的模型。');
        url=dest.href;
      } else {
        url=base+'/content?'+new URLSearchParams({path:meta.path,packedHash:meta.packedHash,previewId});
      }
      const response=await perform(url);
      const length=response.headers.get('content-encoding')?0:Number(response.headers.get('content-length'))||0;
      return readBytes(response.body,length,signal,progress);
    },
    finish(){pending=false;},
    cancel(){
      if(signal.aborted)return;
      controller.abort();
      if(pending) {
        pending=false;
        // Stopping a view never waits for an acknowledgement. The transport
        // may already be closed, in which case the server's close listener
        // aborts preparation as well.
        fetch(base+'/cancel',{...jsonPost({previewId}),cache:'no-store',redirect:'error',keepalive:true}).catch(()=>{});
      }
    },
  };
}
