import {editor,esc,opt,dialog,download,toBase64,chooseMedia} from './ui.js';

const drafts=new Map();
const palette=['#475569','#8b5cf6','#38bdf8','#22c55e','#ec4899','#fbbf24','#f97316','#14b8a6'];
const choice=b=>typeof b==='object' && b!==null && 'value' in b ? b.value:b;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const display=v=>typeof v==='string'?v:JSON.stringify(v);
const caption={
  'field.set':'修改字段','grid.paint':'涂色','object.transform':'变换对象','path.edit':'编辑路径','command.batch':'批量操作',
  'collection.insert':'插入','collection.duplicate':'复制','collection.delete':'删除','collection.reorder':'排序',
};
export function mount(el,ctx) {
  const ui=editor(el,ctx), {icon,button,projectId}=ui;
  const nodeById=new Map(), activeTab={}, brushes=new Map(), stages=new Map();
  let sceneConfigs=[],sceneRevision=0;
  let state,history=[],redo=[],selection={},stroke=null,sequence=0,conflict=false;
  function label(key,fallback='') {
    return state.definition.labels?.zh?.[key]??state.definition.labels?.[key]?.zh??state.definition.labels?.en?.[key]??fallback;
  }
  const flatten=stack=>stack.flat();
  const payload=()=>({level:state.item?.id,sourceFingerprint:state.sourceFingerprint,selection,commands:flatten(history)});
  const persist=()=>{
    if (history.length) drafts.set(projectId,{...payload(),history});
    else drafts.delete(projectId);
  };
  function clear() {history=[];redo=[];conflict=false;drafts.delete(projectId);}
  async function load(id,restore=false) {
    const current=++sequence;
    try {
      const next=await ui.request('levels'+(id?'?level='+encodeURIComponent(id):''));
      if (!ui.live() || current!==sequence) return;
      state=next;selection=state.selection??{};
      const draft=restore && drafts.get(projectId);
      if (draft && draft.sourceFingerprint===state.sourceFingerprint) {
        history=draft.history;selection=draft.selection;
        await replay(history,[]);
      } else {
        conflict=!!draft;draw();
        if (conflict) ui.notice('工程已变更，未应用旧版草稿。可下载草稿或重新加载。','warning');
      }
    } catch(e) {ui.failure(e,()=>load(id,restore));}
  }
  async function replay(stack=history,reverted=redo,sel=selection,report=false) {
    const next=await ui.request('levels/verify',{...payload(),commands:flatten(stack),selection:sel});
    if (!ui.live()) return;
    history=stack;redo=reverted;state=next;selection=state.selection;
    persist();draw();
    if (report) ui.notice('关卡结构、约束和操作校验通过。游戏运行结果需构建后试玩。','success');
  }
  function performCommit(commands) {
    if (conflict) return;
    return ui.perform(async()=>{
      try {await replay([...history,commands],[]);}
      catch(e) {draw();throw e;}
    });
  }
  function issue(commandId,input,selectionAtStart=selection) {
    if (!commandId) return;
    return performCommit([{commandId,selection:selectionAtStart,input}]);
  }
  function getBrush(tool) {
    if (!brushes.has(tool)) brushes.set(tool,0);
    return brushes.get(tool);
  }
  function brushColor(value,i) {
    return state.colors?.find(c=>c.value===value)?.color??palette[i%palette.length];
  }
  function paletteHtml(node) {
    const list=node.props?.brushes??[], tool=node.props?.tool||'main';
    const active=getBrush(tool);
    return `<div class="pp-palette" data-tool="${esc(tool)}">${list.map((brush,i)=>{
      const value=choice(brush);
      return `<button type="button" class="pp-btn" aria-pressed="${active===i}" data-brush="${i}">
        <i style="--swatch:${brushColor(value,i)}"></i>${esc(label(brush.titleKey,display(value)))}</button>`;
    }).join('')}</div>`;
  }
  function gridHtml(node,canEdit) {
    const cells=state.bindings[node.bind?.cells]?.value;
    if (!Array.isArray(cells) || !cells.length || !Array.isArray(cells[0])) return '<p class="pp-hint">未选中可用的棋盘。</p>';
    const count=cells[0].length;
    if (cells.length*count>16384) return '<p class="pp-hint">超过 16,384 格，请拆分关卡后再编辑。</p>';
    const values=state.definition.commands[node.actions?.paint]?.values??[];
    const size=Math.min(120,Math.max(16,Number(node.props?.cellSize||40)));
    const grid=cells.map((row,r)=>row.map((value,c)=>{
      const index=Math.max(0,values.findIndex(x=>same(x,value)));
      const color=brushColor(value,index);
      const name=state.colors?.find(x=>x.value===value)?.name??display(value);
      return `<button type="button" role="gridcell" data-row="${r}" data-column="${c}" aria-label="第 ${r+1} 行第 ${c+1} 列 ${esc(name)}"
        title="${esc(name)}" style="--swatch:${color}" ${!node.actions?.paint||!canEdit?'disabled':''}>
        <span>${esc(display(value))}</span></button>`;
    }).join('')).join('');
    return `<div class="pp-grid-wrap" data-grid="${esc(node.id)}">
      <div class="pp-grid" role="grid" style="--cell:${size}px;grid-template-columns:repeat(${count},var(--cell))">${grid}</div></div>`;
  }
  function inspector(node,canEdit) {
    return `<div class="pp-level-fields">${node.props.fields.map(field=>{
      const b=state.bindings[field.binding];
      if (!b) return '';
      const disabled=!field.command||b.readOnly||!canEdit;
      const schema=b.schema??{}, text=label(field.titleKey,schema.title||field.binding);
      const attrs=`data-command="${esc(field.command)}" data-binding="${esc(field.binding)}" aria-label="${esc(text)}" ${disabled?'disabled':''}`;
      const entries=schema.enum;
      const control=entries?`<select ${attrs}>${entries.map((v,i)=>opt(i,display(v),entries.indexOf(b.value))).join('')}</select>`:
        typeof b.value==='boolean'?`<input type="checkbox" ${attrs} ${b.value?'checked':''}>`:
        typeof b.value==='number'?`<input type="number" ${attrs} step="${schema.type==='integer'?1:'any'}" value="${esc(b.value)}"
          ${schema.minimum!==undefined?'min="'+esc(schema.minimum)+'"':''} ${schema.maximum!==undefined?'max="'+esc(schema.maximum)+'"':''} required>`:
          `<input ${attrs} value="${esc(display(b.value))}">`;
      return `<label><span>${esc(text)}</span>${control}</label>`;
    }).join('')}</div>`;
  }
  function listHtml(node,canEdit) {
    const p=node.props, options=state.choices[p.selection]??[], id=state.definition.collections[p.collection].idField;
    const buttons=Object.entries(node.actions??{}).map(([action,key])=>button('manual:'+key,null,caption['collection.'+action]??action,
      {disabled:!canEdit,label:caption['collection.'+action]??action})).join('');
    return `<div class="pp-collection"><select data-selection="${esc(p.selection)}" aria-label="选择对象">
      ${options.map((item,i)=>opt(i,item[p.labelField]??item[id],options.findIndex(it=>it[id]===selection[p.selection]))).join('')}
      </select>${buttons}</div>`;
  }
  function objectsHtml(node,canEdit) {
    const p=node.props, options=state.choices[p.selection]??[], id=state.definition.collections[p.collection].idField;
    const w=p.width||640,h=p.height||400,isPath=node.component==='paths2d@1';
    const edit=state.definition.commands[node.actions?.edit], axes='xy';
    const keyFor=a=>state.definition.bindings[node.bind?.[a]]?.segments?.at(-1)?.field??a;
    const x=isPath?edit?.xField??'x':keyFor(axes[0]), y=isPath?edit?.yField??'y':keyFor(axes[1]);
    const n=v=>Number.isFinite(v)?v:0;
    const edges=isPath?state.bindings[edit?.edges]?.value??[]:[];
    const byId=new Map(options.map(o=>[o[id],o]));
    const title=k=>byId.get(k)?.[p.labelField]??k;
    const lines=Array.isArray(edges)?edges.map((edge,index)=>{
      const first=byId.get(edge[edit.fromField]),last=byId.get(edge[edit.toField]);
      if (!first||!last) return '';
      const x1=n(first[x]),x2=n(last[x]),y1=n(first[y]),y2=n(last[y]);
      const length=Math.hypot(x2-x1,y2-y1);
      const angle=Math.atan2(y2-y1,x2-x1)*180/Math.PI;
      const arrow=edit.directed?`<path d="M -7 -4 L 1 0 L -7 4 Z" fill="#bfdbfe" transform="translate(${Math.max(length-14,0)} 0)"/>`:'';
      return `<g class="pp-edge" data-edge="${index}" transform="translate(${x1} ${y1}) rotate(${angle})">
        <line x1="0" y1="0" x2="${length}" y2="0"/>${arrow}</g>`;
    }).join(''):'';
    const shapes=options.map((obj,i)=>{
      const selected=obj[id]===selection[p.selection];
      const def=p.shapeVariants?.values?.[obj[p.shapeVariants?.field]]??p.shape??{};
      const width=def.width??24,height=def.height??24;
      const fill=esc(def.color??'#8b5cf6');
      const shape=def.kind==='diamond'?`<polygon points="0,${-height/2} ${width/2},0 0,${height/2} ${-width/2},0"/>`:
        def.kind==='polygon'?`<polygon points="${def.points.map(v=>v.join(',')).join(' ')}"/>`:
        def.kind==='rect'?`<rect x="${-width/2}" y="${-height/2}" width="${width}" height="${height}" rx="2"/>`:
        `<ellipse rx="${width/2}" ry="${height/2}"/>`;
      const scale=k=>Number.isFinite(obj[keyFor(k)])?obj[keyFor(k)]:1;
      return `<g data-obj="${i}" transform="translate(${n(obj[x])} ${n(obj[y])})" class="${selected?'selected':''}">
        <g fill="${fill}" transform="rotate(${n(obj[keyFor('rotation')])}) scale(${scale('scaleX')} ${scale('scaleY')})">${shape}</g>
        <text x="${width/2+5}" y="4">${esc(obj[p.labelField]??obj[id])}</text></g>`;
    }).join('');
    const actions=Object.fromEntries(Object.entries(node.actions??{}).filter(([name])=>['duplicate','delete'].includes(name)));
    const ends=edit?options.flatMap((o,i)=>o[id]===selection[p.selection]&&!edit.allowSelfLoops?[]:[opt(i,o[p.labelField]??o[id],-1)]):[];
    const tools=isPath&&edit?`<div class="pp-collection pp-path-tools">
       ${button('node-add','plus','新增节点',{disabled:!canEdit,label:'新增节点'})}
       ${button('node-delete','trash-2','删除节点',{disabled:!canEdit||!options.length,label:'删除节点'})}
       <div class="pp-line"><select aria-label="连接终点" data-edge-target ${ends.length?'':'disabled'}>${ends.join('')}</select>
       ${button('edge-connect','link','连接到所选终点',{label:'连接',disabled:!canEdit||!ends.length})}</div>
       ${edges?.length?`<div class="pp-line"><select aria-label="选择连线" data-edge-pick>
       ${edges.map((e,i)=>opt(i,title(e[edit.fromField])+(edit.directed?' → ':' — ')+title(e[edit.toField]),0)).join('')}</select>
       ${button('edge-disconnect','unlink','断开所选连线',{label:'断开',disabled:!canEdit})}</div>`:''}</div>`:'';
    return `<div class="pp-level-objects" data-objects="${esc(node.id)}" data-readonly="${!canEdit}">${listHtml({...node,actions},canEdit)}${tools}
      <svg data-axes="${esc(axes)}" viewBox="0 0 ${w} ${h}" role="img" aria-label="对象投影">${lines}${shapes}</svg>
      <small>XY 平面 · ${canEdit?'选择对象后，点击空白处移动。':'当前视图只读。'}</small></div>`;
  }
  function pathAction(view,action) {
    const node=nodeById.get(view.dataset.objects),spec=state.definition.commands[node.actions.edit];
    if (view.dataset.readonly==='true'||!spec) return;
    const p=node.props,id=state.definition.collections[p.collection].idField;
    const list=state.choices[p.selection]??[],edges=state.bindings[spec.edges]?.value??[];
    const next=(items,key,prefix,defaults)=>{
      const taken=new Set(items.map(item=>item[key]));
      const numeric=typeof (items[0]?.[key]??defaults?.[key])==='number';
      let n=items.length+1;
      while(taken.has(numeric?n:prefix+n))n++;
      return numeric?n:prefix+n;
    };
    if (action==='edge-connect') {
      const end=list[Number(view.querySelector('[data-edge-target]').value)];
      if (!end) return;
      const item={...p.defaultEdge,[spec.edgeIdField]:next(edges,spec.edgeIdField,'edge_',p.defaultEdge),
        [spec.fromField]:selection[p.selection],[spec.toField]:end[id]};
      return issue(node.actions.edit,{action:'connect',item});
    }
    if (action==='edge-disconnect') {
      const edge=edges[Number(view.querySelector('[data-edge-pick]').value)];
      if (edge) return issue(node.actions.edit,{action:'disconnect',edgeId:edge[spec.edgeIdField]});
    }
    if (action==='node-delete') return issue(node.actions.edit,{action:'delete'});
    if (action==='node-add') {
      const key=next(list,id,'node_',p.defaultNode);
      const item={...p.defaultNode,[id]:key,[spec.xField]:Math.round((p.width??640)/2),[spec.yField]:Math.round((p.height??400)/2)};
      if (p.labelField && item[p.labelField]===undefined) item[p.labelField]=String(key);
      return manual(node.actions.edit,{action:'insert',item});
    }
  }
  function sceneHtml(node,canEdit) {
    const p=node.props,values=state.choices[p.selection]??[],id=state.definition.collections[p.collection].idField;
    const selected=values.findIndex(o=>o[id]===selection[p.selection]);
    const spec=state.definition.commands[node.actions?.transform];
    const writable={};
    const labels={x:'X',y:'Y',z:'Z',rotationX:'旋转 X°',rotationY:'旋转 Y°',rotationZ:'旋转 Z°',scaleX:'缩放 X',scaleY:'缩放 Y',scaleZ:'缩放 Z'};
    const input=Object.entries(node.bind??{}).flatMap(([axis,name])=>{
      const b=state.bindings[name];
      if (!b || !labels[axis]) return [];
      const edit=canEdit&&spec?.bindings[axis]===name&&!b.readOnly;
      writable[axis]=edit;
      const step=b.schema?.type==='integer'?1:axis.length===1?p.step??'any':'any';
      return [`<label>${labels[axis]}<input type="number" data-coordinate="${esc(axis)}" step="${step}" required
        value="${esc(b.value)}" ${edit?'':'disabled'}></label>`];
    }).join('');
    const items=values.map(item=>{
      const obj={id:item[id],label:String(item[p.labelField]??item[id])};
      for(const [axis,name] of Object.entries(node.bind??{})) {
        const segs=state.definition.bindings[name]?.segments??[];
        const index=segs.findLastIndex(s=>s.item?.selection===p.selection);
        obj[axis]=index<0?state.bindings[name]?.value:segs.slice(index+1).reduce((v,s)=>v?.[s.field],item);
      }
      return obj;
    });
    const index=sceneConfigs.length;
    sceneConfigs.push({id:node.id,ctx,live:ui.live,props:p,selected,items,writable,
      key:JSON.stringify([state.item.id,state.sourceFingerprint,items.map(o=>[o.id,o.asset])]),
      select:i=>ui.perform(()=>replay(history,redo,{...selection,[p.selection]:items[i].id})),
      change:v=>{if (canEdit&&node.actions?.transform) issue(node.actions.transform,v);}});
    const actions=Object.fromEntries(Object.entries(node.actions??{}).filter(([name])=>name!=='transform'));
    return `<div class="pp-level-3d" data-scene-id="${esc(node.id)}">${listHtml({...node,actions},canEdit)}
      <div data-scene="${index}" class="pp-scene-host">正在载入三维场景…</div>
      <div class="pp-level-fields">${input}</div></div>`;
  }
  function releaseStages() {
    for (const stage of stages.values()) stage.destroy();
    stages.clear();
  }
  async function scenes() {
    const revision=sceneRevision,configs=sceneConfigs;
    if (!configs.length) return releaseStages();
    for(let i=0;i<configs.length;i++)configs[i].host=el.querySelector('[data-scene="'+i+'"]');
    try {
      const {mountScenes}=await import('./level-scene.js');
      if (ui.live()&&revision===sceneRevision) mountScenes(configs,stages);
    } catch (e) {
      if (ui.live()&&revision===sceneRevision) ui.notice('三维场景未能载入。'+e.message,'error');
    }
  }
  function renderNode(node,canEdit=true) {
    nodeById.set(node.id,node);
    const status=state.components[node.id];
    if (status && !status.visible) return '';
    const enabled=canEdit && status?.enabled!==false, c=node.component, p=node.props||{};
    const kids=node.children??[], title=label(p.titleKey,'');
    let output='';
    if (c==='palette@1') output=paletteHtml(node);
    else if (c==='grid2d@1') output=gridHtml(node,enabled);
    else if (c==='inspector@1') output=inspector(node,enabled);
    else if (c==='collection@1') output=listHtml(node,enabled);
    else if (c==='objects3d@1') output=sceneHtml(node,enabled);
    else if (c==='objects2d@1'||c==='paths2d@1') output=objectsHtml(node,enabled);
    else if (c==='command@1') output=button('invoke:'+node.id,null,title||p.command,{label:title||p.command,disabled:!enabled});
    else if (c==='preview@1') output=button('preview','play','打开当前构建',{label:'打开当前构建'});
    else if (c==='asset-picker@1') {
      const key=node.bind?.value;
      const disabled=!enabled||!node.actions?.change||state.bindings[key]?.readOnly;
      output=`<div class="pp-collection"><small>${esc(state.bindings[key]?.value||'尚未选择资源')}</small>
        ${button('asset:'+node.id,'folder-open','选择工程文件',{label:'选择工程文件',disabled})}
        ${button('upload:'+node.id,'upload','上传',{label:'上传',disabled})}
        ${button('library:'+node.id,'images','素材库',{label:'素材库',disabled})}
        ${button('generate:'+node.id,'sparkles','智能生产',{label:'智能生产',disabled})}</div>`;
    } else if (c==='tabs@1') {
      const active=activeTab[node.id]??0;
      output=`<div class="pp-level-tabs" data-tabs="${esc(node.id)}">${kids.map((k,i)=>
        `<button class="pp-btn" data-tab="${i}" aria-pressed="${active===i}">${esc(label(k.props?.titleKey,k.id))}</button>`).join('')}</div>
        ${kids[active]?renderNode(kids[active],enabled):''}`;
    } else {
      output=kids.map(k=>renderNode(k,enabled)).join('');
      if (c==='split@1') output=`<div class="pp-level-split ${p.axis==='vertical'?'pp-v':''}">${output}</div>`;
      if (c==='group@1') return `<details class="pp-group" ${p.collapsed?'':'open'}><summary>${icon('chevron-right')}${esc(title||node.id)}</summary>${output}</details>`;
    }
    return `<div class="pp-node">${title && c!=='command@1'?'<h3>'+esc(title)+'</h3>':''}${output}</div>`;
  }
  function draw() {
    nodeById.clear();
    sceneConfigs=[];sceneRevision++;
    el.classList.toggle('pp-level-blank',state.status==='absent');
    if (state.status==='absent') {
      releaseStages();
      el.innerHTML=`<header class="pp-head"><div class="pp-line">
        <h2>${icon('layers',16)}关卡 / 场景 <small>等待工程接入</small></h2>
        <div class="pp-tools">${button('refresh','refresh-cw','检查工程变更')}
          ${button('add','plus','新建主题关卡')}${button('import','upload','导入关卡 JSON、JSON5 或 YAML')}
          ${button('save','save','保存',{label:'保存',disabled:true,primary:true})}</div></div></header>
        <div role="status" class="pp-notice" hidden></div>
        <div class="pp-body pp-level-init">
          ${icon('layers',26)}
          <strong>为这个工程接入关卡编辑</strong>
          <p>由工程 Agent 识别原生数据，生成编辑声明与真实消费适配。面板会按照工程定义组织工具和视图。</p>
          <input data-goal aria-label="描述需要增加的工具、属性或布局" maxlength="2000" placeholder="描述需要增加的工具、属性或布局">
          ${button('agent','wand-sparkles','初始化编辑器',{label:'初始化编辑器',primary:true})}
        </div>`;
      return;
    }
    const top=el.querySelector('.pp-body')?.scrollTop||0;
    const ready=state.status==='ready', modified=history.length>0;
    const item=state.item, doc=state.documents?.level;
    const activatable=ready && state.hasGame && item?.mode==='theme' && doc?.cells && doc.goal && doc.turns;
    const errors=state.diagnostics.map(d=>'<p>'+esc(d.path)+' · '+esc(d.message)+'</p>').join('');
    const commands=state.definition?.commands??{};
    const formats=Object.entries(state.formats??{});
    const dataPanel=formats.length?`<details class="pp-group pp-data"><summary>${icon('chevron-right')}数据文件
      <small>${esc([...new Set(formats.map(([,info])=>info.format.toUpperCase()))].join(' · '))}</small></summary>
      ${formats.map(([name,info])=>`<div class="pp-data-file">
        <b>${esc(name)} · ${esc(info.format.toUpperCase())}</b>
        ${[['path','数据'],['schema','校验规则'],['module','本机声明']].filter(([key])=>info[key]).map(([key,caption])=>
          `<button type="button" data-document="${esc(name)}" data-location="${key}"><span>${caption}</span>${esc(info[key])} ${icon('file-code',13)}</button>`).join('')}
        ${info.constant||info.root.length||info.rows?`<small>绑定字段　${esc([info.constant,...info.root,info.rows].filter(Boolean).join('.'))}</small>`:''}
      </div>`).join('')}</details>`:'';
    const body=ready?renderNode(state.definition.view):
      `<div class="pp-empty">${icon(!!errors?'circle-alert':'grid-3x3',26)}${errors||'<p>尚未找到关卡数据。可以创建一份主题关卡，或请 Agent 为当前玩法生成关卡编辑器。</p>'}
      ${button('agent','sparkles','请求 Agent 处理关卡',{label:errors?'请求修复':'请求创建关卡编辑器'})}</div>`;
    el.innerHTML=`<header class="pp-head">
      <div class="pp-line"><h2>${icon('layers',16)}关卡 / 场景</h2><div class="pp-tools">
      ${button('undo','undo-2','撤销',{disabled:!modified})}${button('redo','redo-2','重做',{disabled:!redo.length})}
      ${button('refresh','refresh-cw','重新加载')}${button('agent','sparkles','让 Agent 修改关卡')}
      ${button('save','save','保存关卡',{label:'保存',primary:true,disabled:!modified||conflict})}</div></div>
      <div class="pp-line pp-level-select"><select data-level aria-label="切换关卡" ${!item?'disabled':''}>${state.levels.map(l=>opt(l.id,l.name,item?.id)).join('')}</select>
      ${button('add','plus','新建关卡',{disabled:state.status==='invalid'})}
      ${button('import','upload','导入关卡 JSON、JSON5 或 YAML',{disabled:state.status==='invalid'})}
      ${button('export','download','下载关卡 JSON',{disabled:!ready&&!conflict})}
      ${button('source','file-code','查看关卡源码',{disabled:!item})}</div></header>
      <div role="status" class="pp-notice" hidden></div>
      <div class="pp-body">${item?.mode==='theme'?`<div class="pp-hint">主题关卡数据 · ${state.bridge?'构建会同步到 levels.generated.ts，是否显示由游戏代码决定。':'游戏需读取此文件才能生效。'}
        ${activatable?button('activate','check','设为试玩关卡',{label:'设为试玩关卡'}):''}</div>`:''}
      ${dataPanel}${body}
      ${ready&&item.mode==='editor'?`<details class="pp-group"><summary>${icon('chevron-right')}命令面板</summary><div class="pp-command-list">${Object.entries(commands).map(([id,command])=>
        button('manual:'+id,null,id,{label:(caption[command.operation]||command.operation)+' · '+id})).join('')}</div></details>`:''}</div>
      <footer class="pp-footer"><small>${modified?history.length+' 项操作未保存':'更改后重新构建生效'}</small>
        ${button('verify','list-checks','校验关卡',{label:'校验',disabled:!ready||conflict})}
        ${state.live&&(item?.mode==='jelly'||activatable)?button('draft','eye','草稿试玩',{label:'草稿试玩',disabled:!ready||conflict}):''}
        ${button('build','play','保存并试玩',{primary:true,label:'保存并试玩',disabled:!ready||conflict})}</footer>`;
    scenes();
    el.querySelector('.pp-body').scrollTop=top;
  }
  function manual(commandId,input) {
    const spec=state.definition.commands[commandId];
    const current=state.choices[spec.selection]?.[0]??{};
    const sample={'field.set':{value:state.bindings[spec.target]?.value??''},
      'grid.paint':{cells:[{row:0,column:0,value:spec.values?.[0]}]},
      'collection.insert':{item:{...current,id:'new'}},'collection.duplicate':{newId:'copy'},
      'collection.reorder':{beforeId:null},'path.edit':{action:'move',x:100,y:100},
      'object.transform':{x:0,y:0}};
    dialog(ctx,{title:caption[spec.operation]||commandId,html:`<form class="pp-form">
        <code>${esc(commandId)}</code><small>当前选择　${esc(JSON.stringify(selection))}</small>
        <label>输入 JSON<textarea rows="7" required>${esc(JSON.stringify(input??sample[spec.operation]??{},null,2))}</textarea></label>
        <small role="alert"></small><button type="submit" class="pp-btn pp-primary">应用操作</button></form>`,
      onMount(root,close) {
        root.querySelector('form').onsubmit=e=>{
          e.preventDefault();
          try {const value=JSON.parse(root.querySelector('textarea').value);close();issue(commandId,value);}
          catch (error) {root.querySelector('[role=alert]').textContent=error.message;}
        };
      }});
  }
  async function pickResource(action,node) {
    const p=node.props||{}, input=node.actions.change;
    const kind=(p.mimeType||p.resourceType||'image').split('/')[0];
    const matches=(path,mime)=>{
      if (!/\.(?:png|jpg|jpeg|webp|gif|glb|gltf|obj|fbx|wav|mp3|ogg|mp4)$/i.test(path)) return false;
      if (p.mimeType&&!p.mimeType.endsWith('/*')) return p.mimeType.split(',').map(s=>s.trim()).includes(mime);
      return mime?.startsWith(kind+'/') || (kind==='model' && /\.(?:glb|gltf|obj|fbx)$/i.test(path));
    };
    let selected;
    if (action==='asset') {
      const result=await ctx.request(ctx.api('workfiles/tree'));
      if (!ui.live()) return;
      const files=result.files.filter(file=>file.type==='file'&&matches(file.path,file.mime));
      dialog(ctx,{title:'选择工程资源',html:`<div class="pp-search"><input type="search" placeholder="搜索工程文件"></div>
        <div class="pp-assets"></div>`,
        onMount(root,close){
          const area=root.querySelector('.pp-assets'),search=root.querySelector('input');
          function update() {
            const term=search.value.trim().toLowerCase();
            area.innerHTML=files.filter(file=>file.path.toLowerCase().includes(term)).map(file=>
              `<button type="button" data-file="${esc(file.path)}">${icon('file')}${esc(file.path)}</button>`).join('')||
              '<p>没有符合字段类型的工程文件。</p>';
          }
          search.oninput=update;update();
          area.onclick=e=>{const file=e.target.closest('[data-file]')?.dataset.file;if(file){close();issue(input,{value:file});}};
        }});
      return;
    }
    if (action==='upload') {
      const file=document.createElement('input');file.type='file';file.accept=p.mimeType||'';
      selected=await new Promise(resolve=>{file.onchange=()=>resolve(file.files[0]);file.oncancel=()=>resolve(null);file.click();});
    } else {
      if (!['image','audio','model'].includes(kind)) throw Error('智能生产需要明确支持的图片、音频或模型类型，请从工程文件中选择。');
      selected=await chooseMedia(ctx,kind,action==='generate',label(p.titleKey,'关卡素材'));
    }
    if (!selected || !ui.live()) return;
    if (!matches(selected.name,selected.type)) throw Error('素材类型不符合当前字段。');
    const fileName=selected.name.replace(/[^\p{L}\p{N}._ ()-]/gu,'_').slice(-110);
    const path='assets/resources/levels/'+crypto.randomUUID().slice(0,8)+'-'+fileName;
    const base64=await toBase64(selected);
    if (!ui.live()) return;
    await ctx.request(ctx.api('workfiles/checkpoint'),{label:'导入关卡资源前'});
    if (!ui.live()) return;
    const item=await ctx.request(ctx.api('workfiles/upload'),{path,base64,etag:null});
    await ui.changed({changed:[item.path]});
    if (!ui.live()) return;
    try {await replay([...history,[{commandId:input,input:{value:item.path},selection}]],[]);}
    catch(e) {throw Error('已导入 '+item.path+'，但引用未绑定。请重新选择工程文件。'+e.message);}
    ui.notice('素材已写入 '+item.path+'。请保存关卡完成绑定。','success');
  }
  async function saveChanges(action='transaction') {
    const next=await ui.request('levels/'+action,payload());
    if (!ui.live()) return;
    clear();state=next;selection=state.selection??{};draw();await ui.changed(next);
    ui.notice('关卡已保存。重新构建后可检查游戏效果。','success');
  }
  function create(data) {
    if (history.length||conflict) return ui.notice('请先保存现有关卡或重新加载。');
    dialog(ctx,{title:data?'导入关卡':'新建关卡',html:`<form class="pp-form">
      <label>关卡标识<input maxlength="64" required pattern="[A-Za-z0-9_\\-]+" placeholder="如 level_02"></label>
      <small>${data?'将数据另存为新的主题关卡 JSON，原文件不会被修改。':state.item?.mode!=='editor'&&state.item?'使用当前棋盘和参数作为副本。':'创建 8 × 8 的初始棋盘。'}</small>
      ${state.bridge?'':'<label><input type="checkbox" name="bridge"> 同时创建构建用的 levels.generated.ts</label>'}
      <small>游戏代码需要主动读取主题关卡。该操作不会替换当前游戏。</small>
      <button class="pp-btn pp-primary" type="submit">创建关卡</button></form>`,
      onMount(root,close){
        root.querySelector('form').onsubmit=e=>{
          e.preventDefault();
          const name=root.querySelector('input').value,bridge=!!root.querySelector('[name=bridge]')?.checked;
          close();
          ui.perform(async()=>{
            const next=await ui.request('levels/create',{...payload(),name,bridge,data});
            if (!ui.live()) return;
            state=next;selection=state.selection??{};draw();await ui.changed(next);
            ui.notice('已写入 '+next.item.path,'success');
          });
        };
      }});
  }
  function paint(cell) {
    const node=nodeById.get(cell.closest('[data-grid]')?.dataset.grid);
    if (!node || cell.disabled || !node.actions?.paint || (stroke && node!==stroke.node)) return;
    const row=+cell.dataset.row,column=+cell.dataset.column;
    const values=state.definition.commands[node.actions.paint].values;
    const i=getBrush(node.props?.tool||'main'),value=choice(node.props?.brushes?.[i]??values[i]??values[0]);
    if (same(state.bindings[node.bind.cells].value[row][column],value)) return;
    if (!stroke) return issue(node.actions.paint,{cells:[{row,column,value}]});
    stroke.cells.set(row+':'+column,{row,column,value});
    cell.style.setProperty('--swatch',brushColor(value,i));cell.dataset.painted='true';
    cell.firstElementChild.textContent=display(value);
  }
  el.onpointerdown=e=>{
    const cell=e.target.closest('[data-row]');
    if (!cell || cell.disabled || e.button!==0 || stroke || conflict) return;
    const node=nodeById.get(cell.closest('[data-grid]').dataset.grid);
    stroke={node,cells:new Map(),pointer:e.pointerId};el.setPointerCapture(e.pointerId);paint(cell);e.preventDefault();
  };
  el.onpointermove=e=>{
    if (!stroke || stroke.pointer!==e.pointerId) return;
    const cell=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-row]');
    if (cell && el.contains(cell)) paint(cell);
  };
  el.onpointerup=e=>{
    if (!stroke || stroke.pointer!==e.pointerId) return;
    const {node,cells}=stroke;stroke=null;
    if (cells.size) issue(node.actions.paint,{cells:[...cells.values()]});
  };
  el.onlostpointercapture=()=>{if(stroke){stroke=null;draw();}};
  el.onchange=e=>{
    const input=e.target;
    if (input.hasAttribute('data-level')) return ui.perform(async()=>{
      if ((history.length||conflict)&&!await ctx.confirm('切换关卡将放弃未保存操作。继续吗？')) {input.value=state.item.id;return;}
      clear();await load(input.value);
    });
    if (input.hasAttribute('data-selection')) {
      const key=input.dataset.selection, spec=state.definition.selections[key];
      const id=state.definition.collections[spec.collection].idField;
      return ui.perform(()=>replay(history,redo,{...selection,[key]:state.choices[key][+input.value][id]}));
    }
    if (input.dataset.coordinate) {
      const node=nodeById.get(input.closest('[data-scene-id]').dataset.sceneId);
      const key=input.dataset.coordinate;
      if (!input.reportValidity()||input.disabled||!node?.actions?.transform) return;
      const value=input.valueAsNumber;
      if (!same(value,state.bindings[node.bind[key]].value)) issue(node.actions.transform,{[key]:value});
      return;
    }
    if (!input.dataset.command) return;
    if (!input.reportValidity()) return;
    const b=state.bindings[input.dataset.binding];
    const value=b.schema?.enum?b.schema.enum[+input.value]:input.type==='number'?input.valueAsNumber:input.type==='checkbox'?input.checked:input.value;
    if (!same(value,b.value)) issue(input.dataset.command,{value});
  };
  el.onclick=e=>{
    const target=e.target.closest('button');
    const objects=e.target.closest('[data-objects]');
    if (objects && target?.dataset.act && /^(node-add|node-delete|edge-connect|edge-disconnect)$/.test(target.dataset.act)) {
      if (!target.disabled) pathAction(objects,target.dataset.act);
      return;
    }
    if (objects && e.target.closest('svg[data-axes]')) {
      const node=nodeById.get(objects.dataset.objects),p=node.props;
      const item=e.target.closest('[data-obj]'), key=state.definition.collections[p.collection].idField;
      if (item) {
        const id=state.choices[p.selection][+item.dataset.obj][key];
        return ui.perform(()=>replay(history,redo,{...selection,[p.selection]:id}));
      }
      const edge=e.target.closest('[data-edge]');
      if (edge) {objects.querySelector('[data-edge-pick]').value=edge.dataset.edge;return;}
      if (objects.dataset.readonly==='true') return;
      const svg=e.target.closest('svg'), pos=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
      const axes=svg.dataset.axes, x=Math.round(pos.x),y=Math.round(pos.y);
      if (node.actions?.edit) issue(node.actions.edit,{action:'move',x,y});
      if (node.actions?.transform) issue(node.actions.transform,{[axes[0]]:x,[axes[1]]:y});
      return;
    }
    if (!target || target.disabled) return;
    if (target.hasAttribute('data-document')) {
      const file=state.formats?.[target.dataset.document]?.[target.dataset.location];
      if (file) return ui.openFile(file);
    }
    if (target.hasAttribute('data-brush')) {brushes.set(target.closest('[data-tool]').dataset.tool,+target.dataset.brush);draw();return;}
    if (target.hasAttribute('data-tab')) {activeTab[target.closest('[data-tabs]').dataset.tabs]=+target.dataset.tab;draw();return;}
    if (target.hasAttribute('data-row')) {if (e.detail===0) paint(target);return;}
    const action=target.dataset.act;
    if (!action || action==='retry') return;
    if (/^(asset|upload|library|generate):/.test(action)) {
      const index=action.indexOf(':');
      return ui.perform(()=>pickResource(action.slice(0,index),nodeById.get(action.slice(index+1))));
    }
    if (action==='add') return create();
    if (action==='import') {
      const input=document.createElement('input');input.type='file';input.accept='.json,.json5,.yaml,.yml';
      input.onchange=async()=>{
        try {if (!input.files.length) return;
          if (input.files[0].size>1_800_000) throw Error('关卡文件需小于 1.8 MB。');
          const file=input.files[0],ext=file.name.split('.').at(-1).toLowerCase();
          const content=await file.text();
          const {data}=await ui.request('levels/import',{format:ext==='yml'?'yaml':ext,content});
          if (ui.live()) create(data);
        }catch(error){ui.notice(error.message,'error');}
      };
      input.click();return;
    }
    if (action==='export') return download('level.json',JSON.stringify(conflict?drafts.get(projectId):(state.item.mode==='editor'?state.documents:state.documents.level),null,2),'application/json');
    if (action==='source') return ui.openFile(state.item.path);
    if (action==='files') return ctx.open('files');
    if (action==='agent') {
      const goal=el.querySelector('[data-goal]')?.value.trim();
      if (history.length || conflict) return ui.notice('请先保存现有草稿，或导出后重新载入。');
      return ui.compose('【关卡编辑器】请'+(state.item?'检查并完善 '+state.item.path:'为当前工程初始化关卡编辑器')+
        '，识别游戏的原生数据，让关卡编辑器和真实玩法联动。保留已有埋点并构建验证。'+
        (!state.item?'本机支持 src/theme/当前主题目录/levels/ 下的 JSON 关卡，可使用 rows、columns、cells（二维数组）、goal 和 turns，也支持 src/level-editor.json 自定义协议。请保证游戏读取该数据。':'')+
        (goal?'我的具体要求是 '+goal:''),state.item?[state.item.path]:[]);
    }
    if (action==='preview') return ctx.open('preview');
    if (action.startsWith('manual:')) return manual(action.slice(7));
    if (action.startsWith('invoke:')) {
      const p=nodeById.get(action.slice(7)).props;
      return p.editInput?manual(p.command,p.input):issue(p.command,p.input??{});
    }
    ui.perform(async()=>{
      if (action==='undo') return replay(history.slice(0,-1),[history.at(-1),...redo]);
      if (action==='redo') return replay([...history,redo[0]],redo.slice(1));
      if (action==='verify') return replay(history,redo,selection,true);
      if (action==='draft') return ui.trial({kind:'levels',...payload()});
      if (action==='refresh') {
        if ((history.length||conflict)&&!await ctx.confirm('将放弃未保存操作，继续吗？')) return;
        clear();return load(state.item?.id);
      }
      if (action==='activate' && await ctx.confirm('将此关卡的棋盘、目标与步数写入 JellyBoard.ts，并在写入前建立检查点。继续吗？')) return saveChanges('activate');
      if (action==='save' || action==='build') {
        if (history.length) await saveChanges();
        if (action==='build') await ui.build();
      }
    });
  };
  el.onkeydown=e=>{
    if (e.isComposing || !(e.ctrlKey||e.metaKey) || e.target.matches('input,textarea')) return;
    const action={s:'save',z:e.shiftKey?'redo':'undo',y:'redo'}[e.key.toLowerCase()];
    if (action) {e.preventDefault();el.querySelector('[data-act="'+action+'"]')?.click();}
  };
  load(drafts.get(projectId)?.level,true);
  return {destroy(){releaseStages();ui.destroy();}};
}
