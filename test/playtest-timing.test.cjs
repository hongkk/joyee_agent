'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { dragSamples, confirmInput, routeTiming, routeBrowser } = require('../server/playtest-timing.cjs');

async function simulate(duration, cost, oversleep = 0) {
  let time = 2345, moving = false;
  const samples = [];
  const stats = await dragSamples(duration, () => time, async ms => {
    assert.ok(ms > 0);
    time += ms + oversleep;
  }, async fraction => {
    assert.equal(moving, false);
    moving = true;
    await Promise.resolve();
    samples.push({ fraction, at: time - 2345 });
    time += cost;
    moving = false;
  });
  assert.equal(samples.at(-1).fraction, 1);
  assert.ok(samples.every((s, i) => s.fraction > (samples[i - 1]?.fraction || 0)));
  assert.equal(stats.sent, samples.length);
  assert.equal(stats.skipped + stats.sent, Math.ceil(duration / 17));
  return { samples, elapsed: time - 2345, ...stats };
}

test('fast drags keep the original sample resolution and endpoint', async () => {
  for (const ms of [1, 16, 17, 80, 110, 420, 2000, 5000]) {
    const replay = await simulate(ms, 0);
    assert.equal(replay.skipped, 0);
    assert.equal(replay.elapsed, ms);
  }
});

test('slow compositor acknowledgements skip stale samples without building a queue', async () => {
  for (const cost of [30, 60, 110, 180, 750]) {
    const replay = await simulate(420, cost);
    assert.ok(replay.skipped > 0);
    assert.ok(replay.elapsed <= 420 + 2 * cost);
    assert.ok(replay.samples.at(-1).at >= 420);
  }
});

test('a timer stall before the first move still delivers the exact endpoint once', async () => {
  const replay = await simulate(420, 20, 1200);
  assert.equal(replay.sent, 1);
  assert.equal(replay.skipped, 24);
});

test('failed pointer delivery cannot silently advance or replay the rest of the drag', async () => {
  let n = 0;
  await assert.rejects(dragSamples(200, () => 0, async () => {}, async () => {
    if (++n === 3) throw new Error('cancelled');
  }), /cancelled/);
  assert.equal(n, 3);
});

test('route trace uses observed pointer times and retains the dispatch timestamp', () => {
  const entry = { at: 202, scheduledAt: 200 };
  const down = { type: 'pointerdown', at: 228 };
  const up = { type: 'pointerup', at: 677 };
  confirmInput(entry, { pair: [down, up], count: 6 }, 6);
  assert.deepEqual(entry, { at: 228, end: 677, dispatchedAt: 202, scheduledAt: 200 });
  for (const bad of [
    { pair: [], count: 0 }, { pair: [down], count: 1 }, { pair: [down, up], count: 4 },
    { pair: [down, up], count: 8 }, { pair: [up, down], count: 6 },
    { pair: [down, { ...up, type: 'pointercancel' }], count: 6 },
    { pair: [down, { ...up, at: 100 }], count: 6 },
    { pair: [{ ...down, at: NaN }, up], count: 6 },
  ]) assert.throws(() => confirmInput({ at: 200 }, bad, 6), /按下和松开/);
});

test('timing statistics keep action and screenshot lateness separate', () => {
  const plan = { steps: [{ ms: 110 }, {}, { ms: 420 }] };
  const trace = [
    { step: 1, action: 'tap', scheduledAt: 0, dispatchedAt: 0, at: 42, end: 160, completedAt: 240 },
    { step: 2, action: 'snapshot', scheduledAt: 110, at: 267, end: 350, passed: true },
    { step: 3, action: 'drag', scheduledAt: 400, dispatchedAt: 401, at: 411, end: 933,
      samples: { sent: 12, skipped: 13 } },
    { step: 4, action: 'drag', scheduledAt: 960, at: 970, end: 1450, passed: false },
  ];
  assert.deepEqual(routeTiming(trace, plan), {
    confirmed: 2, maxDownLagMs: 42, maxUpLagMs: 113, maxSnapshotLagMs: 157,
    sentMoves: 12, skippedMoves: 13,
  });
});

test('long routes use a muted sandboxed browser without an insecure fallback', async t => {
  const { chromium } = require('playwright-core');
  t.mock.method(require('../scripts/browser.cjs'), 'browserPath', () => 'fixture');
  const launch = t.mock.method(chromium, 'launch', async () => { throw new Error('browser unavailable'); });
  await assert.rejects(routeBrowser(1));
  assert.equal(launch.mock.callCount(), 1);
  const [options] = launch.mock.calls[0].arguments;
  assert.equal(options.chromiumSandbox, true);
  assert.equal(options.headless, true);
  assert.ok(options.args.includes('--mute-audio'));
  assert.ok(options.args.includes('--host-resolver-rules=MAP * ~NOTFOUND'));
  assert.ok(!options.args.includes('--no-sandbox'));
});
