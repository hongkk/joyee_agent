import { esc, time, title } from './data.js';
import { copyRoutes, created, duration, eligible, matches, origin, summary, validId, validRoutes, verdict } from './route-data.js';
import { downloadRoutes, renderReport, routePlan } from './route-report.js';

const example=[{goal:'progress',width:360,height:640,readyMs:3000,untilMs:60000,
  actions:[{type:'drag',atMs:500,x:.5,y:.45,toX:.4,toY:.45,durationMs:400},{type:'tap',atMs:2500,x:.3,y:.82}],
  snapshots:[1200,3000]}];

export function routeSettings() {
  return `<div class="rf-route-options">
    <div class="rf-bar"><button type="button" class="pc-btn" data-routes-open>整局验收 ›</button>
      <small data-route-selection></small></div>
    <label><input type="checkbox" data-route-ai>允许 AI 制定验收路线</label>
    <p data-route-hint></p>
  </div>`;
}

export function bindRoutes(root,{ctx,modal,request,ref,prefs,edit,changed}) {
  const trigger=root.querySelector('[data-routes-open]');
  if (!trigger || !eligible(ref)) return;
  const ai=root.querySelector('[data-route-ai]'), projectId=ctx.project.id;
  function update() {
    ai.checked=edit.useRoutes!==false;
    ai.disabled=!prefs.compare;
    const count=edit.routes?.length||0;
    root.querySelector('[data-route-selection]').textContent=count?'已选 '+count+' 条手动路线':'未选手动路线';
    root.querySelector('[data-route-hint]').textContent=!prefs.compare?
      '已关闭自动对比。保存时不附带路线，仍可独立运行。':
      count?'随下次对话优先使用手动路线。':
      ai.checked?'复刻时若使用原图，AI 可按玩法制定路线。':'仅在选定手动路线后随对话验收。';
  }
  ai.onchange=()=>{edit.useRoutes=ai.checked;changed();update()};
  trigger.onclick=()=>openRoutes({ctx,modal,request,ref,prefs,edit,projectId,trigger,update});
  update();
  return update;
}

const instructions=`<details class="rf-route-format"><summary>路线格式与验收条件</summary>
  <p>JSON 顶层是数组。支持 1–3 条路线，含启动等待合计最多 210 秒。多条路线可使用同一目标。</p>
  <p>每条填写 goal、width、height、untilMs 和 actions。宽高各为 100–2160，最多 420 万像素。readyMs 启动等待 0–8000，默认 3000。untilMs 观察时长 300–95000。</p>
  <p>所有时间以毫秒为单位，等待结束时为 0。每条按时间排列 1–60 个不重叠的操作。type 为 tap 或 drag，atMs 为开始时间，x 和 y 取 0–1，左上角为原点。点击固定 110 毫秒，拖动另填 toX、toY 及 durationMs（80–2000，默认 420）。snapshots 可填最多 12 个时间点，须避开动作过程。</p>
  <p>每条都检查首次操作后挑战开始、普通操作没有触发安装或 CTA。win 要求通关，retry 要求结算后由玩家重试，progress 要求达到 25%、50% 或 75% 进度。</p>
  <p>timeout 默认核对失败事件及顺序。要核对倒计时，请填 timeoutMs，表示第一手按下到失败的期望间隔，至少 300 毫秒且须落在观察时长内。</p>
</details>`;

