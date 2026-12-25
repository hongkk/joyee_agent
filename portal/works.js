import { mountPreview } from './works/preview.js';

export function mount(el, ctx) {
  if (ctx.view === 'preview' || ctx.view === 'tracking') return mountPreview(el, ctx);
  let current, disposed = false;
  const source = ctx.view === 'dist' ? import('./works/collection.js') : import('./works/history.js');
  source.then(({ mount }) => {
    if (!disposed) current = mount(el, ctx);
  }).catch(error => {
    if (disposed) return;
    el.textContent = error.message;
    ctx.toast(error.message, 'error');
  });
  return { destroy() { disposed = true; current?.destroy?.(); } };
}
