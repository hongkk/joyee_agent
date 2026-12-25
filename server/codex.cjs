'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { spawn, execFile, execFileSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { EventEmitter } = require('node:events');
const { home, AppError, assert, shortId } = require('./project.cjs');
const version = require('../package.json').version;
const win = process.platform==='win32';
const silent = {windowsHide:true, shell:false};
const cleanError = value => String(value?.message || value || '连接服务中断')
  .replace(/(?:Bearer\s+|sk-|access_token[=:]|api_key[=:])\S+/ig, '[已隐藏]')
  .replace(/https?:\/\/\S+/ig, '[服务地址]').replace(/[\x00-\x08\x0B-\x1F]/g, ' ').slice(0,420);
const command = args => execFileSync(...args, { ...silent, encoding:'utf8', timeout:5500, stdio:['ignore','pipe','ignore'] }).trim();
function detectCli() {
  const custom=process.env.PLAYCRAFT_CODEX_PATH;
  const candidates=[];
  if(custom) {
    if(path.isAbsolute(custom))candidates.push(custom);
  } else {
    const dirList=(process.env.PATH || '').split(path.delimiter).filter(Boolean);
    for (const dir of dirList) if(path.isAbsolute(dir))candidates.push(path.join(dir, win?'codex.exe':'codex'));
    // Windows desktop is an app package. Query its install location only, never account files.
    if(win && !candidates.some(file=>fs.existsSync(file))) {
      try {
        const ps=path.resolve(process.env.SystemRoot || 'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
        const folder=command([ps,['-NoProfile','-NonInteractive','-Command',
          '(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation']]);
        if(folder && path.isAbsolute(folder))candidates.push(path.join(folder,'app/resources/codex.exe'));
      } catch {}
      const triple=(process.arch==='arm64'?'aarch64':'x86_64')+'-pc-windows-msvc';
      for(const dir of dirList.filter(d=>path.isAbsolute(d))){
        candidates.push(path.join(dir,'node_modules/@openai/codex/node_modules/@openai/codex-win32-'+process.arch,'vendor',triple,'codex/codex.exe'));
      }
    }
  }
  for(const file of candidates)try{
    if((!win || /\.exe$/i.test(file)) && fs.statSync(file).isFile())return file;
  }catch{}
  return '';
}
function cliEnv() {
  // Never pass the parent conversation, plugins, API key variables or shell startup hooks.
  return Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    /^(USERPROFILE|HOME|APPDATA|LOCALAPPDATA|PATH|SYSTEMROOT|WINDIR|PROGRAMFILES|PROGRAMDATA|COMSPEC|TEMP|TMP|HOMEPATH|HOMEDRIVE|PATHEXT|LANG|LC_ALL|USERNAME|CODEX_HOME|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|SSL_CERT_FILE|SSL_CERT_DIR)$/i.test(k)));
}
// A short, read-only fallback if account/read could not reach its service.
// Ignore everything other than the public login state indicator.
function loginStatus(file) {
  if(!file)return Promise.resolve(null);
  return new Promise(resolve=>{
    execFile(file,['login','status'],{...silent,env:cliEnv(),cwd:homeDir(),timeout:8500,maxBuffer:65536},(error,out,err)=>{
      const message=String(out)+'\n'+String(err);
      if(!error&&/^\s*Logged in using ChatGPT\s*$/mi.test(message))return resolve(true);
      if(/^\s*(?:Not logged in|Logged in using an API key\b.*)\s*$/mi.test(message))return resolve(false);
      resolve(null);
    });
  });
}
const textInput = text => ({type:'text', text, text_elements:[]});
const toolResult = (text,success=true) => ({success,contentItems:[{type:'inputText',text}]});
const offline = '找不到本机 Codex CLI。请安装或更新 Codex，或在启动环境中设置 PLAYCRAFT_CODEX_PATH 指向 codex.exe。';
const notLogged = '本机 Codex 还没有登录。请在 Codex 应用中完成登录，然后在此重试。';
const aborted = () => new AppError('任务已停止',409);

