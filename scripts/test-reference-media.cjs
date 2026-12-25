'use strict';
// A tiny deterministic clip for the upload UI, with no file, codec or browser
// dependency. Original 160x96 canvas art. Each string is the VP8 chunk of one
// lossy canvas WebP (quality .85). The matching PNG is drawn below.
const { crc32, deflateSync } = require('node:zlib');
const frames = [
  'MAoAnQEqoABgAD5RJI5Fo6IhE3SYOAUEsrdur63S76TrNnQKn8AhX8B5puhKVAu7u4s0wbIiIiIiIiIh1STtUGM+2nZDnxHQxaphtu7slnfBPfMRllCqdipQAP78Q9z/tt0e88i/Va891fU1uziBdtUQA9faUg7ofJgDjnRoAAALP/n/Af3/f/SQ8pganT/pmpz+wMOrxgfZU4S9fouZnzNmDJnv1QVrRpYRiGAA',
  'cAoAnQEqoABgAD5RII1FI6GhFE980DgFBLG3bq+gku+3apF1X7AK38AmkSZHRVpgdZJo9lsNayYGN3hTwcfvX8byECCOaGLYXF1Lr15bC3rRIVZ7HoA21ygyNQAA/vxD3P+23R8OXgVdkD30KgKj/8VFl2F5qPiG+VwM34S9BB8ETt8FAAD5/3Y3X7/vfpIUM4LVr/1i0r/YF/V4ABfdtxpJiePBPbvTcdsYAwffTv5+fn5+WAAAAA==',
  'sAoAnQEqoABgAD5RII5FI6GhFA90zDgFBLK3bq+glC+k6wT0mp/AJFEmRy2UCCNu+O5TfiCcr2NdfrEZ7maYBqsWlf8feO48wGdeimypEgKYzkURFOdRp+NZTnUaSgD+/EPc/7bdHumgqaV20T30u5NU949QZl/k6U+iMfkudvYG1FeH/gQ9f3/Ab+JCucAUAr/t+nr+4F/5zIAAABr9icExJLiv4e8X3gYCNnfrx8fHx8fHKAA=',
  'kAoAnQEqoABgAD5RII1FI6GhFN+M3DgFBLG3bq+TVW+k66n0n7AK38Ar2svOnagkMI8ftwQlmRKiFHj2b7NsTRQ4NPYWGGlrv90+xID+YuiiDPLzZqjNIs82aotQAP78Q9z/tt0e4mf7H82W+No60SA/4A64TJOOc7f5sv+ftKLQm7ettVyAAAAhP+2nK/f9v9JBeBsBP+TEuf7Ays7lYABN+LWpsh5tPTnhtG0i+yJWlJrMJ7f19MAA',
  'cAkAnQEqoABgAD5RJI5Eo6IhFm38ADgFBLG3bq+6oA0AAArcasDdCUs3iQBU4RvAEqvPpm+n0zfT6SfIYI9cMEgDIKpWlkOWGlmz4pNAv2lZdXagAP7nz//48f/8cz//4u67G0/ycXn93lfnt6Ar7sFR3/EK8I3+CdzX/4ix/4fwAAAAHj/YnVf5FXR6ZXHGAZf/WLS3+v6/87Ky/Trl4Mttio+9y0UGKY9CeuaXh+WOAAAA',
  '8AkAnQEqoABgAD5RIo1EI6IhF72EADgFBKbt1fQEAaeb8AP2ArvwEsVroSGdgpcFKehF2CodhErXT92PWa7CJCQpq46QQ12ESHZa4Mhpz+RP1qqs/kT9HgD+58//+PH//HM//+LusVyv5RMZEIvhDaMNeQY+MrSUEcLki/8E7k1/xJVUQAAASH+drS/tlsg3FQWx9wf98Q3ncC3+dlAAlPeWf6eA7/O/BnjPf8DvDpaNHYVG8OlgAAAA',
  '8AkAnQEqoABgAD5RIo1EI6IhF72EADgFBKbt1fJiq/gBoAABgnoUV3ZuCBicIHQymGu9T7v+q9LdkA6NL1/xhKW7IB34BEpSqwVDr+5emzKJu1gpMwh5gAD+58//+PH//HM//+LusVeuBr8bOv78DyvNRmx6irn9v4r/BO49f8RY/8P4AGX/fLFc8SI9B8Ar0WZ/7fp5/6/p52UAAACS95Z92iORjJvc221MgOdEx+6q3Y/dVbnwAA==',
  '0AkAnQEqoABgAD5RIo1EI6IhGE2sADgFBKbt1fJiq/gBoAFZ+Ap2mh1JK3ZDCPUceXeOqYGW/X6a28sc7zfr9SynAiJAlJkO32s0fDzG3uzVCcRVyrjUAP7nz//48f/8cz//4u6xXKyinXNm598EyxA9tH9h9Pf2mj/h/ZX9DJHr/4kt/w/gAAAFj/ie9dUofCfeC2Phn/t+nn/sC3WygA3vQdfTBrdEBaDFSNAclbsfuqt2P3VW58AA',
];

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

