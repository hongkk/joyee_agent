'use strict';
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const assert=require('node:assert/strict');

const tmp=path.resolve(__dirname,'../.local/workfiles');
fs.mkdirSync(tmp,{recursive:true});
const fresh=fs.mkdtempSync(path.join(tmp,'test-'));
process.env.PLAYCRAFT_HOME=fresh;
const P=require('../server/project.cjs');
const wf=require('../server/workfiles.cjs');
const io=require('../server/workfiles-io.cjs');
assert.equal(P.home,fresh);
P.initialize();

function fixture() {
  const id=P.shortId(),dir=P.dirOf(id);
  fs.mkdirSync(dir);
  function call(method,op,input,options={}){
    const url=new URL('http://localhost/api/projects/'+id+'/workfiles/'+op);
    const ctx={
      req:{method,headers:options.headers||{}},res:{setHeader(){}},op:op.split('?')[0],
      url,project:{id},dir,busy:()=>!!options.busy,
      json:x=>x,body:async limit=>{assert.ok(Buffer.byteLength(JSON.stringify(input))<=limit);return input},
      send:(mime,bytes,status=200,headers={})=>({mime,bytes,status,headers}),
    };
    return wf.handle(ctx);
  }
  return {id,dir,
    post:(op,input={},options)=>call('POST',op,input,options),
    get:(op,options)=>call('GET',op,null,options),
    write:(path,content,etag=null)=>call('POST','write',{path,content,etag}),
    upload:(path,bytes,etag=null)=>call('POST','upload',{path,base64:Buffer.from(bytes).toString('base64'),etag}),
    read:file=>wf.readProjectFile(id,file).content,
  };
}
const error=status=>e=>e instanceof P.AppError && e.status===status;

test.after(()=>{
  assert.equal(path.dirname(fresh),tmp);
  assert.match(path.basename(fresh),/^test-[A-Za-z0-9_-]{6}$/);
  assert.equal(fs.lstatSync(fresh).isSymbolicLink(),false);
  fs.rmSync(fresh,{recursive:true,maxRetries:3});
});

const {planEdits,applyEdits}=require('../server/agent-actions.cjs');
const {allowedPath}=require('../server/agent-tools.cjs');

test('真实 Jelly 模板连续两轮补丁，检查点差异及恢复与 sourceHash 一致',()=>{
  const {id}=P.makeProject('脚本改动交叉测试','jelly');
  const source=P.dirOf(id),script='assets/scripts/game/JellyBoard.ts';
  const original=P.snapshot(source);
  const plan=planEdits(id,[
    {path:script,before:'GOAL = 28,',after:'GOAL = 35,'},
    {path:script,before:'TURNS = 12;',after:'TURNS = 15;'},
  ],original);
  assert.equal(plan.rows.length,1);
  assert.equal(plan.changes[0].removed,2);
  assert.equal(plan.changes[0].added,2);
  assert.equal(P.snapshot(source),original);
  const first=applyEdits(id,plan,'session',{id:'turn-1',message:'目标 35 颗，步数 15'});
  assert.equal(P.snapshot(source),first.afterHash);
  assert.equal(first.changes.length,1);
  const step=planEdits(id,[
    {path:script,before:'TURNS = 15;',after:'TURNS = 18;'},
  ],first.afterHash);
  const next=applyEdits(id,step,'session',{id:'turn-2',message:'只改 18 步'});
  const changed=wf.readProjectFile(id,script);
  assert.equal(changed.etag,step.rows[0].afterHash);
  assert.match(changed.content,/GOAL = 35,/);
  assert.match(changed.content,/TURNS = 18;/);
  assert.equal(next.changes[0].removed,1);
  assert.equal(wf.diff(id,first.checkpointId).changes[0].removed,2);
  const intermediate=wf.restore(id,next.checkpointId,{expectedHash:next.afterHash});
  assert.equal(intermediate.sourceHash,first.afterHash);
  const restored=wf.restore(id,first.checkpointId,{expectedHash:first.afterHash});
  assert.equal(restored.sourceHash,original);
  assert.equal(P.snapshot(source),original);
});

test('补丁规划约束文字、路径、引用及语法，保留 CRLF，核准前后复核工程版本',async()=>{
  const {id,dir,write,read}=fixture();
  const script='assets/scripts/game/Test.ts';
  const content="import { Node } from 'cc';\r\nconst result=4;\r\n";
  const old=await write(script,content);
  const sha=P.snapshot(dir);
  function plan(path,before,after,hash=sha){
    return planEdits(id,[{path,before,after}],hash);
  }
  for(const name of ['package.json','tools/verify.js','scripts/dev-preview.js','assets/scripts/.env',
    'assets/scripts/private/data.json','src/theme/credentials.json','assets/resources/source.js']){
    assert.equal(allowedPath(name)&&wf.canWriteProjectPath(name),false,name);
    assert.throws(()=>plan(name,'','{}'),error(403));
  }
  assert.throws(()=>plan(script,'result=2','result=3'),error(409));
  assert.throws(()=>plan(script,';',';;'),error(409));
  assert.throws(()=>plan(script,'result=4','='),error(409));
  assert.throws(()=>plan(script,"from 'cc'","from 'unavailable-module'"),error(403));
  assert.throws(()=>plan('src/theme/config.json','','{'),error(409));
  assert.throws(()=>plan(script,'','replace'),error(409));
  const edits=plan(script,'result=4','result=5');
  assert.equal(edits.rows[0].content,content.replace('result=4','result=5'));
  await write(script,content.replace('result=4','result=6'),old.etag);
  assert.throws(()=>applyEdits(id,edits,'s',{id:'t',message:'old'}),error(409));
  assert.throws(()=>plan(script,'result=6','result=7'),error(409));
  assert.equal(read(script),content.replace('result=4','result=6'));
  assert.equal(wf.listCheckpoints(id).filter(c=>c.kind==='agent').length,0);
});

test('同批后续文件被占用时撤回本轮更改，保留并发写入的用户内容',async t=>{
  for(const concurrent of [false,true]){
    const {id,dir,write,read}=fixture();
    const a='assets/scripts/game/first.ts',b='assets/scripts/game/last.ts';
    const source='export const COUNT=1;\n',edited='export const COUNT=2;\n',external='export const COUNT=3;\n';
    await write(a,source);await write(b,source);
    const hash=P.snapshot(dir);
    const draft=planEdits(id,[a,b].map(path=>({path,before:source,after:edited})),hash);
    const rename=fs.renameSync;
    const mock=t.mock.method(fs,'renameSync',(from,to)=>{
      if(to===path.join(dir,b)){
        if(concurrent)fs.writeFileSync(path.join(dir,a),external);
        throw Object.assign(new Error('occupied test file'),{code:'EPERM'});
      }
      return rename(from,to);
    });
    try{
      assert.throws(()=>applyEdits(id,draft,'s',{id:'t',message:'two writes'}));
    }finally{mock.mock.restore()}
    assert.equal(read(b),source);
    assert.equal(read(a),concurrent?external:source);
    if(!concurrent)assert.equal(P.snapshot(dir),hash);
    assert.equal(wf.listCheckpoints(id).filter(c=>c.kind==='agent').length,1);
    assert.ok(!P.walk(dir).some(name=>name.includes('.pc-temp-')));
  }
});
