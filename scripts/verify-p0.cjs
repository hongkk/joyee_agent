'use strict';
// Re-check the shipped measurements offline. No credentials or working copy,
// no Codex call and no connection to the original site are needed here.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {unzipSync}=require('fflate');
const {sha,root}=require('../server/project.cjs');
const bytes=name=>fs.readFileSync(path.join(root,name));
const unit=name=>bytes('docs/evidence/p0/'+name);
const load=name=>JSON.parse(unit(name+'.json'));
const checkPNG=buf=>assert.equal(Buffer.from(buf).toString('hex',0,8),'89504e470d0a1a0a');
function coverage(){
  const tap=unit('tests.tap').toString();
  const tests=Number(tap.match(/^# tests (\d+)/m)?.[1]);
  assert(tests>=267);
  assert.equal(Number(tap.match(/^# pass (\d+)/m)?.[1]),tests);
  for(const field of ['fail','cancelled','skipped','todo'])assert.match(tap,new RegExp('^# '+field+' 0\\s*$','m'));
  const original=JSON.parse(bytes('docs/evidence/reference-flow/anchors.json'));
  const inventory=JSON.parse(bytes('docs/evidence/reference-flow/inventory.json'));
  assert.equal(inventory.snapshotHash,original.snapshotHash);
  assert.equal(original.anchors.length,90);
  assert.equal(inventory.files.length,50);
  const qa=load('git-qa/result');
  for(const run of [qa,load('git-repeat/result')]){
    assert(run.passed);
    assert.equal(run.checks.length,15);
    assert.equal(run.history.length,8);
    assert.equal(run.previews.length,6);
    assert.equal(run.jobs.filter(j=>j.status==='success').length,3);
    assert.equal(run.jobs.filter(j=>j.status==='failed').length,2);
  }
  for(const [name,key,n] of [
    ['git-ui/report','checks',15],['reference-ui-final/results','checks',15],['reference-repeat/results','checks',15],
    ['git-repeat/report','checks',15],['chat/ui-report','results',60],['chat/service-report','results',25],
    ['package-ui/result','checks',6],['pages/result','checks',33],['pages/touch','checks',6],
    ['pages/video','cases',8],['pages/inspiration','checks',11],['shell/results','checks',18],
    ['works/browser-report','checks',11],['works/artifacts-report','checks',11],['works/versions-report','checks',7],
    ['upgrade/summary','checks',7],['live/summary','checks',6]
  ]){
    const r=load(name);
    assert.equal(r[key].length,n,name);
    assert.deepEqual(r.errors||[],[]);assert.deepEqual(r.blocked||[],[]);
    if(name.startsWith('reference'))assert(r.realRecording);
  }
  assert.deepEqual(load('package-ui/result').requests.slice(0,4),['init','part','part','complete']);
  for(const name of ['adikteev','google']){
    const sample=load('capture-packages/'+name);
    assert.equal(sample.frames.length,12);assert.equal(sample.actions.length,12);
  }
  return tests;
}
function sourceHash(archive){
  const files=unzipSync(archive),hash=createHash('sha256');
  assert(files['package.json']&&files['assets/scripts/game/GameRoot.ts']);
  // The archive preserves the same depth-first order as project.snapshot.
  for(const [name,data] of Object.entries(files)){
    assert(!/(?:^|\/)(?:\.git|\.env|\.agent|\.ssh|node_modules|auth\.json|credentials\.json|\.\.)(?:\/|$)/i.test(name));
    hash.update(name+'\0'+data.length+'\0').update(data);
  }
  return hash.digest('hex');
}
function verify(){
  const tests=coverage();
  const kit=bytes('release/Lantern-reference-kit.zip');
  const guide=load('guide/result');
  assert.deepEqual(guide.sizes.map(s=>[s.width,s.sets]),[[1440,38],[390,38],[320,38]]);
  assert.equal(guide.kitHash,sha(kit));
  assert.deepEqual(guide.errors,[]);assert.deepEqual(guide.external,[]);
  const files=unzipSync(kit);
  assert.equal(Object.keys(files).length,29);
  const cases=load('cases');
  const display=JSON.parse(unit('examples.js').toString().replace(/^globalThis\.playcraftExamples = /,'').replace(/;\s*$/,''));
  const standalone=load('standalone/result');
  assert.equal(standalone.sha256,cases[0].versions[1].previewHash);
  assert.equal(sha(bytes('release/Lantern-playable.html')),standalone.sha256);
  assert.deepEqual(standalone.checks.map(c=>c.mode),['mouse','touch']);
  for(const c of standalone.checks){
    assert.equal(c.files.length,7);
    assert(c.files.every(f=>f.meanPixelDifference<3));
    assert(c.events.includes('open'));
  }
  assert.deepEqual(standalone.errors,[]);
  assert.deepEqual(standalone.blocked,[]);
  assert.deepEqual(JSON.parse(Buffer.from(files['fixtures.json'])),cases);
  assert.deepEqual(cases.map(c=>c.kind),['html','image','video','inferred']);
  assert.deepEqual(Buffer.from(files['inputs/lantern.html']),bytes('test/fixtures/lantern-playable.html'));
  assert.deepEqual(Buffer.from(files['inputs/lantern.mp4']),unit('video/lantern.mp4'));
  assert.deepEqual(Buffer.from(files['inputs/lantern.png']),unit('image/lantern.png'));
  let versions=0;
  for(const row of cases){
    const r=load(row.kind+'/result');
    assert.equal(r.source,'account');assert.equal(r.origin,'starter');assert.equal(r.cliTurns,2);
    assert.equal(r.status,'completed');assert(!r.failure);assert.equal(r.errors.length,0);
    assert.equal(r.git.status,'committed');assert.equal(r.git.id,row.commit);assert.equal(r.turnId,row.turn);
    assert.equal(r.references.length,1);assert.equal(r.references[0].name,row.input);
    assert.equal(sha(files['inputs/'+row.input]),row.inputHash);
    assert.equal(row.versions.length,2);assert.equal(r.jobs.length,2);assert.equal(r.comparisons.length,2);
    for(const action of ['CHALLENGE_STARTED','CHALLENGE_SOLVED','CHALLENGE_FAILED','CHALLENGE_RETRY','CTA_CLICKED'])
      assert(r.gameplay.events.includes(action),row.kind+' '+action);
    for(const [i,v] of row.versions.entries()){
      const job=r.jobs.find(j=>j.id===v.jobId),comparison=r.comparisons[i];
      assert.equal(job.status,'success');assert.equal(job.gitTurnCommit,r.git.id);
      assert.equal(job.sourceHash,v.sourceHash);assert.equal(job.gitTurnCommit,v.gitTurnCommit);
      if(i===1){assert.equal(job.gitCommit,r.git.id);assert.equal(r.git.sourceHash,job.sourceHash)}
      else assert(!job.gitCommit);
      assert.equal(comparison.jobId,job.id);assert(comparison.usable);
      assert.equal(comparison.score,v.score);assert.equal(comparison.pairs.length,v.frames);
      const displayed=display[row.kind].versions[i];
      assert.equal(displayed.job,job.id);assert.equal(displayed.score,v.score);
      assert.equal(display[row.kind].turn,row.turn);
      assert.equal(display[row.kind].git,row.commit.slice(0,10));
      assert.deepEqual(displayed.frames,comparison.pairs.map(p=>[p.atMs,p.score]));
      for(const n of comparison.pairs.keys()){
        for(const name of ['source-', 'actual-'+i+'-', 'diff-'+i+'-'])checkPNG(unit(row.kind+'/frames/'+name+n+'.png'));
      }
      assert.deepEqual(comparison.pairs.map(p=>p.atMs),row.referenceOptions.times);
      assert.equal(comparison.actions.length,row.referenceOptions.actions.length);
      const src=files[v.folder+'/Cocos-source.zip'],html=files[v.folder+'/playable.html'];
      assert.equal(sha(html),v.previewHash);assert.equal(sha(src),v.sourceZipHash);
      assert.equal(sourceHash(src),job.sourceHash);
      assert(/<html\b/i.test(Buffer.from(html).toString('utf8')));
      const contact=files[v.folder+'/comparison.png'];checkPNG(contact);
      assert.deepEqual(Buffer.from(contact),unit(row.kind+'/compare-'+(i+1)+'.png'));
      versions++;
    }
  }
  assert.equal(cases[2].inputHash,cases[3].inputHash);
  assert.equal(cases[2].referenceOptions.actions.length,6);
  assert.equal(cases[3].referenceOptions.actionSource,'model');
  assert.equal(cases[3].referenceOptions.actions.length,5);
  const replay=load('image-replay/result'),earlier=cases[1].versions[0];
  assert(replay.checks.some(c=>c.data?.from===earlier.jobId&&c.data.sourceHash===earlier.sourceHash));
  assert.deepEqual(replay.errors,[]);
  return {tests,realTurns:cases.length,versions,kitHash:sha(kit)};
}
if(require.main===module)console.log(JSON.stringify(verify()));
module.exports={verify};