// Each scene lasts two seconds. A gold block jumps towards the right and
// the green progress bar grows above it. There are no other tracks.
function sampleWebm(stepMs = 500,streaming = false) {
  const element = (id, ...parts) => {
    const data = Buffer.concat(parts.map(x => typeof x === 'number' ? Buffer.from([x]) : Buffer.from(x)));
    const size = Buffer.alloc(2);
    size.writeUInt16BE(0x4000 | data.length);
    return Buffer.concat([Buffer.from(id, 'hex'), size, data]);
  };
  const header = element('1a45dfa3', element('4286',1),element('42f7',1),element('42f2',4),
    element('42f3',8),element('4282','webm'),element('4287',2),element('4285',2));
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(frames.length * stepMs);
  const info = element('1549a966',element('2ad7b1',u32(1_000_000)),...(streaming?[]:[element('4489',duration)]),
    element('4d80','PlayCraft'),element('5741','PlayCraft'));
  const period = Buffer.alloc(8);
  period.writeBigUInt64BE(BigInt(stepMs) * 1_000_000n);
  const tracks = element('1654ae6b',element('ae',element('d7',1),element('73c5',1),element('83',1),
    element('86','V_VP8'),element('23e383',period),element('e0',element('b0',160),element('ba',96))));
  const clusters = frames.map((frame,i) => element('1f43b675',element('e7',u32(i * stepMs)),
    element('a3',0x81,0,0,0x80,Buffer.from(frame,'base64'))));
  const segment = element('18538067',info,tracks,...clusters);
  // Streaming encoders can omit Duration and use a segment of unknown size.
  if (streaming) segment.writeUInt16BE(0x7fff,4);
  return Buffer.concat([header,segment]);
}

function samplePng(scale = 1, i = 0) {
  const width = 160 * scale, height = 96 * scale;
  const line = width * 4 + 1, pixels = Buffer.alloc(line * height);
  function rect(color,x,y,w,h) {
    for (let row = y * scale; row < (y+h) * scale; row++) {
      const start = row * line + 1 + x * scale * 4;
      pixels.fill(Buffer.from(color+'ff','hex'), start, start + w * scale * 4);
    }
  }
  rect(i<4?'163566':'91365e',0,0,160,96);
  rect('142232',0,80,160,16);
  rect('62eaca',8,8,16+i*8,8);
  const x = 8 + 16*i, y = [56,40,24,40][i%4];
  rect('ffc550',x,y,24,24);
  rect('28384b',x+16,y+8,8,8);
  function chunk(name, ...data) {
    const body = Buffer.concat([Buffer.from(name), ...data]);
    return Buffer.concat([u32(body.length-4), body, u32(crc32(body))]);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',u32(width),u32(height),Buffer.from([8,6,0,0,0])),
    chunk('IDAT',deflateSync(pixels)),chunk('IEND')]);
}

function makeReferenceSamples() {
  return { png:samplePng(), webm:sampleWebm() };
}

module.exports = { makeReferenceSamples, samplePng, sampleWebm };

