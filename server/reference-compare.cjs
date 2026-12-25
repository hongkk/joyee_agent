'use strict';
const { setImmediate: yieldNow } = require('node:timers/promises');
const png = require('./reference-compare-png.cjs');

const MAX_FRAMES = 16, MAX_SIDE = 320, MAX_ROWS = 6;
const regionNames = ['左上', '上方中央', '右上', '左侧中部', '中央', '右侧中部', '左下', '下方中央', '右下'];
const round = n => Math.round(n * 100) / 100;
const pct = (part, whole) => whole ? round(100 * part / whole) : 0;
const regionAt = (x, y, w, h) => 3 * Math.floor(3 * y / h) + Math.floor(3 * x / w);
const luma = (p, i) => 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
const dimensions = ({ width, height }) => ({ width, height });

function gridFor({ width, height }) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

// Box-average each target pixel in source coordinates, including fractional
// coverage. Preserve the aspect ratio and keep padding out of the image data.
async function normalize(source, { width, height }, signal) {
  const { width: sw, height: sh, rgb: src } = source;
  const fit = Math.min(width / sw, height / sh);
  const w = Math.max(1, Math.round(sw * fit)), h = Math.max(1, Math.round(sh * fit));
  const ox = (width - w) >> 1, oy = (height - h) >> 1;
  const rgb = Buffer.alloc(width * height * 3, 25), mask = new Uint8Array(width * height);
  const sums = [0, 0, 0];
  for (let y = 0; y < h; y++) {
    if (!(y % 16)) {
      await yieldNow();
      signal?.throwIfAborted();
    }
    const top = y * sh / h, bottom = (y + 1) * sh / h;
    for (let x = 0; x < w; x++) {
      const left = x * sw / w, right = (x + 1) * sw / w;
      let r = 0, g = 0, b = 0;
      for (let sy = Math.floor(top); sy < bottom; sy++) {
        const dy = Math.min(sy + 1, bottom) - Math.max(sy, top);
        for (let sx = Math.floor(left); sx < right; sx++) {
          const area = dy * (Math.min(sx + 1, right) - Math.max(sx, left)), j = 3 * (sw * sy + sx);
          r += src[j] * area;
          g += src[j + 1] * area;
          b += src[j + 2] * area;
        }
      }
      const area = (bottom - top) * (right - left), i = (oy + y) * width + ox + x;
      mask[i] = 1;
      sums[0] += rgb[3 * i] = Math.round(r / area);
      sums[1] += rgb[3 * i + 1] = Math.round(g / area);
      sums[2] += rgb[3 * i + 2] = Math.round(b / area);
    }
  }
  const [r, g, b] = sums.map(v => v / (w * h));
  let detail = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] && Math.max(Math.abs(rgb[3 * i] - r), Math.abs(rgb[3 * i + 1] - g),
      Math.abs(rgb[3 * i + 2] - b)) >= 14) detail++;
  }
  if (detail < Math.max(4, w * h * 0.003)) throw new Error('画面空白或近乎纯色，请确认已加载并重新截图');
  return { width, height, rgb, mask, original: dimensions(source) };
}

function regionReport(zone) {
  const { name, count, missing, sum, changed, ref, act } = zone;
  const color = channels => changed ? '#' + channels.map(v => Math.round(v / changed).toString(16).padStart(2, '0')).join('') : null;
  const brightness = changed ? Math.round((luma(act, 0) - luma(ref, 0)) / changed) : 0;
  const hint = missing > changed ? '先校准画布宽高比与安全区' :
    Math.abs(brightness) > 18 ? '作品偏' + (brightness > 0 ? '亮，请调暗' : '暗，请提亮') :
    changed ? '核对主体位置、大小与配色' : '核对细节与抗锯齿';
  return { name, changedPct: pct(changed + missing, count), unmatchedPct: pct(missing, count),
    meanAbsRGB: round(sum / Math.max(1, count - missing)), referenceColor: color(ref), actualColor: color(act), hint };
}

