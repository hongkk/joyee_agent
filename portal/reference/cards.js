import { esc, frames, frameURL, kinds, primary, score, title, disabled, outcome, highestVisual,
  visualIssue, countText, replicaState, reuseMode, stringList, usedText } from './data.js';
import { evidence } from './route-data.js';

function thumb(ref) {
  const src = frameURL(frames(ref)[0]?.url);
  return src ? `<img loading="lazy" src="${esc(src)}" alt="">` : `<span class="rf-kind">${esc(kinds[ref.kind])}</span>`;
}
function description(ref) {
  const count=frames(ref).length;
  const art=ref.kind==='html' && Number.isSafeInteger(ref.replica?.textureCount)?ref.replica.textureCount:0;
  return [kinds[ref.kind],count?count+' 帧':'静态解析',art?art+' 张原图':''].filter(Boolean).join(' · ');
}

export function referenceChips(refs,options,locked) {
  if (!refs?.length) return '';
  const main = primary(refs,options);
  return refs.map(ref=>{
    const label = ref === main ? '主参考' : '参考';
    const sub = ref !== main ? '' : options?.compare === false ? ' · 仅参考' :
      options?.iterations === 0 ? ' · 仅对比' : ' · 最多迭代 ' + Number(options?.iterations ?? 1) + ' 次';
    const attrs = `data-value="${esc(ref.id)}"${disabled(locked)}`;
    const textures = ref.kind==='html' && ref===main ? ' · '+reuseMode(options?.importTextures) : '';
    const routes = ref===main && options?.compare && options?.routes?.length?' · '+Number(options.routes.length)+' 条验收路线':'';
    return `<div class="chat-upload rf-chip" data-primary="${ref===main}">
      <button type="button" data-action="reference-edit" ${attrs} title="编辑${label} · ${esc(title(ref))}" aria-haspopup="dialog">
        ${thumb(ref)}<span>${esc(title(ref))}<small>${label} · ${frames(ref).length} 帧${textures}${routes}${sub}</small></span>
      </button><button type="button" class="chat-icon" data-action="reference-remove" ${attrs}
        aria-label="移除参考 ${esc(title(ref))}" title="移除参考"><span aria-hidden="true">×</span></button>
    </div>`;
  }).join('');
}

function replicaCard(replica,button) {
  if (!replica) return '';
  const alerts=stringList(replica.warnings);
  const read=stringList(replica.readModules).length;
  const observed=countText(replica.usedCount)==='—'?'试玩尚未核验':'试玩观察到 '+usedText(replica.usedCount);
  const caution=alerts.length || !['prepared','imported','verified'].includes(replica.state) ||
    (replica.state==='verified' && !(replica.usedCount>0));
  return `<button ${button} data-reference-pane="replica" class="rf-replica-card" data-caution="${!!caution}">
    <span>原图复用 · ${replicaState(replica)}<span>查看记录 ›</span></span>
    <small>写入 ${countText(replica.importedCount)} 张 · ${observed} · 读取 ${read} 个模块</small>
    ${alerts.length?`<small class="rf-card-alert" title="${esc(alerts[0])}">${alerts.length} 条提醒 · ${esc(alerts[0])}</small>`:''}
  </button>`;
}

export function referenceCard(turn) {
  const refs = turn?.references;
  if (!refs?.length) return '';
  const options = turn.referenceOptions;
  const main = primary(refs,options);
  const comparisons = turn.comparisons || [];
  const last = comparisons.at(-1);
  const best=highestVisual(comparisons);
  const issue=visualIssue(last,options?.target);
  const routes=turn.comparisonState==='unavailable'?null:evidence(main,last);
  const review=last?.usable===false || !Number.isFinite(last?.score);
  const state=issue==='画面未通过'?issue+'，目标 '+Number(options?.target??85)+' 分':
    issue || (turn.comparisonState==='matched' && review?'需人工复核':outcome(turn.comparisonState));
  const text = last && turn.comparisonState==='unavailable' ? '本次未完成 · 此前有 '+comparisons.length+' 版对照' :
    last ? `${state || '画面对比'} · ${comparisons.length} 版 · ${last.usable === false ? '本版不可评分' : (last.views?.length?'主画面 ':'')+score(last.score)}` :
    state || (options?.compare === false ? '本轮未启用自动对比' : '本轮暂无对比结果');
  const button = ref => `type="button" data-action="reference-view" data-turn="${esc(turn.id)}" data-value="${esc(ref.id)}" aria-haspopup="dialog"`;
  return `<section class="rf-card" aria-label="本轮参考素材">${refs.map(ref=>`<button ${button(ref)} class="rf-ref" title="查看参考 · ${esc(title(ref))}">
    ${thumb(ref)}<span>${esc(title(ref))}<small>${ref===main?'主参考':'参考'} · ${esc(description(ref))}</small></span>
    <span aria-hidden="true">›</span></button>`).join('')}
    ${replicaCard(turn.replica,button(refs.find(r=>r.id===turn.replica?.referenceId)||main))}
    ${last ? `<button class="rf-result" data-caution="${!!(issue||review)}" ${button(main)}>${esc(text)}<span>查看 ›</span></button>` :
      `<small>${esc(text)}</small>`}
    ${routes?`<small class="rf-route-note" data-caution="${routes.ok===false}">${esc(routes.text)}</small>`:''}
    ${best>=0&&best<comparisons.length-1?`<small>第 ${best+1} 版${main.kind==='image'?'首屏':'画面'}得分最高 · ${score(comparisons[best].score)}</small>`:''}</section>`;
}