class Rpc extends EventEmitter {
  constructor(file, cwd) {
    super();
    this.cwd=cwd; this.pending=new Map(); this.index=0;
    const child=this.child=spawn(file,['app-server','--listen','stdio://','-c','sandbox_mode="read-only"',
      '-c','approval_policy="never"','-c','web_search="disabled"'],{...silent,cwd,env:cliEnv(),stdio:['pipe','pipe','pipe']});
    // stderr can contain account details. No forwarding, persistence or rendering.
    child.stderr.resume();
    child.stdin.on('error',()=>this.end('本机 Codex 输入管道已关闭'));
    child.once('error',e=>this.end('无法启动本机 Codex · '+cleanError(e)));
    child.once('close',code=>this.end('本机 Codex 已退出 ('+code+')'));
    const messages=createInterface({input:child.stdout,crlfDelay:Infinity});
    messages.on('line',line=>{
      let msg;
      try {msg=JSON.parse(line)} catch {return}
      if(!msg || this.closed)return;
      if(msg.method && msg.id!=null){
        Promise.resolve().then(()=>this.handleRequest(msg)).then(result=>this.send({id:msg.id,result}))
          .catch(()=>{if(!this.closed)try{this.send({id:msg.id,error:{code:-32601,message:'Unsupported request'}})}catch{}});
      } else if(msg.method) {
        this.emit('event',msg.method,msg.params||{});
      } else {
        const request=this.pending.get(msg.id);
        if(!request)return;
        this.pending.delete(msg.id); clearTimeout(request.timer);
        if(msg.error)request.reject(new AppError(cleanError(msg.error),502));else request.resolve(msg.result);
      }
    });
  }
  async handleRequest({method,params={}}) {
    if(method==='item/tool/call') {
      if(this.onTool)return this.onTool(params);
      return toolResult('工具不可用',false);
    }
    // A project cannot consent to shell execution, extra directory access or remote login.
    if(method==='item/commandExecution/requestApproval'||method==='item/fileChange/requestApproval')return {decision:'decline'};
    if(method==='item/permissions/requestApproval')return {permissions:{},scope:'turn'};
    if(method==='item/tool/requestUserInput')return {answers:{}};
    throw new Error('unknown method');
  }
  send(m) {
    if(this.closed||!this.child.stdin.writable)throw new AppError('Codex 连接已关闭',503);
    this.child.stdin.write(JSON.stringify(m)+'\n');
  }
  request(method,params,timeout=65000) {
    return new Promise((resolve,reject)=>{
      const id=++this.index;
      const timer=setTimeout(()=>{
        this.pending.delete(id);reject(new AppError('Codex 等待超时 · '+method,504));
      },timeout);
      this.pending.set(id,{resolve,reject,timer});
      try {this.send({method,id,params})} catch(e){clearTimeout(timer);this.pending.delete(id);reject(e)}
    });
  }
  async init() {
    const r=await this.request('initialize',{clientInfo:{name:'playcraft_local',title:'PlayCraft Local',version},
      capabilities:{experimentalApi:true}},20000);
    this.send({method:'initialized'});
    return String(r.userAgent || '').split(' ')[0].split('/')[1] || '';
  }
  end(reason) {
    if(this.closed)return;
    this.closed=true;
    const err=new AppError(reason||'Codex 会话已关闭',503);
    for(const {timer,reject} of this.pending.values()){clearTimeout(timer);reject(err)}
    this.pending.clear();
    this.emit('close',err);
    this.child.stdin.end();
    const proc=this.child;
    if(proc.exitCode==null && proc.signalCode==null){
      const stop=setTimeout(()=>{if(proc.exitCode==null && !proc.killed)proc.kill()},2600);
      stop.unref();proc.once('exit',()=>clearTimeout(stop));
    }
  }
}

function modelList(rows) {
  return rows.filter(m=>m&&!m.hidden&&m.model).map(m=>({
    id:m.model, name:m.displayName||m.model,
    default:!!m.isDefault, defaultEffort:m.defaultReasoningEffort||'',
    efforts:(m.supportedReasoningEfforts||[]).map(e=>e.reasoningEffort||e.effort).filter(Boolean),
    image:(m.inputModalities||[]).includes('image')
  }));
}
function homeDir() {
  const dir=path.join(home,'.agent','runtime');
  fs.mkdirSync(dir,{recursive:true});
  assert(!fs.lstatSync(dir).isSymbolicLink(),'Codex 运行目录无效',409);
  return dir;
}
function metadata(file) {
  const info={installed:!!file,authenticated:null,version:'',models:[],defaultModel:'',error:'',transport:'app-server',checking:!!file};
  if(!file)Object.assign(info,{authenticated:false,error:offline});
  return info;
}
module.exports={detectCli,cliEnv,Rpc,toolResult,textInput,modelList,metadata,homeDir,cleanError,offline,notLogged,aborted,loginStatus};
