import {size} from './rules.js';
import {defaults,batchProcess,batchKind,validateSelection} from './batch-transform.js';
import {importFiles} from './imports.js';

const states={pending:'等待处理',loading:'读取中',processing:'处理中',completed:'成功',failed:'失败',cancelled:'已取消'};
const presets={
  inspect:['检查素材','检查这些游戏素材的尺寸、格式、依赖和可用性，提出具体的优化建议。'],
  optimize:['优化体积','在保留视觉或听觉质量的前提下，优化这些游戏素材的体积，并对比处理前后的大小。'],
  adapt:['改编素材','将这些素材改编为适合当前游戏使用的版本。先结合工程上下文说明处理方案，再生成结果。']
};
export async function prepareTask(ui,files){
  const {button:b,esc}=ui;
  const text=await ui.dialog({
    title:'Agent 素材任务',width:1000,className:'ed-asset-task',
    html:`<p>根据选中资产准备任务，加入当前聊天草稿后可继续编辑并发送。</p>
      <ul class="ed-source-list">${files.map(item=>'<li><code>'+esc(item.path)+'</code><small>'+size(item.size)+'</small></li>').join('')}</ul>
      <div class="ed-actions">${Object.entries(presets).map(([key,[label]])=>b('task-'+key,label,'',{text:true,style:'ed-outline'})).join('')}</div>
      <label class="ed-field">任务要求<textarea rows="5" autofocus class="ed-input" maxlength="3200">${presets.inspect[1]}</textarea></label>
      <p>草稿引用当前项目的文件路径和版本信息。发送后 Agent 才会读取文件，加入草稿不会上传附件或启动模型任务。</p>`,
    footer:b('close','取消','',{text:true,style:'ed-outline'})+b('prepare','加入聊天草稿','message-square-plus',{text:true,style:'ed-primary'}),
    mount(el,{close,problem}){
      const input=el.querySelector('textarea'),prepare=el.querySelector('[data-ed="prepare"]');
      input.oninput=()=>{prepare.disabled=!input.value.trim();problem();};
      el.addEventListener('click',e=>{
        const key=e.target.closest('button')?.dataset.ed||'';
        if(key.startsWith('task-')&&Object.hasOwn(presets,key.slice(5))){
          input.value=presets[key.slice(5)][1];input.focus();input.oninput();
        }else if(key==='prepare'&&input.value.trim()){
          const instruction='先核对下列文件及版本。需要生成文件时，请把结果另存到 assets/resources/playcraft/processed，保留来源文件，用相对路径引用包内依赖。完成后列出结果路径和验证情况。';
          const manifest=files.map(f=>JSON.stringify({path:f.path,bytes:f.size,sha256:f.etag})).join('\n');
          const message=input.value.trim()+'\n\n'+instruction+'\n工程素材清单\n'+manifest;
          if(message.length>6000)return problem('清单和任务超过聊天输入的 6000 字上限，请减少文件或缩短要求。');
          close(message);
        }
      });
    }
  });
  if(text&&ui.active())ui.ctx.emit('compose',{text});
}

