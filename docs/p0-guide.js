'use strict';
(()=>{
  const items=globalThis.playcraftExamples;
  const notes={
    html:['HTML · 代码与画面','参考中包含源代码和可交互页面，试玩采集了 4 个时点。修正版主要调整文字粗细和基线。','../test/fixtures/lantern-playable.html'],
    image:['单图 · 只测首屏','首屏图没有给出后续玩法。提示词补充了选灯规则，游戏会随机摆灯。第二版首屏得分下降，第一版可从对比面板另存。','evidence/p0/image/lantern.png'],
    video:['视频 · 人工标注操作','无声 MP4 加 6 个手动点击。采样覆盖开局、金灯获胜、重试、红灯失败和下载。没有提供 HTML 源码。','evidence/p0/video/lantern.mp4'],
    inferred:['视频 · AI 推测操作','同一份无声 MP4，无手动标注。模型推断了 5 次操作，未推断出画面不变的下载点击。独立试玩补测了这个动作。','evidence/p0/video/lantern.mp4']
  };
  const $=s=>document.querySelector(s), each=(s,fn)=>document.querySelectorAll(s).forEach(fn);
  const label=(s,v)=>$(s).textContent=v;
  let key='html',version=1,at=0;
  function frame(){
    const {frames}=items[key].versions[version];
    const [ms,score]=frames[at];
    const base='evidence/p0/'+key+'/frames/';
    for(const name of ['source','actual','diff']){
      const a=$('#'+name);
      a.href=base+name+'-'+(name==='source'?'':version+'-')+at+'.png';
      a.querySelector('img').src=a.href;
    }
    $('#position').max=frames.length-1;
    $('#position').value=at;
    $('#position').disabled=frames.length===1;
    $('#prev').disabled=at===0;
    $('#next').disabled=at===frames.length-1;
    label('#timeline',(at+1)+' / '+frames.length+' · '+ms/1000+' 秒 · '+score.toFixed(2)+' 分');
  }
  function render(){
    const data=items[key],v=data.versions[version],base='evidence/p0/'+key+'/';
    const [heading,finding,input]=notes[key];
    each('[data-case]',b=>b.setAttribute('aria-pressed',String(b.dataset.case===key)));
    each('[data-version]',(b,i)=>{
      b.setAttribute('aria-pressed',String(i===version));
      b.textContent=(i?'修正后':'首次')+' · '+data.versions[i].score.toFixed(2);
    });
    label('#rating',v.score.toFixed(2));
    label('#grade',key==='image'?'首屏分':'画面总分');
    label('#case-title',heading);
    label('#finding',finding);
    label('#trial',v.frames.length+' 帧'+(Number.isFinite(v.motion)?' · 动作前后画面变化 '+v.motion.toFixed(2)+' 分':' · 未评价后续画面'));
    label('#job',v.job);label('#turn',data.turn);
    label('#relation',version?'源码提交':'同轮提交');label('#commit',data.git);
    $('#report').href=base+'result.json';
    $('#group').href=base+'compare-'+(version+1)+'.png';
    $('#input').href=input;
    frame();
  }
  each('[data-case]',b=>b.onclick=()=>{key=b.dataset.case;at=0;render()});
  each('[data-version]',b=>b.onclick=()=>{version=Number(b.dataset.version);render()});
  $('#position').oninput=e=>{at=Number(e.target.value);frame()};
  $('#prev').onclick=()=>{if(at)at--;frame()};
  $('#next').onclick=()=>{if(at+1<items[key].versions[version].frames.length)at++;frame()};
  render();
})();
