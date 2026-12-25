'use strict';
// A visual test specific to the local Jelly template. No engine state or
// source is read. Render candidate glyphs using the same browser font stack,
// compare with screenshot pixels, then assert against the expected values.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pixels, groups, tap, button } = require('./playtest.cjs');

async function measure({ encoded, kind, mime }) {
  const bytes = Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }));
  const { width: w, height: h } = bitmap;
  const wide = w > h;
  const length = Math.min(w * (wide ? 0.5 : 0.865), h * (wide ? 0.856 : 0.493));
  const zoom = wide ? Math.min(w/1420,h/680) : Math.min(w/720,h/1280);
  const center = wide ? w * 0.225 : w * 0.5;
  const head = wide ? h * 0.51 : h * 0.528 - length / 2 - 105 * zoom;
  const foot = wide ? h * 0.71 : h * 0.528 + length / 2 + 115 * zoom;
  const ending = Math.min(w/720,h/930,1.3 * Math.max(w,h)/1440);
  const presets = {
    goal: { cx:center + 18*zoom, cy:head + zoom, size:44, z:zoom, width:212, height:50 },
    remaining: { cx:center, cy:foot - zoom, size:40, z:zoom, width:232, height:50 },
    result: { cx:w/2, cy:h/2 - 114*ending, size:75, z:ending, width:456, height:92 },
  };
  const spec = presets[kind];
  const sw = 2 * Math.ceil(spec.width * spec.z / 2), sh = 2 * Math.ceil(spec.height * spec.z / 2);
  const patch = document.createElement('canvas');
  const margin = 4;
  patch.width = sw + margin * 2;
  patch.height = sh + margin * 2;
  const p = patch.getContext('2d', { willReadFrequently:true });
  p.drawImage(bitmap, Math.round(patch.width / 2 - spec.cx), Math.round(patch.height / 2 - spec.cy));
  bitmap.close();
  const image = p.getImageData(0,0,patch.width,patch.height).data;
  // Yellow jellies behind the title area can partially match gold glyphs.
  // A real end card also has a continuous light plaque beyond both edges.
  const isEndCard = kind !== 'result' || [2, patch.width - 3].every(x => {
    let light = 0;
    for (let y=0;y<patch.height;y++) {
      const offset = 4 * (y * patch.width + x);
      if (Math.min(image[offset],image[offset+1],image[offset+2]) > 204) light++;
    }
    return light > .8 * patch.height;
  });
  const actual = new Float32Array(image.length/4);
  const clamp = v => Math.max(0, Math.min(1, v));
  for (let n=0; n<actual.length; n++) {
    const [r, g, b] = [image[n*4], image[n*4+1], image[n*4+2]];
    actual[n] = kind === 'goal' ? clamp((Math.min(r,g,b)-72)/175)
      : kind === 'remaining' ? clamp((245-g)/185) * clamp((b-g)/58)
      : clamp((r-b-15)/160) * clamp((g-65)/75);
  }
  const model = document.createElement('canvas');
  model.width = sw;
  model.height = sh;
  const brush = model.getContext('2d', { willReadFrequently:true });
  brush.fillStyle = '#fff';
  brush.textAlign = 'center';
  brush.textBaseline = 'middle';
  brush.font = '1000 ' + (spec.z * spec.size) + 'px "Arial Black","Microsoft YaHei",Arial,sans-serif';
  const offsets = [];
  for (let dy=-3; dy<=3; dy++) for (let dx=-3; dx<=3; dx++) {
    const offset = (margin + dy) * patch.width + margin + dx;
    let length2 = 0;
    for (let y=0; y<sh; y++) for(let x=0;x<sw;x++) length2 += actual[offset + y * patch.width + x] ** 2;
    offsets.push({ offset, magnitude:Math.sqrt(length2), dx, dy });
  }
  const ranks = [];
  function candidate(value, text) {
    brush.clearRect(0,0,sw,sh);
    brush.fillText(text, sw / 2, sh / 2);
    const data = brush.getImageData(0,0,sw,sh).data;
    const coords = [], weights = [];
    let len = 0;
    for(let y=0; y<sh; y++) for(let x=0; x<sw; x++) {
      const alpha = data[4 * (y * sw + x) + 3] / 255;
      if (!alpha) continue;
      coords.push(y * patch.width + x);
      weights.push(alpha);
      len += alpha*alpha;
    }
    len = Math.sqrt(len);
    let score = 0;
    for (const {offset, magnitude} of offsets) {
      if (!magnitude || !len) continue;
      let dot = 0;
      for(let i=0;i<coords.length;i++) dot += actual[coords[i] + offset] * weights[i];
      score = Math.max(score, dot / len / magnitude);
    }
    ranks.push({ value, text, score:Math.round(score*10000)/10000 });
  }
  if (kind === 'goal') {
    for (let i=1;i<=199;i++) candidate(i,'0 / ' + i);
  } else if (kind === 'remaining') {
    for(let i=0;i<=99;i++) {
      candidate(i,'剩余 ' + i + ' 步');
      candidate(i, i + ' moves');
    }
  } else {
    candidate('win','挑战成功！');
    candidate('loss','再试一次');
    candidate('win','You win!');
    candidate('loss','Try again');
  }
  ranks.sort((a,b)=>b.score-a.score);
  const [best,second]=ranks;
  return { width:w,height:h,kind,...best,second,
    confident:isEndCard && best.score >= (kind === 'result' ? .76 : .7) && best.score - second.score > .003 };
}

