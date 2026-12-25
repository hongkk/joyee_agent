import {createUI} from './editor/ui.js';
import {mountFiles} from './editor/files.js';
import {mountGit} from './editor/git.js';

export function mount(el,ctx) {
  el.classList.add('pc-editor');
  const ui=createUI(el,ctx);
  const view=ctx.view==='git'?mountGit(ui):mountFiles(ui);
  return {
    update(event){view.update?.(event);},
    destroy(){
      view.destroy?.();
      ui.destroy();
      el.replaceChildren();
    }
  };
}