function difference(reference, actual) {
  const { width, height, rgb: a } = reference, b = actual.rgb;
  const rgb = Buffer.alloc(a.length, 21);
  const zones = regionNames.map(name => ({ name, count: 0, sum: 0, changed: 0, missing: 0, ref: [0,0,0], act: [0,0,0] }));
  const cells = Array.from({ length: 64 }, (_, index) => ({ index, count: 0, changed: 0, sum: 0 }));
  let total = 0, overlap = 0, changed = 0, sum = 0, structureSum = 0, weights = 0;
  // Local luminance SSIM on 8x8 tiles. Give textured tiles more weight so a
  // large flat background cannot hide a missing object or a shifted label.
  for (let ty = 0; ty < height; ty += 8) for (let tx = 0; tx < width; tx += 8) {
    let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
    for (let y = ty; y < Math.min(ty + 8, height); y++) for (let x = tx; x < Math.min(tx + 8, width); x++) {
      const i = y * width + x, j = 3 * i;
      if (!reference.mask[i] && !actual.mask[i]) continue;
      const zone = zones[regionAt(x, y, width, height)];
      total++;
      zone.count++;
      if (!reference.mask[i] || !actual.mask[i]) {
        zone.missing++;
        rgb[j] = (x + y) % 12 < 6 ? 184 : 108;
        rgb[j + 1] = 45; rgb[j + 2] = 178;
        continue;
      }
      const la = luma(a, j), lb = luma(b, j);
      n++; sa += la; sb += lb; aa += la * la; bb += lb * lb; ab += la * lb;
      const d = (Math.abs(a[j] - b[j]) + Math.abs(a[j + 1] - b[j + 1]) + Math.abs(a[j + 2] - b[j + 2])) / 3;
      overlap++; sum += d; zone.sum += d;
      const cell = cells[8 * Math.floor(y * 8 / height) + Math.floor(x * 8 / width)];
      cell.count++; cell.sum += d;
      if (d >= 16) {
        zone.changed++; changed++; cell.changed++;
        for (let c = 0; c < 3; c++) {
          zone.ref[c] += a[j + c];
          zone.act[c] += b[j + c];
        }
      }
      // Muted reference underneath the heatmap. Warm colours mark RGB error,
      // purple hatching marks parts unavailable in one of the two viewports.
      const base = 14 + la * 0.27, intensity = Math.min(1, d / 32);
      rgb[j] = base + (255 - base) * intensity;
      rgb[j + 1] = base * (1 - intensity) + (195 - 160 * Math.min(1, d / 100)) * intensity;
      rgb[j + 2] = (base + 12) * (1 - intensity) + 34 * intensity;
    }
    if (!n) continue;
    const ma = sa / n, mb = sb / n, variance = Math.max(0, (aa + bb) / n - ma * ma - mb * mb);
    const weight = n * (1 + Math.sqrt(variance) / 8);
    const ssim = (2 * ma * mb + 6.5025) / (ma * ma + mb * mb + 6.5025) *
      (2 * (ab / n - ma * mb) + 58.5225) / (variance + 58.5225);
    structureSum += weight * Math.max(0, Math.min(1, ssim));
    weights += weight;
  }
  const mean = sum / overlap, structure = structureSum / weights, missing = total - overlap;
  const global = 0.4 * Math.max(0, 1 - mean / 128) + 0.35 * structure + 0.25 * (1 - changed / overlap);
  // A changed score, button or end-state label can occupy a tiny part of the
  // screen. Surface the worst 1/8 by 1/8 patch separately from the nine zones.
  const severity = c => c.count ? (c.changed / c.count + Math.min(1, c.sum / c.count / 96)) / 2 : 0;
  const spot = cells.reduce((a, b) => severity(a) >= severity(b) ? a : b);
  const similarity = 0.78 * global + 0.22 * (1 - severity(spot));
  const focus = { xPct: (spot.index % 8) * 12.5, yPct: Math.floor(spot.index / 8) * 12.5,
    sizePct: 12.5, changedPct: pct(spot.changed, spot.count), meanAbsRGB: round(spot.sum / Math.max(1, spot.count)) };
  const regions = zones.filter(z => z.count).map(regionReport)
    .sort((u, v) => v.changedPct + v.meanAbsRGB - u.changedPct - u.meanAbsRGB);
  const worst = regions[0], changedPct = pct(changed + missing, total);
  const local = focus.changedPct >= 15 && focus.changedPct > 3 * changedPct && !missing;
  const hint = local ? '局部差异集中在横向 ' + focus.xPct + '%–' + (focus.xPct + 12.5) +
    '%、纵向 ' + focus.yPct + '%–' + (focus.yPct + 12.5) + '%，请核对文字、数字、图标及操作后的状态' :
    !missing && mean < 2 && structure > 0.98 ? '细小差异请先检查缩放、字体渲染和抗锯齿' : worst.hint;
  const summary = !sum && !missing ? '归一化后像素一致。' : !changed && !missing ?
    '各像素均未达到明显变化阈值，平均 RGB 差 ' + round(mean) + '，结构分 ' + round(100 * structure) +
      '。' + (mean < 2 ? '可检查字体渲染和抗锯齿。' : '核对整体明暗和色调。') :
    '差异面积 ' + (changedPct || '不足 0.01') + '%，平均 RGB 差 ' + round(mean) + '，结构分 ' + round(100 * structure) +
    '。' + worst.name + '差异最集中（' + worst.changedPct + '%）' +
    (worst.referenceColor && !worst.unmatchedPct ? '，差异像素均色从参考 ' + worst.referenceColor + ' 变为作品 ' + worst.actualColor : '') +
    '。' + hint + '。';
  return { score: !sum && !missing ? 100 : Math.min(99.99, round(100 * similarity * overlap / total)),
    summary, meanAbsRGB: round(mean), structure: round(100 * structure), changedPct, unmatchedPct: pct(missing, total),
    regions, focus, local, heat: { width, height, rgb } };
}

