import {editor,esc,opt,dialog,toBase64,chooseMedia,encodeImage} from './ui.js';

const savedDrafts=new Map();
const names={
  zh:'简体中文', 'zh-TW':'繁體中文', en:'English', ja:'日本語', ko:'한국어',
  de:'Deutsch',fr:'Français',es:'Español',pt:'Português',it:'Italiano',
  hi:'हिन्दी',bn:'বাংলা',ur:'اردو',ar:'العربية',tr:'Türkçe',ru:'Русский',
  ms:'Melayu',id:'Indonesia',th:'ไทย',vi:'Tiếng Việt',
};
const keyOf=(f,locale)=>f.key+(f.kind==='i18n'?':'+locale:'');
const numeric=f=>['integer','number'].includes(f.schema.type);
const color=f=>/color/i.test(f.key) && (numeric(f)||f.schema.type==='string');
const colorHex=(f,v)=>numeric(f)?'#'+Number(v||0).toString(16).padStart(6,'0'):v;
const raw=(f,v)=>v===null?'null':v??'';

export function mount(el,ctx) {
  const ui=editor(el,ctx), {button,icon,projectId}=ui;
  const languageKey='pc:language:'+projectId;
  let locale='zh';
  try { locale=localStorage.getItem(languageKey) || locale; } catch {}
  let info, search='', changes=new Map(), invalid=new Set(), conflict=false;
  let revision=0, task='', goal='', discovery=null;
  const collapsed=new Set();
  const visibleFields=()=>info.fields.filter(f=>f.visible);
  const missing=()=>!info.jelly && info.status==='missing';
  const taskFeed=()=>{
    const turns=(ctx.agent?.sessions||[]).flatMap(s=>(s.turns||[])
      .filter(t=>t.message?.trimStart().startsWith('【参数任务】')).map(t=>({...t,sessionName:s.title})))
      .sort((a,b)=>(b.created||0)-(a.created||0)).slice(0,8);
    const taskState={running:'Agent 执行中',queued:'排队中',approval:'待确认',building:'编译中',completed:'对话已完成',failed:'任务失败',interrupted:'已中断',cancelled:'已取消'};
    const list=turns.map(t=>`<div class="pp-task-record"><strong>${esc(t.sessionName||'当前会话')} · ${esc(taskState[t.status]||t.status)}</strong>
      <p>${esc(t.message.slice(0,180))}</p>
      ${t.audit? `<p class="pp-audit-result">${esc(t.undone?'已撤销，原校验记录':t.audit.status==='passed'?'本机校验通过':t.audit.status==='failed'?'本机校验未通过':'无法校验')} · ${esc(t.audit.summary)}</p>`:''}</div>`).join('');
    return list||'<p>从代码中发现候选参数，或描述希望 Agent 新增的可调项。</p>';
  };
  const tasksHtml=()=>{
    if (!task) return '';
    const candidates=discovery?.candidates?.map((c,i)=>`<div class="pp-task-record">
      <b>${esc(c.key)}　${esc(c.value)}</b><button class="pp-source-link" type="button" data-act="file" data-path="${esc(c.file)}">${esc(c.file)}:${c.line}</button>
      <p>引用行　${esc(c.references.join('、'))}</p>
      ${button('admit:'+i,'plus','接入参数',{label:'接入参数'})}</div>`).join('')||'';
    const content=task==='add'?`<label class="pp-form">你希望调整什么？<textarea data-goal placeholder="例如：让我能够调整敌人的移动速度" maxlength="2000" rows="3">${esc(goal)}</textarea></label>
      <div class="pp-line">${button('cancel','x','取消',{label:'取消'})}${button('submit','sparkles','让 Agent 新增',{label:'让 Agent 新增',primary:true})}</div>`:
      task==='discover'?`<p>静态扫描 ${discovery.files} 个脚本，发现 ${discovery.candidates.length} 个候选。${discovery.truncated?'扫描达到数量或大小上限。':''}请让 Agent 核实实际使用位置。</p>
        ${button('discover-agent','sparkles','让 Agent 发现参数',{label:'让 Agent 发现参数'})}${candidates}`:
        `<div data-task-feed>${taskFeed()}</div>`;
    return `<section class="pp-task" aria-label="参数任务"><div class="pp-line"><b>${task==='discover'?'已发现候选':task==='add'?'新增可调项':'参数任务'}</b>
      ${button('cancel','x','收起')}</div>${content}</section>`;
  };
  function persist() {
    if (changes.size) savedDrafts.set(projectId,{changes,sourceFingerprint:info.sourceFingerprint});
    else savedDrafts.delete(projectId);
  }
  function applyInfo(next) {
    info=next;locale=info.locale;
    const previous=savedDrafts.get(projectId);
    conflict=!!previous && previous.sourceFingerprint!==info.sourceFingerprint;
    if (previous) changes=previous.changes;
    draw();
    if (conflict) ui.notice('源文件已更新。请检查差异，再选择重新加载或保留草稿。','error');
  }
  async function load(language=locale) {
    const current=++revision;
    try {
      const next=await ui.request('list?locale='+encodeURIComponent(names[language]?language:'zh'));
      if (current!==revision || !ui.live()) return;
      applyInfo(next);
    } catch(e) {ui.failure(e,()=>load(language));}
  }
  function value(f) {
    const item=changes.get(keyOf(f,locale));
    if (!item) return f.value;
    return item.op==='remove'?f.defaultValue:item.value;
  }
  function entry(f,next,remove=false) {
    const key=keyOf(f,locale);
    if ((!remove && Object.is(f.value,next)) || (remove && !f.hasOverride)) changes.delete(key);
    else changes.set(key,{fieldPath:f.fieldPath,...(f.kind==='i18n'?{locale}:{}),...(remove?{op:'remove'}:{value:next})});
    persist();
    const row=findRow(f.key);
    row?.classList.toggle('pp-modified',changes.has(key));
    const reset=row?.querySelector('[data-act="reset"]');
    if (reset) reset.disabled=!(f.hasOverride||changes.has(key));
    updateCount();
  }
  function updateCount() {
    const summary=el.querySelector('[data-count]');
    if (!summary) return;
    summary.textContent=invalid.size?'修正 '+invalid.size+' 项':changes.size?changes.size+' 项未保存':'已保存';
    const writeBlocked=conflict||!!invalid.size||info.errors.length;
    el.querySelector('[data-act="save"]').disabled=writeBlocked||!changes.size;
    el.querySelector('[data-act="build"]').disabled=!!writeBlocked;
    const draft=el.querySelector('[data-act="draft"]');
    if (draft) draft.disabled=!!writeBlocked;
  }
  function findRow(key) {return el.querySelector('[data-key="'+CSS.escape(key)+'"]');}
  function row(f) {
    const v=value(f);
    const changed=changes.has(keyOf(f,locale));
    const reset=f.editable && f.canReset?button('reset','rotate-ccw','恢复默认值',{disabled:!(f.hasOverride||changed),size:13}):'';
    const aria='aria-label="'+esc(f.label)+'"';
    const inputs='data-field '+aria+(!f.editable?' disabled':'');
    const s=f.schema;
    let control;
    if (!f.editable) {
      control=`<div class="pp-readonly" title="${esc(f.reason)}">${icon('lock-keyhole',13)}${esc(f.reason||'只读')}</div>`;
    } else if (s.enum) {
      control=`<select ${inputs}>${s.enum.map((item,i)=>opt(String(i),s.enumLabels?.[i]??String(item),String(s.enum.indexOf(v)))).join('')}</select>`;
    } else if (s.type==='boolean') {
      control=`<label class="pp-toggle"><input type="checkbox" role="switch" ${inputs} ${v?'checked':''}><i></i></label>`;
    } else if (f.kind==='asset') {
      const media=info.assets.find(a=>a.value===v);
      const src=media?ctx.api('params/asset?path='+encodeURIComponent(media.path)):'';
      control=`<div class="pp-attachment">
        ${src && media.mime.startsWith('image/')?'<img src="'+esc(src)+'" alt="" loading="lazy">':icon('image',20)}
        <span title="${esc(v)}">${esc(f.invalidValue&&!changed?'资源路径格式错误':v&&!media?'引用的资源不存在':String(v??'').split('/').at(-1)||'尚未选择资源')}</span>
        ${f.asset?.kind==='image'?button('library','images','从素材库选择')+button('generate','sparkles','AIGC 生成素材'):''}
        ${button('choose','folder-open','选择工程资源')}${button('upload','upload','上传资源')}
        ${button('clear','x','清空资源',{disabled:!v})}</div>`;
    } else if (color(f)) {
      const hex=colorHex(f,v);
      control=`<div class="pp-color"><input data-swatch aria-label="${esc(f.label)}选色" type="color" value="${esc(hex)}">
        <input ${inputs} maxlength="7" spellcheck="false" value="${esc(hex)}" pattern="#[a-fA-F0-9]{6}"></div>`;
    } else if (numeric(f)) {
      const min=s.minimum??s.min, max=s.maximum??s.max;
      const bounds=`${min!=null?' min="'+esc(min)+'"':''}${max!=null?' max="'+esc(max)+'"':''} step="${esc(s.step??s.multipleOf??(s.type==='integer'?1:'any'))}"`;
      control=`<div class="pp-number">
        ${Number.isFinite(min)&&Number.isFinite(max)&&max>min?`<input type="range" data-slider aria-label="${esc(f.label)}滑块" ${bounds} value="${esc(v)}">`:''}
        <input type="number" ${inputs} ${bounds} value="${esc(raw(f,v))}" required></div>`;
    } else {
      const placeholder=f.missingTranslation?f.sharedText||'未翻译':f.defaultValue??'';
      const text=raw(f,v);
      control=f.kind==='i18n' || String(text).includes('\n') ?
        `<textarea ${inputs} rows="1" maxlength="${esc(s.maxLength??4096)}" placeholder="${esc(placeholder)}" dir="auto">${esc(text)}</textarea>`:
        `<input type="text" ${inputs} maxlength="${esc(s.maxLength??4096)}" placeholder="${esc(placeholder)}" value="${esc(text)}">`;
    }
    const extra=f.connected===false?'当前果冻游戏尚未读取此项。':f.missingTranslation?'此语言暂无翻译，输入后会创建主题覆盖。':'';
    const tip=[f.key,f.description,extra].filter(Boolean).join('\n');
    return `<div class="pp-field ${changed?'pp-modified':''} ${f.kind==='asset'?'pp-resource':''}" data-key="${esc(f.key)}">
      <div class="pp-field-title"><button type="button" data-act="details" title="${esc(tip)}">${esc(f.label)}${f.kind==='i18n'?icon('languages',12):''}${f.connected===false?icon('unplug',12):''}</button></div>
      <div class="pp-control">${control}${reset}</div></div>`;
  }
  function groups() {
    if (missing()) {
      el.querySelector('.pp-body').innerHTML=tasksHtml()+`<div class="pp-config-empty">
        ${icon('sliders-horizontal',22)}<h3>还没有参数配置</h3>
        <p>点击初始化参数，让 Agent 从当前游戏中自动提取并接入可调项。</p>
        ${button('agent','wand-sparkles','初始化参数',{primary:true,label:'初始化参数'})}
        <p>Agent 将分析当前游戏，提取并接入可调项，自动生成面板与预览。</p>
        ${button('refresh','rotate-ccw','重新载入参数',{label:'重新载入参数'})}</div>`;
      return;
    }
    const groups=new Map(), term=search.trim().toLowerCase();
    for (const f of visibleFields()) {
      if (term && ![f.key,f.groupLabel,f.label,f.description,String(value(f))].join(' ').toLowerCase().includes(term)) continue;
      if (!groups.has(f.group)) groups.set(f.group,{label:f.groupLabel||'基础信息',fields:[]});
      groups.get(f.group).fields.push(f);
    }
    const status = info.errors.map(e=>`<button class="pp-alert" data-act="file" data-path="${esc(e.path)}">${esc(e.path)} · ${esc(e.message)}</button>`).join('')+
      (info.status==='missing'?'<div class="pp-alert">缺少主题定义，请在工程中添加 src/theme/theme.schema.json5。</div>':'')+
      (info.status==='schema_only'?'<div class="pp-alert">当前仅有主题定义。保存覆盖值会创建主题数据文件。</div>':'')+
      (info.jelly&&!info.jelly.bound?`<div class="pp-alert">旧版果冻还没有接入主题颜色、提示和文案。${button('bind','link','接入参数',{label:'接入参数'})}</div>`:'');
    el.querySelector('.pp-body').innerHTML=tasksHtml()+status+[...groups].map(([key,g])=>
      `<details class="pp-group" data-group="${esc(key)}" ${term||!collapsed.has(key)?'open':''}><summary>${icon('chevron-right',13)}
      <span>${esc(g.label)}</span><small>${g.fields.length}</small></summary><div>${g.fields.map(row).join('')}</div></details>`).join('')+
      (!groups.size?`<div class="pp-empty">${term?'没有符合条件的参数。':'当前工程没有可编辑参数。'}</div>`:'');
    el.querySelectorAll('details').forEach(d=>d.ontoggle=()=>{
      if (!search) d.open?collapsed.delete(d.dataset.group):collapsed.add(d.dataset.group);
    });
    for (const key of invalid) findRow(key)?.classList.add('pp-invalid');
  }
  function draw() {
    const top=el.querySelector('.pp-body')?.scrollTop||0;
    el.innerHTML=`<header class="pp-head">
      <div class="pp-line"><h2>${icon('sliders-horizontal',16)}参数</h2>
      <div class="pp-tools">${button('help','circle-check','参数使用说明')}
        ${button('agent','wand-sparkles','补齐参数接入')}${button('discover','search','发现参数')}
        ${button('add','plus','新增可调项')}${button('tasks','list-checks','参数任务')}
        ${button('save','save','保存参数',{primary:true,disabled:true})}</div></div>
      ${missing()?'':`
      <div class="pp-search">${icon('search',14)}<input type="search" aria-label="搜索参数" placeholder="搜索参数" value="${esc(search)}"></div>
      <div class="pp-line"><label class="pp-select" title="当前主题">${icon('palette',15)}
        <select data-theme aria-label="当前主题">${[...new Set([info.theme,...info.themes])].map(t=>opt(t,t===info.theme?(info.data.name||t):t,info.theme)).join('')}</select></label>
        ${button('copy','copy-plus','复制主题')}
        <label class="pp-select" title="预览语言">${icon('languages',15)}<select data-lang aria-label="预览语言">${info.locales.map(l=>opt(l,names[l]||l,locale)).join('')}</select></label></div>`}
      </header><div role="status" class="pp-notice" hidden></div>
      ${conflict?`<div class="pp-line pp-conflict">${button('refresh','refresh-cw','重新加载',{label:'重新加载'})}${button('keep','copy','保留草稿',{label:'保留草稿'})}</div>`:''}
      <div class="pp-body"></div>
      ${missing()?'':`<footer class="pp-footer"><small data-count></small>${button('refresh','refresh-cw','重新加载')}${button('verify','list-checks','校验参数',{label:'校验'})}
        ${info.jelly?.live?button('draft','eye','草稿试玩'):''}
        ${button('build','play','保存并试玩',{label:'保存并试玩',primary:true})}</footer>`}`;
    groups();updateCount();
    el.querySelector('.pp-body').scrollTop=top;
  }
  function clear() {changes=new Map();invalid.clear();savedDrafts.delete(projectId);conflict=false;}
  const payload=()=>({locale,sourceFingerprint:info.sourceFingerprint,changes:[...changes.values()]});
  async function commit(build=false) {
    if (conflict || invalid.size) return;
    if (changes.size) {
      const result=await ui.request('patch',payload());
      if (!ui.live()) return;
      clear(); applyInfo(result);
      await ui.changed(result);
      ui.notice('参数已保存。'+(result.checkpoint?'已建立检查点 '+result.checkpoint.id+'。':'')+(build?'':'重新构建后可试玩。'),'success');
    }
    if (build) await ui.build();
  }
  function choose(f) {
    const files=info.assets.filter(a=>f.asset.mimeTypes.includes(a.mime));
    dialog(ctx,{title:'选择工程资源',width:500,html:`<p>从当前主题或共享源码资源中选择支持的图片或视频。</p>
      <div class="pp-search">${icon('search')}<input type="search" aria-label="搜索资源文件" placeholder="搜索资源文件"></div>
      <div class="pp-assets"></div>`,
      onMount(root,close) {
        const drawList=()=>{
          const term=root.querySelector('input').value.toLowerCase();
          const list=files.filter(a=>a.path.toLowerCase().includes(term));
          root.querySelector('.pp-assets').innerHTML=list.map(a=>
            `<button data-value="${esc(a.value)}">${a.mime.startsWith('image/')?
              '<img alt="" loading="lazy" src="'+esc(ctx.api('params/asset?path='+encodeURIComponent(a.path)))+'">':icon('film',22)}
              <span>${esc(a.path)}</span></button>`).join('')||'<p>没有找到支持的资源文件。</p>';
        };
        root.querySelector('input').oninput=drawList;drawList();
        root.querySelector('.pp-assets').onclick=e=>{
          const item=e.target.closest('[data-value]');
          if (item && ui.live()) {entry(f,item.dataset.value);groups();close();}
        };
      }});
  }
  async function attach(f,raw) {
      if (!raw || !ui.live()) return;
      const file=await encodeImage(ctx,raw,f.asset.mimeTypes);
      if (!file || !ui.live()) return;
      const clean=file.name.replace(/[^\p{L}\p{N}._ ()-]/gu,'_').replace(/^[. (]+/,'_');
      const result=await ui.request('upload',{sourceFingerprint:info.sourceFingerprint,locale,
        field:f.key,name:clean,base64:await toBase64(file)});
      if (!ui.live()) return;
      info=result;
      entry(f,result.asset.value);draw();await ui.changed(result);
      ui.notice('文件已导入。保存参数后，当前字段才会引用它。','success');
  }
  function upload(f) {
    const input=document.createElement('input');
    input.type='file';input.accept=f.asset.mimeTypes.join(',');
    input.onchange=()=>ui.perform(()=>attach(f,input.files[0]));
    input.click();
  }
  function copyTheme() {
    dialog(ctx,{title:'复制主题',html:`<form class="pp-form">
      <label>主题名称<input name="name" maxlength="64" value="${esc((info.data.name||info.theme)+' 副本')}" required></label>
      <label>主题标识<input name="theme" maxlength="48" pattern="[a-zA-Z0-9_\\-]+" placeholder="如 summer" required></label>
      <small>复制当前数据、文案、主题素材和关卡，完成后切换到新主题。</small>
      <button class="pp-btn pp-primary" type="submit">复制并切换</button></form>`,
      onMount(root,close) {
        root.querySelector('form').onsubmit=e=>{
          e.preventDefault();
          const values=Object.fromEntries(new FormData(e.target));
          close();ui.perform(()=>changeTheme({...values,copy:true}));
        };
      }});
  }
  async function changeTheme(values) {
    try {
      const next=await ui.request('theme',{sourceFingerprint:info.sourceFingerprint,locale,...values});
      if (!ui.live()) return;
      applyInfo(next);await ui.changed(next);
      ui.notice('已切换主题，重新构建后可试玩。','success');
    } finally { if (ui.live()) el.querySelector('[data-theme]').value=info.theme; }
  }
  function details(f) {
    dialog(ctx,{title:f.label,html:`<div class="pp-description">
      <code>${esc(f.key)}</code><p>${esc(f.description||f.reason||'当前主题配置字段。')}</p>
      <p>${f.connected===false?'当前果冻游戏没有读取此项。保存后仍会写入主题，具体效果取决于游戏代码。':
        f.connected===true?'已接入果冻示例。重新构建后生效。':'是否在游戏中显示由项目代码决定。'}</p>
      ${f.kind==='i18n'?'<p>运行时文案 · '+esc(f.runtimeI18nKey)+' · '+esc(locale)+'</p>':''}
      ${f.canReset?'<p>默认值　'+esc(f.defaultValue)+'</p>':''}
      <button type="button" class="pp-btn">${icon('file-code-2')}${esc(f.source)}</button></div>`,
      onMount(root,close) {root.querySelector('button').onclick=()=>{close();ui.openFile(f.source);};}});
  }
  const sourceField=e=>info.fields.find(f=>f.key===e.target.closest('[data-key]')?.dataset.key);
  el.oninput=e=>{
    const input=e.target;
    if (input.hasAttribute('data-goal')) {goal=input.value;return;}
    if (input.type==='search') {search=input.value;groups();return;}
    const f=sourceField(e);
    if (!f || !f.editable) return;
    const host=input.closest('[data-key]'), control=host.querySelector('[data-field]');
    if (!control) return;
    if (input.hasAttribute('data-slider')||input.hasAttribute('data-swatch')) control.value=input.value;
    let next=control.value;
    if (f.schema.enum) next=f.schema.enum[Number(next)];
    else if (control.type==='checkbox') next=control.checked;
    else if (color(f)) {
      if (control.checkValidity()) host.querySelector('[data-swatch]').value=next;
      if (numeric(f)) next=parseInt(next.slice(1),16);
    } else if (numeric(f)) {
      next=control.valueAsNumber;
      if (host.querySelector('[data-slider]')) host.querySelector('[data-slider]').value=String(next);
    }
    const valid=control.checkValidity() && (!(typeof next==='number') || Number.isFinite(next));
    host.classList.toggle('pp-invalid',!valid);
    if (!valid) {invalid.add(f.key);updateCount();return;}
    invalid.delete(f.key);entry(f,next);
  };
  async function editLanguage(next,announce) {
    if (invalid.size) {el.querySelector('[data-lang]').value=locale;return ui.notice('请先修正无效字段。');}
    await load(next);
    if (announce && ui.live()) {
      try {localStorage.setItem(languageKey,locale);} catch {}
      ctx.emit('previewLocale',{locale,projectId});
    }
  }
  el.onchange=e=>{
    if (e.target.hasAttribute('data-lang')) return ui.perform(()=>editLanguage(e.target.value,true));
    if (e.target.hasAttribute('data-theme')) {
      if (changes.size||invalid.size) {e.target.value=info.theme;return ui.notice('请先保存或重新加载当前草稿。');}
      return ui.perform(()=>changeTheme({theme:e.target.value}));
    }
  };
  el.onclick=e=>{
    const action=e.target.closest('[data-act]')?.dataset.act;
    if (!action || action==='retry') return;
    const f=sourceField(e);
    if (action==='details') return details(f);
    if (action==='help') return dialog(ctx,{title:'参数使用说明',html:`<div class="pp-description">
      <p>输入内容会保留在当前页面的草稿中。保存时校验并写回当前工程，保存前会建立检查点。</p>
      <p>${icon('unplug')} 表示果冻示例尚未读取该字段。只有游戏代码使用的参数才会改变画面或玩法。</p>
      <p>${icon('languages')} 切换预览语言后可单独编辑不同语言的文案。保留 {moves} 和 {score} 占位符。</p>
      <p>保存并试玩会启动新的 Cocos 构建。Ctrl + S 可保存本次草稿。</p></div>`});
    if (action==='reset') {invalid.delete(f.key);entry(f,f.defaultValue,true);groups();return;}
    if (action==='clear') {entry(f,'');groups();return;}
    if (action==='choose') return choose(f);
    if (action==='upload') return upload(f);
    if (action==='library'||action==='generate') return ui.perform(async()=>{
      const file=await chooseMedia(ctx,'image',action==='generate',f.label+' · '+(f.description||'游戏素材'));
      await attach(f,file);
    });
    if (action==='file') return ui.openFile(e.target.closest('[data-path]').dataset.path);
    if (['cancel','add','tasks'].includes(action)) {
      task=action==='cancel'||task===action?'':action;
      groups();el.querySelector('.pp-body').scrollTop=0;el.querySelector('[data-goal]')?.focus();return;
    }
    if (action==='discover') return ui.perform(async()=>{
      discovery=await ui.request('candidates');
      if (ui.live()) {task='discover';groups();el.querySelector('.pp-body').scrollTop=0;}
    });
    if (['agent','discover-agent','submit'].includes(action) || action.startsWith('admit:')) {
      if (changes.size||invalid.size) return ui.notice('请先保存或重新加载当前草稿。');
      const candidate=action.startsWith('admit:')?discovery.candidates[+action.slice(6)]:null;
      if (action==='submit' && !goal.trim()) return ui.notice('请描述希望调整的内容。');
      const request=action==='discover-agent'?'请只读取当前游戏，分析实际使用的参数，逐项报告字段、文件位置、含义和可调范围，先不要修改。':
        (candidate?'请将 '+candidate.file+' 第 '+candidate.line+' 行的 '+candidate.key+' 接入为可调参数。':
          action==='submit'?'请添加可调参数。我的需求是 '+goal.trim():'请初始化或补齐当前游戏的参数面板，从代码中提取有意义的可调项。')+
          '请核实真实消费位置，更新 src/theme/theme.schema.json5、主题数据和游戏读取逻辑，保留现有玩法与埋点。完成后构建并核验。';
      return ui.compose('【参数任务】'+request,candidate?[candidate.file]:[]);
    }
    if (['bind','copy'].includes(action) && (changes.size||invalid.size)) return ui.notice('请先保存或重新加载当前草稿。');
    if (action==='copy') return copyTheme();
    ui.perform(async()=>{
      if (action==='refresh') {
        if ((changes.size||invalid.size) && !(await ctx.confirm('重新加载会丢弃本页未保存的编辑。继续吗？'))) return;
        clear();return load();
      }
      if (action==='keep') {
        if (!await ctx.confirm('将保留草稿中的值，并覆盖同名字段的新值。检查后还需手动保存。继续吗？')) return;
        persist();conflict=false;draw();return;
      }
      if (action==='save' || action==='build') return commit(action==='build');
      if (action==='draft') return ui.trial({kind:'params',...payload()});
      if (action==='verify') {
        if (invalid.size) return ui.notice('请先修正标红的参数。','error');
        const result=await ui.request('verify',payload());
        if (!ui.live()) return;
        const issues=[...result.errors,...result.warnings].map(x=>x.path+' · '+x.message);
        ui.notice([result.valid?'参数校验通过。尚未验证运行时效果。':'参数校验未通过。',...issues].join('\n'),
          result.valid?(issues.length?'warning':'success'):'error');
      }
      if (action==='bind' && await ctx.confirm('为旧版果冻接入主题颜色、提示和多语言文案。将修改 JellyBoard.ts 并建立检查点，继续吗？')) {
        const result=await ui.request('bind',payload());
        if (!ui.live()) return;
        applyInfo(result);await ui.changed(result);
        ui.notice('参数已接入，请重新构建后试玩。','success');
      }
    });
  };
  el.onkeydown=e=>{
    if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='s' && !e.isComposing) {
      e.preventDefault();ui.perform(()=>commit(false));
    }
  };
  ui.observe('agent',v=>{
    if(task!=='tasks'||!ui.live()||v?.projectId!==projectId)return;
    const feed=el.querySelector('[data-task-feed]');
    if(feed){
      const content=taskFeed();
      if(feed.innerHTML!==content)feed.innerHTML=content;
    }
  });
  ui.observe('previewLocale',v=>{
    if (info && v?.projectId===projectId && v.locale!==locale) ui.perform(()=>editLanguage(v.locale,false));
  });
  ui.observe('fileChanged',v=>{
    if (!info || v?.from==='params' || (v?.projectId&&v.projectId!==projectId)) return;
    if (!changes.size&&!invalid.size) load();
    else ui.notice('工程文件已更改，保存时将核对最新来源。');
  });
  load();
  return {destroy:ui.destroy};
}
