'use strict';

// Evaluated only in the isolated game frame. Return primitive numbers, never
// names, asset IDs, arbitrary components or live engine objects. The slot of a
// child in the hierarchy is useful across frames but is NOT an object ID.
function readScene() {
  if (window.parent === window) return 'unknown';
  let cc;
  for (const key of ['cc', 'cclegacy', 'legacyCC']) {
    const candidate = window[key];
    if (typeof candidate?.director?.getScene === 'function') { cc = candidate; break; }
  }
  const scene = cc?.director.getScene();
  if (!scene || !Array.isArray(scene.children)) return 'no-scene';
  const canvas = cc.game?.canvas || globalThis.document?.getElementById?.('GameCanvas');
  if (!canvas) return 'no-canvas';
  const rect = canvas.getBoundingClientRect();
  const right = Math.min(innerWidth, rect.left + rect.width), bottom = Math.min(innerHeight, rect.top + rect.height);
  const left = Math.max(0, rect.left), top = Math.max(0, rect.top);
  if (!(right > left && bottom > top)) return 'hidden';
  let el = canvas;
  for (let i = 0; el && i < 32; i++, el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return 'hidden';
  }
  if (el) return 'unknown';

  const number = n => Number.isFinite(n) && Math.abs(n) <= 1e7 ? Math.round(n * 100) / 100 : null;
  const vec = (x, y, z) => cc.Vec3 ? new cc.Vec3(x, y, z) : { x, y, z };
  const component = (node, type) => node.getComponent?.(cc[type] || 'cc.' + type);
  const valid = c => c && c.isValid !== false && c.enabled !== false && c.enabledInHierarchy !== false;
  const cameras = [], rows = [];
  let partial = false;
  const render = scene.renderScene?.cameras;
  if (Array.isArray(render)) {
    for (let i = 0; i < Math.min(render.length, 8); i++) {
      const camera = render[i], vp = camera?.viewport;
      cameras.push({
        camera, active: !!valid(camera) && camera.node?.activeInHierarchy !== false,
        w: camera?.width || canvas.width, h: camera?.height || canvas.height,
        port: vp ? [vp.x, vp.y, vp.width, vp.height] : [0, 0, 1, 1],
      });
    }
    if (render.length > cameras.length) partial = true;
  } else if (render == null) {
    const size = cc.view?.getVisibleSize?.(), origin = cc.view?.getVisibleOrigin?.();
    if (size) cameras.push({ active: true, w: size.width, h: size.height, port: [0, 0, 1, 1],
      origin: [origin?.x ?? 0, origin?.y ?? 0] });
  }

  // Project all four corners, including rotated or mirrored rectangles.
  // Visibility here is geometric overlap, not pixel coverage or draw order.
  function project(node, ui, w, h) {
    if (!(w > 0 && h > 0) || !cameras.length) return [-1];
    const x = -w * ui.anchorX, y = -h * ui.anchorY;
    if (![x, y].every(Number.isFinite)) return [-1];
    const m = node.worldMatrix;
    const world = (a, b) => m ? vec(m.m00*a + m.m04*b + m.m12, m.m01*a + m.m05*b + m.m13,
      m.m02*a + m.m06*b + m.m14) : ui.convertToWorldSpaceAR?.(vec(a, b, 0));
    const points = [world(x, y), world(x + w, y), world(x + w, y + h), world(x, y + h)];
    const finite = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);
    if (!points.every(finite)) return [-1];
    let unknown = render?.length > cameras.length;
    for (const { camera, active, w, h, origin, port } of cameras) {
      if (!active) continue;
      if (Number.isInteger(camera?.visibility)) {
        if (!Number.isInteger(node.layer)) { unknown = true; continue; }
        if (!(camera.visibility & node.layer)) continue;
      }
      if (!(w > 0 && h > 0) || ![w, h, ...port].every(Number.isFinite) ||
          (!origin && typeof camera?.worldToScreen !== 'function')) { unknown = true; continue; }
      const screen = origin ? points.map(p => ({ x: p.x - origin[0], y: p.y - origin[1] })) :
        points.map(p => camera.worldToScreen(vec(0, 0, 0), p));
      if (!screen.every(finite)) { unknown = true; continue; }
      if (screen.every(p => p.z < 0) || screen.every(p => p.z > 1)) continue;
      const xs = screen.map(p => rect.left + p.x / w * rect.width);
      const ys = screen.map(p => rect.top + (1 - p.y / h) * rect.height);
      const x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys);
      const [u, v, du, dv] = port;
      if (Math.max(x1, left, rect.left + u * rect.width) < Math.min(x2, right, rect.left + (u + du) * rect.width) &&
          Math.max(y1, top, rect.top + (1 - v - dv) * rect.height) < Math.min(y2, bottom, rect.top + (1 - v) * rect.height))
        return [1, ...[x1, y1, x2 - x1, y2 - y1].map(number)];
    }
    return [unknown ? -1 : 0];
  }

  const seen = new Set([scene]), queue = [];
  function enqueue(node, parent, active, hidden, depth) {
    const children = node.children;
    if (!Array.isArray(children)) return;
    if (depth >= 24 && children.length) { partial = true; return; }
    const n = Math.min(children.length, 2048 - queue.length);
    if (n < children.length) partial = true;
    for (let i = 0; i < n; i++) queue.push({ node: children[i], parent, i, active, hidden, depth: depth + 1 });
  }
  const now = () => typeof performance === 'undefined' ? Date.now() : performance.now();
  const start = now();
  enqueue(scene, -1, scene.activeInHierarchy !== false && scene.active !== false, false, 0);
  for (let k = 0; k < queue.length; k++) {
    if (k % 16 === 0 && now() - start >= 12) { partial = true; break; }
    const { node, parent, i, active: inherited, hidden: obscured, depth } = queue[k];
    if (!node || typeof node !== 'object' || seen.has(node)) { partial = true; continue; }
    seen.add(node);
    try {
      const active = inherited && node.isValid !== false && node.active !== false && node.activeInHierarchy !== false;
      const pos = node.position, scale = node.scale, opacity = component(node, 'UIOpacity');
      const sx = scale?.x ?? node.scaleX, sy = scale?.y ?? node.scaleY;
      const hidden = obscured || !active || sx === 0 || sy === 0 || node.opacity === 0 ||
        (valid(opacity) && opacity.opacity === 0);
      const ui = component(node, 'UITransform') || node;
      const w = number(ui.width), h = number(ui.height);
      let projection = [0];
      if (!hidden) {
        try { projection = project(node, ui, w, h); }
        catch { partial = true; projection = [-1]; }
      }
      const geometry = [pos?.x ?? node.x, pos?.y ?? node.y, pos?.z, node.angle ?? node.eulerAngles?.z, w, h, sx, sy];
      rows.push([parent, i, +active, ...geometry.map(number), ...projection]);
      enqueue(node, rows.length - 1, active, hidden, depth);
    } catch { partial = true; }
  }
  const views = cameras.map(({ active, w, h, port, origin }) =>
    [+active, +!!origin, ...[w, h, ...port].map(number)]);
  // One bounded JSON string avoids thousands of per-value protocol wrappers.
  return JSON.stringify({ rows, views, partial });
}

