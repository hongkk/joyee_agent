import { countText, disabled, esc, outcome, replicaState, reuseMode, score, stringList, title, usedText, views, visualIssue, warnings } from './data.js';
import { renderSurveys } from './surveys.js';
import { viewScores } from './comparison.js';
import { detailDialog } from './detail.js';
import { routeEvidence } from './route-report.js';

const modes = [['auto',undefined],['always',true],['never',false]];
export function reuseControls(ref,readOnly) {
  const textures=ref.replica?.textureCount;
  return `<section class="rf-group rf-reuse">
    <div class="rf-bar"><h3>复用原图</h3><small>${textures==null?'HTML 主参考':'已提取 '+countText(textures)+' 张'}</small></div>
    <div class="rf-pills" role="group" aria-label="复用原图">
      ${modes.map(([mode,value])=>`<button type="button" data-reuse-mode="${mode}"${disabled(readOnly)}>${reuseMode(value)}</button>`).join('')}
    </div>
    <p data-reuse-hint></p>
    ${textures&&ref.frames?.length?`<label class="rf-audio-option"><input type="checkbox" data-record-replica>
      对比后按原件手势录制最终作品</label>`:''}
    ${ref.replica?.soundCount?`<label class="rf-audio-option"><input type="checkbox" data-reuse-sounds>
      复刻时沿用附件音频（${countText(ref.replica.soundCount)} 段）</label>
      <p>只复用附件已有的音频。仅提取图片或指定静音时会跳过。</p>`:''}
    ${readOnly?'':'<p>只读、计划和仅分析任务不会导入原图。</p>'}
  </section>`;
}

export function bindReuse(root,edit,readOnly) {
  const buttons = root.querySelectorAll('[data-reuse-mode]');
  const note = root.querySelector('[data-reuse-hint]');
  const sounds = root.querySelector('[data-reuse-sounds]');
  const recording = root.querySelector('[data-record-replica]');
  if(recording&&!readOnly)recording.onchange=()=>{edit.recordReplica=recording.checked};
  if(sounds&&!readOnly)sounds.onchange=()=>{edit.importSounds=sounds.checked};
  function select(value) {
    edit.importTextures=value;
    if(recording){
      recording.checked=value!==false&&edit.recordReplica!==false;
      recording.disabled=!!readOnly||value===false;
    }
    if(sounds){
      sounds.checked=value!==false&&edit.importSounds!==false;
      sounds.disabled=!!readOnly||value===false;
    }
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(modes[i][1]===value)));
    const info=value===false?'跳过原图导入，仍可查看代码和素材。':
      value===true?'明确要求复用。执行时会将可用原图批量加入工程，可在文件更改中审阅。':
      '输入“帮我复刻这个可玩广告”时，自动将可用原图批量加入工程，可在文件更改中审阅。';
    note.textContent=readOnly?'这是当时的请求设置。重新查看不会更改工程。':info;
  }
  if (!readOnly) buttons.forEach((b,i)=>b.onclick=()=>select(modes[i][1]));
  select(edit.importTextures);
}

function tagList(items) {
  return `<ul class="rf-tags">${items.map(item=>`<li>${esc(item)}</li>`).join('')}</ul>`;
}

