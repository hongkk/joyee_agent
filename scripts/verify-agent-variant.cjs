'use strict';
if(!process.argv.includes('--account'))throw Error('本脚本使用 Codex 登录账号额度，请确认后带 --account 运行。');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
(async()=>{
 const api='http://127.0.0.1:'+Number(process.env.TEST_PORT||4527)+'/api/';
 const state=await (await fetch(api+'state')).json();
 assert(path.resolve(state.home).startsWith(path.resolve(__dirname,'../.local')+path.sep),'只允许测试 .local 内副本');
 const name='问答对照 · 另一份果冻工程';
 let p=state.projects.find(p=>p.name===name);
 if(!p) {
   const response=await fetch(api+'projects',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,kind:'jelly',build:false})});
   assert(response.ok,'未能生成测试工程');
   p=(await response.json()).project;
   const file=path.join(p.directory,'assets/scripts/game/JellyBoard.ts');
   assert(path.resolve(file).startsWith(path.resolve(state.home)+path.sep));
   const text=fs.readFileSync(file,'utf8');
   const content=text.replace(/\bGOAL\s*=\s*28,(\s+)TURNS\s*=\s*12;/,'GOAL = 43,$1TURNS = 21;');
   assert.notEqual(content,text,'测试数据未生效');
   fs.writeFileSync(file,content);
 }
 console.log('Verify independent project',p.id);
 execFileSync(process.execPath,[path.join(__dirname,'verify-agent-live.cjs'),'--account'],{env:{...process.env,TEST_PROJECT:p.id,ASK_ONLY:'1',EXPECT_GOAL:'43',EXPECT_TURNS:'21'},stdio:'inherit',windowsHide:true,shell:false});
})().catch(e=>{console.log(e.message);process.exitCode=1});
