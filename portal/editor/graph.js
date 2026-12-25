import {prettyTime} from './rules.js';

// A lane stores the next commit to connect to. The server walks topologically
// so every parent is either still ahead or beyond the pagination boundary.
export function lanesFor(commits) {
  const open=[];
  const colors=['var(--accent)','var(--ed-green)','#38bdf8','#eab308','#fb7185'];
  const x=lane=>lane*13+8, color=lane=>colors[lane%colors.length];
  const segment=(from,to,start,end,stroke)=>`<path d="M${x(from)} ${start} C${x(from)} ${(start+end)/2} ${x(to)} ${(start+end)/2} ${x(to)} ${end}" stroke="${stroke}" fill="none" stroke-width="1.6"/>`;
  let width=0;
  const rows=commits.map(item=>{
    const incoming=open.slice();
    let lane=open.indexOf(item.id);
    if(lane<0){lane=open.length;open.push(item.id);}
    open.splice(lane,1);
    let index=lane;
    for(const id of item.parents)if(!open.includes(id))open.splice(index++,0,id);
    width=Math.max(width,lane+1,open.length);
    const paths=incoming.map((id,i)=>id===item.id?segment(i,lane,0,22,color(i)):segment(i,open.indexOf(id),0,44,color(i)));
    for(const id of item.parents)paths.push(segment(lane,open.indexOf(id),22,44,color(open.indexOf(id))));
    paths.push(`<circle cx="${x(lane)}" cy="22" r="4" stroke="${color(lane)}" stroke-width="2" fill="${item.parents.length>1?'var(--surface)':color(lane)}"/>`);
    return paths.join('');
  });
  return {width:Math.max(24,width*13+8),rows};
}

export function historyGraph(ui,branches,current) {
  const {button:b,esc}=ui;
  return ui.dialog({
    title:'Git 历史图',width:760,className:'ed-graph',
    html:`<div class="ed-actions">
      <select class="ed-input" aria-label="查看分支"><option value="">全部分支</option>${branches.map(name=>'<option>'+esc(name)+'</option>').join('')}</select>
      <span>当前分支 ${esc(current)}</span></div>
      <div class="ed-graph-list" role="list"></div>`,
    footer:b('close','关闭','',{text:true,style:'ed-outline'}),
    mount(el,{close,problem}){
      const list=el.querySelector('.ed-graph-list'),select=el.querySelector('select');
      let commits=[],next=null,serial=0;
      function render(){
        const graph=lanesFor(commits);
        list.innerHTML=commits.map((item,i)=>`<div role="listitem">
          <button type="button" data-index="${i}" title="${esc(item.message)}">
            <svg width="${graph.width}" height="44" aria-hidden="true">${graph.rows[i]}</svg>
            <code>${esc(item.shortId)}</code>
            <span><strong>${esc(item.message.split('\n')[0])}</strong>
              <small>${esc(item.author)} · ${prettyTime(item.created)} ${item.parents.length>1?' · 合并提交':''}</small></span>
            ${item.refs?'<span class="ed-graph-ref">'+esc(item.refs)+'</span>':''}
          </button></div>`).join('')+(next?b('more','加载更多','chevron-down',{text:true}):'');
      }
      async function load(offset=0){
        const ticket=++serial;
        problem();
        if(!offset)list.innerHTML=ui.state('正在读取…','loading');
        else list.querySelector('button[data-ed="more"]').disabled=true;
        try{
          const result=await ui.get('git/graph',{offset,limit:60,...(select.value?{branch:select.value}:{all:1})});
          if(serial!==ticket||!el.isConnected)return;
          commits=offset?commits.concat(result.commits):result.commits;
          next=result.nextOffset;
          render();
          if(!commits.length)list.innerHTML=ui.state('没有提交记录');
        }catch(e){
          if(ticket===serial)list.innerHTML=ui.state(e.message,'error','refresh');
        }
      }
      select.onchange=()=>load();
      list.onclick=e=>{
        const btn=e.target.closest('button');
        if(!btn)return;
        if(btn.dataset.ed==='more')load(next);
        else if(btn.dataset.ed==='refresh')load();
        else if(btn.dataset.index!==undefined)close(commits[Number(btn.dataset.index)]);
      };
      load();
      return ()=>{serial++;};
    }
  });
}