export function showReplica(root,ref,replica,entry,state,target,{ctx,modal,request}) {
  const read=stringList(replica.readModules), skills=stringList(replica.skills);
  const receipt=replica.receipt;
  const download=/^[a-f0-9]{12}$/.test(receipt?.turnId)&&/^[a-f0-9]{64}$/.test(receipt?.sha256)&&/^[a-f0-9]{12}$/.test(ctx.project.id)
    ? '/api/projects/'+ctx.project.id+'/references/receipt?id='+receipt.turnId+'&sha256='+receipt.sha256:'';
  const issue=visualIssue(entry,target);
  const observed=new Set(Array.isArray(replica.usedIndices)?replica.usedIndices.filter(index=>
    Number.isSafeInteger(index) && index>=0 && index<replica.textureCount):[]);
  const folder=/^ref-[a-f\d]{12}$/.test(replica.folder)?'assets/resources/textures/'+replica.folder:replica.folder;
  const pending=state==='unavailable' || !entry || entry.usable===false || !Number.isFinite(entry.score);
  const result=pending?(state==='unavailable'?'最新对比未完成':entry?'本版不可评分':'暂无对比结果'):
    issue||outcome(state)||'请复核试玩结果';
  const metrics=[
    ['候选纹理',countText(replica.textureCount)+' 张'],
    ['写入工程',countText(replica.importedCount)+' 张'],
    ['试玩观察到',usedText(replica.usedCount)],
    ['已读脚本模块',read.length+' / '+countText(replica.moduleCount)],
  ];
  root.innerHTML=`<section class="rf-proof">
    <div class="rf-bar"><h3>${esc(ref ? title(ref) : 'HTML 主参考')}</h3><button type="button" class="rf-link" data-rf="refs">查看参考素材 ›</button></div>
    <div class="rf-progress-tag" role="status">原图复用 · ${replicaState(replica)}</div>
    <div class="rf-metrics">${metrics.map(([label,value])=>`<div><span>${label}</span><strong>${value}</strong></div>`).join('')}</div>
    <div class="rf-bar"><p>试玩统计多帧中可见节点使用的不同原图。未取得运行数据时显示“尚未核验”。</p>
      ${observed.size && observed.size===replica.usedCount && ref?.id===replica.referenceId?
        '<button type="button" class="rf-link" data-used-images>查看试玩使用的原图 ›</button>':''}</div>
    ${Number.isSafeInteger(replica.staticCount)?`<p>源码提及 ${countText(replica.staticCount)} 张。仅写入或在代码中提及的原图不计入试玩观察。</p>`:''}
    ${replica.soundCount?`<p>原音频文件已核对 ${countText(replica.importedSounds)} / ${countText(replica.soundCount)} 段。${replica.requestedSounds?'播放与静音行为需另外试玩确认。':'本轮未要求导入声音。'}</p>`:''}
    ${replica.summary?`<p class="rf-proof-detail">${esc(replica.summary)}</p>`:''}
    ${folder?`<p>${replica.importedCount?'资源目录':'拟写入目录'} <code>${esc(folder)}</code></p>`:''}
    ${warnings(stringList(replica.warnings))}
    <div class="rf-proof-status" data-caution="${!!(pending||issue||state!=='matched')}">
      <div class="rf-bar"><h3>${esc(result)}${pending?'':' · '+(views(entry).length?'主画面 ':'')+score(entry.score)+' / 目标 '+Number(target)+' 分'}</h3>
        ${entry?'<button type="button" data-rf="comparison" class="rf-link">查看画面对比 ›</button>':''}</div>
      <p>画面相似度只衡量视觉差异。操作反馈和胜负条件还需试玩确认。</p>
      ${warnings(stringList(entry?.reviewReasons))}
      <div class="rf-route-summary"></div>
      <div class="rf-views"></div>
    </div>
    <div class="rf-surveys"></div>
    <div class="rf-bar"><h3>工具读取记录</h3>${download?`<a class="rf-link" data-receipt href="${esc(download)}" download>下载执行记录</a>`:''}</div>
    <p>已识别 ${countText(replica.sceneCount)} 个场景。按名称或分段查阅的模块计入已读，搜索摘要不计入。</p>
    ${read.length?tagList(read):'<p>暂无按模块读取记录。</p>'}
    ${skills.length?`<h3>相关技能</h3>${tagList(skills)}`:''}
  </section>`;
  const used=root.querySelector('[data-used-images]');
  if (used) used.onclick=()=>detailDialog(modal,request,ref,ctx.project.id,'textures',observed);
  if (entry && state!=='unavailable') {
    viewScores(root.querySelector('.rf-views'),entry,target,{ctx,modal,request,refs:ref?[ref]:[]});
    routeEvidence(root.querySelector('.rf-route-summary'),ref,entry,ctx.project.id,modal);
  }
  renderSurveys(root.querySelector('.rf-surveys'),replica.surveys,ctx.project.id,modal);
}
