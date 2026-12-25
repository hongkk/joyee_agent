import {mergeText,mergeResult,chosenText,updateRanges} from './merge-rules.js';
import {codeSurface} from './code.js';

// Normalize line endings for all three panes so character offsets are stable
// in both Monaco and the native textarea. Restore the saved EOL on submit.
export function mergeDialog(ui,{path,base,theirs,ours,git=false,save}) {
  const {button:b,esc}=ui;
  const lf=s=>s.replace(/\r\n?/g,'\n');
  const eol=theirs.includes('\r\n') ? '\r\n':'\n';
  const latest=lf(theirs), mine=lf(ours), data=mergeText(lf(base),latest,mine);
  const {conflicts}=data, {text,ranges}=mergeResult(data);
  const titles=git?['传入的更改','当前的更改（本地）']:['最新版本','你的版本'];
  const total=conflicts.length;
  const picks=git?['采用传入','采用当前','其余全部采用传入','其余全部采用当前']:
    ['采用最新版本','采用我的','其余全部采用最新版本','其余全部采用我的'];
  return ui.dialog({
    title:git?'合并更改':'合并文件修改',width:1080,className:'ed-merger',
    html:`<div class="ed-merge-path">${esc(path)}</div>
      <p>${git?'逐个解决冲突，保存后将文件标记为已解决。':'你编辑期间，这个文件被其他操作（例如 Agent）修改了。请检查下方的合并结果，确认后保存。取消或关闭会保留原草稿。'}</p>
      <div class="ed-sides">${titles.map((t,i)=>'<div><h4>'+t+'</h4><div class="ed-merge-code" data-side="'+i+'"></div></div>').join('')}</div>
      <div class="ed-actions ed-merge-nav"><strong role="status"></strong>${total?
        b('prev','上一处冲突','chevron-left')+'<span class="ed-position"></span>'+b('next','下一处冲突','chevron-right')
        +[['theirs',picks[0]],['ours',picks[1]],['both','两者都保留'],['all-theirs',picks[2]],['all-ours',picks[3]]]
          .map(([key,label])=>b(key,label,'',{text:true,style:'ed-outline'})).join(''):''}</div>
      <h4>合并结果（可编辑）</h4>
      <div class="ed-merge-output"></div>`,
    footer:(git?'':b('latest','放弃我的修改','',{text:true,style:'ed-push-left'}))
      +b('close','取消','',{text:true,style:'ed-outline'})
      +b('apply',git?'保存并标记为已解决':'确认保存','',{text:true,style:'ed-primary'}),
    mount(el,{submit,close,problem}){
      const pane=(i,content)=>codeSurface(el.querySelector('[data-side="'+i+'"]'),{path,content,label:titles[i],minimap:false});
      const left=pane(0,latest),right=pane(1,mine);
      const ok=el.querySelector('[data-ed="apply"]');
      let current=0,previous=text,applying=false;
      const output=codeSurface(el.querySelector('.ed-merge-output'),{
        path,content:text,label:'合并结果（可编辑）',minimap:false,readOnly:false,focus:false,
        onChange(value){
          if(applying)return;
          updateRanges(ranges,previous,value);previous=value;sync();
        }
      });
      const style=i=>ranges[i].resolved?'ed-resolved-line':i===current?'ed-active-conflict-line':'ed-conflict-line';
      function highlight() {
        const sides=key=>conflicts.map((item,i)=>({
          line:item[key].start+1,end:item[key].start+Math.max(item[key].count,1),style:style(i)
        }));
        left.mark(sides('theirsLines'));right.mark(sides('oursLines'));
        const value=output.getValue();
        let line=1,offset=0;
        const locate=index=>{
          while(offset<index)if(value[offset++]==='\n')line++;
          return line;
        };
        output.mark(ranges.map(({start,end},i)=>({line:locate(start),end:locate(Math.max(start,end-1)),style:style(i)})));
      }
      function sync(){
        const resolved=ranges.filter(r=>r.resolved).length;
        el.querySelector('[role="status"]').textContent=total?total+' 处冲突，已处理 '+resolved+' 处':'两边的修改已全部自动合并，请检查结果后确认保存。';
        if(total)el.querySelector('.ed-position').textContent=(current+1)+' / '+total;
        ok.disabled=resolved<total;
        ok.title=ok.disabled?'还有 '+(total-resolved)+' 处冲突未处理':'';
        highlight();
      }
      function go(index){
        if(!total){sync();return;}
        current=(index+total)%total;
        const conflict=conflicts[current],r=ranges[current];
        left.goTo(conflict.theirsLines.start+1);
        right.goTo(conflict.oursLines.start+1);
        output.selectOffsets(r.start,r.end);
        sync();
      }
      function choose(index,mode) {
        const {start,end}=ranges[index],value=chosenText(conflicts[index],mode);
        applying=true;
        try{output.replaceRange(start,end,value);}finally{applying=false;}
        previous=output.getValue();
        const delta=value.length-(end-start);
        Object.assign(ranges[index],{end:start+value.length,resolved:true});
        for(let i=index+1;i<total;i++){
          ranges[i].start+=delta;ranges[i].end+=delta;
        }
      }
      el.addEventListener('click',e=>{
        const action=e.target.closest('button')?.dataset.ed;
        if(action==='prev')go(current-1);
        else if(action==='next')go(current+1);
        else if(action==='latest')close('latest');
        else if(action==='apply')submit(async()=>{
          output.setReadOnly(true);
          try {
            await save(output.getValue().replace(/\n/g,eol));
            return 'saved';
          } finally { output.setReadOnly(false); }
        });
        else if (['both','ours','theirs','all-ours','all-theirs'].includes(action)) {
          problem();
          if(action.startsWith('all-'))ranges.forEach((r,i)=>{if(!r.resolved)choose(i,action.slice(4));});
          else choose(current,action);
          const next=ranges.findIndex(r=>!r.resolved);
          go(next===-1?current:next);
        }
      });
      go(0);
      return ()=>{left.destroy();right.destroy();output.destroy();};
    }
  });
}