// Optional live regression for complete and chunked MediaRecorder outputs.
// Request software canvas encoding so an unattended test still renders frames.
async function recordCanvasSamples() {
  const { chromium } = require('playwright-core');
  const { browserPath } = require('./browser.cjs');
  const browser = await chromium.launch({
    executablePath:browserPath(), headless:true, chromiumSandbox:true,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-gpu','--disable-accelerated-video-encode'],
  });
  try {
    const page = await browser.newPage({offline:true,serviceWorkers:'block'});
    await page.route('**/*',route=>route.abort());
    const result = {};
    for (const mode of ['complete','chunked']) {
      const encoded = await page.evaluate(async mode => {
        const canvas = document.createElement('canvas');
        canvas.width = 360;
        canvas.height = 240;
        document.body.append(canvas);
        const ctx = canvas.getContext('2d',{willReadFrequently:true,alpha:mode === 'complete'});
        const stream = canvas.captureStream(16);
        const video = stream.getVideoTracks()[0];
        const chunks = [];
        try {
          const recorder = new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
          const done = new Promise((resolve,reject) => {
            recorder.onstop = resolve;
            recorder.onerror = reject;
            recorder.ondataavailable = event => chunks.push(event.data);
          });
          if (mode === 'complete') recorder.start();
          else recorder.start(250);
          for (let i=0;i<17;i++) {
            ctx.fillStyle = '#113756';
            ctx.fillRect(0,0,360,240);
            ctx.fillStyle = '#ff6949';
            ctx.beginPath();
            ctx.arc(36+18*i,120,27,0,Math.PI*2);
            ctx.fill();
            video.requestFrame();
            await new Promise(resolve => setTimeout(resolve,72));
          }
          recorder.stop();
          await done;
          const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
          return btoa(String.fromCharCode(...bytes));
        } finally {
          video.stop();
          canvas.remove();
        }
      },mode);
      result[mode] = Buffer.from(encoded,'base64');
    }
    return result;
  } finally { await browser.close(); }
}