const round = n => Math.round(n * 100) / 100;
const number = n => Number.isFinite(n) && Math.abs(n) <= 1e7 ? round(n) : null;
const index = n => Number.isInteger(n) && n >= 0 && n < 2048;
const flag = n => n === 0 || n === 1;
const counts = () => ({ total: 0, active: 0, visible: 0, unknown: 0 });
function count(group, row) {
  group.total++;
  if (row.active) group.active++;
  if (row.visible === true) group.visible++;
  if (row.visible === null) group.unknown++;
}

// Treat the entire response, including builtins used by the page, as
// untrusted. Reconstruct paths from integer child slots on the host.
function decode({ atMs, actualAtMs, data }) {
  const sample = { atMs, actualAtMs, status: 'unknown', partial: true,
    ...counts(), cameras: [], groups: [], nodes: [] };
  const nodes = new Map(), groups = new Map(), paths = [];
  const state = { sample, nodes, groups };
  if (['no-scene', 'no-canvas', 'hidden', 'timeout'].includes(data)) { sample.status = data; return state; }
  let body;
  try { body = JSON.parse(data); } catch { return state; }
  if (!Array.isArray(body?.rows) || body.rows.length > 2048 || !Array.isArray(body.views) ||
      body.views.length > 8 || typeof body.partial !== 'boolean') return state;
  sample.partial = body.partial;
  for (const view of body.views) {
    if (!Array.isArray(view) || view.length !== 8 || !flag(view[0]) || !flag(view[1])) {
      sample.partial = true; continue;
    }
    const [width, height, ...viewport] = view.slice(2).map(number);
    sample.cameras.push({ active: !!view[0], mode: view[1] ? '2d' : 'camera', width, height, viewport });
  }
  for (let i = 0; i < body.rows.length; i++) {
    const r = body.rows[i];
    if (!Array.isArray(r) || r.length !== (r[11] === 1 ? 16 : 12) || !index(r[1]) ||
        !flag(r[2]) || ![-1, 0, 1].includes(r[11])) { sample.partial = true; continue; }
    const parent = r[0] === -1 ? '0' : index(r[0]) && paths[r[0]];
    const path = parent && parent + '.' + r[1];
    if (!parent || path.split('.').length > 25 || nodes.has(path)) { sample.partial = true; continue; }
    paths[i] = path;
    const [x, y, z, angle, width, height, scaleX, scaleY] = r.slice(3, 11).map(number);
    const row = { path, active: !!r[2], visible: r[11] === -1 ? null : !!r[11],
      x, y, z, angle, width, height, scaleX, scaleY };
    if (row.visible) {
      const box = r.slice(12).map(number);
      if (row.active && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0) row.screen = box;
      else { sample.partial = true; row.visible = null; }
    }
    if (!groups.has(parent)) groups.set(parent, { path: parent, ...counts() });
    count(groups.get(parent), row);
    nodes.set(path, row);
    count(sample, row);
  }
  if (nodes.size || (!body.rows.length && !sample.partial)) sample.status = 'scene';
  state.complete = !sample.partial;
  return state;
}

