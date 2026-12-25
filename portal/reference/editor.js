import { disabled, esc, limit, seconds, time } from './data.js';

const pct = v=>Number.isFinite(v)?Number((v*100).toFixed(3)):'';
const num = n=>Number.isFinite(n)?n:'';
const point = (x,y)=>pct(x)+'%, '+pct(y)+'%';
const actionName = a=>a.type==='tap'?'点击':'拖动';
const pointField = (label,key,value)=>`<label>${label} (%)<input type="number" data-coord="${key}" min="0" max="100" step="any" value="${pct(value)}"></label>`;

export function controls(ctx,ref,options,readOnly,main) {
  if (!main) return `<section class="rf-group"><h3>辅助参考</h3>
    <p>自动试玩只对照主参考。此素材会一起提供给 Agent。</p>
    ${readOnly?'':`<button class="pc-btn" type="button" data-rf="primary">${ctx.icon('star',15)}设为主参考</button>`}</section>`;
  if (!ref.frames?.length) return `<section class="rf-group"><h3>暂无自动对比</h3>
    <p>暂无参考画面，无法自动对比。${readOnly?'':'点击“重新采样”生成画面后可设置自动迭代。'}</p></section>`;
  const stopped = readOnly || !options.compare;
  return `<section class="rf-group">
    <label class="rf-toggle"><input type="checkbox" data-compare ${options.compare?'checked':''}${disabled(readOnly)}>编译后自动试玩并对比</label>
    <div class="rf-conditions" ${options.compare?'':'hidden'}>
      <div><div class="rf-label">最多自动迭代</div>
        <div class="rf-pills rf-rounds" role="group" aria-label="最多自动迭代">${[0,1,2].map(n=>
          `<button type="button" data-round="${n}" aria-pressed="${n===options.iterations}"${disabled(stopped)}>${n?n+' 次':'仅对比'}</button>`).join('')}</div>
      </div>
      <label>目标分数<input type="number" data-target inputmode="numeric" min="0" max="100" step="1" value="${num(options.target)}"${disabled(stopped)}></label>
      <p class="rf-note">0–100 分，只衡量画面相似度，不评价玩法。</p>
    </div>
    <p class="rf-usage"></p></section>`;
}

export function bindControls(root,options,change) {
  const area = root.querySelector('.rf-conditions');
  if (!area) return;
  const rounds = [...root.querySelectorAll('[data-round]')];
  const target = root.querySelector('[data-target]');
  function usage() {
    root.querySelector('.rf-usage').textContent = !options.compare ? '仅供 Agent 参考，不自动对比或迭代。' :
      options.iterations ? '画面未达标、存在需复核的差异或试玩失败时，最多额外调用 Codex ' + options.iterations + ' 轮，会使用账号额度。' :
        '保存对比结果，不额外调用 Codex 修改。';
  }
  usage();
  root.querySelector('[data-compare]').onchange = event=>{
    options.compare = event.target.checked;
    area.hidden = !options.compare;
    for (const el of [...rounds,target]) el.disabled = !options.compare;
    usage();
    change();
  };
  for (const b of rounds) b.onclick = ()=>{
    options.iterations = Number(b.dataset.round);
    for (const other of rounds) other.setAttribute('aria-pressed',String(b===other));
    usage();
    change();
  };
  target.oninput = ()=>{options.target=target.valueAsNumber;change()};
}

