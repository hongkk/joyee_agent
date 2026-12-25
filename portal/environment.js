import { $,esc,icon,modal,request,toast } from './ui.js';
const tabs=[['status','运行环境'],['connection','连接与沙箱'],['resources','运行与资源']];
const clock=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false});
const section=(label,text,state,details='')=>`<article><span>${esc(label)}</span><strong data-status="${state===null?'unknown':state?'good':'bad'}">${esc(text)}</strong>${details?'<small>'+esc(details)+'</small>':''}</article>`;
const control=(action,label,symbol,disabled=false)=>`<button type="button" data-action="${action}" ${disabled?'disabled':''}>${symbol?icon(symbol,15):''}${esc(label)}</button>`;
const compactControl=(action,label,symbol,disabled=false)=>`<button type="button" data-action="${action}" title="${esc(label)}" aria-label="${esc(label)}" ${disabled?'disabled':''}>${icon(symbol,16)}</button>`;
export function gauge(symbol,label,reading){
  if(!reading)return `<div class="env-meter"><div class="env-line"><label>${icon(symbol,14)}${label}</label>暂时无法读取</div></div>`;
  const cpu=symbol==='cpu',used=reading.used/(cpu?1:2**30),total=reading.total/(cpu?1:2**30);
  return `<div class="env-meter"><div class="env-line"><label>${icon(symbol,14)} ${label}</label><b>${reading.percent}%</b></div>
     <meter min="0" max="100" value="${reading.percent}" aria-label="${label}已使用百分比"></meter>
     <small>已用 ${used.toFixed(cpu?2:1)} / ${total.toFixed(cpu?0:1)} ${cpu?'核':'GiB'}</small></div>`;
}
export function showEnvironment(ctx){
  const anchor=document.activeElement?.closest('#sessions button[data-action="connection"]');
  let pane='status',timer,off=[],checking=false,info,issue='',last=0,loaded=false,closed=false;
  return modal({title:'运行环境',width:448,html:`<div class="env-head">
    <div role="tablist" aria-label="环境信息">${tabs.map(([id,label])=>`<button role="tab" id="env-${id}" aria-controls="env-body" data-pane="${id}">${label}</button>`).join('')}</div>
    <b>${icon('cloud',14)} local</b></div><div class="env-content" id="env-body" role="tabpanel"></div>`,
    onMount(body,close){
      const shell=body.closest('.pc-dialog'),layer=shell.parentElement;
      shell.classList.add('env-panel');
      const pop=anchor?.isConnected&&innerWidth>=766;
      function position(){
        if(!pop||!anchor.isConnected)return;
        const rect=anchor.getBoundingClientRect();
        const left=Math.max(6,Math.min(innerWidth-454,rect.left-3));
        const top=Math.max(6,Math.min(innerHeight-160,rect.bottom+10));
        shell.style.left=left+'px';shell.style.top=top+'px';
        shell.style.maxHeight=Math.min(640,innerHeight-top-10)+'px';
      }
      if(pop){
        layer.classList.add('env-pop');$('.pc-dialog-heading',shell).hidden=true;
        position();window.addEventListener('resize',position);off.push(()=>window.removeEventListener('resize',position));
      }
      const content=$('.env-content',body),triggers=Array.from(body.querySelectorAll('[data-pane]'));
      const detail=()=>{
        const p=ctx.project,x=ctx.data.environment,c=ctx.agent?.cli||{};
        return [['连接',ctx.connected?'就绪':'重连中'],['运行环境','local · '+(info?.os||'本机')+' '+(info?.arch||'')],
          ['工作区','本机项目目录'],['项目',p?.id],['工作目录','projects/'+p?.id],
          ['运行实例',info?.instance],['Codex CLI',c.version],['默认模型',c.defaultModel],['Node.js',x.node],
          ['Cocos CLI',x.cli],['引擎',x.engine],['@playcraft/devkit',x.devkit],['广告 SDK / 打点',[x.adsdk,x['ads-tracking']].filter(Boolean).join(' / ')]];
      };
      function draw(){
        if(closed)return;
        const c=ctx.agent?.cli||{},p=ctx.project,ready=p?.sourceHash&&!p?.issue;
        const state=c.checking?null:c.authenticated;
        const label=!c.installed?'未找到本机 Codex CLI':state===true?'账户已授权':state===false?'请在 Codex 中登录':'正在核对登录状态';
        const el=document.activeElement;
        const focus=el&&content.contains(el)?el.dataset.action:null,scroll=content.scrollTop;
        for(const b of triggers){
          const on=b.dataset.pane===pane;b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;
        }
        content.dataset.pane=pane;
        content.setAttribute('aria-labelledby','env-'+pane);
        let html='';
        if(pane==='status'){
          html=`<div class="env-actions">${control('test',checking?'检测中…':'刷新状态',null,checking)}
            ${last?'<span>更新于 '+clock(last)+'</span>':''}</div>`+
            section('账户授权',label,state,c.error||'本机 Codex 使用已登录账号，联网模型可能消耗账号额度。')+
            section('我的工作区',info?'本机工作区可访问':issue||'正在检查本机服务',info?true:issue?false:null,
              '仅访问当前工程及已选附件。未连接原站云端沙箱。')+
            section('当前项目目录',ready?'项目目录已就绪':p?.issue||'待检查',ready?true:p?.issue?false:null)+
            section('项目动态',ctx.connected?'项目动态已连接':'正在重新连接',ctx.connected)+
            section('对话通道',c.models?.length&&state?'对话通道正常':c.error||'等待模型目录',state?!!c.models?.length:state,
              '检测不产生模型回复。实际任务结果以对话中的响应为准。')+
            section('本机回连',info?'回连正常':issue||'等待回连',info?true:issue?false:null)+
            section('模型线程',c.residentSessions?c.residentSessions+' 个线程':'等待下一条消息',c.residentSessions?true:null,'空闲 15 分钟后释放。下次发送将自动建立连接，历史保留在工程中。')+
            `<div class="env-actions">${control('terminal','打开终端','square-terminal')}${c.residentSessions?control('release','释放模型线程',null,ctx.busy):''}</div>`;
        }else if(pane==='connection'){
          html=`<article class="env-details"><dl>${detail().map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v||'未检测到')+'</dd>').join('')}</dl>${control('copy','复制详情')}</article>`;
        }else{
          html=`<article class="env-resources"><small>本机运行实例 ID</small>
            <div class="env-line"><b>${esc(info?.instance||'暂未获取')}</b><div>${compactControl('instance','复制运行实例 ID','copy',!info)}${compactControl('terminal','打开终端','square-terminal')}</div></div>
            <div class="env-line"><b>资源使用情况</b>${compactControl('refresh','刷新资源用量','refresh-cw')}</div>
            ${gauge('cpu','处理器',info?.cpu)}${gauge('memory-stick','内存',info?.memory)}${gauge('hard-drive','磁盘',info?.disk)}
            <p>显示此电脑的总使用量。磁盘按工作区所属卷计算，每 10 秒自动刷新。</p>
            <small>${issue?esc(issue):info?'更新于 '+clock(info.at):'正在读取资源…'}</small></article>`;
        }
        if(html!==content._last){content._last=html;content.innerHTML=html}
        content.scrollTop=scroll;
        if(focus)content.querySelector('[data-action="'+focus+'"]')?.focus({preventScroll:true});
      }
      async function refresh(){
        if(loaded||closed)return;
        loaded=true;
        try{info=await request('/api/resources');issue=''}
        catch(e){issue=e.message;info=null}
        finally{loaded=false;draw()}
      }
      function select(id){
        pane=id;content.scrollTop=0;draw();
        if(pane==='resources')refresh();
      }
      body.onkeydown=e=>{
        const i=triggers.indexOf(e.target);
        if(i<0||!['ArrowLeft','ArrowRight'].includes(e.key))return;
        e.preventDefault();
        const b=triggers[(i+(e.key==='ArrowLeft'?2:1))%3];
        select(b.dataset.pane);b.focus();
      };
      body.onclick=async e=>{
        const b=e.target.closest('button');if(!b)return;
        if(b.dataset.pane){select(b.dataset.pane);return}
        const id=b.dataset.action;
        if(id==='terminal'){close();ctx.open('terminal');return}
        if(id==='refresh'){await refresh();return}
        if(id==='copy'||id==='instance'){
          const text=id==='copy'?detail().map(([k,v])=>k+'  '+(v||'未检测到')).join('\n'):info?.instance;
          if(!text)return;
          try{await navigator.clipboard.writeText(text);toast('已复制到剪贴板','success')}
          catch{
            const box=document.createElement('textarea');box.readOnly=true;box.value=text;box.setAttribute('aria-label','可复制的环境详情');
            b.after(box);box.focus();box.select();toast('请复制已选中的内容。');
          }
          return;
        }
        b.disabled=true;
        try{
          if(id==='test'){
            checking=true;draw();
            await Promise.all([ctx.agentAction('retryCli',{}),ctx.refresh(),refresh()]);last=Date.now();
          }else if(id==='release'){
            await ctx.agentAction('releaseRuntime',{});toast('已释放本项目线程，下次发送会自动连接。','success');
          }
        }catch(e){toast(e.message,'error')}finally{checking=false;draw()}
      };
      off.push(ctx.on('agent',draw),ctx.on('connection',draw));
      timer=setInterval(()=>{if(pane==='resources'&&!document.hidden)refresh()},10000);
      draw();refresh();
    },onClose(){closed=true;clearInterval(timer);for(const handler of off)handler()}});
}
