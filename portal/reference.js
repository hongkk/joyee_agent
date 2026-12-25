// This entry point is also imported by the conversation renderer. Importing it
// installs no listeners, loads no media and makes no requests.
import { ACCEPT, disabled, esc, frames, kinds, needsSample, plan, primary, settings, symbols, title } from './reference/data.js';
import { preview } from './reference/preview.js';
import { controls, bindControls, sampleEditor } from './reference/editor.js';
import { showComparison } from './reference/comparison.js';
import { verifyButtons, bindVerification } from './reference/verify.js';
import { bindRoutes } from './reference/routes.js';
import { bindReuse, reuseControls, showReplica } from './reference/replica.js';
import { library } from './reference/library.js';
import { droppedFiles, privateFile } from './chat/drafts.js';
import { groupReferences } from './chat/reference-package.js';
export { referenceCard, referenceChips } from './reference/cards.js';

export function openReferences(ctx,{
  turn,refs=turn?.references||[],options=turn?.referenceOptions||{},readOnly=false,
  selectedId,comparisonId,initialPane,signal,maxRefs=8,onSave,onUpload,
}={}) {
  if (signal?.aborted) return;
  const projectId = ctx.project.id, sessionId = ctx.agent?.currentId;
  const base = ctx.api('references/');
  const items = [...refs], edits = new Map();
  const prefs = {compare:options?.compare!==false,iterations:options?.iterations??1,target:options?.target??85};
  let main = primary(items,options);
  let selected = items.find(r=>r.id===selectedId) || main;
  let comparisons = turn?.comparisons || [], comparisonState = turn?.comparisonState;
  let replica = turn?.replica, replicaKey = JSON.stringify(replica);
  let pane = !items.length && !readOnly ? 'library' :
    readOnly && replica && initialPane==='replica' && !comparisonId ? 'replica' :
    readOnly && comparisons.length && (comparisonId || selected===main) ? 'comparison' : 'refs';
  if (main) edits.set(main.id,plan(main,options));
  const emptyStart = !items.length;
  const titleText = readOnly?'本轮参考与对比':'参考素材';
  return ctx.modal({title:titleText,width:996,
    html:`<div class="rf-dialog">
      <div class="rf-tools"></div>
      <div class="rf-content"></div>
      <div class="rf-message" role="alert" hidden></div>
      <div class="rf-progress" role="status" hidden>
        <div class="rf-bar"><span></span><button type="button" data-rf="cancel" class="rf-link">取消上传</button></div>
        <progress max="100" aria-label="正在处理参考素材"></progress></div>
      <div class="rf-footer">
        ${readOnly ? (onSave && turn?.message ? '<label><input type="checkbox" data-reuse>同时复用原提示词</label>' : '') :
          '<span>仅使用你有权使用的素材。发送后，Codex 可能联网并使用账号额度。</span>'}
        <div class="rf-buttons"><button class="pc-btn" type="button" data-pc="close">${onSave?'取消':'关闭'}</button>
          ${onSave ? `<button class="pc-btn strong" type="button" data-rf="save">${readOnly?'复用到草稿':emptyStart?'添加到对话':'保存设置'}</button>` : ''}
        </div>
      </div>
      <input type="file" data-ref-files multiple accept="${ACCEPT}" hidden>
    </div>`,
    onMount(root,close) {
      root.classList.add('rf-body');
      const $ = selector=>root.querySelector(selector);
      const content = $('.rf-content'), tools = $('.rf-tools'), notice = $('.rf-message');
      const saveButton = $('[data-rf=save]'), progress = $('.rf-progress'), fileInput = $('[data-ref-files]');
      const dialog = $('.rf-dialog'), children = new Set();
      const copies = new Map();
      let player, busy=false, upload, closed=false, staticOnly=false;
      function centerSelection() {
        for (const active of tools.querySelectorAll('[data-current=true],.rf-pills [aria-pressed=true]')) {
          active.parentElement.scrollLeft = active.offsetLeft-(active.parentElement.clientWidth-active.clientWidth)/2;
        }
      }
      const toolbarObserver = new ResizeObserver(centerSelection);
      toolbarObserver.observe(tools);
      const live = ()=>!closed && !signal?.aborted && ctx.project?.id===projectId && ctx.agent?.currentId===sessionId;
      function request(op,body,requestSignal) {
        if (!live()) throw new Error('当前项目或会话已经切换。');
        if (/^(routes|validate|running)(?:\?|$)/.test(op) && base!=='/api/projects/'+projectId+'/references/')
          throw new Error('当前工程与验收路线不匹配，请重新打开参考素材。');
        return ctx.request(base+op,body,requestSignal);
      }
      function modal(args) {
        const dispose = ctx.modal({...args,onClose(){children.delete(dispose)}});
        children.add(dispose);
      }
      function message(text='',type='error') {
        notice.hidden = !text;
        notice.dataset.state = type;
        notice.textContent = text;
      }
      function working(text='') {
        busy = !!text;
        tools.inert = content.inert = busy;
        dialog.setAttribute('aria-busy',String(busy));
        progress.hidden = !busy;
        if (saveButton) saveButton.disabled = busy || (!items.length && emptyStart);
        if (busy) {
          message();
          progress.querySelector('progress').removeAttribute('value');
          progress.querySelector('span').textContent = text;
          $('[data-rf=cancel]').hidden = !upload;
        }
      }
      function validEdit() {
        if (!main) return null;
        if (!edits.has(main.id)) edits.set(main.id,plan(main));
        return settings(main,edits.get(main.id),prefs);
      }
      function changed() {
        message();
        const state = $('.rf-changed');
        if (!state) return;
        try {
          const values = validEdit();
          const different = needsSample(main,values,edits.get(main.id));
          const last = values.actions.at(-1);
          const late = last && values.times.length && last.atMs + (last.durationMs||110)>values.times.at(-1);
          state.textContent = (late?'最后一个操作结束后没有采样点，可补一帧观察反馈。':'') +
            (different?'保存时将重新采样，保留原素材。':'重新采样会生成新记录。');
          state.classList.toggle('rf-pending',!!(different || late));
        } catch (error) {
          state.textContent = error.message;
          state.classList.add('rf-pending');
        }
      }
      function drawTools() {
        const tab = (key,text,symbol)=>`<button type="button" data-rf="${key}" aria-pressed="${pane===key}">${ctx.icon(symbol,15)}${text}</button>`;
        tools.innerHTML = `<div class="rf-bar">
          <div class="rf-pills" role="group" aria-label="素材视图">
            ${items.length ? tab('refs','已选素材 · '+items.length,'layers') : ''}
            ${!readOnly ? tab('library','已解析素材','folder-open') : ''}
            ${readOnly && replica ? tab('replica','复用记录','images') : ''}
            ${readOnly && comparisons.length ? tab('comparison','对比结果 · '+comparisons.length,'columns-2') : ''}
          </div>
          ${!readOnly && onUpload ? `<div class="rf-buttons"><label class="rf-static"><input type="checkbox" data-static ${staticOnly?'checked':''}>HTML 仅解析代码</label>
        <button class="pc-btn" type="button" data-rf="folder"${disabled(items.length>=maxRefs)}>${ctx.icon('folder-up',15)}选择目录</button>
        <button class="pc-btn" type="button" data-rf="upload"${disabled(items.length>=maxRefs)}>
            ${ctx.icon('upload',15)}上传素材</button></div>`:''}
        </div>
        ${!readOnly && items.length>=maxRefs?'<p class="rf-note">本轮附件已满。移除一个附件后可继续添加。</p>':''}
        ${pane==='refs' && items.length?`<div class="rf-files" role="group" aria-label="切换参考素材">
          ${items.map(ref=>`<div data-current="${ref===selected}">
            <button type="button" data-rf="select" data-id="${esc(ref.id)}" title="${esc(title(ref))}" aria-pressed="${ref===selected}">
              ${ctx.icon(symbols[ref.kind] || 'file',14)}<span>${esc(title(ref))}</span>${ref===main?'<b>主参考</b>':''}</button>
            ${!readOnly?`<button type="button" data-rf="remove" data-id="${esc(ref.id)}" aria-label="移除 ${esc(title(ref))}" title="从本轮移除">${ctx.icon('x',14)}</button>`:''}
          </div>`).join('')}</div>`:''}`;
        const mode = tools.querySelector('[data-static]');
        if (mode) mode.onchange=()=>{
          staticOnly=mode.checked;
          dialog.classList.toggle('rf-static-only',staticOnly);
        };
        centerSelection();
      }
      async function openBuild(job,version,copy){
        if(!live()||busy||job.projectId!==projectId)return;
        try{
          if(!copy){
            close();
            return await ctx.open('preview',{jobId:job.id});
          }
          if(!job.hasSource||!job.sourceHash)throw Error('这次构建未保存源码。');
          const confirmed=await ctx.confirm('将以第 '+(version+1)+' 版源码创建独立的私有 Remix，初始化 Git 并编译。原工程、对话和参考文件将留在原处。','另存为新工程');
          if(!confirmed||!live()||busy)return;
          working('正在核对构建版本并创建新工程…');
          if(!copies.has(job.id)){
            const key=crypto.randomUUID(),token=key.slice(0,8);
            copies.set(job.id,{jobId:job.id,sourceHash:job.sourceHash,visibility:'private',requestId:key,
              items:[{name:Array.from(ctx.project.name).slice(0,21).join('')+' · 版本 '+(version+1)+' '+token,
                branch:'version-'+token}]});
          }
          const response=await ctx.request(ctx.api('pages/remix'),copies.get(job.id));
          const project=response.projects[0];
          if(!response.duplicate){
            try{await ctx.request('/api/projects/'+project.id+'/build',{mode:'preview'})}
            catch(e){ctx.toast('已创建副本，编译未能启动。'+e.message,'error')}
          }
          await ctx.refresh();
          if(!live())return;
          close();
          await ctx.selectProject(project.id);
          ctx.toast('已从第 '+(version+1)+' 版创建独立工程。','success');
        }catch(e){
          if(live()){working();message(e.message)}
          else ctx.toast?.(e.message,'error');
        }
      }
      function render() {
        player?.dispose();
        player = null;
        message();
        working();
        drawTools();
        content.replaceChildren();
        content.scrollTop = 0;
        if (pane==='replica') return showReplica(content,items.find(ref=>ref.id===replica.referenceId)||main,
          replica,comparisons.at(-1),comparisonState,prefs.target,{ctx,modal,request});
        if (pane==='comparison') return showComparison(content,ctx,modal,items,prefs,comparisons,{
          state:comparisonState,comparisonId,select:id=>{comparisonId=id},openBuild,request,
        });
        if (pane==='library') return library(content,{ctx,request,refs:items,maxRefs,choose:ref=>add([ref]),upload:onUpload && items.length<maxRefs});
        if (!selected) {
          content.innerHTML = '<p class="rf-empty">这一轮未保留参考素材。</p>';
          return;
        }
        const current = selected===main;
        content.innerHTML = `<div class="rf-layout">
          <div class="rf-preview-column"></div>
          <div class="rf-options">${current && selected.kind==='html'?reuseControls(selected,readOnly):''}
            ${current&&!readOnly?verifyButtons(selected,ctx.project):''}
            ${controls(ctx,selected,prefs,readOnly,current)}
            <div class="rf-editor"></div>
          </div>
        </div>`;
        player = preview($('.rf-preview-column'),ctx,selected,modal,request);
        if (!current) return;
        if (!edits.has(main.id)) edits.set(main.id,plan(main));
        if (main.kind==='html') bindReuse(content,edits.get(main.id),readOnly);
        if (!readOnly) bindVerification(content,{ctx,modal,request,ref:main,prefs});
        const updateRoutes=!readOnly && main.kind==='html' ?
          bindRoutes(content,{ctx,modal,request,ref:main,prefs,edit:edits.get(main.id),changed}) : null;
        bindControls(content,prefs,()=>{changed();updateRoutes?.()});
        sampleEditor($('.rf-editor'),ctx,main,edits.get(main.id),readOnly,()=>player.time(),changed);
        changed();
        if (readOnly && comparisonState==='unavailable') message('这一轮的最新试玩对比未完成。请查看对话中的失败原因。');
      }
      function add(results) {
        let first;
        for (const item of results) {
          if (!item?.id || !Object.hasOwn(kinds,item.kind)) continue;
          let ref = items.find(r=>r.id===item.id);
          if (!ref && items.length<maxRefs) {items.push(item);ref=item}
          first ??= ref;
        }
        if (!first) return message('未能添加素材，请检查文件或本轮附件数量。');
        selected = first;
        main ??= first;
        pane='refs';
        render();
      }
      function remove(id) {
        const index = items.findIndex(r=>r.id===id);
        if (index===-1) return;
        items.splice(index,1);
        edits.delete(id);
        if (main?.id===id) main=items[0];
        if (selected?.id===id) selected=items[index] || items.at(-1);
        if (!items.length) pane='library';
        render();
      }
      async function processFiles(selection) {
        if (!onUpload || busy || !live() || readOnly) return;
        const controller = upload = new AbortController();
        working('正在检查文件…');
        function onProgress({loaded,total,name,stage}) {
          if (!live() || upload!==controller || controller.signal.aborted) return;
          const pct = total>0 && Number.isFinite(loaded) ? Math.max(0,Math.min(100,Math.round(loaded*100/total))) : null;
          const progressBar = progress.querySelector('progress');
          if (pct!==null) progressBar.value = pct;
          else progressBar.removeAttribute('value');
          progress.querySelector('span').textContent = [stage||'正在上传',name,pct===null?'':pct+'%'].filter(Boolean).join(' · ');
        }
        try {
          const raw = Array.isArray(selection) ? selection : await droppedFiles(selection);
          if (!raw.length) return;
          let notice='';
          const files=await groupReferences(raw,text=>{notice=text},controller.signal);
          if (!live() || upload!==controller || controller.signal.aborted) return;
          if (items.length+files.length>maxRefs) return message('本轮还可添加 '+Math.max(0,maxRefs-items.length)+' 个参考素材。');
          const bad=files.find(f=>privateFile(f) || !f.size || f.size>100000000 || !ACCEPT.split(',').some(s=>f.name.toLowerCase().endsWith(s)));
          if (bad) return message(bad.name+' 未上传。请选择 1 至 100,000,000 字节的图片、HTML、可玩 ZIP 或视频文件。');
          working('正在上传 '+files.length+' 个文件…');
          const results = await onUpload(files,{signal:controller.signal,onProgress,staticOnly});
          if (live() && upload===controller && !controller.signal.aborted) {
            add(results);
            if (notice) message(notice,'info');
          }
        } catch (error) {
          if (live() && upload===controller && !controller.signal.aborted) message(error.message);
        } finally {
          if (live() && upload===controller) {upload=null;working()}
        }
      }
      async function sample(explicit) {
        const opts = validEdit();
        if (!main) return null;
        const edit = edits.get(main.id);
        if (!explicit && !needsSample(main,opts,edit)) {
          if (!frames(main).length) return {...opts,compare:false,iterations:0};
          return opts;
        }
        working('正在本机重新采样，原素材保持不变…');
        const result = await request('sample',{
          id:main.id,times:opts.times,actions:opts.actions,
          ...(main.kind==='html'?{width:edit.width,height:edit.height}:{}),
        });
        if (!live()) return;
        if (!result?.id || !frames(result).length)
          throw new Error(result?.warnings?.join(' ') || '没有生成新的画面。原素材已保留，请检查采样设置。');
        items[items.indexOf(main)] = result;
        edits.delete(main.id);
        main = selected = result;
        edits.set(main.id,plan(main,{actions:main.kind==='video'&&!opts.inferActions?opts.actions:main.actions,
          importTextures:opts.importTextures,importSounds:opts.importSounds,recordReplica:opts.recordReplica,
          useRoutes:edit.useRoutes,routes:edit.routes,inferActions:opts.inferActions}));
        pane = 'refs';
        render();
        message('已生成 '+frames(main).length+' 帧，原素材仍可从“已解析素材”选取。','success');
        return validEdit();
      }
      async function save() {
        const values = readOnly ? validEdit() : await sample(false);
        if (!live()) return;
        const text = $('[data-reuse]')?.checked ? turn.message : undefined;
        working('正在更新草稿…');
        const saved = await onSave([...items],values,text);
        if (!live()) return;
        if (saved===false) {working();return}
        close();
      }
      root.addEventListener('click',async e=>{
        const b = e.target.closest('[data-rf]');
        if (!b || b.disabled || !live()) return;
        const op = b.dataset.rf;
        if (op==='cancel' && upload) {
          upload.abort();
          upload=null;working();
          message('已取消上传。已解析的文件仍可在本项目中选取。','info');
          return;
        }
        if (busy) return;
        try {
          if (op==='save') return await save();
          if (op==='sample') return await sample(true);
          if (op==='upload' || op==='folder') {
            fileInput.webkitdirectory=op==='folder';
            fileInput.accept=op==='folder'?'':ACCEPT;
            return fileInput.click();
          }
          if (op==='remove') return remove(b.dataset.id);
          if (op==='select') selected = items.find(r=>r.id===b.dataset.id);
          if (op==='primary') main = selected;
          if (op==='reset') {
            const {importTextures,importSounds,recordReplica,useRoutes,routes}=edits.get(main.id)||{};
            edits.set(main.id,plan(main,{importTextures,importSounds,recordReplica,useRoutes,routes}));
          }
          if (pane==='replica' && op==='refs') selected=items.find(ref=>ref.id===replica.referenceId)||main;
          if (pane==='replica' && op==='comparison') comparisonId=undefined;
          if (['refs','library','comparison','replica'].includes(op)) pane=op;
          render();
          if (op==='select') tools.querySelector('[data-current=true] button')?.focus({preventScroll:true});
        } catch (error) {
          if (live()) {working();message(error.message)}
        }
      });
      fileInput.onchange = ()=>{
        const files = Array.from(fileInput.files);
        fileInput.value = '';
        void processFiles(files);
      };
      if (onUpload && !readOnly) {
        root.ondragover = e=>{
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          dialog.classList.add('rf-drag');
        };
        root.ondragleave = e=>{if (!root.contains(e.relatedTarget)) dialog.classList.remove('rf-drag')};
        root.ondrop = e=>{
          e.preventDefault();
          dialog.classList.remove('rf-drag');
          void processFiles(e.dataTransfer);
        };
      }
      render();
      signal?.addEventListener('abort',close,{once:true});
      const offState = ctx.on?.('state',()=>{if (!live()) close()});
      const offAgent = ctx.on?.('agent',()=>{
        if (!live()) return close();
        if (!readOnly || !turn) return;
        const latest = ctx.currentSession?.turns?.find(t=>t.id===turn.id);
        if (!latest) return;
        const upgraded=latest.originalReferenceId && latest.originalReferenceId===main?.id &&
          latest.references?.find(r=>r.id===latest.referenceOptions?.primaryId && r.id!==main.id);
        if (upgraded) {
          items[items.indexOf(main)]=upgraded;
          edits.delete(main.id);
          if (selected===main) selected=upgraded;
          main=upgraded;
          edits.set(main.id,plan(main,latest.referenceOptions));
        }
        const key=JSON.stringify(latest.replica);
        const replicaChanged=!!latest.replica && key!==replicaKey;
        const resultsChanged=latest.comparisons?.length>comparisons.length || comparisonState!==latest.comparisonState;
        if (!upgraded && !replicaChanged && !resultsChanged) return;
        if (replicaChanged) {replica=latest.replica;replicaKey=key}
        comparisons=latest.comparisons||comparisons;
        comparisonState=latest.comparisonState;
        if (upgraded || pane==='replica' || (pane==='comparison' && resultsChanged)) {
          const offset=content.scrollTop;
          render();
          content.scrollTop=offset;
        } else drawTools();
      });
      return ()=>{
        closed = true;
        player?.dispose();
        upload?.abort();
        toolbarObserver.disconnect();
        signal?.removeEventListener('abort',close);
        offState?.();offAgent?.();
        for (const dispose of children) dispose();
      };
    },
  });
}
