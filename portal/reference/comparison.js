import { esc, frameURL, image, score, time, title, warnings, disabled, outcome, highestVisual,
  dimensions, orientation, views, visualIssue, stringList, usedText } from './data.js';
import { zoomDialog } from './detail.js';
import { routeEvidence } from './route-report.js';

function pictures(pair,repeat=false) {
  return [
    {url:pair.referenceUrl,label:repeat?'原件初次采样':'参考画面'},
    {url:pair.actualUrl,label:repeat?'原件再次采样':'试玩截图'},
    {url:pair.heatmapUrl,label:'差异热图'},
  ];
}

export function viewScores(root,entry,target,{ctx,modal,refs,request}) {
  const list=views(entry);
  if (!list.length) return;
  const label=v=>orientation(v)+' · '+dimensions(v);
  root.innerHTML=list.map((v,i)=>{
    const good=v.usable!==false && Number.isFinite(v.score);
    const issue=good?visualIssue(v,target):'不可评分';
    return `<div class="rf-view" data-caution="${!!issue}">
      <div class="rf-bar"><strong>${label(v)}</strong>
        <span>${good?score(v.score)+' · ':''}${issue||'画面达标'}</span>
        ${request && /^[a-f\d]{12}$/.test(v.reportId)?`<button type="button" data-view="${i}" class="rf-link">查看对照图 ›</button>`:''}</div>
      ${warnings(stringList(v.reviewReasons))}</div>`;
  }).join('');
  for (const b of root.querySelectorAll('[data-view]')) b.onclick=()=>{
    const item=list[Number(b.dataset.view)];
    modal({title:label(item)+' · 对照图',width:940,
      html:'<div class="rf-sub rf-view-detail"><div class="pc-loading">正在读取对照图…</div></div>',
      onMount(host) {
        const body=host.querySelector('.rf-sub');
        async function load() {
          try {
            const record=await request('detail?id='+encodeURIComponent(item.reportId));
            if (!host.isConnected) return;
            if (record.id!==item.reportId || record.jobId!==entry.jobId || record.referenceId!==entry.referenceId)
              throw new Error('构建或主参考与所选对照图不匹配。');
            showComparison(body,ctx,modal,refs,{target},[record],{single:true});
          } catch(error) {
            body.innerHTML=`<p role="alert">${esc(error.message)}</p><button class="pc-btn" type="button">重试</button>`;
            body.querySelector('button').onclick=load;
          }
        }
        void load();
      },
    });
  };
}

