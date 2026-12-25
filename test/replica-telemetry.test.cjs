'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createTelemetry } = require('../server/replica-telemetry.cjs');

// No browser or attachment. Execute only the platform's fixed reader in a
// synthetic realm exposing a small, instrumentable public Cocos surface.
function node(x = 40, y = 50, options = {}) {
  const { width = 20, height = 10, opacity, ...rest } = options;
  return {
    children: [], layer: 1, active: true, activeInHierarchy: true,
    position: { x, y, z: 0 }, angle: 0, scale: { x: 1, y: 1 },
    worldMatrix: { m00: 1, m01: 0, m02: 0, m04: 0, m05: 1, m06: 0, m12: x, m13: y, m14: .5 },
    getComponent(type) {
      if (type === 'cc.UITransform') return { width, height, anchorX: .5, anchorY: .5 };
      if (type === 'cc.UIOpacity' && opacity !== undefined) return { opacity };
    },
    ...rest,
  };
}
function game(children, options = {}) {
  const { key = 'cc', camera, rect, style, legacy, noCanvas, noScene, topLevel, now = () => 0 } = options;
  const canvas = noCanvas ? null : { width: 200, height: 200,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100, ...rect }) };
  const render = { width: 200, height: 200, visibility: 1,
    worldToScreen(out, p) { return Object.assign(out, p); }, ...camera };
  const scene = noScene ? null : { children,
    renderScene: legacy ? undefined : { cameras: options.cameras || [render] } };
  const cc = { game: { canvas }, director: { getScene: () => scene }, view: legacy };
  const window = { [key]: cc };
  if (topLevel) window.parent = window;
  const context = { window, document: { getElementById: () => canvas }, innerWidth: 100, innerHeight: 100,
    performance: { now }, getComputedStyle: () => style || {} };
  return {
    evaluate(fn) {
      return vm.runInNewContext('(' + fn.toString() + ')()', context, { timeout: 1000 });
    },
  };
}

test('direct child groups, real timestamps, geometric boxes and pose changes share the same numeric paths', async () => {
  const observer = createTelemetry();
  await observer.sample(game([node(10, 20, { children: [node(40, 50, { angle: 179 }), node(120, 30, { active: false })] })]), 0, 41);
  await observer.sample(game([node(10, 20, { children: [
    node(43.624, 49, { width: 30, angle: -179, scale: { x: -1, y: 1 } }), node(120, 30), node(),
  ] })]), 500, 564);
  await observer.sample(game([node(10, 20, { active: false, children: [node()] })]), 920);
  const report = observer.result(), [a, b, c] = report.samples, [first, second] = report.transitions;
  assert.equal(report.observed, true);
  assert.equal(report.partial, false);
  assert.deepEqual(report.summary, { frames: 3, observedFrames: 3, peakNodes: 4, peakActive: 4, peakVisible: 4 });
  assert.equal(a.actualAtMs, 41);
  assert.equal(b.actualAtMs, 564);
  assert.equal(c.actualAtMs, 920);
  assert.deepEqual(a.groups[0], { path: '0', total: 1, active: 1, visible: 1, unknown: 0 });
  assert.deepEqual(a.groups[1], { path: '0.0', total: 2, active: 1, visible: 1, unknown: 0 });
  assert.deepEqual(a.nodes.find(n => n.path === '0.0.0').screen, [15, 72.5, 10, 5]);
  assert.equal(a.nodes.find(n => n.path === '0.0.1').visible, false);
  assert.deepEqual(first.groups, [{ path: '0.0', total: 1, active: 2, visible: 2, unknown: 0 }]);
  assert.deepEqual(first.changes.find(r => r.path === '0.0.0'),
    { path: '0.0.0', x: 3.62, y: -1, angle: 2, width: 10, scaleX: -2 });
  assert.deepEqual(first.changes.find(r => r.path === '0.0.1'), { path: '0.0.1', active: true, visible: true });
  assert.deepEqual(first.changes.find(r => r.path === '0.0.2'), { path: '0.0.2', state: 'added' });
  assert.deepEqual([first.fromMs, first.toMs, first.fromActualMs, first.toActualMs], [0, 500, 41, 564]);
  assert.deepEqual([first.activated, first.shown, first.added, first.moved, first.rotated, first.resized], [1, 1, 1, 1, 1, 1]);
  assert.deepEqual([second.deactivated, second.hidden, second.removed, c.active, c.visible], [2, 2, 2, 0, 0]);
});