function forecast(board,choice) {
  const next = board.slice();
  let unknown = Math.max(10,...board);
  for(let col=0;col<6;col++) {
    let dst = 5;
    for(let row=5;row>=0;row--) {
      if (!choice.includes(row*6+col)) next[(dst--)*6+col] = board[row*6+col];
    }
    // No assumption about pieces that have yet to fall into view.
    while(dst>=0) { next[dst*6+col] = ++unknown; dst--; }
  }
  return next;
}
function smallest(board) {
  const choices = groups(board);
  const size = choices.at(-1)?.length;
  const candidates = choices.filter(group=>group.length === size);
  let best = candidates[0], score = -1;
  const pairs = b => groups(b).filter(g=>g.length===2);
  for(const choice of candidates) {
    const next = forecast(board,choice);
    const options = pairs(next);
    const remaining = options.length + Math.max(0,...options.map(g=>pairs(forecast(next,g)).length));
    if(remaining>score) { score=remaining; best=choice; }
  }
  return best;
}

async function measureJellyScreenshot(page,data,kind) {
  assert.ok(['goal','remaining','result'].includes(kind));
  assert.ok(Buffer.isBuffer(data) && data.length>8);
  const mime = data[0] === 255 && data[1] === 216 ? 'image/jpeg' : 'image/png';
  return page.evaluate(measure, {encoded:data.toString('base64'),kind,mime});
}
async function readJelly(page, { frame = page.locator('iframe').first(), kind = 'goal', file } = {}) {
  const data = await frame.screenshot({ type:'png', timeout:7000 });
  if (file) fs.writeFileSync(file,data);
  return measureJellyScreenshot(page,data,kind);
}
async function verifyJelly(page, {
  frame = page.locator('iframe').first(), goal, turns, mode = 'start', dir, prefix = 'jelly',
} = {}) {
  assert.ok(['start','win','loss','both'].includes(mode));
  assert.ok(/^[\w.-]+$/u.test(prefix.replaceAll(/[^\x00-\x7f]/g,'a')), '证据前缀不能包含路径符号');
  if (dir) fs.mkdirSync(dir, {recursive:true});
  const info = { goal:null, turns:null, remaining:null, results:[], attempts:[], shots:[], readings:{}, events:[] };
  const output = name => dir ? path.join(dir,prefix+'-'+name) : null;
  const shot = name => {
    const filename = output(name + '.png');
    if (filename && !info.shots.includes(filename)) info.shots.push(filename);
    return filename;
  };
  const observe = async (kind, name, limit=6500) => {
    const at = Date.now();
    let data;
    do {
      data = await readJelly(page, {frame,kind,file:shot(name)});
      info.readings[name] = data;
      if (data.confident) return data.value;
      await page.waitForTimeout(320);
    } while (Date.now() < at+limit);
    throw new Error('未能可靠识别 ' + kind + ' 画面，最近候选 ' + JSON.stringify(data));
  };
  const token = '__jellyQA' + Math.random().toString(36).slice(2);
  await frame.waitFor({state:'visible'});
  await frame.evaluate((el,key) => {
    const events = [];
    const listener = e => {
      if(e.source !== el.contentWindow || !e.data) return;
      const v = e.data.type === 'trackingEvent' ? e.data.event : e.data.type === 'studioHost' ? e.data.name : '';
      if(typeof v === 'string' && /^[A-Za-z0-9_]+$/.test(v)) events.push(v);
    };
    window.addEventListener('message',listener);
    window[key] = { events, release:()=>window.removeEventListener('message',listener) };
  }, token);
  const getEvents = async () => page.evaluate(key=> window[key]?.events || [], token);
  async function finish(wanted, firstTap, attempt=1) {
    const offset = (await getEvents()).length;
    const count = Math.min(info.turns+5,110);
    const moves = [];
    let outcome;
    for(let i=0;i<count;i++) {
      if (firstTap || i) {
        const board = await pixels(page,frame);
        const choices = groups(board);
        assert.ok(choices.length, '未在棋盘识别到可消除的果冻');
        const group = wanted === 'win' ? choices[0] : smallest(board);
        moves.push({index:group[0],size:group.length});
        await tap(page,frame,group[0]);
        await page.waitForTimeout(690);
      }
      const signals = (await getEvents()).slice(offset);
      const end = signals.some(e=>['ENDCARD_SHOWN','action5'].includes(e));
      const view = await readJelly(page,{frame,kind:'result'});
      if (end || view.confident) {
        outcome = await observe('result',wanted);
        break;
      }
    }
    info.attempts.push({wanted,attempt,outcome,moves});
    // Newly dropped pieces have random colors. A legal sequence of smallest
    // available groups may still reach the target before the moves run out.
    // Keep that result and only retry via the visible button. Never retry a
    // missing screen, an unreadable title or a failed control assertion.
    if (wanted==='loss' && outcome==='win' && attempt<5) {
      const label='loss-attempt-'+attempt;
      info.readings[label]=info.readings[wanted];
      if (dir) fs.copyFileSync(shot(wanted),shot(label));
      await button(page,frame,true);
      await page.waitForTimeout(480);
      const goalAfterRetry=await observe('goal',label+'-retry');
      assert.equal(goalAfterRetry,info.goal,'再次尝试失败路径时重试没有恢复初始目标');
      return finish(wanted,true,attempt+1);
    }
    assert.equal(outcome,wanted,'没有从真实结算标题识别出预期胜负');
    await button(page,frame);
    await page.waitForTimeout(430);
    if(dir) await frame.screenshot({path:shot(wanted+'-cta')});
    const after = (await getEvents()).slice(offset);
    assert.ok(after.some(v=>['install','CTA_CLICKED','action4'].includes(v)),'未观察到下载按钮的本地宿主事件');
    await button(page,frame,true);
    await page.waitForTimeout(480);
    const restored = await observe('goal',wanted+'-retry');
    assert.equal(restored,info.goal,'重试后没有回到初始目标');
    info.results.push({outcome,cta:true,retry:true});
  }
  try {
    info.goal = await observe('goal','before',18000);
    if(goal !== undefined) assert.equal(info.goal,goal,'画面显示的目标值不同');
    if(mode === 'loss') {
      await tap(page,frame,smallest(await pixels(page,frame))[0]);
    } else {
      await tap(page,frame,20);
    }
    await page.waitForTimeout(550);
    info.remaining = await observe('remaining','after');
    info.turns = info.remaining + 1;
    if(turns !== undefined) assert.equal(info.turns,turns,'首次操作后剩余步数不同');
    if(mode === 'win' || mode === 'both') await finish('win',false);
    if(mode === 'loss' || mode === 'both') {
      assert.ok(info.goal > 2*info.turns,'每次至少消掉两颗，当前关卡无法走到步数用尽的失败结算');
      await finish('loss',mode==='both');
    }
    return info;
  } catch(e) {
    info.error = e.message;
    throw e;
  } finally {
    info.events = await getEvents().catch(()=>[]);
    await page.evaluate(key => {window[key]?.release(); delete window[key];}, token).catch(()=>{});
    if(dir) fs.writeFileSync(output('hud.json'),JSON.stringify(info,null,2));
  }
}
module.exports = { readJelly, verifyJelly, measureJellyScreenshot };
