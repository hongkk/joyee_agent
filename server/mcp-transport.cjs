'use strict';
const path=require('node:path');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {AppError,assert}=require('./project.cjs');
const {PROTOCOL}=require('./mcp-sidecar.cjs');
const maxReply=192*1024;
const error=reason=>new AppError(reason||'无法连接配置的 MCP 服务。',502);
function stdio(id,signal){
  assert(['memory','docs'].includes(id),'本机服务名称无效。',400);
  const env=process.platform==='win32'?{SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR}:{};
  const child=spawn(process.execPath,[path.join(__dirname,'mcp-sidecar.cjs'),id],{
    windowsHide:true,shell:false,cwd:__dirname,env,stdio:['pipe','pipe','ignore']});
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity,terminal:false});
  let pending=null;
  function done(e,value){
    if(!pending)return;
    const row=pending;pending=null;
    if(e)row.reject(e);else row.resolve(value);
  }
  const failed=()=>done(error('本机只读工具进程未能完成调用。'));
  const abort=()=>done(error('已取消或等待 MCP 响应超时。'));
  child.on('error',failed);
  child.on('close',failed);
  child.stdin.on('error',failed);
  signal.addEventListener('abort',abort,{once:true});
  lines.on('line',s=>{
    try{
      if(s.length>maxReply)return failed();
      const obj=JSON.parse(s);
      if(obj.id===pending?.id)done(null,obj);
    }catch{failed()}
  });
  return {
    send(obj){
      signal.throwIfAborted();
      if(child.exitCode!=null||!child.stdin.writable)throw error();
      if(obj.id===undefined){child.stdin.write(JSON.stringify(obj)+'\n');return}
      return new Promise((resolve,reject)=>{
        pending={id:obj.id,resolve,reject};
        child.stdin.write(JSON.stringify(obj)+'\n',e=>{if(e)failed()});
      });
    },
    async close(){
      signal.removeEventListener('abort',abort);abort();
      lines.close();child.stdin.end();
      if(child.exitCode===null){
        const timer=setTimeout(()=>{if(child.exitCode===null)child.kill()},350);
        timer.unref();child.once('close',()=>clearTimeout(timer));
      }
    }
  };
}
function decodeJSON(text){
  try{return JSON.parse(text)}catch{throw error('文档服务返回了无效的 JSON。')}
}
async function readResponse(response,id) {
  const format=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
  assert(['text/event-stream','application/json'].includes(format)&&response.body,'文档服务未返回有效的 JSON 或事件流。',502);
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,buf='';
  try{
    while(true){
      const {done,value}=await reader.read();
      if(value)size+=value.byteLength;
      assert(size<=maxReply,'服务响应过长，请缩小搜索范围。',413);
      buf+=decoder.decode(value,{stream:!done});
      if(format==='text/event-stream'){
        buf=buf.replace(/\r\n/g,'\n');
        if(done)buf+='\n\n';
        let boundary;
        while((boundary=buf.indexOf('\n\n'))>=0){
          const block=buf.slice(0,boundary);buf=buf.slice(boundary+2);
          const data=block.split('\n').filter(x=>x.startsWith('data:')).map(x=>x.slice(5).trimStart()).join('\n');
          if(!data)continue;
          const msg=decodeJSON(data);
          if(msg?.id===id&&!msg.method)return msg;
        }
      }else if(done)return decodeJSON(buf);
      if(done)throw error('文档服务没有完成工具请求。');
    }
  }finally{await reader.cancel().catch(()=>{})}
}
// The owner's configured service is the only valid HTTP destination. Values
// coming from a page, a model, a project, or a returned Location never select it.
function endpoint(env=process.env){
  const raw=env.PLAYCRAFT_MCP_URL||'',tools=(env.PLAYCRAFT_MCP_TOOLS||'').split(',').map(x=>x.trim()).filter(Boolean);
  if(!/^http:\/\/127\.0\.0\.1:\d{2,5}\/[a-z0-9_./-]{0,120}$/i.test(raw)||
    !tools.length||tools.length>8||tools.some(x=>!/^[a-z][a-z0-9_-]{0,39}$/i.test(x))||new Set(tools).size!==tools.length)return null;
  let u;
  try{u=new URL(raw)}catch{return null}
  if(u.href!==raw||Number(u.port)<1024||Number(u.port)>65535)return null;
  return {url:u.href,tools};
}
function httpClient(remote,signal){
  let session;
  const headers=()=>({
    accept:'application/json, text/event-stream',
    'content-type':'application/json',
    'mcp-protocol-version':PROTOCOL,
    ...(session?{'mcp-session-id':session}:{})
  });
  return {
    async send(message){
      const res=await fetch(remote.url,{method:'POST',headers:headers(),body:JSON.stringify(message),
        signal,redirect:'error',credentials:'omit',cache:'no-store'});
      if(!res.ok){
        await res.body?.cancel().catch(()=>{});
        throw error('文档服务暂不可用，HTTP '+res.status+'。');
      }
      if(message.method==='initialize'&&res.headers.has('mcp-session-id')){
        const value=res.headers.get('mcp-session-id');
        assert(/^[!-~]{1,180}$/.test(value),'文档服务会话标识无效。',502);
        session=value;
      }
      if(message.id===undefined){
        await res.body?.cancel().catch(()=>{});
        assert(res.status===202,'文档服务未确认初始化通知。',502);
        return;
      }
      return readResponse(res,message.id);
    },
    async close(){
      if(!session)return;
      const res=await fetch(remote.url,{method:'DELETE',headers:headers(),redirect:'error',
        credentials:'omit',signal:AbortSignal.timeout(1200)}).catch(()=>null);
      await res?.body?.cancel().catch(()=>{});
    }
  };
}
async function withService(id,{signal,timeout=8000}={},cb){
  const stop=AbortSignal.timeout(timeout);
  const limit=signal?AbortSignal.any([signal,stop]):stop;
  const remote=id==='remote'?endpoint():null;
  assert(id!=='remote'||remote,'机主尚未配置回环文档地址和允许查询的工具。',503);
  let seq=0,conn;
  async function request(method,params){
    const rid=++seq;
    const answer=await conn.send({jsonrpc:'2.0',id:rid,method,params});
    assert(answer?.jsonrpc==='2.0'&&answer.id===rid&&!answer.method,'MCP 响应与发出的请求不一致。',502);
    assert(!answer.error&&answer.result&&typeof answer.result==='object','MCP 服务未能完成 '+method+'。',502);
    return answer.result;
  }
  try{
    limit.throwIfAborted();
    conn=remote?httpClient(remote,limit):stdio(id,limit);
    const init=await request('initialize',{protocolVersion:PROTOCOL,capabilities:{},
      clientInfo:{name:'playcraft-local-studio',version:require('../package.json').version}});
    assert(init.protocolVersion===PROTOCOL&&typeof init.capabilities?.tools==='object'&&init.capabilities.tools,
      '服务不支持 MCP '+PROTOCOL+' 工具查询。',502);
    await conn.send({jsonrpc:'2.0',method:'notifications/initialized'});
    const {tools}=await request('tools/list',{});
    assert(Array.isArray(tools)&&tools.length<=256,'服务的工具列表无效或过长。',502);
    return await cb({tools,request,remote});
  }catch(e){
    if(limit.aborted)throw new AppError(signal?.aborted?'MCP 调用已停止。':'MCP 服务未及时回应。',signal?.aborted?409:504);
    if(e instanceof AppError)throw e;
    throw error();
  }finally{await conn?.close().catch(()=>{})}
}
module.exports={withService,endpoint};