test('inherited opacity, masks, clipping, mirrors, projected depth and unavailable geometry are distinct', async () => {
  const observer = createTelemetry();
  const child = node(), mirrored = node(-2, 30);
  mirrored.worldMatrix.m00 = -1;
  const deep = node();
  deep.worldMatrix.m14 = 2;
  const nodes = [
    node(40, 50, { opacity: 0, children: [child] }), node(40, 50, { layer: 2 }),
    node(40, 50, { scale: { x: 0, y: 1 } }), node(-40, 90), deep, mirrored,
    node(40, 50, { width: 0 }), node(40, 50, { worldMatrix: null }),
  ];
  await observer.sample(game(nodes, { key: 'legacyCC' }), 0);
  await observer.sample(game([node()], { camera: { enabled: false } }), 10);
  await observer.sample(game([node()], { camera: { viewport: { x: .5, y: 0, width: .5, height: 1 } } }), 20);
  await observer.sample(game([node()], { rect: { left: -50 } }), 30);
  await observer.sample(game([node()], { cameras: [] }), 40);
  await observer.sample(game([node()], { camera: { worldToScreen: null } }), 50);
  const [a, b, c, d, e, f] = observer.result().samples;
  assert.deepEqual([a.total, a.active, a.visible, a.unknown], [9, 9, 1, 2]);
  assert.deepEqual(a.nodes.find(n => n.visible).screen, [-6, 82.5, 10, 5]);
  assert.equal(a.nodes.find(n => n.path === '0.0.0').visible, false);
  assert.deepEqual([b.nodes[0].visible, c.nodes[0].visible, d.nodes[0].visible], [false, false, false]);
  assert.deepEqual([e.nodes[0].visible, f.nodes[0].visible], [null, null]);
});

test('public 2D view fallback offsets visible origin and never treats local coordinates as screen pixels', async () => {
  const observer = createTelemetry();
  const legacy = { getVisibleOrigin: () => ({ x: 20, y: 25 }), getVisibleSize: () => ({ width: 100, height: 100 }) };
  await observer.sample(game([{ width: 10, height: 10, anchorX: 0, anchorY: 0, x: 8, y: 9, angle: 270,
    convertToWorldSpaceAR: p => ({ x: 50 + p.x, y: 60 + p.y }), children: [] }], { key: 'cclegacy', legacy }), 70);
  const sample = observer.result().samples[0];
  assert.equal(sample.cameras[0].mode, '2d');
  assert.deepEqual(sample.nodes[0].screen, [30, 55, 10, 10]);
  assert.deepEqual([sample.nodes[0].x, sample.nodes[0].y, sample.nodes[0].angle], [8, 9, 270]);
});

test('inaccessible runtime, hidden canvases, unsupported hosts and detached frames give no inferred transitions', async () => {
  const observer = createTelemetry();
  assert.equal(observer.result().observed, false);
  for (const opts of [{ noScene: true }, { noCanvas: true }, { style: { opacity: '0' } }, { rect: { top: 100 } },
    { topLevel: true }, { key: 'privateEngine' }]) await observer.sample(game([], opts), 0);
  await observer.sample({ evaluate() { throw Error('private-message'); } }, 100);
  const report = observer.result();
  assert.deepEqual(report.samples.map(s => s.status), ['no-scene', 'no-canvas', 'hidden', 'hidden', 'unknown', 'no-scene', 'unknown']);
  assert.equal(report.observed, false);
  assert.equal(report.partial, true);
  assert.match(report.reason, /未知/);
  assert.doesNotMatch(JSON.stringify(report), /private-message/);
  await observer.sample(game([node()]), 200);
  await observer.sample(game([], { noScene: true }), 300);
  await observer.sample(game([]), 400);
  assert.deepEqual(observer.result().transitions, []);
});

