'use strict';
// Archive selected, locally generated fixtures only after each independent
// test report has all expected checks. Never include source data directories,
// raw reference captures, failed attempts or client workspaces.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const folder=path.resolve(__dirname,'../.local/media');
const out=path.resolve(__dirname,'../docs/evidence/media');
const reports=['api','browser','shell','cocos'];
const [api,browser,shell,cocos]=reports.map(name=>JSON.parse(fs.readFileSync(path.join(folder,name+'-report.json'),'utf8')));
const tested=[api.passed,browser.passed,shell.groups.length,cocos.checks.length];
assert.deepEqual(tested,[15,20,6,6]);
assert.deepEqual([...browser.pageErrors,...shell.errors,...shell.httpErrors,...cocos.pageErrors],[]);
assert.equal(cocos.failure,undefined);assert.equal(cocos.job.status,'success');
assert.equal(cocos.job.hash,cocos.sourceHash);
const tap=execFileSync(process.execPath,['--test','--test-reporter=tap',path.resolve(__dirname,'../test/media-design.test.cjs')],{encoding:'utf8',windowsHide:true,timeout:45000});
const checks=[...tap.matchAll(/^ok \d+ - (.+)$/gm)].map(m=>m[1].trim());
// The first case wraps the independent rollback process. Count its detailed
// report instead of double-counting the parent test.
assert.equal(checks.length,6);assert.match(checks[0],/条件回退/);
const renderer={groups:checks.slice(1)};
fs.writeFileSync(path.join(folder,'renderer-report.json'),JSON.stringify(renderer,null,2));
const [design,rollback]=['design','rollback'].map(key=>JSON.parse(fs.readFileSync(path.join(folder,key+'-report.json'),'utf8')));
assert.deepEqual([...design.errors,...design.external],[]);
assert.deepEqual(design.calls,['image','image','image','image','audio']);
const extension={renderer:renderer.groups.length,rollback:rollback.groups.length,design:design.groups.length};
assert.deepEqual(extension,{renderer:5,rollback:6,design:7});
const sample=fs.readFileSync(path.join(folder,'design-fixture.wav'));
assert.equal(sample.length,44+4*44100*4);assert.equal(sample.readUInt16LE(22),2);
const metrics=Object.values(shell.metrics).flat();
assert.ok(metrics.length&&metrics.every(m=>m.actual&&m.delta));
const positions=metrics.filter(m=>m.delta.slice(0,2).every(n=>Math.abs(n)<=4));
const rectangles=metrics.filter(m=>m.delta.every(n=>Math.abs(n)<=4));
const images=['comparison-aigc','comparison-library','comparison-image','comparison-audio',
  'shell-library','shell-image','shell-audio','shell-generated','shell-compose','shell-narrow',
  'shell-narrow-upload','shell-narrow-image','shell-narrow-result','shell-narrow-audio',
  'shell-aigc-crop','aigc','aigc-project','upload','picker','preview','folder-import',
  'image','layers','audio','spectrum','soundboard','sprite','animation','bundle','video','model',
  'cocos-mintegral','cocos-applovin','cocos-image','design-consent','design-image','design-audio','design-saved','design-narrow','design-fixture'];
const files=[...reports.concat(Object.keys(extension)).map(n=>n+'-report.json'),...images.map(n=>n+'.png'),'cocos-audio.wav','animation.aiimage.zip','design-fixture.wav'];
if(fs.existsSync(path.join(out,'../design/checks.json'))){
  execFileSync(process.execPath,[path.resolve(__dirname,'test-media-replay.cjs')],{encoding:'utf8',windowsHide:true,timeout:45000});
  files.push('replay-report.json');
}
const archive=require('fflate').unzipSync(fs.readFileSync(path.join(folder,'animation.aiimage.zip')));
const manifest=JSON.parse(Buffer.from(archive['跳跃动作.aiimage/manifest.json']).toString());
assert.equal(manifest.bundle.animation.framePaths.length,12);
for(const f of manifest.bundle.files){
  const data=archive['跳跃动作.aiimage/'+f.path];
  assert.equal(data.length,f.size);
  assert.equal(require('node:crypto').createHash('sha256').update(data).digest('hex'),f.contentHash);
}
for(const file of files){
  const entry=fs.lstatSync(path.join(folder,file));
  assert.ok(entry.isFile()&&entry.size>0&&entry.size<3*1024*1024,file);
}
fs.mkdirSync(out,{recursive:true});
for(const file of files)fs.copyFileSync(path.join(folder,file),path.join(out,file));
const fixtures=['cocos-image.png.meta','cocos-audio.wav.meta'];
for(const file of fixtures){
  const type=file.includes('-audio')?'audio':'image';
  const {uuid}=JSON.parse(fs.readFileSync(path.join(out,file),'utf8'));
  assert.equal(cocos.expectedMetadata[type],uuid);
  assert.equal(cocos.applovin.metadata[type],uuid);
  assert.equal(cocos.mintegral.metadata[type],uuid);
}
const report={
  tested:Object.fromEntries(reports.map((name,i)=>[name,tested[i]])),
  passed:tested.reduce((n,x)=>n+x,0),
  designExtension:{tested:extension,passed:Object.values(extension).reduce((a,b)=>a+b,0),input:design.input},
  animation:{verifiedFiles:manifest.bundle.files.length,quality:manifest.bundle.qualityReport},
  visual:{tolerancePx:4,total:metrics.length,positions:positions.length,rectangles:rectangles.length,
    positionMaxDelta:Math.max(...metrics.flatMap(m=>m.delta.slice(0,2).map(Math.abs))),
    exceptions:metrics.filter(m=>!rectangles.includes(m)).map(m=>m.selector)},
  files:[...files,...fixtures]
};
fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(report,null,2)+'\n');
console.log(report.tested,report.visual,report.designExtension);