export async function batchDialog(ui,s,files,refresh){
  validateSelection(files);
  const {button:b,esc}=ui;
  const select=(key,label,items)=>`<label class="ed-field">${label}<select class="ed-input" name="${key}">
    ${items.map(([value,name])=>'<option value="'+value+'" '+(defaults[key]===value?'selected':'')+'>'+name+'</option>').join('')}
    </select></label>`;
  const images=files.some(f=>batchKind(f.path)==='image'),sounds=files.some(f=>batchKind(f.path)==='audio');
  return ui.dialog({
    title:'批量处理素材',width:1100,className:'ed-batch-dialog',
    html:`<p>为选中的图片和音频统一调整规格，逐项查看结果，再保存回项目。最多 24 个文件，单文件输入 32 MiB、写入 16 MiB，输入和输出分别最多 128 MiB。</p>
      <div class="ed-batch-config">
      ${images?'<strong>图片规格</strong><div>'+select('format','输出格式',[['image/webp','WebP（保留透明）'],['image/jpeg','JPEG'],['image/png','PNG（无损）']])+
        '<label class="ed-field"><span>质量 <output>80%</output></span><input name="quality" type="range" value="80" min="10" max="100" step="1"></label>'+
        select('maxEdge','最长边',[0,256,512,1024,2048,4096,8192].map(n=>[n,n?n+' 像素':'保留原尺寸']))+
        '</div><small>按比例缩小，不放大原图。最多 3600 万像素，含透明像素的图片不会转为 JPEG。</small>':''}
      ${sounds?'<strong>音频规格</strong><div>'+
        select('sampleRate','采样率',[16000,22050,44100,48000].map(rate=>[rate,rate/1000+' kHz']))+
        select('channels','声道',[[1,'单声道'],[2,'立体声']])+select('bitDepth','位深',[[8,'8 位'],[16,'16 位']])+
        '<label><input type="checkbox" name="normalize"> 归一化响度</label></div><small>时长上限 15 分钟。可解码的音频将转成 WAV，输出文件可能变大。</small>':''}
      </div><div class="ed-batch-status" role="status"></div>
      <div class="ed-batch-main"><div class="ed-results"></div><div class="ed-trial"></div></div>`,
    footer:b('start','开始处理','play',{text:true,style:'ed-outline ed-push-left'})+
      b('cancel-process','取消处理','square',{text:true,style:'ed-outline ed-push-left'})+
      b('close','关闭','',{text:true,style:'ed-outline'})+b('save-results','保存成功结果（0）','save',{text:true,style:'ed-primary',disabled:true}),
    mount(el,{close,problem,setBusy}){
      const q=s=>el.querySelector(s),field=key=>q('[name="'+key+'"]'),btn=key=>q('[data-ed="'+key+'"]');
      const start=btn('start'),cancel=btn('cancel-process'),save=btn('save-results');
      const config=q('.ed-batch-config'),list=q('.ed-results'),preview=q('.ed-trial'),status=q('.ed-batch-status');
      let rows=files.map(source=>({source,status:'pending'})),url='',current=null,active=false,controller;
      const outputs=()=>rows.filter(item=>item.output).map(item=>item.output);
      function cleanup(){
        if(url)URL.revokeObjectURL(url);
        url='';current=null;
      }
      function selectOutput(output){
        if(current===output)return;
        cleanup();current=output;
        if(!output){preview.innerHTML=ui.state('处理完成后，点击成功的文件检查预览。');return;}
        url=URL.createObjectURL(output.blob);
        preview.innerHTML=`<strong>结果预览　${esc(output.name)}</strong>${output.blob.type==='audio/wav'?
          '<audio controls src="'+url+'"></audio>':'<img src="'+url+'" alt="'+esc(output.name)+'">'}`;
      }
      function render(data){
        if(!el.isConnected)return;
        rows=data;
        const done=rows.filter(item=>['completed','failed','cancelled'].includes(item.status));
        const success=outputs(),total=success.reduce((sum,x)=>sum+x.blob.size,0);
        save.disabled=active||!success.length;
        save.querySelector('span').textContent='保存成功结果（'+success.length+'）';
        start.hidden=active;cancel.hidden=!active;config.inert=active;
        start.querySelector('span').textContent=done.length?'重新处理':'开始处理';
        status.textContent='已处理 '+done.length+' / '+files.length+'　'+success.length+' 个成功 · '+size(total);
        list.innerHTML=rows.map((item,index)=>`<button type="button" data-index="${index}" data-state="${item.status}" ${item.output?'':'disabled'}>
          <span>${esc(item.source.path)}</span><span>${states[item.status]}</span>
          <small>${esc(item.error||size(item.source.size)+(item.output?' → '+size(item.output.blob.size):''))}</small></button>`).join('');
        if(!current||!success.includes(current))selectOutput(success[0]);
      }
      function options(){
        const result={...defaults};
        if(images)Object.assign(result,{format:field('format').value,quality:Number(field('quality').value)/100,maxEdge:Number(field('maxEdge').value)});
        if(sounds)Object.assign(result,{sampleRate:Number(field('sampleRate').value),channels:Number(field('channels').value),
          bitDepth:Number(field('bitDepth').value),normalize:field('normalize').checked});
        return result;
      }
      if(images){
        const update=()=>{q('output').textContent=field('quality').value+'%';field('quality').disabled=field('format').value==='image/png';};
        field('quality').oninput=field('format').onchange=update;
      }
      list.onclick=e=>{const button=e.target.closest('[data-index]');if(button)selectOutput(rows[Number(button.dataset.index)].output);};
      start.onclick=async()=>{
        if(active)return;
        active=true;controller=new AbortController();problem();cleanup();
        try{await batchProcess(ui,files,options(),controller.signal,render);}
        catch(e){problem(e.message);}
        finally{active=false;render(rows);}
      };
      cancel.onclick=()=>controller?.abort();
      save.onclick=async()=>{
        const initial=outputs();
        if(active||!initial.length)return;
        setBusy(true);problem();
        try{
          const saved=await importFiles(ui,s,{dir:'assets/resources/playcraft/processed',mode:'processed',initial,refresh});
          if(saved.length)close(saved);
        }catch(e){problem(e.message);}
        finally{setBusy(false);}
      };
      render(rows);
      return ()=>{controller?.abort();cleanup();};
    }
  });
}
