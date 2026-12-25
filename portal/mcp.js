import {esc,icon} from './ui.js';

// Both editors project onto this small data model. Never post the raw JSON
// buffer, a process definition, custom endpoint, header, or environment.
const ids=['memory','docs','remote'];
const totalLimit=6000;
const isRecord=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const exact=(o,keys)=>isRecord(o)&&Object.keys(o).every(key=>keys.includes(key));
const serialize=value=>JSON.stringify(value,null,2);
const sourceSample={mcpServers:{memory:{enabled:false,notes:'游戏风格与背景、操作规则和设计约定'},docs:{enabled:false}}};
const remoteHint='请由机主在启动前预设 PLAYCRAFT_MCP_URL 和 PLAYCRAFT_MCP_TOOLS。仅支持已登记的回环服务与工具清单。';
const warning='启用后，模型可能读取项目笔记或工具结果，并消耗联网额度。请勿输入凭据和敏感信息。';
function check(value,catalog,allowInactive=false){
  if(!exact(value,['mcpServers'])||!isRecord(value.mcpServers))return '请输入有效的 JSON，并包含顶层 mcpServers 对象。';
  if(!exact(value.mcpServers,ids))return '只能选择目录中的 memory、docs 和 remote 服务。';
  for(const [id,row] of Object.entries(value.mcpServers)){
    const service=catalog.get(id);
    if(!service)return '此服务未在当前项目登记，请重新读取。';
    if(!exact(row,id==='memory'?['enabled','notes']:['enabled']))
      return '仅允许 enabled 和 Memory 的 notes。请删除地址、命令、请求头或其他字段。';
    if(typeof row.enabled!=='boolean')return '每个服务的 enabled 必须为 true 或 false。';
    if(!allowInactive&&row.enabled&&!service.available)return '服务目前不可用，请停用后再保存。';
    if(id==='memory'&&Object.hasOwn(row,'notes')){
      if(typeof row.notes!=='string')return 'Memory 的 notes 必须是文本。';
      if(row.notes.length>totalLimit)return '项目笔记不能超过 6000 个字符。';
      if(!row.notes.isWellFormed()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(row.notes))return '项目笔记包含无效字符。';
      if(/(?:api[_ -]?key|access[_ -]?token|authorization|password|密钥|密码)\s*[:=：]\s*\S|-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(row.notes))
        return '请移除笔记中的凭据或其他敏感信息。';
    }
  }
  return '';
}
function canonical(value){
  const mcpServers={};
  for(const id of ids){
    const row=value.mcpServers[id];
    if(!row)continue;
    mcpServers[id]={enabled:row.enabled,...(id==='memory'?{notes:row.notes??''}:{})};
  }
  return {mcpServers};
}
function parse(text,catalog){
  let value;
  if(text.length>65536)return {error:'配置过长，请保留必要字段。'};
  try{value=JSON.parse(text)}
  catch{return {error:'请输入有效的 JSON，并包含顶层 mcpServers 对象。'}}
  // JSON.parse retains only the last occurrence of a repeated key. Reject
  // ambiguous switches and notes before passing the draft to the other tab.
  const levels=[];
  for(const token of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)){
    if(token[0]==='{')levels.push(new Set());
    else if(token[0]==='}')levels.pop();
    else if(token[0].endsWith(':')){
      const field=JSON.parse(token[0].slice(0,-1));
      const seen=levels.at(-1);
      if(seen?.has(field))return {error:'配置包含重复字段。请为每个项目保留唯一值。'};
      seen?.add(field);
    }
  }
  const error=check(value,catalog);
  return error?{error}:{value:canonical(value)};
}
function messageFor(error,op){
  if(error?.status===403)return '你没有权限管理此项目的 MCP 配置。';
  if(error?.status===409||error?.status===428)return '其他会话正在使用工具或配置已更新。请等待任务完成后重试，或重新读取最新配置。';
  if(op==='load')return 'MCP 配置读取失败，请重试后再编辑。';
  if(op==='test')return '服务检查失败。请核对机主预设和当前连接，稍后再试。';
  if(error?.status===400||error?.status===413)return '配置未通过校验。请确认服务已登记，笔记符合长度要求且未包含凭据。';
  return '配置保存失败，编辑内容已保留，请重试。';
}
const glyph=(name,size=14)=>icon(name,size);
const disabled=flag=>flag?' disabled':'';
const button=(key,text,symbol='',cls='',attrs='')=>`<button type="button" class="mcp-button ${cls}" data-mcp="${key}" ${attrs}>${symbol?glyph(symbol):''}${esc(text)}</button>`;
const closeBtn=`<button class="mcp-x" type="button" data-mcp="close" aria-label="关闭窗口">${glyph('x',16)}</button>`;
let active;
export function showMcp(ctx){
  const project=ctx.project;
  if(!project?.id){ctx.toast?.('请先选择一个工程。','error');return ()=>{}}
  if(active&&!active())return active;
  const endpoints={config:ctx.api('mcp/config'),test:ctx.api('mcp/test')};
  const dialog=document.createElement('dialog');
  dialog.className='pc-mcp-dialog';
  dialog.setAttribute('aria-labelledby','mcp-title');
  dialog.setAttribute('aria-describedby','mcp-caption');
  dialog.innerHTML=`<div class="mcp-content">
    <header>
      <h2 id="mcp-title" tabindex="-1" autofocus>${glyph('plug',16)} MCP 配置</h2>
      ${closeBtn}
      <p id="mcp-caption">为 ${esc(project.name)} 中的 Codex 连接 MCP（模型上下文协议）服务。</p>
    </header>
    <form autocomplete="off" novalidate>
      <p class="mcp-notice">配置作用于此项目的所有会话，下一轮对话生效。${warning}</p>
      <section class="mcp-editor"></section>
      <div class="mcp-feedback" role="alert" hidden></div>
      <div class="mcp-result" role="status" hidden></div>
      <footer>
        ${button('permissions','工具权限','sliders-horizontal','mcp-ghost')}
        <span></span>
        ${button('close','关闭')}
        <button class="mcp-button mcp-primary" type="submit" data-mcp="save" disabled>保存配置</button>
      </footer>
    </form>
  </div>`;
  document.body.append(dialog);
  const q=selector=>dialog.querySelector(selector);
  const form=q('form'),editor=q('.mcp-editor'),feedback=q('.mcp-feedback'),result=q('.mcp-result');
  const saveButton=q('[data-mcp=save]');
  const catalog=new Map(),expanded=new Set(),tests=new Map();
  const controller=new AbortController();
  let value={mcpServers:{}},revision='',baseline='',raw='',mode='visual',picker='',removed;
  let loading=false,saving=false,closed=false,ready=false,confirmAction='',testCounter=0;
  const current=()=>!closed&&ctx.project?.id===project.id;
  function close(force=false){
    if(saving&&!force)return false;
    if(!closed){
      closed=true;
      if(active===close)active=undefined;
      controller.abort();
      for(const dispose of cleanup)dispose?.();
      if(dialog.open)dialog.close();
      dialog.remove();
      raw='';baseline='';tests.clear();removed=undefined;
      value={mcpServers:{}};
    }
    return true;
  }
  active=close;
  const cleanup=['state','agent'].map(event=>ctx.on?.(event,()=>{if(!current())close(true)}));
  window.addEventListener('popstate',()=>close(true),{signal:controller.signal});
  dialog.addEventListener('close',()=>close(true),{once:true});
  dialog.addEventListener('cancel',event=>{event.preventDefault();close()});
  let outside=false;
  function onBackdrop(event){
    if(event.target!==dialog)return false;
    const box=dialog.getBoundingClientRect();
    return event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom;
  }
  dialog.onpointerdown=event=>{outside=onBackdrop(event)};
  function read(){
    if(mode==='json')return parse(raw,catalog);
    const error=check(value,catalog);
    return error?{error}:{value:canonical(value)};
  }
  function dirty(){
    if(!ready)return false;
    const input=read();
    return !!input.error||serialize(input.value)!==baseline;
  }
  function controls(){
    form.setAttribute('aria-busy',String(loading||saving));
    editor.inert=saving;
    dialog.querySelectorAll('[data-mcp=close],[data-mcp=permissions]').forEach(b=>b.disabled=saving);
    const input=read();
    saveButton.disabled=loading||saving||!ready||!!input.error||serialize(input.value)===baseline;
    saveButton.textContent=saving?'正在保存…':'保存配置';
    const count=q('.mcp-count');
    if(count)count.textContent='已配置 '+Object.keys(input.value?.mcpServers||value.mcpServers).length+' 个服务';
    const notes=q('[data-notes]');
    if(notes){
      q('[data-notes-count]').textContent=notes.value.length+' / '+totalLimit;
      notes.setAttribute('aria-invalid',String(!!input.error));
    }
    const textarea=q('[data-editor]');
    if(textarea)textarea.setAttribute('aria-invalid',String(!!input.error));
  }
  function notice(message='',extra=''){
    feedback.hidden=!message;
    feedback.innerHTML=message?`<p>${esc(message)}</p>${extra}`:'';
    if(message)status();
  }
  function status(message='',extra=''){
    result.hidden=!message;
    result.innerHTML=message?`<span>${esc(message)}</span>${extra}`:'';
  }
  function changed(){
    confirmAction='';
    status();
    notice(read().error);
    controls();
  }
  function adopt(response){
    if(!response||typeof response.revision!=='string'||!response.revision||!Array.isArray(response.catalog))throw Error('config');
    catalog.clear();
    for(const row of response.catalog){
      if(!ids.includes(row.id)||catalog.has(row.id)||!['stdio','http'].includes(row.transport))throw Error('catalog');
      catalog.set(row.id,row);
    }
    if(check(response.config,catalog,true))throw Error('config');
    revision=response.revision;
    value=canonical(response.config);
    raw=baseline=serialize(value);
    ready=true;
    removed=undefined;
    picker='';
  }
  async function load(){
    if(!current()||loading||saving)return;
    loading=true;
    notice();status();controls();
    if(!ready)editor.innerHTML=`<div class="mcp-loading" role="status">${glyph('loader-circle',16)} 正在读取 MCP 配置…</div>`;
    else editor.inert=true;
    try{
      const response=await ctx.request(endpoints.config);
      if(!current())return;
      adopt(response);tests.clear();expanded.clear();draw();
      notice(read().error);
    }catch(error){
      if(!current())return;
      if(!ready)editor.replaceChildren();
      notice(messageFor(error,'load'),error?.status===403?'':button('reload','重试','refresh-cw'));
    }finally{loading=false;if(current())controls()}
  }
  async function save(){
    if(!current()||!ready||loading||saving)return;
    const input=read();
    if(input.error){notice(input.error);return}
    if(!dirty())return;
    saving=true;notice();status();controls();
    try{
      const response=await ctx.request(endpoints.config,{config:input.value,revision});
      if(!current())return;
      adopt(response);draw();
      status('配置已保存，Codex 将在下一轮对话使用。');
      ctx.emit?.('mcpChanged',{projectId:project.id,revision});
    }catch(error){
      if(!current())return;
      notice(messageFor(error,'save'),error?.status===403?'':button('reload','重新读取','refresh-cw'));
    }finally{
      saving=false;
      if(current()){controls();(feedback.hidden?result:feedback).scrollIntoView({block:'nearest'})}
    }
  }
  const get=id=>catalog.get(id);
  const available=id=>!!get(id)?.available;
  function serviceTitle(id){
    return get(id)?.name||({memory:'Memory 本地',docs:'PlayCraft 文档',remote:'远程文档服务'})[id];
  }
  function toolList(tools){
    return tools?.length?`<ul class="mcp-tool-list">${tools.map(tool=>`<li><code>${esc(typeof tool==='string'?tool:tool.name)}</code>${tool.description?`<span>${esc(tool.description)}</span>`:''}</li>`).join('')}</ul>`:'<p class="mcp-muted">未列出可用工具。</p>';
  }
  function inspection(id){
    const data=tests.get(id);
    return `<div class="mcp-row"><b>${data?.tools?'检查结果':'预设工具'}</b>
      ${button('test',data?.busy?'正在检查…':'检查服务','activity','mcp-sm',`data-id="${id}"${disabled(!available(id)||data?.busy)}`)}
      </div>
      ${data?.error?`<p class="mcp-error" role="alert">${esc(data.error)}</p>`:''}
      ${data?.tools?`<p class="mcp-success" role="status">已读取 ${data.tools.length} 项工具。检查时未发送项目笔记。</p>`:''}
      ${toolList(data?.tools||get(id).tools)}`;
  }
  async function testService(id){
    if(!available(id)||!value.mcpServers[id]||tests.get(id)?.busy)return;
    const seq=++testCounter;
    const finish=data=>{
      if(!current()||tests.get(id)?.seq!==seq)return;
      tests.set(id,data);
      const node=q('[data-inspection="'+id+'"]');
      if(node)node.innerHTML=inspection(id);
    };
    tests.set(id,{busy:true,seq});
    q('[data-inspection="'+id+'"]').innerHTML=inspection(id);
    try{
      const data=await ctx.request(endpoints.test,{id});
      if(!Array.isArray(data?.tools)||data.id!==id)throw Error('test');
      finish({tools:data.tools});
    }catch(error){finish({error:messageFor(error,'test')})}
  }
  function card(id){
    const row=value.mcpServers[id];
    const meta=get(id),http=meta.transport==='http',title=esc(serviceTitle(id));
    const open=expanded.has(id),enabled=row.enabled,offline=!available(id);
    const tag=enabled?(offline?'不可用':'已启用'):'已停用';
    return `<article class="mcp-server" data-id="${id}">
      <div class="mcp-card-head">
        <button type="button" class="mcp-expand" data-mcp="expand" data-id="${id}"
          aria-label="${open?'收起配置':'展开配置'} ${title}" aria-expanded="${open}" aria-controls="mcp-body-${id}">
          ${glyph(open?'chevron-down':'chevron-right',16)}${glyph(http?'globe':'terminal')}
          <strong>${title}</strong><span class="mcp-badge">${http?'HTTP':'本地命令'}</span>
          <span class="mcp-badge" data-enabled="${enabled&&!offline}">${esc(tag)}</span><code>${id}</code>
        </button>
        <button class="mcp-switch" type="button" role="switch" aria-checked="${enabled}" aria-label="启用服务 ${title}" data-mcp="toggle" data-id="${id}"${disabled(offline&&!enabled)}><span></span></button>
        <button class="mcp-remove" type="button" data-mcp="remove" data-id="${id}" aria-label="删除服务 ${title}" title="删除服务">${glyph('trash-2')}</button>
      </div>
      <div class="mcp-card-body" id="mcp-body-${id}" ${open?'':'hidden'}>
        <div class="mcp-fields">
          <div><b>服务标识</b><code>${id}</code></div>
          <div><b>连接方式</b><span>${http?'远程服务 (HTTP)':'本机预设 (Stdio)'}</span></div>
        </div>
        <p class="mcp-muted">${esc(meta.description)}</p>
        ${offline?`<p class="mcp-unavailable">${esc(http?remoteHint:meta.reason||'此服务暂不可用。')}</p>`:''}
        ${http?`<p class="mcp-muted">只在本轮明确提到 MCP 或远程文档时向模型提供远程工具。启用前请先确认机主预设。</p>`:''}
        ${id==='memory'?`<label class="mcp-notes"><span><b>项目笔记</b><small data-notes-count>${row.notes.length} / ${totalLimit}</small></span>
          <textarea data-notes rows="4" autocomplete="off" spellcheck="false" aria-label="项目笔记" placeholder="游戏风格与背景、操作规则和设计约定">${esc(row.notes)}</textarea>
          <small>仅在本机项目中保存。启用后，笔记内容可通过只读工具提供给模型。请勿填写私密信息。</small>
        </label>`:''}
        <div class="mcp-inspection" data-inspection="${id}">${inspection(id)}</div>
      </div>
    </article>`;
  }
  function addButtons(large=false){
    const cls=large?'mcp-secondary':'mcp-sm';
    return `<div class="mcp-additions">
      ${button('remote','添加远程服务',large?'globe':'plus',cls,disabled(!get('remote')||!!value.mcpServers.remote))}
      ${button('local','添加本地服务',large?'terminal':'plus',cls,`aria-expanded="${picker==='local'}"${disabled(!['memory','docs'].some(id=>get(id)&&!value.mcpServers[id]))}`)}
    </div>`;
  }
  function chooser(){
    return `<div class="mcp-choices" role="group" aria-label="选择本地服务">
      <div class="mcp-row"><strong>选择本地服务</strong>${button('cancel-picker','取消','','mcp-ghost mcp-sm')}</div>
      ${['memory','docs'].filter(id=>get(id)).map(id=>`<button class="mcp-choice" type="button" data-mcp="add" data-id="${id}" ${disabled(!!value.mcpServers[id])}>
        ${glyph(id==='memory'?'notebook-text':'book-open',16)}
        <span><b>${esc(serviceTitle(id))}</b><small>${esc(get(id).description)}</small></span>
        ${value.mcpServers[id]?'已添加':glyph('plus')}
      </button>`).join('')}
    </div>`;
  }
  function empty(){
    return `<div class="mcp-empty">
      ${glyph('plug',24)}
      <strong>尚未配置 MCP 服务</strong>
      <p>可添加机主预设的 HTTP 服务或本机只读服务。<br>也可切换到 JSON 模式编辑已登记的服务。</p>
      ${addButtons(true)}
      <div class="mcp-quick">
        <span>快速添加示例模板</span>
        <div>
          ${button('remote','远程文档服务示例 (HTTP)','sparkles','mcp-sm mcp-ghost',disabled(!get('remote')))}
          ${button('add','Memory 本地','sparkles','mcp-sm mcp-ghost','data-id="memory"'+disabled(!get('memory')))}
        </div>
      </div>
    </div>`;
  }
  function jsonEditor(){
    return `<div class="mcp-json">
      <div class="mcp-row"><label for="mcp-raw">JSON 配置</label>${button('format','格式化','braces','mcp-sm mcp-ghost')}</div>
      <textarea id="mcp-raw" rows="13" data-editor aria-label="JSON 配置" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
      <p class="mcp-muted">仅支持已登记的服务标识、enabled 和 Memory 的 notes 字段。不能配置命令、地址、密钥或请求头。</p>
      <details><summary>${glyph('chevron-right')} 查看配置示例</summary><pre>${esc(serialize(sourceSample))}</pre></details>
    </div>`;
  }
  function tab(id,label,symbol){
    return `<button id="mcp-tab-${id}" role="tab" type="button" aria-selected="${mode===id}" aria-controls="mcp-panel"
      data-mcp="mode" data-id="${id}" tabindex="${mode===id?0:-1}">${glyph(symbol)}${label}</button>`;
  }
  function draw(focus){
    if(!current()||!ready)return;
    const visual=mode==='visual';
    const selected=Object.keys(value.mcpServers);
    const scroll=dialog.scrollTop;
    editor.innerHTML=`<div class="mcp-toolbar">
      <div class="mcp-modes">
        <div role="tablist" aria-label="配置方式">
          ${tab('visual','可视化配置','sliders-horizontal')}${tab('json','JSON 模式','braces')}
        </div>
        <span class="mcp-count"></span>
      </div>
      ${visual?addButtons():''}
    </div>
    <section role="tabpanel" aria-labelledby="mcp-tab-${mode}" id="mcp-panel">
      ${visual?(picker?chooser():'')+(selected.length?selected.map(card).join(''):picker?'':empty()):jsonEditor()}
    </section>`;
    if(!visual)q('[data-editor]').value=raw;
    // Initial newlines must survive HTML's textarea whitespace normalization.
    if(visual&&q('[data-notes]'))q('[data-notes]').value=value.mcpServers.memory.notes;
    controls();
    dialog.scrollTop=scroll;
    if(focus){
      const target=q(focus);
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:'nearest'});
    }
  }
  function add(id,row){
    if(!get(id)||value.mcpServers[id])return;
    value.mcpServers[id]=row||{enabled:false,...(id==='memory'?{notes:''}:{})};
    picker='';removed=undefined;expanded.add(id);
    draw('[data-mcp=expand][data-id="'+id+'"]');changed();
  }
  function switchMode(next){
    if(next===mode)return;
    if(mode==='json'){
      const input=read();
      if(input.error){notice(input.error);q('[data-editor]').focus();return}
      value=input.value;
    }else raw=serialize(canonical(value));
    mode=next;picker='';removed=undefined;confirmAction='';
    draw('#mcp-tab-'+mode);notice(read().error);status();
  }
  async function choose(key,id,confirmed=false){
    if(!current()||saving)return;
    if(key==='close')return close();
    if(loading)return;
    if(key==='continue')return choose(confirmAction,'',true);
    if(key==='cancel'){confirmAction='';notice(read().error);return}
    if(key==='reload'||key==='permissions'){
      if(!confirmed&&dirty()){
        confirmAction=key;
        notice('继续将放弃未保存的修改。',button('cancel','返回编辑')+button('continue',key==='reload'?'放弃并重新读取':'放弃并打开工具权限'));
        feedback.scrollIntoView({block:'nearest'});
        return;
      }
      confirmAction='';
      if(key==='reload')return load();
      close();
      return ctx.open('tools');
    }
    if(!ready)return;
    if(key==='mode')return switchMode(id);
    if(key==='format'){
      const input=read();
      if(input.error){notice(input.error);return}
      raw=serialize(input.value);q('[data-editor]').value=raw;changed();
      return;
    }
    if(key==='undo'&&removed)return add(removed.id,removed.row);
    if(key==='local'||key==='cancel-picker'){
      picker=key==='local'&&!picker?'local':'';
      draw(picker?'.mcp-choice:not(:disabled)':'[data-mcp=local]');
      return;
    }
    if(key==='remote')return add('remote');
    if(!ids.includes(id))return;
    if(key==='add')return add(id);
    if(!value.mcpServers[id])return;
    if(key==='test')return testService(id);
    if(key==='remove'){
      removed={id,row:value.mcpServers[id]};
      delete value.mcpServers[id];
      expanded.delete(id);tests.delete(id);
      draw();changed();
      status('已从草稿移除 '+serviceTitle(id)+'。',button('undo','撤销','undo-2','mcp-sm'));
      return;
    }
    if(key==='expand'){
      if(expanded.has(id))expanded.delete(id);else expanded.add(id);
    }else if(key==='toggle'){
      const row=value.mcpServers[id];
      if(!row.enabled&&!available(id))return;
      row.enabled=!row.enabled;
    }else return;
    draw('[data-mcp="'+key+'"][data-id="'+id+'"]');
    changed();
  }
  dialog.addEventListener('click',event=>{
    if(outside&&onBackdrop(event)){close();return}
    const action=event.target.closest('[data-mcp]');
    if(!action||action.disabled||action.dataset.mcp==='save')return;
    choose(action.dataset.mcp,action.dataset.id).catch(()=>{
      if(current())notice('未能完成操作，请重试。');
    });
  });
  form.addEventListener('input',event=>{
    if(saving||!ready||!current())return;
    if(event.target.matches('[data-notes]'))value.mcpServers.memory.notes=event.target.value;
    else if(event.target.matches('[data-editor]'))raw=event.target.value;
    else return;
    changed();
  });
  form.addEventListener('submit',event=>{event.preventDefault();save()});
  dialog.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.stopPropagation();if(saving)event.preventDefault();return}
    if(event.isComposing)return;
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){
      event.preventDefault();event.stopPropagation();save();return;
    }
    if(!event.target.matches('[role=tab]')||saving)return;
    if(['ArrowRight','ArrowLeft','Home','End'].includes(event.key)){
      event.preventDefault();
      switchMode(event.key==='Home'?'visual':event.key==='End'?'json':mode==='visual'?'json':'visual');
    }
  });
  dialog.showModal();
  load();
  return ()=>close();
}
