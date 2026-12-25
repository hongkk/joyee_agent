'use strict';
// Opt-in integration check, excluded from npm test. Makes one real, read-only
// model request with the signed-in local CLI. No credentials are read here.
const fs=require('node:fs');
const path=require('node:path');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const assert=require('node:assert/strict');
const base=path.resolve(__dirname,'../.local/skills');
fs.mkdirSync(base,{recursive:true});
const home=fs.mkdtempSync(path.join(base,'codex-'));
process.env.PLAYCRAFT_HOME=home;
const {createStudio}=require('../server/index.cjs');
const {snapshot,dirOf,shortId,jsonWrite}=require('../server/project.cjs');
async function run(){
  const app=createStudio({demo:false});
  app.listen(0,'127.0.0.1');
  const evidence={result:'pending'};
  try{
    await once(app,'listening');
    const baseURL='http://127.0.0.1:'+app.address().port;
    const req=async(endpoint,body)=>{
      const response=await fetch(baseURL+'/api/projects'+endpoint,body?{method:'POST',
        headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
      const out=await response.json();
      if(!response.ok)throw Error(out.error);
      return out;
    };
    const {project}=await req('',{name:'本机技能只读验收',kind:'jelly',build:false});
    evidence.projectId=project.id;
    evidence.before=snapshot(dirOf(project.id));
    const call=(route,body)=>req('/'+project.id+'/'+route,body);
    const {tools,settingsHash}=await call('skills/tools');
    const required=['read_skill','inspect_skill'];
    assert.ok(required.every(id=>tools.some(t=>t.id===id)));
    const state=await call('skills/update',{action:'settings',expectedSettingsHash:settingsHash,
      settings:{disabledTools:tools.filter(t=>!required.includes(t.id)).map(t=>t.id),autoRecommend:false}});
    evidence.enabledTools=state.tools.filter(t=>t.enabled).map(t=>t.id);
    assert.deepEqual(evidence.enabledTools.sort(),[...required].sort());
    const skill=state.skills.find(s=>s.id==='playable-multi-language');
    let meta=await call('agent/state');
    const start=Date.now();
    while(meta.cli.checking&&Date.now()-start<45000){await delay(300);meta=await call('agent/state')}
    assert.notEqual(meta.cli.authenticated,false,meta.cli.error||'本机 CLI 尚未登录。');
    evidence.preflight=meta.cli.authenticated===true?'confirmed':'unknown';
    evidence.cliVersion=meta.cli.version;
    console.log('Testing one read-only turn',project.id,meta.cli.version);
    const requestId=shortId();
    const task=await call('agent/turn',{requestId,mode:'read',skills:[{id:skill.id,revision:skill.revision}],
      message:'本次验收只读，不改文件。请实际依次调用 read_skill 和 inspect_skill 两个工具，二者 id 均为 playable-multi-language。根据实际工具结果，用中文简短给出技能版本、德语已覆盖键数与总数、一个德语缺失键。'});
    const latest=db=>db.sessions.find(s=>s.id===task.currentId)?.turns.find(t=>t.requestId===requestId);
    let turn=latest(task);
    const until=Date.now()+300000;
    while(['queued','running'].includes(turn.status)&&Date.now()<until){
      await delay(1000);turn=latest(await call('agent/state'));
    }
    evidence.mode=turn.mode;evidence.model=turn.model;evidence.turnId=turn.id;
    evidence.status=turn.status;evidence.answer=turn.answer;evidence.error=turn.error;
    evidence.realTurns=turn.codexTurnIds?.length;
    evidence.activity=turn.activity.filter(t=>t.type==='tool').map(({tool,status,detail})=>({tool,status,detail}));
    evidence.events=(await call('skills/history')).events;
    evidence.after=snapshot(dirOf(project.id));
    console.log(evidence.status,evidence.model,evidence.activity,evidence.answer||evidence.error);
    assert.equal(turn.status,'completed',turn.error);
    assert.equal(turn.mode,'read');
    assert.ok(evidence.realTurns>0);
    assert.equal(evidence.before,evidence.after);
    assert.equal(turn.changes.length,0);
    for(const id of required)assert.ok(evidence.activity.some(t=>t.tool===id&&t.status==='completed'),id+' 未执行。');
    for(const event of ['prepared','read','inspect'])assert.ok(evidence.events.some(e=>e.id===skill.id&&e.event===event));
    assert.match(turn.answer,/1\.0\.0/);
    assert.match(turn.answer,/2\s*\/\s*6|6.{0,15}2|2.{0,15}6/);
    assert.match(turn.answer,/loading_title|loading_stars|loading_desc|cta_button|title/);
    evidence.result='passed';
  }catch(error){
    evidence.result='failed';evidence.failure=error.message;throw error;
  }finally{
    jsonWrite(path.join(base,'codex-check.json'),evidence);
    app.stop();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1});
