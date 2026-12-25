import { action, available, channelTitle, clock, setHTML } from './common.js';
import { downloadJSON, eventLabels } from './events.js';

export function channelsHTML(ctx, slot, catalog) {
  if (!slot?.job) return '';
  return '<label class="wk-channel">试玩渠道<select class="wk-input" aria-label="试玩渠道" data-host>' +
    available(slot.job).map(item => '<option value="' + ctx.esc(item.id) + '"' +
      (item.id === slot.item.id ? ' selected' : '') + '>' +
      ctx.esc(channelTitle(item, catalog)) + '</option>').join('') + '</select></label>';
}

export function trackingPanel(el, ctx, choose) {
  const { esc, icon } = ctx;
  const query = selector => el.querySelector(selector);
  const projectId = ctx.project.id;
  let scan, scannedHash, seq = 0, current, ready = true;
  el.innerHTML = '<header><strong>埋点验证</strong>' + action(ctx, 'rescan', '重新扫描源码', 'refresh-cw', 'wk-square wk-ghost') +
    '</header><div class="wk-checks"></div><div class="wk-tracking-host"></div>' +
    '<div class="wk-event-title"><strong>实时事件 <span></span></strong>' +
    action(ctx, 'clear-events', '清空当前事件', 'trash-2', 'wk-square wk-ghost') + '</div>' +
    '<div class="wk-event-list" aria-live="polite"></div><div class="wk-footnote"></div>' +
    action(ctx, 'save-events', '下载埋点报告', 'download');

  async function rescan() {
    const epoch = ++seq, hash = ctx.project.sourceHash;
    const checks = query('.wk-checks');
    const expanded = checks.querySelector('details')?.open;
    checks.textContent = '正在扫描工程脚本…';
    scan = undefined;
    scannedHash = hash;
    try {
      const info = await ctx.request(ctx.api('tracking'));
      if (!ready || seq !== epoch || projectId !== ctx.project.id) return;
      scan = info;
      const required = info.methods.filter(m => m.required);
      checks.innerHTML = '<details' + (expanded ? ' open' : '') + '><summary>' +
        icon(info.success ? 'circle-check' : 'triangle-alert', 15) + '源码检查 · ' +
        required.filter(m => m.found).length + '/' + required.length + ' 必需项</summary>' +
        '<p>已扫描 ' + esc(info.stats.scannedFiles) + ' 个脚本</p>' +
        info.methods.map(m => '<div class="wk-check" title="' + esc(m.method) + '">' +
          icon(m.found ? 'circle-check' : 'circle-minus', 14) + '<span>' + esc(m.description.replace('（可选）', '')) +
          '</span><small>' + (m.required ? '必需' : '可选') + '</small></div>').join('') +
        (info.errors || []).map(err => '<p role="alert">' + esc(err) + '</p>').join('') + '</details>';
    } catch (error) {
      if (ready && seq === epoch) checks.innerHTML = '<p role="alert">' + esc(error.message) + '</p>';
    }
  }

  function draw(slot, catalog) {
    current = slot;
    if (ctx.project.sourceHash && ctx.project.sourceHash !== scannedHash) rescan();
    const checks = slot?.item.checks;
    const events = slot?.events || [];
    const channel = slot?.item.channel || slot?.item.id;
    const supports = ['applovin', 'mintegral', 'inmobi'].includes(channel);
    const hasEvents = events.length > 0;
    const channelText = supports ? '只记录当前试玩页发出的 SDK 消息。' :
      '当前 SDK 可能不会发送该渠道的事件，可切换 AppLovin 或 Mintegral。';
    setHTML(query('.wk-tracking-host'), slot ?
      channelsHTML(ctx, slot, catalog) + '<p>产物检查 · ' +
      (checks?.tracking && checks?.sdk ? '已检测到 SDK 和埋点模块' : '尚未确认注入') +
      '</p><p>' + channelText + '</p>' : '<p>生成预览后可查看渠道事件。</p>');
    query('.wk-event-title span').textContent = events.length;
    query('[data-wk=clear-events]').disabled = !hasEvents;
    const list = query('.wk-event-list');
    setHTML(list, !hasEvents ? '<p>暂无事件，可点击游戏或刷新预览。</p>' :
      [...events].reverse().map(e => '<div class="wk-event" data-event="' + esc(e.code) + '"><div>' +
        '<b>' + esc(Object.hasOwn(eventLabels, e.code) ? eventLabels[e.code] : e.code) +
        '</b><code>' + esc(e.code) + '</code></div><time>' + esc(clock(e.time)) + '</time></div>').join(''));
    setHTML(query('.wk-footnote'), '<p>本地模拟宿主' +
      (slot?.hostEvents.some(e => e.name === 'install') ? '，已拦截商店跳转' : '') +
      '。真实渠道入库未验证。</p>');
  }

  function click(e) {
    const id = e.target.closest('[data-wk]')?.dataset.wk;
    if (id === 'rescan') rescan();
    if (id === 'clear-events' && current) {
      current.events.length = 0;
      current.hostEvents.length = 0;
      choose(null);
    }
    if (id === 'save-events') {
      const item = current?.item;
      downloadJSON('tracking-' + projectId + '-' + (item?.id || 'source') + '.json', {
        projectId, job: current?.job.id, sourceHash: current?.job.sourceHash,
        host: item?.id, mode: 'local-simulation', capturedAt: new Date().toISOString(),
        currentSourceScan: scan ?? null, currentSourceHash: scannedHash,
        buildScan: current?.job.report ?? null, injection: item?.checks ?? null,
        events: current?.events || [], hostEvents: current?.hostEvents || [],
        channelIngestion: 'unverified',
      });
    }
  }
  function change(e) {
    if (e.target.matches('[data-host]')) choose(e.target.value);
  }
  el.addEventListener('click', click);
  el.addEventListener('change', change);
  rescan();
  return { draw, rescan, destroy() {
    ready = false;
    el.removeEventListener('click', click);
    el.removeEventListener('change', change);
  } };
}
