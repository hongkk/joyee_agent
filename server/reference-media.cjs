'use strict';

const { AppError, assert } = require('./project.cjs');
const { browserPath } = require('../scripts/browser.cjs');
const { readSource } = require('./reference-media-browser.cjs');
const visual = require('./reference-media-visual.cjs');

const maxBytes = 100_000_000, maxMs = 180_000, maxEdge = 1280;
const types = {
  png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp', gif:'image/gif',
  mp4:'video/mp4', webm:'video/webm', mov:'video/quicktime',
};

function detect(bytes, name, mime) {
  const tag = (start,n) => bytes.toString('latin1',start,start+n);
  let format;
  if (tag(0,8) === '\x89PNG\r\n\x1a\n') format = 'png';
  else if (tag(0,3) === '\xff\xd8\xff') format = 'jpeg';
  else if (['GIF87a','GIF89a'].includes(tag(0,6))) format = 'gif';
  else if (tag(0,4) === 'RIFF' && tag(8,4) === 'WEBP') format = 'webp';
  else if (tag(0,4) === '\x1a\x45\xdf\xa3' && tag(4,256).includes('webm')) format = 'webm';
  else if (tag(4,4) === 'ftyp' && !/^(avif|avis|heic|heix|mif1|msf1)$/.test(tag(8,4))) {
    format = tag(8,4) === 'qt  ' ? 'mov' : 'mp4';
  } else if (['moov','mdat','wide','free','skip'].includes(tag(4,4))) format = 'mov';
  assert(format,'无法识别参考文件，请使用 PNG、JPEG、WebP、GIF、MP4、WebM 或 MOV。',415);
  const extension = /\.([^./\\]+)$/.exec(name)?.[1].toLowerCase();
  const declared = mime.split(';',1)[0].trim().toLowerCase()
    .replace(/^image\/jpg$/,'image/jpeg').replace(/^video\/mov$/,'video/quicktime');
  const compatible = type => types[format] === type ||
    (['mp4','mov'].includes(format) && [types.mp4,types.mov].includes(type));
  assert((!extension || (Object.hasOwn(types,extension) && compatible(types[extension]))) &&
    (!declared || declared === 'application/octet-stream' || compatible(declared)),
    '参考文件的格式与文件名或媒体类型不符，请检查原文件。',415);
  // A stopped, backgrounded canvas recorder may produce only an EBML
  // header. Without any Cluster there are no frames a decoder can seek to.
  if (format === 'webm') assert(bytes.includes(Buffer.from('1f43b675','hex')),
    'WebM 缺少媒体数据，未找到视频帧。若为浏览器录屏，请保持录制页面在前台并等待录制完成后重新导出。',422);
  return extension === 'mov' || declared === types.mov ? types.mov : types[format];
}

function requestedTimes(value,kind) {
  if (value == null) return [];
  assert(Array.isArray(value) && value.length <= 12 &&
    Array.from(value).every(t => Number.isSafeInteger(t) && t >= 0 && t <= maxMs),
    '取帧时间最多指定 12 个，需为 0–180000 之间的整数毫秒。');
  assert(kind === 'video' || value.every(t => t === 0),'静态参考图只支持 0 毫秒。');
  return [...new Set(value)].sort((a,b) => a-b);
}

function movement(delta) {
  if (!delta) return '';
  const {color,dxPct,dyPct} = delta;
  const steps = [];
  if (Math.abs(dxPct) >= 3) steps.push((dxPct>0?'向右':'向左')+Math.abs(dxPct)+'% 画宽');
  if (Math.abs(dyPct) >= 3) steps.push((dyPct>0?'向下':'向上')+Math.abs(dyPct)+'% 画高');
  return '，'+color+' 色块重心'+steps.join('、');
}

