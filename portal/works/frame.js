// Injected only into the sandboxed preview by server/works.cjs.
// Do not load in the parent document or package with an exported playable.
(() => {
  const embedded = window.parent !== window;
  const send = data => { if (embedded) window.parent.postMessage(data, '*'); };
  const pageId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  let seq = 0;
  let queued = [];
  let timer;
  function report(type, fields = {}) {
    if (!embedded || queued.length >= 20) return;
    queued.push({ type, at: Math.round(performance.now()), ...fields });
    if (!timer) timer = setTimeout(() => {
      timer = null;
      send({ __playcraft: 'diagnostics', v: 1, pageId, seq: ++seq, events: queued });
      queued = [];
    }, 120);
  }
  function source(url) {
    if (typeof url !== 'string') return;
    if (/^(data|blob):/i.test(url)) return url.split(':')[0] + ':';
    return url.split(/[?#]/)[0].slice(0, 512);
  }
  function message(reason) {
    return String(reason?.message ?? reason ?? '未提供错误原因').slice(0, 2000);
  }
  window.addEventListener('error', e => {
    if (e.target && e.target !== window) {
      const t = e.target;
      report('resource', { tag: t.tagName, url: source(t.currentSrc || t.src || t.href) });
    } else {
      report('error', { message: message(e.message), source: source(e.filename), line: e.lineno, col: e.colno });
    }
  }, true);
  window.addEventListener('unhandledrejection', e => report('unhandledrejection', { message: message(e.reason) }));
  window.addEventListener('securitypolicyviolation', e => report('securitypolicyviolation',
    { url: source(e.blockedURI), message: e.effectiveDirective + ' · ' + source(e.blockedURI) }));
  window.addEventListener('webglcontextlost', () => report('webgl-context-lost', { message: 'WebGL 上下文已丢失' }), true);
  window.addEventListener('load', () => setTimeout(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    report('navigation', { duration: nav?.duration, domContentLoaded: nav?.domContentLoadedEventEnd,
      load: nav?.loadEventEnd, message: '加载完成 · ' + Math.round(nav?.loadEventEnd || performance.now()) + ' ms' });
  }, 0));
  if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('paint')) {
    new PerformanceObserver(entries => {
      for (const item of entries.getEntries())
        report('paint', { message: item.name + ' · ' + Math.round(item.startTime) + ' ms', duration: item.startTime });
    }).observe({ type: 'paint', buffered: true });
  }
  if (embedded) {
    let mark = 0, count = 0;
    document.addEventListener('visibilitychange', () => { mark = count = 0; });
    requestAnimationFrame(function tick(now) {
      if (!mark) mark = now;
      else count++;
      if (now - mark >= 3000) {
        report('fps', { fps: Math.round(1000 * count / (now - mark)), duration: Math.round(now - mark) });
        mark = now;
        count = 0;
      }
      requestAnimationFrame(tick);
    });
  }
  let seeds = {};
  const prefix = 'playcraft-preview-storage:';
  if (window.name.startsWith(prefix)) {
    try { seeds = JSON.parse(window.name.slice(prefix.length)); } catch { /* Start empty. */ }
    window.name = '';
  }
  // An opaque-origin frame has no native Storage. The parent scopes updates to
  // this build, with independent quotas for transient and persistent storage.
  for (const area of ['local', 'session']) {
    try {
      const map = new Map(Object.entries(seeds[area] || {}));
      let size = [...map].reduce((n, [k, v]) => n + k.length + v.length, 0);
      const emit = (op, key, value) => send({ type: 'playcraft:preview-storage', area, op, key, value });
      const store = {
        get length() { return map.size; },
        key(i) { return Array.from(map.keys())[i] ?? null; },
        getItem(k) { return map.get(String(k)) ?? null; },
        setItem(k, v) {
          const key = String(k), value = String(v);
          const next = size + value.length + (map.has(key) ? -map.get(key).length : key.length);
          if (next > 1e6 || key.length > 512 || map.size >= 4096 && !map.has(key))
            throw new DOMException('此预览的存储空间已满', 'QuotaExceededError');
          if (map.get(key) === value) return;
          size = next;
          map.set(key, value);
          emit('set', key, value);
        },
        removeItem(k) {
          const key = String(k);
          if (!map.has(key)) return;
          size -= key.length + map.get(key).length;
          map.delete(key);
          emit('remove', key);
        },
        clear() { map.clear(); size = 0; emit('clear'); },
      };
      const proxy = new Proxy(store, {
        get(target, k) { return k in target ? target[k] : map.get(k); },
        set(_, k, v) { store.setItem(k, v); return true; },
        deleteProperty(_, k) { store.removeItem(k); return true; },
        has(target, k) { return k in target || map.has(k); },
        ownKeys() { return [...map.keys()]; },
        getOwnPropertyDescriptor(_, k) {
          if (map.has(k)) return { value: map.get(k), configurable: true, enumerable: true, writable: true };
        },
      });
      Object.defineProperty(window, area + 'Storage', { configurable: true, value: proxy });
    } catch { /* Some browsers lock these properties. */ }
  }
  send({ type: 'studioHost', name: 'bridgeReady' });
})();
