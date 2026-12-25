'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./qa-playtest-fixture.cjs');
const { project, job, home } = fixture();
const { run, readReport } = require('../server/playtest.cjs');

(async () => {
  const results = [];
  for (const [width, height, dpr, x, y] of [[390,844,1,.428,.56],[390,844,2,.428,.56],[390,844,3,.428,.56],[844,390,2,.675,.57]]) {
    const plan = { width, height, dpr, steps: [
      { action: 'tap', x, y },{ action: 'wait', ms: 620 },
      { action: 'snapshot' },{ action: 'assert', event:'CHALLENGE_STARTED', ms:800 },
    ]};
    const result = await run({project, job, plan, savePlan:false, record:dpr === 3});
    const report = readReport(project.id, result.id);
    console.log(home, result.ok, result.viewport, result.error || 'CHALLENGE_STARTED');
    results.push({id: result.id, ok: result.ok, viewport: result.viewport, events:report.events, video:report.video});
  }
  fs.writeFileSync(path.join(home,'dpr.json'),JSON.stringify(results,null,2));
  assert.ok(results.every(item => item.ok));
  assert.ok(results.every(({viewport:v}) => v.width === v.frameWidth && v.height === v.frameHeight));
  assert.ok(results.find(r=>r.viewport.dpr===3)?.video?.sha256);
})().catch(e => {console.error(e);process.exitCode=1;});
