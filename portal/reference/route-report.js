import { dimensions, esc, score, time } from './data.js';
import { copyRoutes, created, duration, evidence, goals, origin, shotsFor, succeeded, summary, verdict } from './route-data.js';

const percent=n=>Math.round(n*1000)/10+'%';
const point=(x,y)=>'('+percent(x)+', '+percent(y)+')';
const when=n=>Number.isFinite(n)?time(n):'时间未知';
const events={
  CHALLENGE_STARTED:'挑战开始',CHALLENGE_PASS_25:'达到 25%',CHALLENGE_PASS_50:'达到 50%',CHALLENGE_PASS_75:'达到 75%',
  CHALLENGE_SOLVED:'通关',CHALLENGE_FAILED:'失败',CHALLENGE_RETRY:'重试',ENDCARD_SHOWN:'展示结束页',CTA_CLICKED:'点击安装',
};

export function downloadRoutes(routes,key) {
  const blob=new Blob([JSON.stringify(copyRoutes(routes),null,2)+'\n'],{type:'application/json;charset=utf-8'});
  const link=document.createElement('a');
  link.download='验收路线-'+key+'.json';
  link.href=URL.createObjectURL(blob);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),1500);
}

export function routePlan(route,index) {
  const {actions,readyMs,untilMs,snapshots,timeoutMs}=route;
  const extra=route.goal!=='timeout'?'':timeoutMs==null?' · 不核对倒计时长':' · 预期超时 '+time(timeoutMs);
  return `<div class="rf-route-plan">
    <h3>${index+1}. ${goals[route.goal]} <small>${dimensions(route)}</small></h3>
    <p>启动等待 ${time(readyMs)} · 观察 ${time(untilMs)}${extra}</p>
    <details><summary>${actions.length} 个操作 · ${snapshots.length} 张计划快照</summary>
      <ol>${actions.map(a=>`<li>${time(a.atMs)} · ${a.type==='tap'?'点击 '+point(a.x,a.y):
        '拖动 '+point(a.x,a.y)+' → '+point(a.toX,a.toY)+' · '+time(a.durationMs)}</li>`).join('')}</ol>
      ${snapshots.length?`<p>快照时间 ${snapshots.map(time).join('、')}</p>`:''}
    </details>
  </div>`;
}

function pairedImages(s,lazy=false) {
  const image=(url,label,stamp)=>`<span class="rf-route-frame"><img src="${esc(url)}" ${lazy?'loading="lazy"':''} alt="${label}快照">
    <span>${label}${!lazy && stamp?' · '+stamp:''}</span></span>`;
  return `<span class="rf-route-images">${s.referenceUrl?image(s.referenceUrl,'原件',s.sourceLabel):''}${image(s.url,'作品',s.label)}</span>`;
}
const caption=s=>s.label+(s.score!=null?' · 画面 '+score(s.score):'');
function onImageError(event) {
  if (event.target instanceof HTMLImageElement) event.target.replaceWith('画面不可用');
}

function routeShots(modal,shots,index) {
  modal({title:'验收快照',width:1080,
    html:`<div class="rf-sub rf-zoom">
      <div class="rf-route-large"></div>
      <p role="status"></p>
      <div class="rf-pills" aria-label="查看快照时间点">${shots.map((s,i)=>
        `<button type="button" data-route-image="${i}">${s.label}</button>`).join('')}</div></div>`,
    onMount(host) {
      const pair=host.querySelector('.rf-route-large'), buttons=host.querySelectorAll('[data-route-image]');
      pair.addEventListener('error',onImageError,true);
      function view(i) {
        buttons.forEach((button,j)=>button.setAttribute('aria-pressed',String(i===j)));
        pair.innerHTML=pairedImages(shots[i]);
        host.querySelector('[role=status]').textContent=caption(shots[i])+(shots[i].score!=null?'。帧分仅供视觉参考。':'');
        const tab=buttons[i], row=tab.parentElement;
        row.scrollLeft=tab.offsetLeft-(row.clientWidth-tab.clientWidth)/2;
      }
      buttons.forEach((button,i)=>button.onclick=()=>view(i));
      view(index);
    },
  });
}

