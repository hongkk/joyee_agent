'use strict';
// The real /agent route, with no harness in its DOM and no model turn.
// Cocos compilation is initiated by clicking the actual dist panel button.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { fixture } = require('./test-works-fixture.cjs');
const { verifyJelly } = require('./qa-jelly.cjs');

async function run({ page, project, dir, base, untilJob, ready, state }) {
  const q = selector => page.locator(selector);
  const checks = [];
  const pass = title => { checks.push(title); console.log('PASS', title); };
  const panel = q('#tool-content');
  const shot = name => panel.screenshot({ path: path.join(dir, 'studio-' + name + '.png') });
  const open = async view => {
    await q('#tabs [data-pc=new-tab]').click();
    await q('.pc-popup [data-value="' + view + '"]').click();
    await q('#tool-content [data-view="' + view + '"]').waitFor();
  };
  await page.setViewportSize({ width: 1536, height: 938 });
  page.setDefaultTimeout(18000);
  await page.goto(base + '/agent?workspace=' + project.id + '&view=dist');
  await q('#chat-input').waitFor();
  const compose = await q('#chat-input').boundingBox();
  assert(compose.y >= 0 && compose.y + compose.height < 938);
  assert.equal(await q('#tabs [data-show=dist]').getAttribute('aria-selected'), 'true');

  let id = project.previewId;
  if (!id) {
    const response = page.waitForResponse(r => r.url().endsWith('/' + project.id + '/build'));
    await q('#tool-content [data-wk=generate]').click();
    const posted = await response;
    assert.equal(posted.status(), 202);
    id = (await posted.json()).id;
    await untilJob(id);
    await ready(id);
    await q('.wk-art-links [data-wk=export]').waitFor();
    assert.equal(await q('[data-version]').inputValue(), id);
    assert.equal((await state()).projects.find(p => p.id === project.id).previewId, id);
    pass('实际 Agent 页首屏输入框可见，产物按钮启动真实 Cocos 并随任务刷新');
    await page.reload();
  }

  const game = await ready(id);
  await q('.wk-art-versionBar').waitFor();
  const maximize = q('#tabs [data-pc=maximize]');
  await maximize.click();
  await q('.wk-art-card').first().waitFor();
  await q('[data-wk=expand]').click();
  const info = await verifyJelly(page, { frame: game, goal: 28, turns: 12 });
  assert.equal(info.remaining, 11);
  await q('[data-wk=restore]').click();
  await maximize.click();
  await game.waitFor();
  await shot('detail');
  pass('刷新与最大化后真实果冻项目可玩，识别目标 28 和点击后剩余 11 步');

  await q('.wk-diagnostics summary').click();
  await q('[data-wk=record]').click();
  await q('.pc-playtest button').first().waitFor();
  assert.equal(await q('.wk-diagnostics').evaluate(node => node.open), false);
  const frameRect = await game.boundingBox();
  assert(frameRect.height >= 230 && frameRect.width >= 115);
  await shot('recording');
  await q('[data-wk=drawer-close]').click();
  pass('窄作品栏开启录制时自动折叠诊断，检查播放器有效尺寸');

  await open('tracking');
  await ready(id);
  await q('[data-event="DISPLAYED"]').waitFor();
  await q('.wk-tracker [data-host]').selectOption('mintegral');
  await ready(id, 'mintegral');
  await q('[data-event="action1"]').waitFor();
  await shot('tracking');
  pass('真实标签菜单进入埋点检查，切换宿主后收到对应预览消息');

  await open('history');
  const row = q('.wk-job[data-id="' + id + '"]');
  await row.locator('[data-wk=log]').click();
  await q('.wk-log pre').filter({ hasText: /[\s\S]{121}/ }).waitFor();
  await page.keyboard.press('Escape');
  await q('.wk-log').waitFor({ state: 'detached' });
  await row.locator('[data-wk=files]').click();
  await row.locator('[data-channel=mintegral] [data-wk=dist]').click();
  await ready(id, 'mintegral');
  assert.equal(new URL(page.url()).searchParams.get('view'), 'dist');
  pass('真实构建日志弹窗打开与关闭，从任务文件定位到 Mintegral 试玩');

  await open('params');
  await ready(id);
  await q('.wk-language select').selectOption('en');
  const english = q('iframe[data-ready=true][src*="lng=en"]');
  await english.waitFor();
  await q('#tabs [data-show=dist]').click();
  await english.waitFor();
  assert.equal(await q('.wk-language select').inputValue(), 'en');
  pass('调整参数与产物视图共享工程语言设置，切换标签保留英文');
  fs.writeFileSync(path.join(dir, 'studio-report.json'), JSON.stringify({
    project: project.id, job: id, checks, goal: info.goal, turns: info.turns, remaining: info.remaining,
    readings: info.readings, frameRect,
  }, null, 2) + '\n');
}
fixture(run).catch(error => { console.error(error); process.exitCode = 1; });