async function verify() {
  const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
  const root = path.resolve(__dirname,'../.local/p0media');
  fs.mkdirSync(root,{recursive:true});
  const dest = fs.mkdtempSync(path.join(root,'run-'));
  process.env.PLAYCRAFT_HOME = dest;
  const { analyzeMedia } = require('../server/reference-media.cjs');
  const { png,webm } = makeReferenceSamples();
  const report = [];
  function evidence(id,details) {
    report.push({id,...details});
    fs.writeFileSync(path.join(dest,'results.json'),JSON.stringify(report,null,2)+'\n');
    console.log(id, details.summary || details.message);
  }
  async function verifyFile(name,bytes,opts,check) {
    fs.writeFileSync(path.join(dest,name),bytes);
    const result = await analyzeMedia(bytes,{name,...opts});
    const details = {...result,frames:[]};
    for (const {bytes:pngData,...frame} of result.frames) {
      assert.ok(Buffer.isBuffer(pngData) && pngData.subarray(0,8).equals(png.subarray(0,8)));
      assert.equal(pngData.readUInt32BE(16),frame.width);
      assert.equal(pngData.readUInt32BE(20),frame.height);
      assert.ok(Math.max(frame.width,frame.height) <= 1280);
      const filename = name+'-'+frame.atMs+'.png';
      fs.writeFileSync(path.join(dest,filename),pngData);
      details.frames.push({...frame,filename});
    }
    assert.ok(result.frames.length && result.sections.every(s => s.name && s.text));
    check(result);
    evidence(name,details);
    return result;
  }
  async function failure(id,bytes,opts,status) {
    await assert.rejects(analyzeMedia(bytes,opts), error => {
      assert.equal(error.status,status,error.message);
      if (status === 499) assert.equal(error.name,'AbortError');
      evidence(id,{status:error.status,message:error.message});
      return true;
    });
  }
  console.log('Media evidence',dest);
  await verifyFile('large.png',samplePng(10),{mime:'image/png'},r => {
    assert.deepEqual([r.width,r.height,r.durationMs,r.frames.length],[1600,960,0,1]);
    assert.deepEqual([r.frames[0].width,r.frames[0].height],[1280,768]);
    assert.equal(r.palette[0],'#163566');
    assert.equal(r.frames[0].composition.detail,'左下');
  });
  const auto = await verifyFile('jump.webm',webm,{mime:'video/webm'},r => {
    assert.deepEqual([r.width,r.height,r.durationMs],[160,96,4000]);
    assert.ok(r.frames.length >= 4 && r.frames.length <= 12 && r.sampleCount > r.frames.length);
    assert.deepEqual(r.sceneChanges,[2000]);
    assert.ok(r.frames.some(f => f.atMs === 2000));
    assert.match(r.sections[1].text,/向右/);
    assert.match(r.sections[1].text,/转场/);
  });
  await verifyFile('manual.webm',webm,{times:[4000,0,500,2000,500]},r => {
    assert.deepEqual(r.frames.map(f=>f.atMs),[0,500,2000,4000]);
    assert.ok(r.frames[0].bytes.equals(auto.frames[0].bytes));
    assert.ok(r.frames.at(-1).bytes.equals(auto.frames.at(-1).bytes));
    assert.ok(!r.frames[0].bytes.equals(r.frames.at(-1).bytes));
  });
  await verifyFile('hold.webm',webm,{times:[50,150]},r => {
    assert.ok(r.warnings.some(w=>w.includes('未观察到')));
    assert.ok(r.frames[0].bytes.equals(r.frames[1].bytes));
  });
  await verifyFile('boundary.webm',sampleWebm(22500),{times:[0,90000,180000]},r => {
    assert.equal(r.durationMs,180000);
    assert.deepEqual(r.frames.map(f=>f.atMs),[0,90000,180000]);
  });
  await failure('long',sampleWebm(22501),{},413);
  await failure('outside',webm,{times:[4001]},400);
  await failure('corrupt image',png.subarray(0,16),{},422);
  await failure('corrupt video',webm.subarray(0,42),{},422);
  await failure('abort during analysis',webm,{signal:AbortSignal.timeout(50)},499);
  await verifyFile('stream.webm',sampleWebm(500,true),{},r => {
    assert.ok(r.durationMs >= 3500 && r.durationMs <= 4000);
    assert.ok(r.frames.length >= 4 && !r.frames[0].bytes.equals(r.frames.at(-1).bytes));
    assert.ok(r.frames.at(-1).bytes.equals(auto.frames.at(-1).bytes));
    if (r.durationMs === 3500) assert.ok(r.warnings.some(w => w.includes('末帧')));
  });
  if (process.argv.includes('--recorder')) {
    for (const [mode,bytes] of Object.entries(await recordCanvasSamples())) {
      const recording = await verifyFile('canvas-'+mode+'.webm',bytes,{},r => {
        assert.deepEqual([r.width,r.height],[360,240]);
        assert.ok(r.durationMs > 500 && r.frames.length >= 4);
        assert.ok(!r.frames[0].bytes.equals(r.frames.at(-1).bytes));
        assert.equal(r.frames[0].composition.detail,'左中');
        assert.equal(r.frames.at(-1).composition.detail,'右中');
      });
      const times = [0,Math.floor(recording.durationMs/2),recording.durationMs];
      await verifyFile('canvas-'+mode+'-manual.webm',bytes,{times},r => {
        assert.deepEqual(r.frames.map(f=>f.atMs),times);
        assert.ok(r.frames[0].bytes.equals(recording.frames[0].bytes));
        assert.ok(r.frames.at(-1).bytes.equals(recording.frames.at(-1).bytes));
      });
    }
  }
  // FFmpeg is already supported by PlayCraft's MP4 exporter. Optional here,
  // strictly for preparing additional test containers from our own video.
  if (process.argv.includes('--containers')) {
    const { execFileSync } = require('node:child_process');
    const ffmpeg = process.env.FFMPEG_PATH && path.isAbsolute(process.env.FFMPEG_PATH)
      ? process.env.FFMPEG_PATH : 'ffmpeg';
    for (const [ext,mime,extra] of [
      ['jpg','image/jpeg',['-frames:v','1']], ['webp','image/webp',['-frames:v','1']],
      ['gif','image/gif',[]], ['mp4','video/mp4',['-c:v','libx264','-pix_fmt','yuv420p']],
      ['mov','video/quicktime',['-c:v','libx264','-pix_fmt','yuv420p']],
    ]) {
      const file = 'jump.'+ext;
      execFileSync(ffmpeg,['-v','error','-nostdin','-i','jump.webm','-map','0:v:0','-an',...extra,file],
        { cwd:dest, windowsHide:true, timeout:30_000 });
      await verifyFile(file,fs.readFileSync(path.join(dest,file)),{mime},r => {
        assert.equal(r.mime,mime);
        assert.deepEqual([r.width,r.height],[160,96]);
        if (mime.startsWith('image/')) {
          assert.equal(r.frames.length,1);
          assert.ok(r.palette.length >= 2);
          if (ext === 'gif') assert.ok(r.warnings.some(w=>w.includes('第一帧')));
        } else {
          assert.equal(r.durationMs,4000);
          assert.deepEqual(r.sceneChanges,[2000]);
          assert.ok(r.frames.length >= 4 && r.frames.length <= 12);
        }
      });
    }
  }
  if (process.argv.includes('--boundary')) {
    const padded = Buffer.alloc(100_000_000);
    png.copy(padded);
    const r = await analyzeMedia(padded,{mime:'image/png'});
    assert.equal(r.palette[0],'#163566');
    evidence('100,000,000 bytes',{summary:r.summary});
  }
  console.log('Passed',report.length);
}

if (require.main === module) verify().catch(error => {console.error(error);process.exitCode=1;});
