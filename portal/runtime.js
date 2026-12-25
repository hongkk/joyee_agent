const modules = {
  tasks: () => import('./runtime/tasks.js'),
  terminal: () => import('./runtime/terminal.js'),
  desktop: () => import('./runtime/desktop.js'),
};

export async function mount(el, ctx) {
  const { esc, icon } = ctx;
  const projectId = ctx.project.id, root = ctx.api('runtime/');
  const stop = new AbortController(), off = [];
  const available = () => !stop.signal.aborted && el.isConnected && ctx.project?.id === projectId;
  const request = (path, body) => ctx.request(root + path, body);
  const listen = (event, action) => off.push(ctx.on(event, action));
  const on = (target, event, action) => target.addEventListener(event, action, { signal: stop.signal });
  const button = (action, title, symbol, options = {}) => {
    const { text = false, css = '', disabled = false, value = '' } = options;
    return `<button type="button" class="rt-btn ${text ? '' : 'rt-icon'} ${css}"
      data-rt="${esc(action)}" data-value="${esc(value)}" title="${esc(title)}" aria-label="${esc(title)}"
      ${disabled ? 'disabled' : ''}>${symbol ? icon(symbol, 16) : ''}${text ? esc(title) : ''}</button>`;
  };
  const copy = async text => {
    if (!text) return;
    await navigator.clipboard.writeText(text);
    if (available()) ctx.toast('已复制', 'success');
  };
  const click = handler => on(el, 'click', event => {
    const target = event.target.closest('[data-rt]');
    if (!target || target.disabled || !available()) return;
    Promise.resolve(handler(target.dataset.rt, target.dataset.value, target, event))
      .catch(e => { if (available()) ctx.toast(e.message, 'error'); });
  });
  el.innerHTML = '<div class="pc-loading">正在加载…</div>';
  const module = await modules[ctx.view]();
  if (!available()) return;
  const cleanup = module.show({ el, ctx, esc, icon, button, on, listen, available, request, copy, click });
  return {
    destroy() {
      stop.abort();
      for (const release of off) release?.();
      cleanup?.();
    },
  };
}
