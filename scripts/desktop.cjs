'use strict';
const path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const {root}=require('../server/project.cjs');
async function freePort(){
  const socket=net.createServer();
  return new Promise((resolve,reject)=>{
    socket.on('error',reject);
    socket.listen(0,'127.0.0.1',()=>{const port=socket.address().port;socket.close(()=>resolve(port))});
  });
}
async function run(){
  switch(process.argv[2]){
    case 'backup':{
      const r=require('./workspace-backup.cjs').backup();
      console.log('已完成工作区备份。共 '+r.projects+' 个工程、'+r.jobs+' 项构建、'+r.count+' 个文件。\n'+r.dir);
      console.log('如需检查备份，请双击“从备份打开副本”。');
      break;
    }
    case 'restore':{
      const r=require('./workspace-backup.cjs').restore(process.argv[3]);
      const port=await freePort();
      console.log('已校验 '+r.count+' 个文件。正在打开备份副本，修改仅保存在以下新目录。\n'+r.to);
      const child=spawn(process.execPath,[path.join(root,'server/index.cjs'),'--open'],{
        cwd:root,shell:false,windowsHide:true,stdio:'inherit',
        env:{...process.env,PLAYCRAFT_HOME:r.to,PLAYCRAFT_PORT:String(port)}
      });
      child.on('error',e=>{console.error(e.message);process.exitCode=1});
      child.on('close',code=>{process.exitCode=code??1});
      break;
    }
    case 'stop':{
      const state=await require('../server/instance.cjs').stopWorkspace();
      if(state==='busy')throw Error('仍有任务或写入正在进行，请等任务完成或从网页停止后重试。');
      if(state==='absent')console.log('未发现当前工作区的新版服务。已经关闭的工作台无需再次停止。');
      else if(state==='stopping')console.log('正在关闭当前工作区的本地服务。下次双击“启动工作台”即可继续。');
      else throw Error('当前版本没有响应，请在原启动窗口按 Ctrl+C 关闭。');
      break;
    }
    default:throw Error('无效的操作。');
  }
}
run().catch(e=>{console.error('操作未完成。'+e.message);process.exitCode=1});