function fit(rows, limit) {
  const out = [];
  for (const row of rows) {
    if ((limit -= JSON.stringify(row).length + 1) < 0) break;
    out.push(row);
  }
  return out;
}

function compare(a, b, budget) {
  const { sample: before } = a, { sample: after } = b;
  // Do not infer structural changes from a truncated traversal. The detail
  // budget is applied after traversal and does not limit comparisons.
  const partial = !a.complete || !b.complete;
  const t = { fromMs: before.atMs, toMs: after.atMs, fromActualMs: before.actualAtMs, toActualMs: after.actualAtMs,
    partial, added: partial ? null : 0, removed: partial ? null : 0, activated: 0, deactivated: 0,
    shown: 0, hidden: 0, moved: 0, rotated: 0, resized: 0 };
  const groups = [], changes = [];
  const paths = partial ? [] : new Set([...a.groups.keys(), ...b.groups.keys()]);
  for (const path of paths) {
    const p = a.groups.get(path), q = b.groups.get(path);
    const delta = { path };
    for (const key of Object.keys(counts())) delta[key] = (q?.[key] || 0) - (p?.[key] || 0);
    if (delta.total || delta.active || delta.visible || delta.unknown) groups.push(delta);
  }
  for (const path of new Set([...a.nodes.keys(), ...b.nodes.keys()])) {
    const p = a.nodes.get(path), q = b.nodes.get(path);
    if (!p || !q) {
      if (!partial) {
        const state = p ? 'removed' : 'added';
        t[state]++;
        changes.push({ path, state });
      }
      continue;
    }
    const change = { path };
    if (p.active !== q.active) { t[q.active ? 'activated' : 'deactivated']++; change.active = q.active; }
    if (p.visible !== q.visible) {
      if (p.visible !== null && q.visible !== null) t[q.visible ? 'shown' : 'hidden']++;
      change.visible = q.visible;
    }
    for (const key of ['x', 'y', 'z', 'angle', 'width', 'height', 'scaleX', 'scaleY']) {
      if (p[key] === null || q[key] === null || p[key] === q[key]) continue;
      const delta = q[key] - p[key];
      const value = key === 'angle' ? ((delta % 360 + 540) % 360) - 180 : delta;
      if (round(value)) change[key] = round(value);
    }
    if (change.x || change.y || change.z) t.moved++;
    if (change.angle) t.rotated++;
    if (change.width || change.height || change.scaleX || change.scaleY) t.resized++;
    if (Object.keys(change).length > 1) changes.push(change);
  }
  const priority = d => 'active' in d ? 4 : d.state ? 3 : 'visible' in d ? 2 : 1;
  changes.sort((p, q) => priority(q) - priority(p));
  groups.sort((p, q) => Math.abs(q.total) - Math.abs(p.total) || Math.abs(q.active) - Math.abs(p.active));
  t.groups = fit(groups, budget * .4);
  t.changes = fit(changes, budget * .6);
  t.omittedGroups = groups.length - t.groups.length;
  t.omittedChanges = changes.length - t.changes.length;
  t.partial ||= !!(t.omittedGroups || t.omittedChanges);
  return t;
}