test('never reads names, script properties, identifiers or links and rejects page-supplied strings', async () => {
  const observer = createTelemetry(), reads = [];
  const item = node();
  for (const key of ['name', 'uuid', 'url', 'token', 'script', 'components', '_components', '_uiProps', 'spriteFrame']) {
    Object.defineProperty(item, key, { get() { reads.push(key); throw Error('private-marker'); } });
  }
  const allowed = item.getComponent;
  item.getComponent = type => {
    if (type !== 'cc.UITransform' && type !== 'cc.UIOpacity') reads.push(type);
    return allowed(type);
  };
  await observer.sample(game([Object.freeze(item)]), 0);
  assert.deepEqual(reads, []);
  const marker = 'https://private-marker.invalid/';
  const packet = JSON.stringify({ partial: false, views: [[1, 0, marker, 20, 0, 0, 1, 1]], rows: [
    [-1, 0, 1, marker, {}, 0, marker, 25, 25, 1, 1, -1], [-1, marker, 0], [44, 5, 1, 5, 5, 1, 0, 10, 10, 1, 1, 0],
  ], reason: marker });
  await observer.sample({ evaluate: () => packet }, marker, marker);
  await observer.sample({ evaluate: () => marker.repeat(25000) }, 200);
  await observer.sample({ evaluate: () => ({ status: marker }) }, 300);
  const report = observer.result();
  assert.equal(report.samples[0].visible, 1);
  assert.equal(report.samples[1].partial, true);
  assert.equal(report.samples[1].nodes[0].x, null);
  assert.equal(report.samples[1].cameras[0].width, null);
  assert.deepEqual(report.samples.slice(2).map(r => r.status), ['unknown', 'unknown']);
  assert.doesNotMatch(JSON.stringify(report), /private-marker/);
});

test('cycles, deep trees and traversal deadlines flag incomplete data without fabricating removed slots', async () => {
  const observer = createTelemetry(), cycle = node();
  cycle.children = [cycle];
  let deep = node();
  for (let i = 0; i < 80; i++) deep = node(100, 50, { children: [deep] });
  await observer.sample(game([cycle, deep]), 0);
  let clock = 0;
  await observer.sample(game(Array.from({ length: 80 }, () => node()), { now: () => clock += 7 }), 10);
  const { samples, transitions } = observer.result();
  assert.equal(samples[0].total, 25);
  assert.equal(samples[1].total, 16);
  assert.ok(samples.every(s => s.partial));
  assert.equal(transitions[0].added, null);
  assert.equal(transitions[0].removed, null);
  assert.deepEqual(transitions[0].groups, []);
});

test('detail budgets preserve complete comparisons and prioritize changed paths near the end of a large scene', async () => {
  const observer = createTelemetry();
  const nodes = Array.from({ length: 600 }, () => node());
  await observer.sample(game([node(0, 0, { children: nodes })]), 0);
  nodes[599].active = false;
  nodes[599].angle = 15;
  await observer.sample(game([node(0, 0, { children: nodes })]), 100);
  const { samples: [first, second], transitions: [change] } = observer.result();
  assert.ok(first.omittedNodes > 0 && second.omittedNodes > 0);
  assert.equal(first.partial, true);
  assert.equal(change.partial, false);
  assert.equal(change.removed, 0);
  assert.equal(change.deactivated, 1);
  assert.equal(change.rotated, 1);
  assert.deepEqual(change.groups, [{ path: '0.0', total: 0, active: -1, visible: -1, unknown: 0 }]);
  assert.equal(second.nodes[0].path, '0.0.599');
});

test('output and frame counts stay bounded, full counters survive shortened details', async () => {
  const observer = createTelemetry();
  const children = Array.from({ length: 2450 }, (_, i) => node(i / 20, 67.98, { angle: i / 4 }));
  let calls = 0, cached;
  const child = { evaluate(fn) { calls++; return cached ||= game(children).evaluate(fn); } };
  for (let i = 0; i < 20; i++) await observer.sample(child, i);
  const report = observer.result();
  assert.equal(calls, 16);
  assert.equal(report.partial, true);
  assert.equal(report.samples.length, 16);
  assert.ok(report.samples.every(s => s.total === 2048 && s.omittedNodes + s.nodes.length === s.total));
  assert.ok(Buffer.byteLength(JSON.stringify(report)) <= 256 * 1024);
  assert.equal(report.transitions.length, 15);
});

test('a stalled evaluation has a hard host deadline and prevents repeated slow evaluations', async () => {
  const observer = createTelemetry();
  let calls = 0;
  const child = { evaluate() { calls++; return new Promise(() => {}); } };
  await observer.sample(child, 0);
  await observer.sample(child, 100);
  assert.equal(calls, 1);
  assert.deepEqual(observer.result().samples.map(s => s.status), ['timeout', 'timeout']);
});
