import { esc, score, dimensions } from './data.js';
import { showComparison } from './comparison.js';
import { routeSettings } from './routes.js';

const validId=value=>/^[a-f0-9]{12}$/.test(value||'');
export function verifyButtons(ref,project){
  if(ref?.kind!=='html'||!ref.frames?.length||!validId(ref.id))return '';
  return `<section class="rf-group rf-checks">
    <div class="rf-bar"><h3>独立核对</h3><button type="button" class="rf-link" data-verify="history">历史记录 ›</button></div>
    <div class="rf-buttons">
      <button type="button" class="pc-btn" data-verify="build" ${validId(project?.previewId)?'':'disabled title="请先编译当前工程"'}>对照当前作品</button>
      <button type="button" class="pc-btn" data-verify="original">复测原件</button>
    </div>
    <p>沿用此记录保存的视口、动作与时间点。不会调用模型或修改工程。更改动作后请先重新采样。</p>
    ${routeSettings()}
  </section>`;
}
export function bindVerification(root,{ctx,modal,request,ref,prefs}){
  const projectId=ctx.project.id;
  const job=ctx.project.previewId;
  for(const action of root.querySelectorAll('button[data-verify]'))action.onclick=()=>{
    const key=action.dataset.verify;
    const original=key==='original',history=key==='history';
    modal({title:history?'对照历史':original?'复测原件':'对照当前作品',width:930,
      html:'<div class="rf-sub rf-view-detail rf-verify-detail"></div>',
      onMount(host){
        const body=host.querySelector('.rf-verify-detail');
        const active=()=>host.isConnected&&ctx.project?.id===projectId;
        const loading=label=>{body.innerHTML=`<div class="pc-loading" role="status">${label}</div>`};
        const error=(e,retry)=>{
          if(!active())return;
          body.innerHTML=`<p role="alert">${esc(e.message)}</p><button class="pc-btn" type="button">重试</button>`;
          body.querySelector('button').onclick=retry;
        };
        const open=(result,origin,id,jobId)=>{
          if(!active())return;
          if(!validId(result?.id)||result.referenceId!==ref.id||!Array.isArray(result.pairs)||
            (id&&result.id!==id)||(origin?result.subject!=='original'||result.jobId:!validId(jobId)||result.jobId!==jobId))
            throw new Error('记录与选中的主参考或构建不符。');
          showComparison(body,ctx,modal,[ref],{target:prefs.target},[result],{single:true});
          if(history){
            const back=document.createElement('button');
            back.type='button';back.className='rf-link';back.textContent='‹ 所有对照记录';
            back.onclick=load;body.prepend(back);
          }
        };
        async function load(){
          if(!active())return;
          loading(history?'正在读取对照记录…':original?'在本机重新播放原件并比较两次采样…':'正在按参考手势试玩所选构建…');
          try{
            if(original)return open(await request('repeat',{id:ref.id}),true);
            if(!history){
              if(!validId(job)||ctx.project.previewId!==job)throw new Error('当前构建已变化，请重新打开参考素材。');
              const result=await request('compare',{jobId:job,options:{primaryId:ref.id,target:prefs.target}});
              return open(result,false,null,job);
            }
            const data=await request('history?id='+ref.id);
            if(!active())return;
            const rows=(data.items||[]).filter(r=>r.referenceId===ref.id&&validId(r.id)&&
              (r.subject==='original'?!r.jobId:validId(r.jobId))).slice(0,40);
            body.innerHTML=rows.length?`<div class="rf-check-list">${rows.map((r,i)=>`<button type="button" data-verification="${i}">
              <strong>${r.subject==='original'?'原件重复采样':'构建 '+esc(r.jobId)}</strong>
              <span>${esc(new Date(r.createdAt).toLocaleString())} · ${r.width&&r.height?esc(dimensions(r))+' · ':''}${Number(r.frameCount)||0} 帧</span>
              <b>${r.usable===false?'不可评分':score(r.score)} ›</b></button>`).join('')}</div>`:
              '<p class="rf-empty">当前参考还没有对照记录。</p>';
            for(const b of body.querySelectorAll('[data-verification]'))b.onclick=async()=>{
              const row=rows[Number(b.dataset.verification)];
              loading('正在读取对照画面…');
              try{open(await request('detail?id='+row.id),row.subject==='original',row.id,row.jobId)}
              catch(e){error(e,load)}
            };
          }catch(e){error(e,load)}
        }
        void load();
      },
    });
  };
}
