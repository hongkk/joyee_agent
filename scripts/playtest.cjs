'use strict';
const assert = require('node:assert/strict');
// Look at real rendered pixels. Run the game by clicking the visible frame,
// without reaching into Cocos or generating any synthetic tracking messages.
function groups(colors) {
  const visited = new Set(),
    out = [];
  for (let i = 0; i < 36; i++) {
    if (visited.has(i)) continue;
    const group = [i];
    visited.add(i);
    for (const index of group) {
      for (const k of [index - 1, index + 1, index - 6, index + 6]) {
        if (
          k < 0 ||
          k >= 36 ||
          visited.has(k) ||
          (Math.abs(k - index) === 1 && Math.floor(k / 6) !== Math.floor(index / 6))
        )
          continue;
        if (colors[k] === colors[i]) {
          visited.add(k);
          group.push(k);
        }
      }
    }
    if (group.length > 1) out.push(group);
  }
  return out.sort((a, b) => b.length - a.length);
}
function position(w, h) {
  const wide = w > h;
  const length = Math.min(w * (wide ? 0.5 : 0.865), h * (wide ? 0.856 : 0.493)),
    d = length / 6;
  return { x: (wide ? w * 0.708 : w * 0.5) - length / 2, y: (wide ? h * 0.5 : h * 0.528) - length / 2, d };
}
async function pixels(page, frame) {
  const data = await frame.screenshot({ type: 'png', timeout: 7000 });
  const b = await frame.boundingBox();
  const { x, y, d } = position(b.width, b.height);
  return page.evaluate(
    async ({ encoded, x, y, d, w, h }) => {
      const bytes = Uint8Array.from(atob(encoded), (s) => s.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = document.createElement('canvas');
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      const values = [];
      for (let i = 0; i < 36; i++) {
        const col = i % 6,
          row = Math.floor(i / 6);
        const [r, g, b] = ctx.getImageData(
          ((x + (col + 0.49) * d) * bmp.width) / w,
          ((y + (row + 0.32) * d) * bmp.height) / h,
          1,
          1
        ).data;
        values.push(g > r && g > b ? 3 : b > r && g > r ? 2 : b > g && b > r ? 4 : r > g && b > g ? 0 : 1);
      }
      return values;
    },
    { encoded: data.toString('base64'), x, y, d, w: b.width, h: b.height }
  );
}
async function tap(page, frame, index) {
  const b = await frame.boundingBox();
  const { x, y, d } = position(b.width, b.height);
  await page.mouse.click(b.x + x + ((index % 6) + 0.5) * d, b.y + y + (Math.floor(index / 6) + 0.5) * d);
}
async function button(page, frame, retry = false) {
  const b = await frame.boundingBox();
  const factor = Math.min(b.width / 720, b.height / 930, (1.3 * Math.max(b.width, b.height)) / 1440);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2 + factor * (retry ? 220 : 105));
}
async function play(
  page,
  { mode = 'win', finished, frame = page.locator('iframe').first(), shots = null } = {}
) {
  let previous;
  for (let k = 0; k < 22; k++) {
    if (finished()) return;
    const data = await pixels(page, frame);
    const choices = groups(data);
    if (!k && shots) await frame.screenshot({ path: shots + '/before.png' });
    if (k === 0) console.log('board:', data.join(''));
    const best = (mode === 'win' ? choices[0] : choices.at(-1)) || [20];
    const next = k === 0 && mode === 'win' ? 20 : best[0];
    if (previous === data.join('') && k > 0) await page.waitForTimeout(260);
    previous = data.join('');
    await tap(page, frame, next);
    await page.waitForTimeout(540);
    if (finished()) return;
    if (k >= 4) await page.waitForTimeout(190);
  }
  assert.ok(finished(), '没有通过真实点击到达结算页');
}
module.exports = { groups, position, button, pixels, tap, play };