// Compare the signed change in each RGB channel. The same region changing
// in the opposite direction should score lower than a correctly timed move.
function transition(previous, next) {
  const { width, height } = next.reference;
  const a = previous.reference, b = next.reference, c = previous.actual, d = next.actual;
  let used = 0, ref = 0, act = 0, shared = 0, energy = 0;
  const refZones = Array(9).fill(0), actZones = Array(9).fill(0);
  for (let i = 0; i < width * height; i++) {
    if (!(a.mask[i] && b.mask[i] && c.mask[i] && d.mask[i])) continue;
    used++;
    let dr = 0, da = 0, same = 0;
    for (let j = 3 * i; j < 3 * i + 3; j++) {
      const r = b.rgb[j] - a.rgb[j], t = d.rgb[j] - c.rgb[j];
      const x = Math.max(0, Math.abs(r) - 12), y = Math.max(0, Math.abs(t) - 12);
      dr += x; da += y;
      if (r * t > 0) same += Math.min(x, y);
    }
    if (dr < 30 && da < 30) continue;
    const zone = regionAt(i % width, Math.floor(i / width), width, height);
    if (dr >= 30) { ref++; refZones[zone]++; }
    if (da >= 30) { act++; actZones[zone]++; }
    shared += 2 * same;
    energy += dr + da;
  }
  const threshold = Math.max(3, used * 0.001);
  const referenceMoved = ref >= threshold, actualMoved = act >= threshold;
  const most = (zones, count) => count > used * 0.75 ? '大部分画面' : regionNames[zones.indexOf(Math.max(...zones))];
  const score = !referenceMoved && !actualMoved ? null : !referenceMoved || !actualMoved ? 0 : pct(shared, energy);
  const hint = score === null ? '双方均无明显变化，无法判断交互。' :
    !actualMoved ? '作品近乎静止，请检查输入命中、状态切换和动画启动时机。' :
    !referenceMoved ? '参考近乎静止，请检查作品是否提前切换或有额外动画。' :
    score < 75 ? '核对运动方向、位置、速度与转场时机。' : '画面变化较接近。';
  const summary = previous.atMs + '–' + next.atMs + ' ms 参考变化 ' + pct(ref, used) + '%' +
    (referenceMoved ? '（' + most(refZones, ref) + '）' : '') + '，作品变化 ' + pct(act, used) + '%' +
    (actualMoved ? '（' + most(actZones, act) + '）' : '') + '。' + hint;
  return { fromMs: previous.atMs, atMs: next.atMs, score, summary, referenceChangedPct: pct(ref, used),
    actualChangedPct: pct(act, used), referenceMoved, actualMoved };
}