function report(frames, overflow) {
  const samples = [], transitions = [];
  // Only ASCII fields are admitted into detail tables. Keep space for per-frame
  // counters, cameras, timestamps and the fixed localized explanation.
  const budget = Math.floor(208 * 1024 / Math.max(1, frames.length));
  let prev, observedFrames = 0, peakNodes = 0, peakActive = 0, peakVisible = 0;
  let partial = !frames.length || overflow;
  for (const frame of frames) {
    const state = decode(frame), { sample, groups, nodes } = state;
    samples.push(sample);
    partial ||= sample.partial;
    if (sample.status !== 'scene') { prev = null; continue; }
    observedFrames++;
    peakNodes = Math.max(peakNodes, sample.total);
    peakActive = Math.max(peakActive, sample.active);
    peakVisible = Math.max(peakVisible, sample.visible);
    const transition = prev && compare(prev, state, budget * .25);
    if (transition) transitions.push(transition);
    const changed = new Set(transition?.changes.map(d => d.path));
    const parents = [...groups.values()].sort((p, q) =>
      Number(q.path === '0') - Number(p.path === '0') || q.total - p.total);
    const rank = n => changed.has(n.path) ? 5 : n.path.lastIndexOf('.') === 1 ? 4 : n.visible ? 3 : n.active ? 2 : 1;
    const ordered = [...nodes.values()].sort((p, q) => rank(q) - rank(p));
    sample.groups = fit(parents, budget * .2);
    sample.nodes = fit(ordered, budget * .55);
    sample.omittedGroups = groups.size - sample.groups.length;
    sample.omittedNodes = nodes.size - sample.nodes.length;
    sample.partial ||= !!(sample.omittedGroups || sample.omittedNodes);
    partial ||= sample.partial || !!transition?.partial;
    prev = state;
  }
  const observed = observedFrames > 0;
  const summary = { frames: frames.length, observedFrames, peakNodes, peakActive, peakVisible };
  const reason = observed ? '已读取 ' + observedFrames + ' 帧公开 Cocos 场景。可见只表示投影范围相交。' +
    (partial ? '部分时刻、节点或差异明细缺失。' : '') : '未能读取可见画布中的公开 Cocos 场景，节点状态未知。';
  return { observed, reason, partial, samples, transitions, summary };
}

function createTelemetry() {
  const frames = [];
  let overflow = false, timedOut = false;
  return {
    async sample(child, atMs, actualAtMs = atMs) {
      if (frames.length >= 16) { overflow = true; return; }
      const frame = { atMs: number(atMs), actualAtMs: number(actualAtMs), data: 'unknown' };
      frames.push(frame);
      if (timedOut) { frame.data = 'timeout'; return; }
      let timer;
      try {
        const data = await Promise.race([
          child.evaluate(readScene),
          new Promise(resolve => { timer = setTimeout(() => { timedOut = true; resolve('timeout'); }, 220); }),
        ]);
        if (typeof data === 'string' && data.length <= 384 * 1024) frame.data = data;
      } catch { /* A detached or inaccessible frame does not break screenshots. */ }
      finally { clearTimeout(timer); }
    },
    result() { return report(frames, overflow); },
  };
}

module.exports = { createTelemetry };
