
'use strict';
// A large single-file playable may contain megabytes of encoded assets. Parse
// it in a separate process with a bounded heap. Only our parser runs as Node.
const {fork}=require('node:child_process');
const {AppError}=require('./project.cjs');
if(require.main===module&&process.send){
  process.once('message',async({bytes,name,packaged})=>{
    let out;
    try{
      const nativeAudio=new Map();
      const result=packaged?require('./reference-package.cjs').parsePackage(bytes,name,nativeAudio):require('./reference-html.cjs').parseHtml(bytes,name);
      const report=packaged?result.analysis:result;
      try{
        await require('./replica-analysis.cjs').enrich(report,bytes,packaged?result.bundle:null,nativeAudio);
      }catch(e){
        report.warnings.unshift('纹理批量解析未完成，未采用缺失的资源。'+(e.status?String(e.message).slice(0,160):'请检查资源包和依赖。'));
      }
      out={result};
    }
    catch(e){out={error:e.status?String(e.message).slice(0,500):'无法解析这份 HTML。',status:e.status||422}}
    process.send(out,()=>process.disconnect());
  });
}
function parse(bytes,name,signal,packaged=false){
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    const child=fork(__filename,[],{windowsHide:true,silent:true,serialization:'advanced',
      env:require('./build-env.cjs').buildEnv(),execArgv:['--max-old-space-size=512']});
    child.stdout.resume();child.stderr.resume();
    let settled=false;
    const timer=setTimeout(()=>end(new AppError('HTML 解析超时，请简化文件后重试。',504)),48000);
    const abort=()=>end(new AppError('已取消解析。',499));
    function end(error,data){
      if(settled)return;
      settled=true;
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      if(error){child.kill();reject(error)}else resolve(data);
    }
    signal?.addEventListener('abort',abort,{once:true});
    child.once('error',()=>end(new AppError('未能启动本机 HTML 解析器。',503)));
    child.once('exit',()=>end(new AppError('解析进程已退出，文件可能过于复杂。',422)));
    child.once('message',m=>end(m.error?new AppError(m.error,m.status):null,m.result));
    child.send({bytes,name,packaged},e=>{if(e)end(new AppError('传送 HTML 数据失败。',503))});
  });
}
module.exports={parse};