function summarizeMotion(transitions) {
  const active = transitions.filter(t => t.score !== null).sort((a, b) => a.score - b.score);
  return { transitions, score: active.length ? round(active.reduce((s, t) => s + t.score, 0) / active.length) : null,
    summary: active[0]?.summary || (transitions.length ? '双方均无明显帧间变化，无法判断交互。' : '缺少连续有效帧，仅评估静态画面。') };
}

async function sheet(frames, motion) {
  const selected = new Set([frames[0], frames.at(-1), frames.reduce((a, b) => a.score < b.score ? a : b)]);
  const worst = motion.transitions.filter(t => t.score !== null).sort((a, b) => a.score - b.score)[0];
  if (worst) for (const frame of frames) if ([worst.fromMs, worst.atMs].includes(frame.atMs)) selected.add(frame);
  for (let i = 1; i < MAX_ROWS - 1 && selected.size < MAX_ROWS; i++) {
    selected.add(frames[Math.round(i * (frames.length - 1) / (MAX_ROWS - 1))]);
  }
  const rows = frames.filter(f => selected.has(f));
  const { width: w, height: h } = rows[0].reference;
  const gap = 4, width = 3 * w + gap * 4, height = (h + gap) * rows.length + gap;
  const rgb = Buffer.alloc(3 * width * height, 9);
  rows.forEach(({ reference, actual, heat }, row) => {
    [reference, actual, heat].forEach((pic, column) => {
      const offset = (row * (h + gap) + gap) * width + column * (w + gap) + gap;
      for (let y = 0; y < h; y++) pic.rgb.copy(rgb, 3 * (offset + y * width), 3 * w * y, 3 * w * (y + 1));
    });
  });
  return { contactSheet: await png.encode({ width, height, rgb }), contactSheetTimes: rows.map(r => r.atMs) };
}

function indexFrames(frames, label, warnings) {
  const map = new Map();
  for (const frame of frames) {
    const time = frame?.atMs;
    if (!Number.isFinite(time) || time < 0 || time > Number.MAX_SAFE_INTEGER) {
      warnings.push(label + '缺少有效的毫秒时间戳。');
      continue;
    }
    if (map.has(time)) {
      warnings.push(label + '在 ' + time + ' ms 有重复帧，无法唯一配对。');
      map.set(time, null);
    } else map.set(time, frame);
  }
  return map;
}

function insufficient(warnings) {
  return { score: 0, usable: false, requiresReview: true, summary: '参考对比证据不足。' + warnings[0], warnings,
    pairs: [], motion: summarizeMotion([]) };
}

