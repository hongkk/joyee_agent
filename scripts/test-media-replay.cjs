'use strict';

// Rebuild exported design JSON in a new empty workspace, without model calls
// or project histories. Compare against the approved assets byte for byte.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const temp=path.resolve(__dirname,'../.local/media'),evidence=path.resolve(__dirname,'../docs/evidence/design');
fs.mkdirSync(temp,{recursive:true});
const home=fs.mkdtempSync(path.join(temp,'replay-'));
process.env.PLAYCRAFT_HOME=home;
delete process.env.PLAYCRAFT_MEDIA_ENDPOINT;
delete process.env.PLAYCRAFT_MEDIA_TOKEN;
const {initialize,makeProject,dirOf,sha,snapshot}=require('../server/project.cjs');
const {prepareLocalMedia}=require('../server/media-local.cjs');
try{
  const {outputs}=JSON.parse(fs.readFileSync(path.join(evidence,'checks.json'),'utf8'));
  initialize();
  const project=makeProject('离线重绘测试','starter'),dir=dirOf(project.id),start=snapshot(dir);
  const results=[];
  for(const kind of ['image','audio']){
    const file=kind+'.design.json',spec=JSON.parse(fs.readFileSync(path.join(evidence,file),'utf8'));
    assert.equal(spec.kind,kind);
    assert.deepEqual(Object.keys(spec).sort(),kind==='image'?['design','height','kind','width']:['design','duration','kind']);
    const saved=outputs.find(t=>t.spec.kind===kind).asset;
    assert.match(saved.name,/^[a-zA-Z0-9_-]+\.(?:png|wav)$/);
    const plan=prepareLocalMedia(project.id,{...spec,prompt:'仅重绘数字设计',name:'offline'});
    const rebuilt=plan.preview();
    const original=fs.readFileSync(path.join(evidence,saved.name));
    assert.equal(sha(original),saved.hash);assert.equal(plan.hash,saved.hash);
    assert.ok(original.equals(rebuilt));
    assert.equal(fs.existsSync(path.join(dir,plan.path)),false);
    results.push({input:file,file:saved.name,size:plan.size,hash:plan.hash,identical:true});
    console.log('✓ '+file+' → '+saved.name+' 逐字节一致');
  }
  assert.deepEqual(snapshot(dir),start);
  fs.writeFileSync(path.join(temp,'replay-report.json'),JSON.stringify({results,workspaceChanged:false},null,2));
}finally{
  if(fs.realpathSync(path.dirname(home))===fs.realpathSync(temp)&&/^replay-\w+$/.test(path.basename(home)))fs.rmSync(home,{recursive:true,force:true,maxRetries:3});
}