function eventLog(result) {
  const rows=Array.isArray(result.events)?result.events.filter(Boolean).slice(0,60):[];
  if (!rows.length) return '<p>未记录挑战事件。</p>';
  return `<details class="rf-route-events" ${rows.length<=6?'open':''}><summary>事件记录 · ${rows.length}</summary>
    <ol>${rows.map(event=>`<li><time>${when(event.atMs)}</time>
      <span>${Object.hasOwn(events,event.name)?events[event.name]+' · ':''}${esc(event.name)}</span></li>`).join('')}</ol></details>`;
}

function resultBody(result,i,shots) {
  if (!result) return '<p class="rf-route-failure">未执行这条路线。</p>';
  const visual=Number.isFinite(result.score) && result.score>=0 && result.score<=100 && shots.some(s=>s.referenceUrl);
  return `<div class="rf-route-outcome">
    <div class="rf-bar"><b data-ok="${succeeded(result)}">${succeeded(result)?'通过':'未通过'}</b>
      <small>${result.runId?'试玩 '+esc(result.runId)+' · ':''}耗时 ${when(result.elapsedMs)}</small></div>
    ${result.error?`<p class="rf-route-failure">${esc(result.error)}</p>`:''}
    ${eventLog(result)}
    ${result.note?`<p>${esc(result.note)}</p>`:''}
    ${shots.length?`<div class="rf-strip" aria-label="查看验收快照">${shots.map((s,j)=>
      `<button type="button" data-route-row="${i}" data-route-shot="${j}">${pairedImages(s,true)}
      <span>${caption(s)}</span></button>`).join('')}</div>`:'<p>暂无可用快照。</p>'}
    ${visual||shots.some(s=>s.score!=null)?`<p>${visual?'路线画面相似度 '+score(result.score)+'。':''}帧分仅供核对画面，路线通过与否按实际操作和事件判定。</p>`:''}
  </div>`;
}

export function renderReport(body,report,modal,load) {
  const state=verdict(report);
  const images=report.results.map(result=>shotsFor(result,report.projectId));
  body.innerHTML=`<div class="rf-route-results">
    <div class="rf-bar"><strong data-ok="${state.ok}">${state.text}</strong>
      <button type="button" class="rf-link" data-route-download>下载路线 JSON</button>
      ${load?'<button type="button" class="pc-btn" data-route-load>载入路线</button>':''}</div>
    <p>构建 ${esc(report.jobId)} · ${origin(report)} · ${esc(created(report))}</p>
    <p>AppLovin 离线试玩 · 计划总时长 ${time(duration(report.routes))}。操作、事件和快照以启动等待结束为 0 秒。</p>
    ${report.routes.map((route,i)=>`<section class="rf-route-row">${routePlan(route,i)}
      ${resultBody(report.results[i],i,images[i]||[])}</section>`).join('')}</div>`;
  body.querySelector('[data-route-download]').onclick=()=>downloadRoutes(report.routes,report.id);
  if (load) body.querySelector('[data-route-load]').onclick=()=>load(copyRoutes(report.routes));
  for (const b of body.querySelectorAll('[data-route-shot]')) {
    b.onclick=()=>routeShots(modal,images[Number(b.dataset.routeRow)],Number(b.dataset.routeShot));
    b.addEventListener('error',onImageError,true);
  }
}

export function routeEvidence(root,ref,entry,projectId,modal) {
  const info=evidence(ref,entry,projectId);
  if (!info) return;
  const {report}=info;
  root.innerHTML=`<div class="rf-route-evidence"><div class="rf-bar">
    <strong data-ok="${info.ok??'none'}">${esc(info.text)}</strong>
    ${report?'<button type="button" class="rf-link" data-route-report>查看验收详情 ›</button>':''}</div>
    <p>${report?'本次仅核对所选路线（'+summary(report.routes)+'），不代表其他玩法或关卡。':'画面分只反映采样相似度，无法确认整局玩法。'}</p></div>`;
  if (report) root.querySelector('[data-route-report]').onclick=()=>modal({
    title:'整局验收记录',width:840,html:'<div class="rf-sub rf-route-body"></div>',
    onMount(host) {renderReport(host.querySelector('.rf-route-body'),report,modal)},
  });
}
