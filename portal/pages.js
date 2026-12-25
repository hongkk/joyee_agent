import { createUI } from './pages/ui.js'

const routes = {
  remixes: async () => (await import('./pages/remixes.js')).remixes,
  gallery: async () => (await import('./pages/remixes.js')).remixes,
  inspiration: async () => (await import('./pages/inspiration.js')).inspiration,
  docs: async () => (await import('./pages/docs.js')).docs,
  playables: async () => (await import('./pages/playables.js')).playables,
  feedback: async () => (await import('./pages/feedback.js')).feedback,
}

export function mount(el, ctx) {
  const ui = createUI(el, ctx)
  let module, ready = false, updating = false
  const signature = () => JSON.stringify([
    ctx.data.jobs.map(j => [j.id,j.status,j.partial,j.ended]),
    ctx.data.projects.map(p => [p.id,p.name,p.previewId,p.sourceHash]),
  ])
  let previous = signature()
  async function load() {
    ready = false
    el.innerHTML = ui.loading()
    try {
      const setup = await routes[ctx.view]()
      if (!ui.alive()) return
      module ??= setup(ui)
      await module.load()
      ready = true
    } catch (err) {
      if (ui.alive()) el.innerHTML = ui.empty('circle-alert','加载失败',err.message,
        ui.button('retry-page','重试','refresh-cw','','pg-outlined'))
    }
  }
  ui.register({ 'retry-page':load })
  // A new event can arrive while the library request is pending, especially
  // when a short build finishes. Re-check after each read so the terminal
  // state cannot be missed even if no further state events arrive.
  const sync = async ()=>{
    if (!ready || !module?.state || updating || !ui.alive()) return
    updating = true
    try {
      for (let next=signature(); previous!==next && ui.alive(); next=signature()) {
        await module.state()
        previous = next
      }
    } catch (err) { ui.error(err) }
    finally { updating = false }
  }
  const off = ctx.on('state',sync)
  load().then(sync)
  return {
    destroy() { off?.(); module?.destroy?.(); ui.destroy() },
  }
}
