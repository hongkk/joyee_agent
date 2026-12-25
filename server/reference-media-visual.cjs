'use strict';

// Normalized sampling grid. Coordinates throughout are fractions of the
// picture, independent of source orientation and exported PNG dimensions.
const gridWidth = 72, gridHeight = 45, total = gridWidth * gridHeight;
const zones = ['左上','上中','右上','左中','中央','右中','左下','下中','右下'];
const zone = (x,y) => Math.floor(y * 3) * 3 + Math.floor(x * 3);
const hex = rgb => '#' + rgb.map(v => Math.round(v).toString(16).padStart(2,'0')).join('').toUpperCase();
const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const percent = x => Math.round(x * 1000) / 10;
const delta = (a,i,b,j) => Math.max(Math.abs(a[i]-b[j]),Math.abs(a[i+1]-b[j+1]),
  Math.abs(a[i+2]-b[j+2]),Math.abs(a[i+3]-b[j+3]));

function describe(data) {
  const bins = new Map(), edges = new Array(9).fill(0);
  const rows = Array.from({ length:3 }, () => [0,0,0,0]);
  let opacity = 0;
  for (let i = 0; i < data.length; i += 4) {
    const x = ((i/4) % gridWidth + .5) / gridWidth;
    const y = (Math.floor(i/4/gridWidth) + .5) / gridHeight;
    const area = zone(x,y);
    if ((i % (gridWidth*4) && delta(data,i,data,i-4) >= 44) ||
        (i >= gridWidth*4 && delta(data,i,data,i-gridWidth*4) >= 44)) edges[area]++;
    const alpha = data[i+3] / 255;
    if (alpha === 0) continue;
    opacity += alpha;
    const key = (data[i] >> 4) * 256 + (data[i+1] >> 4) * 16 + (data[i+2] >> 4);
    let bin = bins.get(key);
    if (!bin) bins.set(key, bin = { n:0, rgb:[0,0,0], x:0, y:0 });
    const row = rows[Math.floor(y * 3)];
    row[3] += alpha;
    bin.n += alpha;
    bin.x += alpha * x;
    bin.y += alpha * y;
    for (let c=0;c<3;c++) {
      row[c] += data[i+c] * alpha;
      bin.rgb[c] += data[i+c] * alpha;
    }
  }
  const colors = [];
  for (const bin of [...bins.values()].sort((a,b) => b.n - a.n)) {
    if (colors.length >= 3 && bin.n < opacity * .005) break;
    const rgb = bin.rgb.map(v => v / bin.n);
    if (colors.some(c => distance(c.rgb,rgb) < 40)) continue;
    colors.push({ rgb, hex:hex(rgb), fraction:bin.n / opacity, x:bin.x / bin.n, y:bin.y / bin.n });
    if (colors.length === 6) break;
  }
  const strongest = Math.max(...edges);
  const composition = {
    bands: rows.map(row => row[3] ? hex(row.slice(0,3).map(v => v/row[3])) : '透明'),
    detail: strongest > 2 ? zones[edges.indexOf(strongest)] : '',
    opacity: percent(opacity / total),
  };
  return { colors, palette:colors.map(c => c.hex), composition };
}

function combinedPalette(frames) {
  const palette = [];
  // Consider each frame's most prevalent color before less frequent accents.
  // A one-level codec fluctuation should not use a separate swatch.
  for (let i=0;i<6;i++) for (const frame of frames) {
    const color = frame.palette[i];
    if (!color) continue;
    const rgb = Buffer.from(color.slice(1),'hex');
    if (!palette.some(c => distance(c,rgb) < 36)) palette.push(rgb);
    if (palette.length === 8) return palette.map(rgb => hex([...rgb]));
  }
  return palette.map(rgb => hex([...rgb]));
}

function difference(a,b) {
  let changed = 0, strength = 0, x = 0, y = 0;
  for (let i=0; i<a.length; i+=4) {
    const d = delta(a,i,b,i);
    if (d < 30) continue;
    strength += d;
    changed++;
    x += ((i/4) % gridWidth + .5) / gridWidth;
    y += (Math.floor(i/4/gridWidth) + .5) / gridHeight;
  }
  const fraction = changed / total, intensity = strength / total / 255;
  return {
    changedPct:percent(fraction),
    area:changed ? zones[zone(x/changed,y/changed)] : '',
    possibleCut:fraction > .55 && intensity > .12,
    score:(fraction + intensity) / 2,
  };
}

// Describe a displacement only for a similarly sized color cluster in both
// images. This says nothing about the identity of the moving object or input.
function motion(from,to) {
  const candidates = [];
  for (const a of from) {
    if (a.fraction < .008 || a.fraction > .32) continue;
    const b = to.find(c => distance(a.rgb,c.rgb) < 22 && Math.abs(c.fraction/a.fraction-1) < .45);
    if (!b) continue;
    const dx = b.x - a.x, dy = b.y - a.y;
    if (Math.hypot(dx,dy) < .06) continue;
    candidates.push({ color:a.hex, dxPct:percent(dx), dyPct:percent(dy),
      weight:a.fraction * Math.hypot(dx,dy) });
  }
  candidates.sort((a,b) => b.weight-a.weight);
  if (!candidates.length) return null;
  const {color,dxPct,dyPct} = candidates[0];
  return {color,dxPct,dyPct};
}

// Probe at most 49 instants. Prefer changes, keeping temporal coverage and
// retaining both endpoints even when the clip is predominantly static.
function schedule(durationMs) {
  const count = Math.min(12, 4 + Math.floor(Math.log2(1 + durationMs / 1000)));
  const intervals = Math.min(durationMs, 48, Math.max(2*count, Math.ceil(durationMs/250)));
  const times = Array.from({length:intervals},(_,i) => Math.round(durationMs*i/intervals));
  // In canvas recordings the last frame may start less than 1 ms before
  // the reported end. The decoder maps this label to its exact endpoint.
  times.push(durationMs);
  return { count:Math.min(count,times.length), times };
}

function select(samples,count) {
  if (samples.length <= count) return samples;
  const selected = [samples[0],samples.at(-1)];
  const duration = samples.at(-1).atMs;
  const peak = Math.max(.01, ...samples.map(s => s.change?.score || 0));
  while (selected.length < count) {
    let best, max = -1;
    for (const sample of samples) {
      const gap = Math.min(...selected.map(s => Math.abs(s.atMs - sample.atMs))) / duration;
      if (!gap) continue;
      const score = gap * (1 + 3 * Math.sqrt(sample.change.score / peak)) + (sample.change.possibleCut ? .35 : 0);
      if (score > max) { best = sample; max = score; }
    }
    selected.push(best);
  }
  return selected.sort((a,b) => a.atMs - b.atMs);
}

module.exports = { gridWidth, gridHeight, describe, combinedPalette, difference, motion, schedule, select };
