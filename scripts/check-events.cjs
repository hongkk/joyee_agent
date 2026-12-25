'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { play, button } = require('./playtest.cjs');

async function verifyEvents(page, dir) {
  const q = (s) => page.locator(s).first();
  const host = page.locator('#screen iframe');
  const click = async (s) => q(s).click({ timeout: 4500 });
  const wait = async (s) => q(s).waitFor({ timeout: 6500 });
  const report = {};
  const notes = [];
  const onConsole = (m) => {
    if (m.text().startsWith('trackMintegralEvent') || m.text().startsWith('trackApplovinEvent'))
      notes.push(m.text());
  };
  page.on('console', onConsole);
  await click('#nav button[data-page="tracking"]');
  await wait('#events .event');
  for (const id of ['applovin', 'mintegral']) {
    if (id === 'mintegral') {
      await click('#host');
      await click('[data-action=chooseHost][data-id=mintegral]');
      await wait('#events .event');
    }
    const current = () =>
      page
        .locator('#events .event code')
        .allTextContents()
        .then((events) => events.reverse());
    const sdk = id === 'applovin';
    const initial = await current();
    assert.deepEqual(initial, sdk ? ['LOADING', 'LOADED', 'DISPLAYED'] : ['action1']);
    await page.waitForTimeout(380);
    const end = sdk ? 'ENDCARD_SHOWN' : 'action5';
    await play(page, { frame: host, finished: () => notes.some((x) => x.endsWith(sdk ? end : ' 5')) });
    await page.waitForTimeout(470);
    await page.screenshot({ path: path.join(dir, id + '-end.png') });
    await button(page, host);
    await page.waitForTimeout(550);
    const result = await current();
    console.log(id, result.join(', '));
    report[id] = result;
    await page.screenshot({ path: path.join(dir, id + '-cta.png') });
    const expected = sdk
      ? [
          'LOADING',
          'LOADED',
          'DISPLAYED',
          'CHALLENGE_STARTED',
          'CHALLENGE_PASS_25',
          'CHALLENGE_PASS_50',
          'CHALLENGE_PASS_75',
          'CHALLENGE_SOLVED',
          'ENDCARD_SHOWN',
          'CTA_CLICKED',
        ]
      : ['action1', 'action2', 'action3', 'action5', 'action4'];
    assert.deepEqual(result, expected);
    await button(page, host, true);
    await page.waitForTimeout(530);
    if (sdk) {
      const after = await current();
      assert.equal(after.at(-1), 'CHALLENGE_RETRY');
      report[id] = after;
    }
  }
  page.off('console', onConsole);
  await click('#host');
  await click('[data-action=chooseHost][data-id=applovin]');
  await wait('#events .event');
  return report;
}
module.exports = { verifyEvents };
if (require.main === module) {
  (async () => {
    const browser = await require('./browser.cjs').openBrowser();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      p.on('pageerror', (e) => console.log('error', e.message));
      p.on('console', (m) => {
        if (m.type() === 'error' || /trackApplovinEvent|trackMintegralEvent|playcraftInstall/.test(m.text()))
          console.log(m.text().slice(0, 160));
      });
      await p.goto(process.argv[2] || 'http://127.0.0.1:4380/');
      await p.waitForSelector('.status.green');
      try {
        const data = await verifyEvents(p, '.local');
        require('fs').writeFileSync('.local/events.json', JSON.stringify(data, null, 2));
      } catch (e) {
        await p.screenshot({ path: '.local/fail.png' });
        throw e;
      }
    } finally {
      await browser.close();
    }
  })().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
