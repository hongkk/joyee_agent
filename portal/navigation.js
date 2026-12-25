import {$,esc,icon,storage,item,button,popup,toast} from './ui.js';

export const routeOf={agent:'/agent',inspiration:'/inspiration',gallery:'/gallery',docs:'/docs',remixes:'/remix',playables:'/builds',assets:'/asset-library',feedback:'/feedbacks'};
export function routeName(path){
  return Object.entries(routeOf).find(([k,url])=>path===url||path.startsWith(url+'/'))?.[0]||
    ({'/my-remixes':'remixes','/my-playables':'playables','/assets':'assets','/feedback':'feedback'})[path]||'agent';
}
const links=[
  ['agent','bot','Agent','Agent',true],['inspiration','lightbulb','灵感','Inspiration',true],['gallery','git-branch','Remix 画廊','Remix Gallery'],['docs','book-open','文档','Docs'],
  ['remixes','git-branch','我的 Remixes','My Remixes'],['playables','hammer','我的 Playables','My Playables'],['assets','package','素材库','Asset Library'],['feedback','message-square-text','我的反馈','My Feedback']
];
export function navigation(ctx) {
  const studio=$('#studio'),nav=$('#navigation'),bar=$('.phone-bar');
  let en=storage.get('language','zh')==='en',lastMode='',mini=storage.get('mini',null),visible=storage.get('rail',true),drawerOpen=false;
  const txt=(a,b)=>en?b:a;
  function title(view){
    const entry=links.find(x=>x[0]===view);
    return entry?.[en?3:2]||'Agent';
  }
  function drawer(value){
    drawerOpen=value&&ctx.narrow;
    studio.toggleAttribute('data-drawer',drawerOpen);
    $('#nav-cover').hidden=!drawerOpen;
  }
  function sessions(show){
    visible=show;
    if(innerWidth>970)storage.set('rail',visible);
    studio.toggleAttribute('data-nosessions',!visible);
    ctx.emit('layout');
  }
  function layout(){
    const mode=ctx.narrow?'phone':innerWidth<=970?'compact':innerWidth<1350?'small':'wide';
    if(lastMode!==mode){
      visible=innerWidth>970&&storage.get('rail',innerWidth>=1170);
      studio.toggleAttribute('data-nosessions',!visible);
      if(!ctx.narrow)drawer(false);
      lastMode=mode;
    }
    const compact=!ctx.narrow&&(mini??innerWidth<1390);
    studio.toggleAttribute('data-mini',compact);
    bar.hidden=!ctx.narrow;
    const toggle=$('[data-pc=mini]',nav);
    if(toggle){
      const label=compact?txt('展开导航','Expand navigation'):txt('收起导航','Collapse navigation');
      toggle.title=label;toggle.setAttribute('aria-label',label);
      toggle.innerHTML=icon(compact?'chevron-right':'chevron-left',16);
    }
    ctx.panels.responsive();update();ctx.emit('layout');
  }
  function render(){
    document.documentElement.lang=en?'en':'zh-CN';
    document.documentElement.classList.toggle('dark',storage.get('dark',true));
    const rows=group=>group.map(([k,symbol,zh,eng,beta])=>`<a href="${routeOf[k]}" data-page="${k}" title="${txt(zh,eng)}" aria-label="${txt(zh,eng)}">${icon(symbol,16)}<span>${txt(zh,eng)}</span>${beta?'<small>BETA</small>':''}</a>`).join('');
    nav.innerHTML=`<a href="/agent" class="pc-brand" data-page="agent" title="PlayCraft" aria-label="PlayCraft"><img alt="" src="/portal/brand/logo.svg" width="24" height="24"><span class="pc-wordmark">PlayCraft</span></a>
      <button class="pc-select-project" data-pc="projects" type="button" aria-haspopup="menu">${icon('folder-kanban',18).replace('class="','class="pc-select-symbol ')}<span>${txt('当前项目','Current project')}</span>${icon('chevrons-up-down',16)}</button>
      <nav class="pc-nav" aria-label="PlayCraft"><section><p>PLAYGROUND</p>${rows(links.slice(0,4))}</section><section><p>${txt('工作区','Workspace')}</p>${rows(links.slice(4))}</section></nav>
      <div class="pc-profile-box"><button type="button" class="pc-profile" data-pc="profile" title="${txt('本机账户和设置','Account & settings')}"><b>PC</b><span>${txt('本机工作区','Local workspace')}<small id="profile-state">Codex CLI</small></span>${icon('chevrons-up-down')}</button>
      <div class="pc-profile-row">${button('notices','bell',txt('通知','Notifications'))}${button('language','languages',txt('界面语言','Language'))}${button('theme',ctx.dark?'moon':'sun',txt('切换主题','Switch theme'))}${button('mini','chevron-left',txt('收起导航','Collapse navigation'))}</div></div>`;
    bar.innerHTML=`${button('drawer','menu','打开导航')}<span></span><button data-pc="mobile-chat">${txt('对话','Chat')}</button><button data-pc="mobile-work">${txt('作品','Work')}</button>${button('mobile-menu','plus','打开新标签页')}`;
    layout();
  }
  function update(){
    for(const link of nav.querySelectorAll('.pc-nav a')){
      if(ctx.page===link.dataset.page)link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
    const trigger=$('.pc-select-project',nav);
    if(!trigger)return;
    const name=ctx.project?.name||txt('选择项目','Select project');
    trigger.title=name;trigger.setAttribute('aria-label',txt('切换项目','Switch project')+' · '+name);
    $('span',trigger).textContent=name;
    $('#profile-state',nav).textContent=ctx.agent?.cli?.authenticated?'Codex CLI · '+txt('已登录','Signed in'):ctx.agent?.cli?.authenticated===false?txt('检查登录','Check account'):'Codex CLI';
    const notify=$('[data-pc=notices]',nav);
    const badge=ctx.jobs.some(j=>['queued','running'].includes(j.status))||ctx.agent?.sessions?.some(s=>s.turns.at(-1)?.status==='approval');
    if(!!$('.pc-badge',notify)!==!!badge)notify.innerHTML=icon('bell')+(badge?'<i class="pc-badge"></i>':'');
    $('span',bar).textContent=ctx.page==='agent'?name:title(ctx.page);
    const isChat=ctx.page==='agent'&&!ctx.panels.current;
    $('[data-pc=mobile-chat]',bar).classList.toggle('active',isChat);
    $('[data-pc=mobile-work]',bar).classList.toggle('active',!isChat&&ctx.page==='agent');
  }
  function showProjects(anchor){
    const projects=ctx.data.projects;
    const listed=projects.filter(p=>!p.archivedAt),archived=projects.filter(p=>p.archivedAt);
    const projectLink=p=>item(p.id,p.archivedAt?'archive':'folder',p.name,'',p.id===ctx.project?.id);
    const html=`<p>${txt('工作区项目','Workspace projects')}</p><input class="pc-field" placeholder="${txt('搜索项目','Search projects')}" aria-label="搜索项目" style="width:calc(100% - 10px);margin:6px 5px;padding:6px 9px">
       <div class="pc-compact-rows">${listed.map(projectLink).join('')}${archived.length?'<p>'+txt('已归档','Archived')+'</p>'+archived.map(projectLink).join(''):''}</div><hr>${item('new','folder-plus',txt('新项目','New project'))}${item('settings','settings-2',txt('项目设置','Project settings'))}`;
    popup(anchor,html,async id=>{
      drawer(false);
      if(id==='new')ctx.emit('projectNew');
      else if(id==='settings')await ctx.open('settings');
      else await ctx.selectProject(id);
    },{width:276,onMount(el){
      const input=$('input',el);input.focus();
      input.oninput=()=>{for(const b of el.querySelectorAll('.pc-compact-rows button'))b.hidden=!b.textContent.toLowerCase().includes(input.value.toLowerCase())};
      input.onkeydown=e=>{if(e.key==='Enter')$('.pc-compact-rows button:not([hidden])',el)?.click()};
    }});
  }
  async function click(ev){
    const a=ev.target.closest('[data-page],[data-pc]');if(!a)return;
    if(a.dataset.page){
      if(ev.ctrlKey||ev.metaKey||ev.shiftKey)return;
      ev.preventDefault();return ctx.open(a.dataset.page);
    }
    switch(a.dataset.pc){
      case 'projects':return showProjects(a);
      case 'drawer':return drawer(true);
      case 'mobile-chat':return ctx.open('agent');
      case 'mobile-work':return ctx.open(ctx.panels.last||'dist');
      case 'mobile-menu':return ctx.panels.menu(a);
      case 'mini':
        if(ctx.narrow)return drawer(false);
        mini=!studio.hasAttribute('data-mini');storage.set('mini',mini);layout();break;
      case 'language':return popup(a,item('zh','languages','简体中文','',!en)+item('en','languages','English · Navigation','',en),v=>{
        en=v==='en';storage.set('language',v);render();ctx.emit('language',v);
        if(en)toast('Navigation language changed. Project and tool content stays in Chinese.');
      },{above:true});
      case 'notices':return ctx.open('notifications');
      case 'theme':storage.set('dark',!ctx.dark);render();ctx.emit('theme',ctx.dark);break;
      case 'profile':return popup(a,item('settings','settings-2','项目设置')+item('environment','cloud','运行环境')+
        item('skills','sparkles','Skills 管理')+item('tools','puzzle','工具配置')+
        item('shares','share-2','我的分享')+'<hr>'+item('classic','panels-top-left','旧版工作台')+item('docs','book-open','使用文档'),
        id=>{drawer(false);if(id==='classic')location.assign('/classic/');else return ctx.open(id)},{width:230,above:true});
    }
  }
  [nav,bar].forEach(el=>el.addEventListener('click',e=>click(e).catch(err=>toast(err.message,'error'))));
  $('#nav-cover').onclick=()=>drawer(false);
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!e.defaultPrevented&&!$('.pc-popup,.pc-glass')){
      if(drawerOpen)drawer(false);else if(visible&&innerWidth<=970)sessions(false);
    }
  });
  workspaceListener();
  function workspaceListener(){
    $('#workspace').addEventListener('pointerdown',e=>{
      if(visible&&innerWidth<=970&&!$('#sessions').contains(e.target))sessions(false);
    });
  }
  return {sessions,drawer,layout,render,update,title};
}