async function compareFrames(reference, actual, { signal } = {}) {
  signal?.throwIfAborted();
  if (![reference, actual].every(group => Array.isArray(group) && group.length && group.length <= MAX_FRAMES)) {
    return insufficient(['参考与作品各需 1 到 ' + MAX_FRAMES + ' 帧。']);
  }
  // Fail a batch over budget before inflating its first frame. Bad individual
  // headers still go through the per-timestamp warning path below.
  let pixels = 0, bytes = 0;
  for (const frame of [...reference, ...actual]) {
    if (!Buffer.isBuffer(frame?.bytes)) continue;
    bytes += frame.bytes.length;
    try {
      const { width, height } = png.inspect(frame.bytes);
      pixels += width * height;
    } catch { /* Reported together with the timestamp during decoding. */ }
    if (pixels > 96e6 || bytes > 64 * 1024 ** 2) return insufficient(['本轮截图合计超过 9600 万像素或 64 MiB，请减少抽帧或缩小尺寸。']);
  }
  const warnings = [], frames = [], pairs = [], transitions = [];
  const refs = indexFrames(reference, '参考', warnings), shots = indexFrames(actual, '作品', warnings);
  const times = [...new Set([...refs.keys(), ...shots.keys()])].sort((a, b) => a - b);
  let grid, previous;
  for (const atMs of times) {
    signal?.throwIfAborted();
    const ref = refs.get(atMs), shot = shots.get(atMs);
    if (!ref || !shot) {
      if (ref === undefined || shot === undefined) warnings.push(atMs + ' ms 缺少' + (ref ? '作品' : '参考') + '帧。');
      previous = null;
      continue;
    }
    let label = '参考', a, b;
    try {
      for (const source of [ref, shot]) {
        const decoded = await png.decode(source.bytes, signal);
        const normalized = await normalize(decoded, grid || a || gridFor(decoded), signal);
        if (!a) {
          a = normalized;
          label = '作品';
        } else b = normalized;
      }
    } catch (error) {
      signal?.throwIfAborted();
      warnings.push(atMs + ' ms ' + label + '帧无效。' + (error.code ? 'PNG 解压失败，请重新截图。' : error.message));
      previous = null;
      continue;
    }
    grid ??= dimensions(a);
    const { heat, ...metrics } = difference(a, b);
    const frame = { atMs, reference: a, actual: b, heat, score: metrics.score };
    if (previous) transitions.push(transition(previous, frame));
    const heatmap = await png.encode(heat);
    pairs.push({ atMs, ...metrics, referenceSize: a.original, actualSize: b.original, heatmap });
    frames.push(frame);
    previous = frame;
  }
  signal?.throwIfAborted();
  if (!pairs.length) return insufficient(warnings.length ? warnings : ['没有同时间点的有效截图。']);
  const usable = !warnings.length;
  const motion = summarizeMotion(transitions);
  const worst = pairs.reduce((a, b) => a.score <= b.score ? a : b);
  const visualScore = round(0.65 * pairs.reduce((sum, p) => sum + p.score, 0) / pairs.length + 0.35 * worst.score);
  const combined = motion.score === null ? visualScore : 0.65 * visualScore + 0.35 * motion.score;
  const expected = Math.max(reference.length, actual.length, times.length);
  const score = round(usable ? combined : Math.min(60, combined * pairs.length / expected));
  const local = pairs.some(p => p.local);
  const motionMismatch = transitions.some(t => t.score !== null && t.score < 50);
  const requiresReview = !usable || local || motionMismatch;
  if (local) warnings.push('部分帧出现明显局部差异，请放大核对文字、计数或结算状态。');
  if (pairs.some(p => p.unmatchedPct > 2)) warnings.push('宽高比不同，已等比居中。紫色斜纹为单侧画面，请核对预览尺寸和方向。');
  if (transitions.length && motion.score === null) warnings.push(motion.summary);
  if (transitions.some(t => t.referenceMoved && !t.actualMoved)) warnings.push('参考画面发生变化时，作品有区间近乎静止。');
  const summary = (usable ? '' : '证据不完整，请重采缺失或无效帧。') + '有效对照 ' + pairs.length + '/' + expected +
    '，' + worst.atMs + ' ms ' + worst.summary + motion.summary + '评分仅描述采样画面，不能验证玩法。';
  const contact = await sheet(frames, motion);
  signal?.throwIfAborted();
  return { score, visualScore, usable, requiresReview, summary, warnings, pairs, motion, grid, ...contact };
}

module.exports = { compareFrames };
