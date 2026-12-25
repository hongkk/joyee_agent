'use strict';
// Optional integration check. Uses a fresh, isolated home and the real compiler.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const trial=path.resolve(__dirname,'../.local/skills');
fs.mkdirSync(trial,{recursive:true});
process.env.PLAYCRAFT_HOME=fs.mkdtempSync(path.join(trial,'playtest-'));
const p=require('../server/project.cjs');
const {jobs,active}=require('../server/jobs.cjs');
const {measure,presets}=require('../server/skills-measure.cjs');
const {getPlan,putPlan}=require('../server/playtest.cjs');
const skills=require('../server/skills.cjs');
async function test() {
  const data=p.initialize(),project=p.makeProject('Skills · 实测画布');
  const queue=jobs(data);
  data.projects.push(project);
  const job=queue.enqueue(project,'preview');
  console.log('Isolated build',job.id,process.env.PLAYCRAFT_HOME);
  while(active(job))await delay(1000);
  assert.equal(job.status,'success',job.error);
  const plan=putPlan(project.id,{width:390,height:844,dpr:1,steps:[{action:'wait',ms:300}]});
  const ctx={project,data,busy:()=>false};
  const reports=[];
  for(const skill of skills.listSkills(project).skills.filter(s=>presets[s.action])){
    for(const [index] of presets[skill.action].entries()){
      const {run,measurements}=await measure(ctx,{id:skill.id,revision:skill.revision,jobId:job.id,index});
      console.log(skill.id,index,run.id,run.viewport,run.error||'');
      assert.ok(run.ok,run.error);
      assert.equal(measurements.length,1);
      assert.equal(run.viewport.dpr,presets[skill.action][index][2]);
      assert.ok(run.viewport.canvasWidth>0&&run.viewport.canvasHeight>0);
      assert.equal(run.viewport.frameWidth,run.viewport.width);
      assert.equal(run.viewport.frameHeight,run.viewport.height);
      assert.equal(run.viewport.canvasRect.width,run.viewport.width);
      assert.equal(run.viewport.canvasRect.height,run.viewport.height);
      reports.push({id:skill.id,index,run,measurements});
    }
    const view=skills.inspectSkill(project,skill.id);
    assert.ok(view.current);
    assert.ok(view.details.measurements.length>=4);
  }
  assert.deepEqual(getPlan(project.id),plan);
  p.jsonWrite(path.join(trial,'measurements.json'),{home:p.home,projectId:project.id,buildId:job.id,reports});
}
test().catch(e=>{console.error(e);process.exitCode=1});