export function showComparison(root,ctx,modal,refs,options,comparisons,{state,comparisonId,select,openBuild,request,single=false}) {
  const projectId = ctx.project.id;
  const best=highestVisual(comparisons);
  const initial = comparisonId ? comparisons.findIndex(r=>r.id===comparisonId) : -1;
  let version = initial>=0 ? initial : comparisons.length-1, frame = 0;
  function renderFrames() {
    const { pairs=[] } = comparisons[version];
    const pair = pairs[frame];
    const output = root.querySelector('.rf-pair');
    if (!pair) {
      output.innerHTML = '<p>本版没有保存逐帧图像。</p>';
      return;
    }
    const capture = comparisons[version].frames?.find(f=>f.atMs===pair.atMs);
    const timing = capture?.playedAtMs!=null && capture.playedAtMs!==pair.atMs ? ' / 试玩 '+time(capture.playedAtMs) : '';
    const images=pictures(pair,comparisons[version].subject==='original');
    output.innerHTML = `<div class="rf-grid-images">${images.map(({url,label},i)=>
      `<button type="button" data-picture="${i}" title="放大${label}"${disabled(!frameURL(url,projectId))}>
        <span>${label}${ctx.icon('maximize-2',13)}</span><span>${image(url,label,projectId)}</span></button>`).join('')}</div>
      <div class="rf-pair-details" role="status"><b>${time(pair.atMs)}${timing} · ${score(pair.score)}</b> ${esc(pair.summary)}</div>`;
    for (const b of root.querySelectorAll('[data-pair]'))
      b.setAttribute('aria-pressed',String(Number(b.dataset.pair)===frame));
    for (const b of output.querySelectorAll('[data-picture]'))
      b.onclick = ()=>zoomDialog(modal,projectId,images,Number(b.dataset.picture));
  }
  function render() {
    const entry = comparisons[version];
    const repeat = entry.subject==='original'&&!entry.jobId;
    const ref = refs.find(r=>r.id===entry.referenceId);
    const good = entry.usable !== false && Number.isFinite(entry.score);
    const met = good && entry.score >= options.target;
    const current = version===comparisons.length-1 && state!=='unavailable' ? outcome(state) : '';
    const issue=visualIssue(entry,options.target);
    const caution=issue || (current && state!=='matched');
    const note=!good?'无法评分':issue?(issue+(current && state!=='matched' && current!==issue?' · '+current:'')):current||'画面达标';
    const events = [...(entry.events||[])];
    const job=ctx.jobs?.find(j=>j.projectId===projectId&&j.id===entry.jobId&&j.status==='success');
    const reasons=entry.reviewReasons||[];
    const summary='请复核 · '+reasons.join('；');
    const issues = [...new Set([...reasons,...(entry.warnings||[]).filter(w=>w!==summary)])];
    const observed=entry.textureUsage?.observed && Array.isArray(entry.textureUsage.indices)?
      new Set(entry.textureUsage.indices).size:null;
    const usage=Object.hasOwn(entry,'usageCount')?entry.usageCount:observed;
    root.innerHTML = `<div class="rf-report">
      ${state==='unavailable'?'<p class="rf-pending">最新对比未完成，以下仅显示之前保存的版本。</p>':''}
      ${single?'':`<div class="rf-pills rf-versions" role="group" aria-label="选择对比版本">
        ${comparisons.map((r,i)=>`<button type="button" data-version="${i}" aria-pressed="${version===i}">
          第 ${i+1} 版 · ${r.usable===false?'不可评分':score(r.score)}${comparisons.length>1&&i===best?(ref?.kind==='image'?' · 首屏最高':' · 画面最高'):''}</button>`).join('')}
      </div>`}
      ${job&&openBuild?`<div class="rf-bar">
        <span>${ctx.project.previewId===job.id?'当前预览':'历史构建'}</span>
        <button type="button" class="pc-btn" data-build-play>${ctx.icon('play',14)}试玩此版</button>
        ${job.hasSource?`<button type="button" class="pc-btn" data-build-copy>${ctx.icon('git-fork',14)}另存为新工程</button>`:''}
      </div>`:''}
      <div class="rf-comparison-summary">
        <div class="rf-grade" data-result="${repeat?'sample':good ? (met&&!caution?'met':'low'):'none'}">${views(entry).length?'主画面 ':''}${good?score(entry.score):'不可评分'}
          <small>${repeat?'原件两次采样相似度':esc(note)+' · 目标 '+Number(options.target)+' 分'}</small>
        </div>
        <div><div class="rf-line">${ref?esc(title(ref))+' · ':''}${repeat?'原件复测':'构建 '+esc(entry.jobId || '未记录')}</div>
          ${repeat?'<p>两次播放同一个原件。差异可能来自随机位置或运行时序。作品的评分和验收目标保持不变。</p>':''}
          <p>已对照 ${entry.pairs?.length||0} 帧${Number.isFinite(entry.motion?.score)?' · 画面变化 '+score(entry.motion.score):''}</p>
          ${Number.isSafeInteger(usage)?`<p>${views(entry).length?'本版各屏合计':'本次试玩'}观察到 ${usedText(usage)}原图</p>`:
            Object.hasOwn(entry,'usageCount')?'<p>本版原图使用情况尚未核验</p>':''}
          ${entry.summary?`<details><summary>查看评分说明</summary><p>${esc(entry.summary)}</p></details>`:''}</div>
      </div>
      <div class="rf-route-summary"></div>
      <div class="rf-views"></div>
      ${warnings(issues.slice(0,2))}
      ${issues.length>2?`<details><summary>还有 ${issues.length-2} 条提示</summary>${warnings(issues.slice(2))}</details>`:''}
      ${entry.pairs?.length ? `<div class="rf-pills" role="group" aria-label="选择对比时间点">
        ${entry.pairs.map((p,i)=>`<button type="button" data-pair="${i}">${time(p.atMs)} · ${score(p.score)}</button>`).join('')}
        </div>`:''}
      <div class="rf-pair"></div>
      <p class="rf-note">热图中橙红色表示画面差异，紫色斜纹表示比例不同。分数只反映画面相似度，操作手感和胜负条件需实际试玩确认。</p>
      ${entry.actions?.length || events.length ? `<details><summary>查看实际试玩记录 · ${entry.actions?.length||0} 个操作 · ${events.length} 个事件</summary>
        <ol>${(entry.actions||[]).map(a=>`<li>${time(a.atMs)} · ${a.type==='drag'?'拖动':'点击'} · ${Number(a.x)}, ${Number(a.y)}
         ${a.type==='drag'?` → ${Number(a.toX)}, ${Number(a.toY)}`:''}</li>`).join('')}</ol>
        <ol>${events.map(e=>`<li>${time(e.atMs)} · ${esc(e.name)}</li>`).join('')}</ol></details>`:''}
    </div>`;
    const play=root.querySelector('[data-build-play]'),copy=root.querySelector('[data-build-copy]');
    if (!repeat) routeEvidence(root.querySelector('.rf-route-summary'),ref,entry,projectId,modal);
    if (!single) viewScores(root.querySelector('.rf-views'),entry,options.target,{ctx,modal,request,refs});
    if(play)play.onclick=()=>openBuild(job,version,false);
    if(copy)copy.onclick=()=>openBuild(job,version,true);
    for (const b of root.querySelectorAll('[data-version]')) b.onclick = ()=>{
      const atMs = comparisons[version].pairs?.[frame]?.atMs;
      version = Number(b.dataset.version);
      select(comparisons[version].id);
      const match = comparisons[version].pairs?.findIndex(p=>p.atMs===atMs);
      frame = match>=0 ? match : 0;
      render();
      root.querySelector('[data-version][aria-pressed=true]').focus({preventScroll:true});
    };
    for (const b of root.querySelectorAll('[data-pair]')) b.onclick = ()=>{
      frame = Number(b.dataset.pair);
      renderFrames();
    };
    renderFrames();
  }
  render();
}
