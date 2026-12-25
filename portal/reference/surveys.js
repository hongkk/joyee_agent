import { dimensions, disabled, esc, frameURL, frames, image, orientation, time, warnings, stringList } from './data.js';
import { zoomDialog } from './detail.js';

export function sampledViews(ref) {
  const groups=new Map();
  if (!Array.isArray(ref.replica?.survey)) return [];
  for (const frame of ref.replica.survey) {
    if (!frame) continue;
    const key=orientation(frame)+dimensions(frame);
    if (!groups.has(key)) groups.set(key,{...frame,frames:[]});
    groups.get(key).frames.push(frame);
  }
  return [...groups.values()];
}
const pct=n=>Number.isFinite(n)?Math.round(n*100)+'%':'—';
const point=(x,y)=>'('+pct(x)+', '+pct(y)+')';
function actionText(a) {
  return time(a.atMs)+' · '+(a.type==='drag'?
    '拖动 '+point(a.x,a.y)+' → '+point(a.toX,a.toY)+' · '+time(a.durationMs):'点击 '+point(a.x,a.y));
}

export function renderSurveys(root,items,projectId,modal,upload=false) {
  if (!Array.isArray(items) || !items.length) return;
  const groups=items.filter(Boolean);
  root.innerHTML=`<h3>${upload?'补充采样':'原件试玩记录'}</h3>
    <p>${upload?'点击放大补充画面。主参考的采样设置保持不变。':'查看原 HTML 的操作和画面。每个构建实际采用的对照以“对比结果”为准。'}</p>
    ${groups.map((s,i)=>{
      const actions=Array.isArray(s.actions)?s.actions.filter(Boolean):[];
      const label=orientation(s)+' · '+dimensions(s);
      return `<div class="rf-survey-row">
        <div class="rf-bar"><strong>${label}</strong>${s.selected?'<b>已选作对照</b>':''}
          ${Number.isFinite(s.readyMs)?`<small>就绪 ${time(s.readyMs)}</small>`:''}</div>
        ${frames(s).length?`<div class="rf-strip" role="group" aria-label="${label} 采样时间">
          ${frames(s).map((frame,index)=>`<button type="button" data-survey="${i}" data-snapshot="${index}"${disabled(!frameURL(frame.url,projectId))}>
            ${image(frame.url,label,projectId,true)}<span>${time(frame.atMs)}</span></button>`).join('')}
        </div>`:'<p>暂无画面。</p>'}
        ${actions.length?`<details><summary>查看 ${actions.length} 个操作</summary><ol>${actions.map(a=>`<li>${esc(actionText(a))}</li>`).join('')}</ol></details>`:''}
        ${warnings(stringList(s.warnings))}
      </div>`;
    }).join('')}`;
  for (const b of root.querySelectorAll('[data-survey]')) b.onclick=()=>{
    const group=groups[Number(b.dataset.survey)];
    const items=frames(group).map(frame=>({url:frame.url,label:orientation(group)+' · '+time(frame.atMs)}));
    zoomDialog(modal,projectId,items,Number(b.dataset.snapshot));
  };
}
