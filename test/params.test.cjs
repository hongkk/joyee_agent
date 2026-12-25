'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {spawnSync}=require('node:child_process');

// Parent suite uses --test-isolation=none. Keep the editor fixtures in a separate
// process so their PLAYCRAFT_HOME cannot be affected by any other suite's imports.
test('Parameter, level and model editor contracts use a separate workspace',t=>{
  // Node suppresses a nested --test invocation when it inherits the parent
  // runner's context. Launch a fresh runner and require actual test results.
  const env={...process.env};
  delete env.NODE_TEST_CONTEXT;
  const result=spawnSync(process.execPath,['--test','--test-reporter=spec',
    path.resolve(__dirname,'../scripts/test-params-domain.cjs')],{env,encoding:'utf8',windowsHide:true,timeout:180000});
  if (result.error) throw result.error;
  assert.equal(result.status,0,result.stdout+'\n'+result.stderr);
  assert.match(result.stdout,/\bpass 25\b/);
  t.diagnostic(result.stdout.trim());
});
