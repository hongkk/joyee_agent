// Keep the model renderer lazy. Importing the editor should not initialize WebGL.
function create(el,ctx,view,detail) {
  let destroyed=false, child;
  const root=document.createElement('section');
  root.className='pc-params pp-panel pp-'+view+(detail?.embedded?' pp-embedded':'');
  el.replaceChildren(root);
  const start=async()=>{
    root.innerHTML='<div class="pp-empty" role="status">正在加载…</div>';
    try {
      const module=await (view==='model' ? import('./params/model.js') :
        view==='levels' ? import('./params/levels.js') : import('./params/theme.js'));
      if (view==='params') {
        const {mountPreview}=await import('./works/preview.js');
        if (destroyed) return;
        root.innerHTML='<div class="pp-workspace"><div class="pp-inspector"></div><div class="pp-splitter" role="separator" aria-label="调整参数面板宽度" aria-orientation="vertical" tabindex="0"></div><div class="pc-works pp-side-preview"></div></div>';
        const divider=root.querySelector('.pp-splitter');
        const frame=root.querySelector('.pp-workspace');
        const resize=n=>{
          const value=Math.max(254,Math.min(frame.clientWidth-300,Math.round(n)));
          divider.setAttribute('aria-valuenow',String(value));
          frame.style.setProperty('--parameter-inspector-width',value+'px');
        };
        divider.onpointerdown=e=>{divider.setPointerCapture(e.pointerId);e.preventDefault();};
        divider.onpointermove=e=>{if (divider.hasPointerCapture(e.pointerId)) resize(e.clientX-frame.getBoundingClientRect().left);};
        divider.ondblclick=()=>resize(330);
        divider.onkeydown=e=>{
          if (!['ArrowLeft','ArrowRight'].includes(e.key)) return;
          e.preventDefault();resize(divider.offsetLeft+(e.key==='ArrowLeft'?-16:16));
        };
        const panel=module.mount(root.querySelector('.pp-inspector'),ctx,detail);
        const preview=mountPreview(root.querySelector('.pp-side-preview'),ctx,{});
        child={destroy(){panel.destroy();preview.destroy();},update(e){panel.update?.(e);preview.update?.(e);}};
      } else if (!destroyed) child=module.mount(root,ctx,detail);
    } catch(e) {
      if (destroyed) return;
      root.innerHTML='<div class="pp-empty"><p role="alert"></p><button type="button" class="pp-btn">重试</button></div>';
      root.querySelector('p').textContent=e.message;
      root.querySelector('button').onclick=start;
    }
  };
  start();
  return {destroy(){destroyed=true; child?.destroy?.(); root.remove();},update(event){child?.update?.(event);}};
}

export function mountModel(el,ctx,detail={}) {
  return create(el,ctx,'model',detail);
}
export function mount(el,ctx) {
  const view=['model','models'].includes(ctx.view)?'model':ctx.view==='levels'?'levels':'params';
  return create(el,ctx,view,ctx.detail??{});
}
