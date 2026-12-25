import {onAction,switchButton} from './ui.js';

// The local server supplies the tool allowlist. JSON is another editor for the
// same boolean selections. No URL, shell command, secret or environment field
// can be submitted through this screen.
export function toolsPanel(ui,holder){
  const {ctx}=ui;
  const {tools,settings}=ui.state;
  const esc=ctx.esc;
  let disabled=new Set(settings.disabledTools.filter(id=>tools.some(t=>t.id===id)));
  let auto=settings.autoRecommend,mode='visual';
  holder.innerHTML=`<div class="sk-tools">
    <section class="sk-intro">
      <h3>MCP 配置</h3>
      <p class="sk-hint">为 ${esc(ctx.project.name)} 中的 Codex 选择本地工具。配置在下一轮生效。只读回合不提供图片和音频创建工具。</p>
      <p class="sk-hint">本机版使用已注册工具，暂不支持自定义 HTTP 地址、启动命令、环境变量或凭据。</p>
    </section>
    <div class="sk-row sk-between">
      <div class="sk-row sk-tight">
        <button class="sk-btn sk-ghost" data-action="visual" aria-pressed="true">可视化配置</button>
        <button class="sk-btn sk-ghost" data-action="json" aria-pressed="false">JSON 模式</button>
      </div>
      <button class="sk-icon" aria-label="刷新" title="刷新" data-action="refresh">${ctx.icon('refresh-cw',15)}</button>
    </div>
    <p class="sk-alert" role="alert" data-alert hidden></p>
    <div class="sk-options"></div>
    <div class="sk-row sk-between">
      <button class="sk-btn" data-action="skills">${ctx.icon('sparkles',14)} 管理技能</button>
      <button class="sk-btn sk-primary" data-action="save">保存配置</button>
    </div>
  </div>`;
  const panel=holder.firstElementChild;
  function read(){
    if(mode!=='json')return;
    let parsed;
    try{parsed=JSON.parse(panel.querySelector('textarea').value)}
    catch{throw Error('请输入有效的 JSON。')}
    if(!parsed||Object.keys(parsed).some(k=>!['tools','autoRecommend'].includes(k))||
       typeof parsed.autoRecommend!=='boolean'||typeof parsed.tools!=='object'||parsed.tools===null||Array.isArray(parsed.tools))
      throw Error('仅支持 autoRecommend 与 tools 两项本机配置。');
    if(Object.keys(parsed.tools).length!==tools.length||
       tools.some(t=>!Object.hasOwn(parsed.tools,t.id)||typeof parsed.tools[t.id]!=='boolean'))
      throw Error('请使用完整的本机工具列表，并以 true 或 false 指定启停状态。');
    disabled=new Set(tools.filter(t=>!parsed.tools[t.id]).map(t=>t.id));
    auto=parsed.autoRecommend;
  }
  function draw(){
    panel.querySelectorAll('[aria-pressed]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.action===mode)));
    const options=panel.querySelector('.sk-options');
    if(mode==='json'){
      const config={autoRecommend:auto,tools:Object.fromEntries(tools.map(t=>[t.id,!disabled.has(t.id)]))};
      options.innerHTML=`<label>JSON 配置<textarea class="sk-field sk-editor" rows="14" spellcheck="false" aria-label="JSON 配置">${esc(JSON.stringify(config,null,2))}</textarea></label>
      <p class="sk-hint">使用 true 启用工具、false 停用工具。仅接受所列字段和本项目的工具名称。</p>`;
      return;
    }
    options.innerHTML=`
      <div class="sk-entry sk-noclick"><div class="sk-grow"><h3>自动推荐技能</h3>
        <p class="sk-hint">未手动选择技能时，按任务关键词附加至多两项已启用的内置技能。自定义技能需要手动选择。</p></div>
        ${switchButton(auto,'自动推荐技能','auto')}
      </div>
      <div class="sk-row sk-between"><h3>本机工具</h3><span class="sk-hint" data-count>已启用 ${tools.length-disabled.size} / 共 ${tools.length} 项</span></div>
      ${tools.length?tools.map(t=>`<div class="sk-entry sk-noclick">
        <div class="sk-grow"><h3>${esc(t.title)}</h3>
        <p class="sk-subtitle">${esc(t.id)}</p><p class="sk-hint">${esc(t.description)}</p></div>
        ${switchButton(!disabled.has(t.id),'切换 '+esc(t.id),'toggle',esc(t.id))}
      </div>`).join(''):'<p class="sk-empty">当前服务尚未注册可配置的 Codex 工具。可先调整自动推荐，注册后刷新。</p>'}`;
  }
  draw();
  onAction(panel,async(action,button)=>{
    if(action==='auto'||action==='toggle'){
      const id=button.dataset.id;
      if(action==='auto')auto=!auto;
      else disabled.has(id)?disabled.delete(id):disabled.add(id);
      button.setAttribute('aria-checked',String(action==='auto'?auto:!disabled.has(id)));
      panel.querySelector('[data-count]').textContent='已启用 '+(tools.length-disabled.size)+' / 共 '+tools.length+' 项';
    }else if(action==='skills')ctx.open('skills');
    else if(action==='refresh')await ui.refresh();
    else if(['visual','json'].includes(action)){
      read();mode=action;draw();
    }else if(action==='save'){
      read();
      await ui.update('settings',{settings:{disabledTools:[...disabled],autoRecommend:auto}},
        '配置已保存，Codex 将在下一轮对话使用。');
    }
  });
}
