import {prettyTime} from './rules.js';
import {patchView} from './code.js';

export function changesCount(added,removed) {
  return '<span class="ed-stats"><span>+'+Number(added)+'</span> <span>−'+Number(removed)+'</span></span>';
}

export async function checkpoints(ui,{id,path}={}) {
  const {button:b,esc,icon}=ui;
  return ui.dialog({
    title:'检查点',width:1040,className:'ed-history',
    html:`<div class="ed-history-head">
      <label class="ed-field">选择检查点<select class="ed-input" name="from"></select></label>
      ${icon('arrow-right',15)}
      <label class="ed-field">对比版本<select class="ed-input" name="to"></select></label>
      ${b('refresh','刷新检查点','refresh-cw')}${b('create','新建检查点','plus',{text:true,style:'ed-outline'})}
      </div>
      <div class="ed-history-description" role="status"></div>
      <div class="ed-history-main"><div class="ed-changes"></div><div class="ed-compare"></div></div>`,
    footer:b('close','关闭','',{text:true,style:'ed-outline'})+
      b('part','恢复选中文件','undo-2',{text:true,style:'ed-outline',disabled:true})+
      b('all','恢复此检查点','history',{text:true,style:'ed-primary',disabled:true}),
    mount(el,{problem,close,setBusy}){
      const q=sel=>el.querySelector(sel);
      const from=q('[name="from"]'),to=q('[name="to"]'),list=q('.ed-changes'),view=q('.ed-compare');
      const part=q('[data-ed="part"]'),all=q('[data-ed="all"]'),summary=q('.ed-history-description');
      let ticket=0,result,items=[],selected=new Set(),focused=path,working=false;
      const option=item=>`<option value="${esc(item.id)}">${esc(item.label||item.kind)} · ${prettyTime(item.created)}</option>`;
      function controls(){
        const disabled=working || !result?.changes.length || !!to.value;
        all.disabled=disabled;
        part.disabled=disabled || !selected.size;
        part.textContent=selected.size?'恢复选中文件（'+selected.size+'）':'恢复选中文件';
      }
      function focus(index){
        const change=result.changes[index];
        if(!change)return;
        focused=change.path;
        for(const row of list.querySelectorAll('[data-index]'))row.classList.toggle('ed-active',Number(row.dataset.index)===index);
        view.innerHTML=`<div class="ed-comparison-header"><span>${esc(change.path)}</span>${changesCount(change.added,change.removed)}</div><div class="ed-change-diff"></div>`;
        const output=view.querySelector('.ed-change-diff');
        if(change.binary)output.innerHTML=ui.state('二进制文件，无法显示文本对比。');
        else if(!change.diff)output.innerHTML=ui.state('文件状态已变化，没有可显示的文本。');
        else patchView(output,change.diff);
      }
      function reset(){
        problem();
        result=null;selected.clear();list.replaceChildren();view.replaceChildren();controls();
      }
      async function compare(){
        const current=++ticket;
        reset();
        if(!from.value){
          summary.textContent='';view.innerHTML=ui.state('暂无检查点。可点击「新建检查点」保存当前工程。');return;
        }
        summary.textContent='正在读取变更…';
        try{
          const info=await ui.get('diff',{fromId:from.value,...to.value?{toId:to.value}:{}});
          if(ticket!==current || !el.isConnected)return;
          result=info;
          summary.innerHTML=info.changes.length+' 个文件有变更 '+changesCount(info.added,info.removed)
            +(to.value?'　查看历史版本间的差异。如需恢复，请将右侧选为「当前工程」。':'　恢复前会自动保留当前工程检查点。');
          const letters={added:'A',deleted:'D',modified:'M'};
          list.innerHTML=info.changes.map((change,i)=>`<div class="ed-check-row" data-index="${i}">
            <input type="checkbox" aria-label="选择 ${esc(change.path)}" ${to.value?'disabled':''}>
            <button type="button" title="${esc(change.path)}" aria-label="${esc(change.path)}">
              <span class="ed-letter ed-${letters[change.status]}">${letters[change.status]}</span>
              <span>${esc(change.path)}</span>${changesCount(change.added,change.removed)}
            </button></div>`).join('');
          if(!info.changes.length)view.innerHTML=ui.state('没有变更');
          else focus(Math.max(0,info.changes.findIndex(change=>change.path===focused)));
          controls();
        }catch(e){if(ticket===current){problem(e.message);summary.textContent='无法读取变更，请刷新。';}}
      }
      async function refresh(pick=from.value){
        const current=++ticket;
        reset();summary.textContent='正在读取…';
        try{
          const info=await ui.get('checkpoints');
          if(ticket!==current||!el.isConnected)return;
          items=info.items;
          from.innerHTML=items.map(option).join('');
          to.innerHTML='<option value="">当前工程</option>'+items.map(option).join('');
          if(items.some(item=>item.id===pick))from.value=pick;
          else if(pick){problem('找不到指定的检查点，请检查工程或重新选择版本。');from.value='';summary.textContent='';return;}
          await compare();
        }catch(e){if(ticket===current){problem(e.message);summary.textContent='读取失败，请刷新。';}}
      }
      async function create() {
        const item=await ui.ask({title:'新建检查点',label:'检查点名称',confirm:'保存检查点',
          value:'手动保存 · '+prettyTime(Date.now()),limit:140,
          action:label=>ui.post('checkpoint',{label})});
        if(item)await refresh(item.id);
      }
      async function restore(partial){
        if(to.value||!result||working)return;
        const paths=partial?[...selected]:null;
        const item=items.find(item=>item.id===from.value);
        if(!item)return;
        const ok=await ui.ask({
          title:partial?'恢复选中文件？':'恢复此检查点？',confirm:'确认恢复',danger:true,
          description:'将'+(partial?paths.length+' 个文件':'工程文件')+'恢复为「'+item.label+'」的内容。恢复前会保存检查点。完成后需重新生成预览。'
        });
        if(!ok)return;
        working=true;setBusy(true);controls();problem();
        q('.ed-body').inert=true;
        try {
          const response=await ui.post('restore',{id:item.id,expectedHash:result.sourceHash,...(paths?{paths}:{})});
          ui.notify(paths?.[0]||'');
          ui.toast('恢复完成。请更新预览查看改动。');
          close(response);
        }catch(e){
          problem(e.message+' 请先刷新检查点并再次核对差异。');
          result=null;
        }finally{
          working=false;setBusy(false);controls();q('.ed-body').inert=false;
        }
      }
      from.onchange=to.onchange=compare;
      list.onchange=e=>{
        const row=e.target.closest('[data-index]');
        if(!row||!result)return;
        const path=result.changes[Number(row.dataset.index)].path;
        if(e.target.checked)selected.add(path);else selected.delete(path);
        controls();
      };
      list.onclick=e=>{
        const row=e.target.closest('[data-index]');
        if(row&&result)focus(Number(row.dataset.index));
      };
      el.addEventListener('click',e=>{
        const key=e.target.closest('[data-ed]')?.dataset.ed;
        if(key==='refresh')ui.run(()=>refresh());
        else if(key==='create')ui.run(create);
        else if(key==='part'||key==='all')ui.run(()=>restore(key==='part'));
      });
      ui.run(()=>refresh(id));
      return ()=>{ticket++;};
    }
  });
}
