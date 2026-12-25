'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const {home,sha,AppError}=require('./project.cjs');

// There is no HTTP shutdown route. OS lifetime of the local guard controls
// ownership. Only the desktop launcher supports one fixed idle-stop message.
function addressFor(folder) {
  const physical=fs.realpathSync.native(folder);
  const win=process.platform==='win32';
  const tag='playcraft-local-'+sha(win?physical.toLowerCase():physical).slice(0,40);
  return win?'\\\\.\\pipe\\'+tag:process.platform==='linux'?'\0'+tag:path.join(os.tmpdir(),tag+'.sock');
}
const message='playcraft:stop-if-idle:v1\n';
function claimWorkspace(folder=home,stopIfIdle) {
  fs.mkdirSync(folder,{recursive:true});
  const address=addressFor(folder);
  const guard=net.createServer(client=>{
    client.on('error',()=>client.destroy());
    if(!stopIfIdle)return client.destroy();
    client.setTimeout(1600,()=>client.destroy());
    let data='';
    client.setEncoding('ascii');
    client.on('data',chunk=>{
      data+=chunk;
      if(!message.startsWith(data))return client.destroy();
      if(data!==message || client.writableEnded)return;
      try{client.end(stopIfIdle()?'stopping':'busy')}catch{client.end('unavailable')}
    });
  });
  return new Promise((resolve,reject)=>{
    guard.once('error',e=>reject(e.code==='EADDRINUSE'?
      new AppError('此工作区已有服务在运行，为保护工程，请返回原窗口或先关闭该服务。',409):e));
    guard.listen({path:address,exclusive:true},()=>{
      guard.unref();
      resolve(()=>new Promise(done=>guard.close(done)));
    });
  });
}
function stopWorkspace(folder=home){
  if(!fs.existsSync(folder))return Promise.resolve('absent');
  const address=addressFor(folder);
  return new Promise((resolve,reject)=>{
    const socket=net.createConnection({path:address},()=>socket.write(message));
    socket.setEncoding('ascii');socket.setTimeout(3600,()=>socket.destroy(new Error('本机服务没有响应。')));
    let reply='';
    socket.on('data',s=>{reply+=s;if(reply.length>24)socket.destroy(new Error('服务返回内容无效。'))});
    socket.on('end',()=>resolve(['busy','stopping'].includes(reply)?reply:'unavailable'));
    socket.on('error',e=>['ENOENT','ECONNREFUSED'].includes(e.code)?resolve('absent'):reject(e));
  });
}
module.exports={claimWorkspace,stopWorkspace};
