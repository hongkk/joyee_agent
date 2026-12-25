'use strict';
// Reproduce an observed plan without touching the original user's project.
// Optional paths refer to a previously saved report inside .local/<test>/.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./qa-playtest-fixture.cjs');
const { project,job,home } = fixture();
const p = require('../server/project.cjs');
const rt = require('../server/playtest.cjs');
const input = process.argv[2];
let original = {
  jobId: job.id,
  channel:'applovin',
  artifactHash: job.artifacts.find(a=>a.id==='applovin').sha256,
  plan: { width:390,height:844, dpr:1, steps: [
    {action:'wait',ms:1500},{action:'snapshot'},
    {action:'tap',x:.428,y:.561,ms:50},{action:'wait',ms:700},
    {action:'assert',event:'onPlaycraftChallengeStart',ms:2000},
    {action:'assert',event:'onPlaycraftChallengeProgress',ms:2000},
    {action:'snapshot'},{action:'tap',x:.284,y:.561,ms:50},{action:'wait',ms:700},
    {action:'tap',x:.716,y:.628,ms:50},{action:'wait',ms:700},{action:'snapshot'},
  ] },
};
if (input) {
  const local = fs.realpathSync(path.join(p.root, '.local'));
  const file = fs.realpathSync(input);
  const origin = path.resolve(file,'../../../..');
  assert.ok(origin.startsWith(local+path.sep) && path.basename(file)==='report.json');
  original = p.readJSON(file);
  assert.ok(/^[a-f0-9]{12}$/.test(original.jobId));
  assert.equal(original.channel,'applovin');
  const build = path.join(origin,'builds',original.jobId);
  const manifest = p.readJSON(path.join(build,'manifest.json'));
  const preview = path.join(p.buildDir(job.id),'preview');
  fs.mkdirSync(preview);
  job.sourceHash=manifest.sourceHash;
  job.previews=[];
  job.artifacts=[];
  for(const name of ['applovin','mintegral']) {
    const meta = manifest.previews.find(a=>a.id===name)||manifest.artifacts.find(a=>a.id===name);
    assert.ok(meta && /^[\w.-]+\.(html|zip)$/.test(meta.filename));
    const bytes = fs.readFileSync(path.join(build,manifest.previews.includes(meta)?'preview':'files',meta.filename));
    assert.equal(p.sha(bytes),meta.sha256);
    if (name==='applovin') assert.equal(p.sha(bytes),original.artifactHash);
    fs.writeFileSync(path.join(preview,meta.filename),bytes,{flag:'wx'});
    job.previews.push(meta);
  }
}

(async()=>{
  console.log('Isolated plan replay:',home);
  const raw = structuredClone(original.plan);
  assert.equal(raw.steps[4].event,'onPlaycraftChallengeStart');
  assert.equal(raw.steps[5].event,'onPlaycraftChallengeProgress');
  const first = await rt.run({project, job, plan:raw, record:true});
  const early = rt.readReport(project.id,first.id);
  console.log('Unchanged plan',first.status,first.error,early.dryRun?.trace?.[4]?.observed);
  assert.equal(first.ok,false);
  assert.equal(first.steps.passed,5);
  assert.equal(early.dryRun.trace[4].observed.name,'CHALLENGE_STARTED');
  assert.match(first.error,/CHALLENGE_PASS_25/);
  assert.ok(!first.url);

  // Preserve the requested callback and all actual interactions; move the
  // progress check from the first click to after the third click.
  const fixed = structuredClone(raw);
  const [check] = fixed.steps.splice(5,1);
  fixed.steps.splice(10,0,check);
  const rerun = await rt.run({project,job,plan:fixed,record:true});
  const report = rt.readReport(project.id,rerun.id);
  console.log('Deferred milestone',rerun.status,rerun.error,report.trace?.[10]?.observed);
  assert.ok(rerun.ok && rerun.url);
  for (const leg of [report.dryRun,report]) {
    assert.equal(leg.steps.passed,12);
    assert.equal(leg.trace[4].observed.name,'CHALLENGE_STARTED');
    assert.equal(leg.trace[10].observed.name,'CHALLENGE_PASS_25');
    assert.equal(leg.trace[10].observed.source,'trackingEvent');
  }
  const mini = await rt.run({project,job,channel:'mintegral',plan:{...raw,steps:raw.steps.slice(0,5)},savePlan:false});
  const mintegral = rt.readReport(project.id,mini.id);
  assert.ok(mini.ok,mini.error);
  assert.equal(mintegral.trace[4].observed.name,'action2');
  const summary={
    sourceRun:original.id, sourceProject:original.projectId, sourceJob:original.jobId, sourceSha256:original.artifactHash,
    unchanged:{...first,trace:early.dryRun.trace,events:early.dryRun.events,plan:early.plan},
    deferred:{...rerun,trace:report.trace,dryRun:report.dryRun,events:report.events,plan:report.plan,video:report.video},
    mintegral:{...mini,trace:mintegral.trace,events:mintegral.events},
  };
  fs.writeFileSync(path.join(home,'aliases.json'),JSON.stringify(summary,null,2));
  console.log('Verified identity of source bytes, raw callbacks, distinct channels and late milestone');
})().catch(e=>{console.error(e);process.exitCode=1;});