export function sampleEditor(root,ctx,ref,edit,readOnly,frameTime,change) {
  if (ref.kind==='image') {
    root.innerHTML = '<div class="rf-group"><h3>首帧对比</h3><p>图片只对照试玩首帧。需要比较动作过程时，可选择视频或 HTML 作为主参考。</p></div>';
    return;
  }
  let selected = -1;
  root.innerHTML = `<div class="rf-group">
    <div class="rf-bar"><h3>采样与操作</h3>${readOnly?'':`<button class="rf-link" type="button" data-rf="reset">恢复原设置</button>`}</div>
    <label>采样时间点（秒）
      <input type="text" placeholder="留空沿用已解析的时间点" data-times maxlength="200" value="${esc(edit.times)}"${disabled(readOnly)}>
    </label>
    <p>${readOnly?'':'用逗号分隔，最多 12 帧。'}范围 0–${time(limit(ref))}。${ref.kind==='video'?'长间隔在试玩时可能缩短。':''}</p>
    ${ref.kind==='html' && !readOnly?`<div class="rf-size">${['width','height'].map((key,i)=>
      `<label>采样${i?'高':'宽'} (px)<input type="number" data-size="${key}" min="100" max="2160" step="1" value="${num(edit[key])}"></label>`).join('')}</div>`:''}
    <div class="rf-bar rf-actions-bar"><b>试玩操作</b>${readOnly?'':`<button type="button" class="pc-btn" data-add="tap">${ctx.icon('mouse-pointer-click',14)}添加点击</button>
      <button type="button" class="pc-btn" data-add="drag">${ctx.icon('move',14)}添加拖动</button>`}</div>
    ${ref.kind==='video'?readOnly?
      (edit.actionSource==='model'?'<p>本轮操作由模型根据视频推测。复用时沿用相同操作。</p>':edit.actionSource==='fallback'?'<p>模型建议无效，本轮使用了备用操作。</p>':''):
      `<label class="rf-toggle"><input type="checkbox" data-infer ${edit.inferActions?'checked':''}>让 AI 根据视频推测操作</label>
      <p>勾选后，下列操作只在推测无效时使用。编辑或删除操作会切换到手动模式。</p>`:''}
    <div class="rf-actions"></div>
    ${readOnly?'':`<p>从首屏起计时，按开始时间执行。${ref.kind==='video'?'操作仅用于试玩。':'操作同时用于 HTML 采样和试玩。'}</p>
      <div class="rf-bar rf-sample"><span class="rf-changed" role="status"></span><button class="pc-btn" type="button" data-rf="sample">${ctx.icon('refresh-cw',14)}重新采样</button></div>`}
  </div>`;
  const $ = selector=>root.querySelector(selector);
  const surface = root.closest('.rf-layout').querySelector('.rf-surface');
  const tip = root.closest('.rf-layout').querySelector('.rf-guide');
  const infer=$('[data-infer]');
  function manual(){
    if(infer)infer.checked=edit.inferActions=false;
  }
  if(infer)infer.onchange=()=>{
    edit.inferActions=infer.checked;
    if(edit.inferActions){
      edit.manualActions=edit.actions.map(a=>({...a}));
      edit.actions=(ref.actions||[]).map(a=>({...a}));
      selected=-1;
      render();
    }else if(edit.manualActions){
      edit.actions=edit.manualActions;
      delete edit.manualActions;
      selected=-1;
      render();
    }
    change();
  };
  $('[data-times]').oninput = e=>{edit.times=e.target.value;change()};
  for (const field of root.querySelectorAll('[data-size]')) field.oninput = ()=>{
    edit[field.dataset.size] = field.valueAsNumber;
    change();
  };
  function markers() {
    const a = edit.actions[selected];
    surface.classList.toggle('rf-marking',!!a);
    tip.hidden = !a;
    tip.textContent = a ? '操作 ' + (selected+1) + ' · 在画面上' + (a.type==='tap'?'点选位置':'从起点拖到终点') : '';
    const coords = a && (a.type==='drag' ? [a.x,a.y,a.toX,a.toY] : [a.x,a.y]);
    if (!a || coords.some(v=>!Number.isFinite(v) || v<0 || v>1)) {
      surface.replaceChildren();
      return;
    }
    const marker = (x,y,name)=>`<span class="rf-marker" style="left:${pct(x)}%;top:${pct(y)}%">${name}</span>`;
    surface.innerHTML = (a.type==='drag'?`<svg viewBox="0 0 100 100" preserveAspectRatio="none">
      <line vector-effect="non-scaling-stroke" x1="${pct(a.x)}" y1="${pct(a.y)}" x2="${pct(a.toX)}" y2="${pct(a.toY)}"/></svg>`:'') +
      marker(a.x,a.y,a.type==='tap'?selected+1:'起') + (a.type==='drag'?marker(a.toX,a.toY,'终'):'');
  }
  function fields(a) {
    const drag = a.type==='drag';
    return `<div class="rf-fields">
      <label>开始 (秒)<input type="number" data-at min="0" max="${Number(limit(ref))/1000}" step=".001" value="${Number.isFinite(a.atMs)?seconds(a.atMs):''}"></label>
      ${pointField('X','x',a.x)}${pointField('Y','y',a.y)}
      ${drag?`<label>时长 (毫秒)<input type="number" data-duration min="80" max="2000" step="1" value="${num(a.durationMs)}"></label>
        ${pointField('终点 X','toX',a.toX)}${pointField('终点 Y','toY',a.toY)}`:''}
      </div>
      <div class="rf-bar"><span>左上角为原点</span>
        <button class="rf-link" type="button" data-done>完成标记</button></div>`;
  }
  const description = (a,i)=> `${i+1}. ${actionName(a)} · ${time(a.atMs)} · ${point(a.x,a.y)}${a.type==='drag'?` → ${point(a.toX,a.toY)} · ${num(a.durationMs)} ms`:''}`;
  function render() {
    $('.rf-actions').innerHTML = edit.actions.length ? edit.actions.map((a,i)=>{
      const label = description(a,i);
      if (readOnly) return `<p>${esc(label)}</p>`;
      return `<div class="rf-action">
        <div class="rf-bar"><button type="button" data-step="${i}" title="编辑操作 ${i+1}" aria-expanded="${selected===i}">${esc(label)}</button>
          <button type="button" class="pc-quick" data-delete="${i}" aria-label="移除操作 ${i+1}" title="移除操作">${ctx.icon('x',15)}</button>
        </div>${selected===i?fields(a):''}</div>`;
    }).join('') : '<p>未设置操作，试玩时只观察画面变化。</p>';
    for (const b of root.querySelectorAll('[data-add]')) b.disabled = edit.actions.length>=12;
    for (const b of root.querySelectorAll('[data-step]')) b.onclick = ()=>{
      const i = Number(b.dataset.step);
      selected = selected===i?-1:i;
      render();
      $('[data-step="'+i+'"]').focus({preventScroll:true});
    };
    for (const b of root.querySelectorAll('[data-delete]')) b.onclick = ()=>{
      manual();
      edit.actions.splice(Number(b.dataset.delete),1);
      selected = -1;
      render();change();
    };
    const a = edit.actions[selected];
    if (a) {
      $('[data-done]').onclick = ()=>{selected=-1;render()};
      $('.rf-fields').oninput = ({target})=>{
        manual();
        const n = target.valueAsNumber;
        if (target.hasAttribute('data-at')) a.atMs = Math.round(n*1000);
        else if (target.hasAttribute('data-duration')) a.durationMs = n;
        else if (target.dataset.coord) a[target.dataset.coord] = n/100;
        $('[data-step="'+selected+'"]').textContent = description(a,selected);
        markers();change();
      };
    }
    markers();
  }
  for (const b of root.querySelectorAll('[data-add]')) b.onclick = ()=>{
    manual();
    const type = b.dataset.add;
    const end = Math.max(0,...edit.actions.map(a=>a.atMs+(a.durationMs||110)));
    const atMs = Math.min(limit(ref),Math.max(frameTime()||0,Number.isFinite(end)?end:0));
    edit.actions.push(type==='tap'?{type,atMs,x:0.5,y:0.5}:{type,atMs,x:0.25,y:0.5,toX:0.75,toY:0.5,durationMs:350});
    selected = edit.actions.length-1;
    render();change();
    $('.rf-fields').scrollIntoView({block:'nearest'});
  };
  function place(e,end) {
    manual();
    const a = edit.actions[selected];
    const r = surface.getBoundingClientRect();
    const coord = n=>Math.round(10000*Math.max(0,Math.min(1,n)))/10000;
    const x = coord((e.clientX-r.left)/r.width), y = coord((e.clientY-r.top)/r.height);
    if (a.type==='drag' && end) Object.assign(a,{toX:x,toY:y});
    else Object.assign(a,{x,y});
    for (const field of root.querySelectorAll('[data-coord]')) field.value = pct(a[field.dataset.coord]);
    $('[data-step="'+selected+'"]').textContent = description(a,selected);
    markers();change();
  }
  surface.onpointerdown = e=>{
    if (selected<0 || !e.isPrimary || e.button!==0) return;
    e.preventDefault();
    surface.setPointerCapture(e.pointerId);
    place(e,false);
  };
  surface.onpointermove = e=>{if (selected>=0 && surface.hasPointerCapture(e.pointerId)) place(e,true)};
  surface.onpointerup = e=>{
    if (selected<0 || !surface.hasPointerCapture(e.pointerId)) return;
    place(e,true);
    surface.releasePointerCapture(e.pointerId);
  };
  render();
}
