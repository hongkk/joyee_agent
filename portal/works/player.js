import { applyStorage, diagnostics, frameName, incoming, trackEvent } from './events.js';

// A new build is only promoted on an actual game handshake. While the new
// document starts, users can keep interacting with the previous playable.
export function player(viewport, ctx, { changed, telemetry, failed }) {
  let shown, pending, rejected;
  const loading = viewport.closest('[data-preview-shell]').querySelector('.wk-loading');

  function remove(slot) {
    if (!slot) return;
    clearTimeout(slot.timer);
    slot.frame.remove();
  }

  function fail(slot, reason) {
    if (pending !== slot) return;
    remove(slot);
    pending = null;
    rejected = slot.src;
    loading.hidden = true;
    failed(reason, slot);
  }

  function promote(slot) {
    if (pending !== slot) return;
    clearTimeout(slot.timer);
    remove(shown);
    pending = null;
    shown = slot;
    shown.frame.dataset.ready = 'true';
    shown.frame.removeAttribute('inert');
    shown.frame.removeAttribute('aria-hidden');
    loading.hidden = true;
    changed(shown);
  }

  function receive(event) {
    const slot = [pending, shown].find(s => s?.frame.contentWindow === event.source && event.source);
    if (!slot) return;
    const data = incoming(event, slot.frame);
    if (!data) return;
    if (data.type === 'playcraft:preview-storage') {
      applyStorage(slot.scope, data);
      return;
    }
    if (data.type === 'playcraftInit') {
      slot.initialized = true;
      promote(slot);
    }
    if (data.type === 'studioHost') {
      if (data.name === 'unavailable') return fail(slot, String(data.detail || '预览暂不可用').slice(0, 360));
      if (data.name === 'loaded' && slot.manual) promote(slot);
      if (data.name === 'error') {
        slot.runtimeError = String(data.detail || '游戏脚本错误').slice(0, 300);
        if (slot === shown) failed(slot.runtimeError, slot);
      }
      if (['install', 'close'].includes(data.name)) {
        slot.hostEvents.push({ name: data.name, time: Date.now() });
        if (slot.hostEvents.length > 100) slot.hostEvents.shift();
        if (slot === shown && data.name === 'install')
          ctx.toast('已拦截商店跳转，当前为本地试玩。', 'info');
        if (slot === shown) telemetry(slot);
      }
    }
    const sdk = trackEvent(data, slot.host);
    if (sdk) {
      slot.events.push(sdk);
      if (slot.events.length > 300) slot.events.shift();
      if (slot === shown) telemetry(slot);
    }
    const report = diagnostics(slot.diagnostics, data);
    if (report) {
      slot.diagnostics = report;
      if (slot === shown) telemetry(slot);
    }
  }

  function load(target, force = false) {
    if (!force && (pending?.src === target.src || target.src === rejected)) return;
    remove(pending);
    pending = null;
    rejected = null;
    if (!force && shown?.src === target.src) return;
    const frame = document.createElement('iframe');
    frame.title = target.title;
    frame.name = frameName(target.scope);
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('inert', '');
    frame.setAttribute('aria-hidden', 'true');
    frame.dataset.jobId = target.job?.id || '';
    frame.dataset.channel = target.item?.id || '';
    frame.dataset.ready = 'false';
    frame.src = target.src;
    const slot = pending = { ...target, frame, events: [], hostEvents: [], initialized: false };
    frame.addEventListener('error', () => fail(slot, '预览加载失败，请重试。'), { once: true });
    const timeout = () => {
      if (slot !== pending) return;
      if (document.hidden || !viewport.clientWidth) slot.timer = setTimeout(timeout, 18000);
      else fail(slot, slot.runtimeError || '未收到游戏初始化消息，请刷新预览或检查日志。');
    };
    slot.timer = setTimeout(timeout, 18000);
    loading.hidden = !!shown;
    viewport.append(frame);
  }

  window.addEventListener('message', receive);
  return {
    load,
    get current() { return shown; },
    get pending() { return pending; },
    destroy() {
      window.removeEventListener('message', receive);
      remove(pending);
      remove(shown);
      shown = pending = null;
    },
  };
}