function report({ kind, mime, meta, frames, manual, probed, cuts }) {
  const {width,height,durationMs} = meta;
  const video = kind === 'video', warnings = [];
  const shape = width > height ? '横向' : width < height ? '纵向' : '正方形';
  const descriptor = video ? '视频 · '+durationMs+' 毫秒 · '+(manual?'指定':'自动')+'取帧 '+frames.length+' 张' : '图片';
  const palette = visual.combinedPalette(frames);
  const summary = descriptor+' · '+width+'×'+height+' '+shape+' · '+(palette.length ? '参考色 '+palette.join(' ') : '画面透明');
  const layout = frames.map(f => {
    const {bands,detail,opacity} = f.composition;
    return (video ? f.atMs+' ms · ' : '')+'上中下均色 '+bands.join(' / ')+
      (detail?'，边缘较集中在'+detail:'')+(opacity<100?'，平均不透明度 '+opacity+'%':'')+
      (f.palette.length ? '，色板 '+f.palette.join(' ') : '');
  });
  const sections = [{ name:'画面与构图', text:layout.join('\n') }];
  if (video) {
    if (meta.inferredDuration)
      warnings.push('视频未声明完整时长，使用浏览器探测到的时间轴终点，末帧停留时长可能不计入。');
    const lines = frames.slice(1).map((f,i) => {
      const { changedPct, area, possibleCut, shift } = f.change;
      return frames[i].atMs+'–'+f.atMs+' ms · '+
        (possibleCut ? '大面积变化，可能转场' : changedPct < .1 ? '画面近似静止' : '变化中心在'+area)+
        '，约 '+changedPct+'% 像素变化'+movement(shift);
    });
    if (!lines.length) lines.push('仅选一帧，无法比较前后变化。');
    if (!manual && cuts.length) lines.push('相邻采样点大面积变化的结束时刻（毫秒） '+cuts.join('、'));
    lines.push('共采样 '+probed+' 个时刻。变化基于缩略图比较，无法仅凭色块位移确认角色、输入动作或游戏规则。');
    sections.push({ name:'动作与场景变化', text:lines.join('\n') });
    if (probed > 1 && frames.every(f => !f.change || f.change.changedPct < .1))
      warnings.push('所选帧之间未观察到明显变化，可指定其他时间重新取帧。');
  } else {
    if (frames[0].composition.opacity === 0) warnings.push('参考图未检测到可见像素。');
  }
  return { kind,mime,width,height,durationMs,frames,palette,summary,sections,warnings,
    sampleCount:probed, sceneChanges:cuts };
}

async function analyze(page, bytes, kind, mime, times) {
  const {meta,read} = await readSource(page,bytes,{kind,mime,maxMs,maxEdge,
    gridWidth:visual.gridWidth,gridHeight:visual.gridHeight});
  assert(meta.error !== 'long','参考视频不能超过 180 秒，请裁剪后再试。',413);
  assert(meta.error !== 'duration','无法取得有效视频时长，请重新导出带时长的视频。',422);
  assert(!meta.error,'没有可读取的画面，请选择含画面的参考文件。',422);
  assert(!times.length || times.at(-1) <= meta.durationMs,'取帧时间超出视频时长（'+meta.durationMs+' 毫秒）。');
  const manual = times.length > 0;
  const plan = manual ? { times, count:times.length } :
    kind === 'video' ? visual.schedule(meta.durationMs) : { times:[0], count:1 };
  const probes = [], cuts = [];
  for (const atMs of plan.times) {
    const data = await read(atMs);
    const change = probes.length ? visual.difference(probes.at(-1).data,data) : null;
    if (change?.possibleCut) cuts.push(atMs);
    probes.push({ atMs,data,change });
  }
  const frames = [];
  let prior;
  for (const { atMs,data } of visual.select(probes,plan.count)) {
    const { palette,composition,colors } = visual.describe(data);
    let change = null;
    if (prior) {
      const { changedPct,area,possibleCut } = visual.difference(prior.data,data);
      const shift = possibleCut ? null : visual.motion(prior.colors,colors);
      change = { changedPct,area,possibleCut,shift };
    }
    const png = await read(atMs,true);
    assert(png.length && png.toString('ascii',1,4) === 'PNG','参考画面无法转换为 PNG。',422);
    frames.push({ atMs,width:meta.frameWidth,height:meta.frameHeight,bytes:png,palette,composition,change });
    prior = { data,colors };
  }
  const result = report({ kind,mime,meta,frames,manual,probed:probes.length,cuts });
  if (mime === 'image/gif' ||
      (mime === 'image/webp' && bytes.toString('ascii',12,16) === 'VP8X' && (bytes[20] & 2)) ||
      (mime === 'image/png' && bytes.indexOf('acTL') >= 0 && bytes.indexOf('acTL') < bytes.indexOf('IDAT'))) {
    result.warnings.push('图片按静态参考图读取，动画仅保留第一帧。');
  }
  return result;
}

