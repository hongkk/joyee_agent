'use strict';
// End-to-end export matrix. ffprobe independently checks the real encoded
// dimensions, timebase and audio stream policy for each downloaded container.
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { fixture } = require('./qa-playtest-fixture.cjs');
const { project, job, home } = fixture();
const rt = require('../server/playtest.cjs');

(async () => {
  console.log('Video matrix:', home);
  const results = [];
  const expected = [['360p',30], ['480p',60], ['720p',30], ['1080p',60], ['1440p',30], ['2160p',60]];
  for(const [quality,frameRate] of expected) {
    if(process.argv[2] && process.argv[2]!=='all' && process.argv[2]!==quality) continue;
    const plan = { width:360, height:640, steps:[
      {action:'wait',ms:350}, {action:'tap',x:0.428,y:0.56},
      {action:'assert',event:'CHALLENGE_STARTED',ms:3500},
    ]};
    const video = {quality,frameRate,duration:5,renderMode:process.argv[3] || 'offline'};
    const r = await rt.run({project,job,record:true,plan,video,savePlan:false});
    const report = rt.readReport(project.id,r.id);
    const row = {quality,frameRate,id:r.id,ok:r.ok,error:r.error,video:report.video};
    results.push(row);
    if (r.ok) {
      const filename = path.join(home,'playtest',project.id,r.id,'playtest.mp4');
      const {streams} = JSON.parse(execFileSync('ffprobe',['-v','quiet','-show_entries',
        'stream=width,height,codec_name,codec_type,r_frame_rate,duration','-of','json',filename],{windowsHide:true,encoding:'utf8'}));
      assert.equal(streams.length,1);
      const [m] = streams;
      assert.equal(m.codec_type, 'video');
      assert.equal(m.codec_name, 'h264');
      assert.equal(m.width, parseInt(quality,10));
      assert.equal(m.height, report.recordingSpec.height);
      assert.equal(m.r_frame_rate, frameRate+'/1');
      assert.ok(+m.duration >= 4.99);
      if (video.renderMode==='offline') {
        assert.equal(report.video.duplicatedFrames, 0);
        assert.equal(report.video.samples, 5 * frameRate);
      }
      row.stream = m;
    }
    console.log(quality,frameRate,r.ok,r.error || row.stream.duration,report.video?.captureFps);
    fs.writeFileSync(path.join(home,'video-results.json'),JSON.stringify(results,null,2));
  }
  assert.ok(results.length && results.every(r=>r.ok));
})().catch(e => {console.error(e);process.exitCode=1;});