function openRoutes({ctx,modal,request,ref,prefs,edit,projectId,trigger,update}) {
  const jobId=ctx.project.previewId, sessionId=ctx.agent?.currentId;
  let routes=validRoutes(edit.routes)?copyRoutes(edit.routes):[];
  let busy=false, dirty=false, latest=null;
  modal({title:'整局验收 · '+title(ref),width:860,
    html:`<div class="rf-sub rf-route-body">
      <div class="rf-pills" role="group" aria-label="整局验收视图">
        <button type="button" data-route-tab="plan" aria-pressed="true">路线与运行</button>
        <button type="button" data-route-tab="history">验收记录</button>
        <button type="button" data-route-tab="report" hidden>本次结果</button>
      </div>
      <div class="rf-route-message" role="status" hidden></div>
      <button class="pc-btn" type="button" data-route-stop hidden>停止本次验收</button>
      <div data-route-pane="plan">
        <p class="rf-route-intro">在本机 AppLovin 离线预览中试玩。独立运行不调用模型，不改动工程或已有的手动试玩计划。</p>
        <p>有快照时会先在本机隔离运行原件，相同采样可复用。预计耗时约为路线总时长的 1–2 倍。</p>
        <div class="rf-buttons">
          <input type="file" accept=".json,application/json" data-route-file hidden>
          <button class="pc-btn" type="button" data-route-import>导入 JSON</button>
          <button class="pc-btn" type="button" data-route-export disabled>下载路线</button>
          <button class="rf-link" type="button" data-route-example>下载示例</button>
        </div>
        <details class="rf-route-code"><summary>编辑或粘贴路线 JSON</summary>
          <textarea aria-label="路线 JSON" spellcheck="false" rows="7" placeholder="在这里粘贴路线数组"></textarea>
          <div class="rf-buttons">
            <button class="pc-btn" type="button" data-route-validate>校验并载入</button>
            <button class="rf-link" type="button" data-route-reset>还原已载入内容</button>
          </div>
        </details>
        ${instructions}
        <div class="rf-route-preview"></div>
        <div class="rf-route-footer"><div class="rf-bar">
          <span data-route-build></span><button class="pc-btn strong" type="button" data-route-run disabled>在当前构建运行</button>
        </div></div>
      </div>
      <div data-route-pane="history" hidden></div>
      <div data-route-pane="report" hidden></div>
      <section class="rf-route-attach">
        <div class="rf-bar"><strong data-route-attached></strong>
          <button class="rf-link" type="button" data-route-clear>清除选择</button>
          <button class="pc-btn" type="button" data-route-attach disabled>随下次对话使用</button>
        </div>
        <div class="rf-bar"><p data-route-policy></p>
          <button class="rf-link" type="button" data-pc="close">返回参考设置 ›</button></div>
      </section>
    </div>`,
    onMount(host,close) {
      const $=selector=>host.querySelector(selector);
      const body=$('.rf-route-body'), note=$('.rf-route-message'), code=$('textarea');
      const editor=$('.rf-route-code'), input=$('[data-route-file]'), history=$('[data-route-pane=history]');
      const report=$('[data-route-pane=report]'), preview=$('.rf-route-preview');
      const tabs=host.querySelectorAll('[data-route-tab]');
      const active=()=>host.isConnected && trigger.isConnected && ctx.project?.id===projectId && ctx.agent?.currentId===sessionId;
      const current=()=>validId(jobId) && ctx.project?.previewId===jobId;
      function status(message='',failed=false) {
        note.hidden=!message;
        note.textContent=message;
        note.setAttribute('role',failed?'alert':'status');
      }
      function refresh() {
        const incomplete=dirty || !routes.length;
        const already=routes.length>0 && JSON.stringify(routes)===JSON.stringify(edit.routes);
        $('[data-route-build]').textContent=!validId(jobId)?'请先编译 AppLovin 预览。':
          current()?'当前构建 '+jobId:'当前构建已更换，请重新打开整局验收。';
        $('[data-route-run]').disabled=!current() || incomplete || busy;
        $('[data-route-export]').disabled=incomplete || busy;
        $('[data-route-attached]').textContent=edit.routes?.length?'已选 '+edit.routes.length+' 条 · '+summary(edit.routes):'未选择随对话使用的路线';
        $('[data-route-clear]').hidden=!edit.routes?.length;
        $('[data-route-attach]').disabled=!prefs.compare || incomplete || busy || already;
        $('[data-route-policy]').textContent=!prefs.compare?'自动对比已关闭。保存参考设置时不会附带路线。':
          '导入或独立运行不会自动加入对话。选中后请关闭此窗口并保存参考设置。手动路线优先于 AI。';
      }
      function tab(key) {
        for (const b of tabs) b.setAttribute('aria-pressed',String(key===b.dataset.routeTab));
        for (const p of host.querySelectorAll('[data-route-pane]')) p.hidden=key!==p.dataset.routePane;
        $('.rf-route-attach').hidden=key!=='plan';
        status();
        host.scrollTop=0;
      }
      function setPlan(value) {
        routes=value;
        dirty=false;
        code.value=routes.length?JSON.stringify(routes,null,2):'';
        editor.open=false;
        preview.innerHTML=routes.length?`<div class="rf-bar"><strong>已载入 ${routes.length} 条路线</strong>
          <span>合计 ${time(duration(routes))}</span></div>
          ${routes.map((route,i)=>`<div class="rf-route-row">${routePlan(route,i)}</div>`).join('')}`:
          '<div class="rf-route-empty"><strong>先选择一组验收路线</strong><p>导入 JSON、粘贴路线或从验收记录载入。示例中的坐标和时间需要按游戏调整。</p></div>';
        refresh();
      }
      function receive(value) {
        if (!active()) return;
        tab('plan');
        setPlan(value);
        status('路线已载入。可独立运行，或选择随下次对话使用。');
      }
      async function work(label,task) {
        if (busy || !active()) return;
        busy=true;
        const panels=body.querySelectorAll('[data-route-pane],.rf-route-attach,.rf-pills');
        for (const panel of panels) panel.inert=true;
        body.setAttribute('aria-busy','true');
        host.scrollTop=0;
        status(label);
        try {await task()}
        catch(e) {if (active()) status(e.message,true)}
        finally {
          busy=false;
          if (active()) {
            for (const panel of panels) panel.inert=false;
            body.setAttribute('aria-busy','false');refresh();
          }
        }
      }
      async function validate(text) {
        if (!active()) return;
        dirty=true;
        code.value=text;
        editor.open=true;
        let data;
        try {data=JSON.parse(text.replace(/^\uFEFF/,''))}
        catch {throw new Error('无法解析 JSON。请检查引号、逗号和方括号。')}
        if (!Array.isArray(data)) throw new Error('路线文件应是 JSON 数组。可先下载示例。');
        const result=await request('validate',{id:ref.id,routes:data});
        if (!validRoutes(result?.routes)) throw new Error('未取得有效的路线，请重新校验。');
        receive(copyRoutes(result.routes));
      }
      function show(row,fromHistory) {
        if (!active()) return;
        const target=fromHistory?history:report;
        if (!fromHistory) {
          latest=row;
          $('[data-route-tab=report]').hidden=false;
          tab('report');
        }
        renderReport(target,row,modal,receive);
        if (fromHistory) {
          const back=document.createElement('button');
          back.type='button';back.className='rf-link';back.textContent='‹ 全部验收记录';
          back.onclick=list;
          target.prepend(back);
        }
        host.scrollTop=0;
      }
      function list() {
        tab('history');
        history.replaceChildren();
        return work('正在读取当前参考的验收记录…',async()=>{
          const data=await request('routes?id='+ref.id);
          if (!active()) return;
          if (!Array.isArray(data?.items)) throw new Error('验收记录暂时无法读取，请重试。');
          const rows=data.items.filter(row=>matches(row,projectId,ref.id)).slice(0,20);
          status();
          history.innerHTML=rows.length?`<p>最近 ${rows.length} 次 · 仅显示本项目当前参考的记录</p>
            <div class="rf-check-list">${rows.map((row,i)=>{
              const state=verdict(row);
              return `<button type="button" data-route-history="${i}">
                <strong>构建 ${esc(row.jobId)} · ${origin(row)}</strong>
                <span>${esc(created(row))} · ${summary(row.routes)}</span>
                <b data-ok="${state.ok}">${state.text} ›</b></button>`;
            }).join('')}</div>`:'<div class="rf-route-empty">这份参考还没有验收记录。</div>';
          for (const b of history.querySelectorAll('[data-route-history]')) b.onclick=()=>show(rows[Number(b.dataset.routeHistory)],true);
        });
      }
      for (const b of tabs) b.onclick=()=>{
        if (b.dataset.routeTab==='history') return list();
        if (b.dataset.routeTab==='report' && latest) return show(latest,false);
        tab('plan');
      };
      $('[data-route-import]').onclick=()=>input.click();
      input.onchange=()=>{
        const file=input.files[0];
        input.value='';
        if (file) void work('正在读取并校验路线…',async()=>validate(await file.text()));
      };
      $('[data-route-example]').onclick=()=>downloadRoutes(example,'示例');
      $('[data-route-export]').onclick=()=>downloadRoutes(routes,ref.id);
      code.oninput=()=>{dirty=true;status('JSON 已修改。请校验后载入，原有对话选择保持不变。');refresh()};
      $('[data-route-reset]').onclick=()=>{setPlan(routes);status()};
      $('[data-route-validate]').onclick=()=>work('正在校验路线…',()=>validate(code.value));
      $('[data-route-run]').onclick=()=>work('正在本机隔离采样和离线试玩。计划时长 '+time(duration(routes))+'，实际耗时约为其 1–2 倍。完成后可在验收记录中查看。',async()=>{
        if (!current()) throw new Error('当前构建已更换，请重新打开整局验收。');
        const stop=$('[data-route-stop]'),controller=new AbortController();
        stop.hidden=false;
        stop.onclick=()=>controller.abort();
        let timer,done=false,row;
        async function progress(){
          if(!active()||done)return;
          try{
            const data=await request('running?id='+ref.id+'&jobId='+jobId);
            if(active()&&!done&&data?.active){
              const info=data.active;
              status('第 '+(info.index+1)+' / '+routes.length+' 条 · '+info.detail+' · 已用 '+time(Math.max(0,Date.now()-info.createdAt)));
            }
          }catch{/* The running POST owns the final result. */}
          if(active()&&!done)timer=setTimeout(progress,1800);
        }
        timer=setTimeout(progress,1400);
        try{
          row=await request('routes',{id:ref.id,jobId,routes:copyRoutes(routes)},controller.signal);
        }catch(e){
          if(controller.signal.aborted){if(active())status('已停止本次验收。已完成的单次试玩可在试玩历史中查看。');return}
          throw e;
        }finally{
          done=true;clearTimeout(timer);stop.hidden=true;stop.onclick=null;
        }
        if (!matches(row,projectId,ref.id,jobId)) throw new Error('返回记录与当前参考或构建不符。请核对验收记录。');
        if (row.origin!=='user' || JSON.stringify(copyRoutes(row.routes))!==JSON.stringify(copyRoutes(routes)))
          throw new Error('返回记录与本次手动路线不符。请核对验收记录。');
        show(row,false);
      });
      function attach(value) {
        if (!active()) return;
        edit.routes=value;
        update();
        refresh();
        status(value.length?'已选择手动路线。关闭此窗口后，保存参考设置即可更新草稿。':'已清除对话路线。已载入的路线仍可独立运行。');
      }
      $('[data-route-attach]').onclick=()=>{if (prefs.compare && !dirty && routes.length) attach(copyRoutes(routes))};
      $('[data-route-clear]').onclick=()=>attach([]);
      setPlan(routes);
      return ctx.on?.('state',()=>{if (active()) refresh();else close()});
    },
  });
}