async function analyzeMedia(bytes, { mime='', name='', times, signal } = {}) {
  assert(bytes instanceof Uint8Array && bytes.byteLength,'请选择非空的参考文件。');
  assert(bytes.byteLength <= maxBytes,'单个参考文件不能超过 100,000,000 字节。',413);
  assert(typeof mime === 'string' && typeof name === 'string','参考文件名或媒体类型无效。');
  if (!Buffer.isBuffer(bytes)) bytes = Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  mime = detect(bytes,name,mime);
  const kind = mime.startsWith('video/') ? 'video' : 'image';
  times = requestedTimes(times,kind);
  const deadline = AbortSignal.timeout(90_000);
  const stop = signal ? AbortSignal.any([signal,deadline]) : deadline;
  function checkStop() {
    if (!stop.aborted) return;
    if (signal?.aborted) {
      const error = new AppError('已停止参考媒体分析。',499);
      error.name = 'AbortError';
      throw error;
    }
    throw new AppError('参考媒体分析超时，请缩短视频、减小分辨率或指定少量时间点。',504);
  }
  checkStop();
  let browser;
  const cancel = () => { browser?.close().catch(() => {}); };
  stop.addEventListener('abort',cancel,{once:true});
  try {
    const executablePath = browserPath();
    assert(executablePath,'本机没有可用的 Chrome 或 Edge，请安装浏览器或设置 CHROME_PATH。',503);
    browser = await require('playwright-core').chromium.launch({
      executablePath, headless:true, chromiumSandbox:true, timeout:15_000,
      args:['--disable-background-networking','--disable-sync','--disable-domain-reliability',
        '--disable-extensions','--mute-audio','--host-resolver-rules=MAP * ~NOTFOUND'],
    });
    checkStop();
    const page = await browser.newPage({ offline:true, serviceWorkers:'block', acceptDownloads:false });
    await page.route('**/*', route => route.abort());
    const result = await analyze(page,bytes,kind,mime,times);
    checkStop();
    return result;
  } catch (error) {
    checkStop();
    if (error instanceof AppError) throw error;
    if (!browser) throw new AppError('无法启动本机媒体分析浏览器，请检查 Chrome、Edge 和 CHROME_PATH。',503);
    if (/media_timeout_/.test(error.message))
      throw new AppError('浏览器读取画面超时，请检查录屏是否完整或重新导出视频。',504);
    if (/media_decode_(seeked|canplay)/.test(error.message))
      throw new AppError('浏览器已识别视频，但无法定位选定的画面。请重新导出包含完整关键帧的视频。',422);
    throw new AppError(kind === 'video' ?
      '本机浏览器无法解码或定位该视频，请检查文件，或转为 H.264 MP4 或 VP8 WebM 后重试。' :
      '本机浏览器无法解码该图片，请检查文件是否完整。',422);
  } finally {
    stop.removeEventListener('abort',cancel);
    await browser?.close().catch(() => {});
  }
}

module.exports = { analyzeMedia };
