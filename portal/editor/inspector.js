import {inspectionType,channelNames,materialGroup,inspectModel} from './asset-rules.js';
import {size} from './rules.js';

const statuses={present:'项目已有',missing:'清单中缺失',embedded:'已内嵌',external:'外部引用 · 未验证',unsafe:'无效或不安全引用'};
const statLabels={meshes:'网格',materials:'材质',textures:'纹理',animations:'动画'};
export const inspectionLabel=path=>({model:'模型依赖检查',material:'关联材质贴图'})[inspectionType(path)];

export async function inspectAsset(ui,file,files) {
  const {button:b,esc}=ui,{path}=file;
  const model=inspectionType(path)==='model';
  const open=path=>b('open-dependency','打开 '+path,'arrow-up-right',{path,text:'打开文件',style:'ed-outline'});
  const previewSize=entry=>size(entry.size)+(entry.declaredSize!==undefined?' · 声明 '+size(entry.declaredSize):'');
  const title=inspectionLabel(path);
  if(!title)return;
  return ui.dialog({
    title,className:'ed-inspect',width:1200,
    html:`<p>${model?'检查模型声明的缓冲区和图片引用，并与当前项目文件清单核对。':'按同目录文件名推测材质组，仅供整理参考。这不代表模型已绑定这些贴图。'}</p>
      <div class="ed-source-name">${esc(path)}<small>来源文件大小　${size(file.size)}</small></div>
      <section class="ed-inspection"></section>`,
    footer:b('close','关闭','',{text:true,style:'ed-outline'}),
    mount(el,{close}){
      const output=el.querySelector('.ed-inspection');
      const controller=new AbortController();
      const renderModel=data=>{
        const rows=data.dependencies.map(entry=>
          `<tr data-state="${entry.status}"><td>${entry.kind==='buffer'?'缓冲区':'图片'} · ${entry.source}</td>
            <td>${esc(entry.path||entry.reference||(entry.status==='embedded'?'内嵌资源':'未识别的引用'))}</td>
            <td><span>${statuses[entry.status]}</span></td><td>${previewSize(entry)}</td>
            <td>${entry.status==='present'?open(entry.path):''}</td></tr>`).join('');
        output.innerHTML=`<div class="ed-inspect-stats">${Object.entries(data.statistics).map(([key,value])=>
          '<span>'+statLabels[key]+' <strong>'+value+'</strong></span>').join('')}</div>
          <div class="ed-inspect-totals"><strong>依赖引用（${data.dependencies.length}）</strong>
            <span>项目内依赖大小（去重）　${size(data.total)}</span></div>
          <p>已有和缺失状态来自当前文件清单。外部链接不会被请求。内嵌资源已包含在来源文件中。</p>
          ${data.truncated?'<p>引用较多，仅显示前 1000 项。</p>':''}
          ${rows?'<div class="ed-inspect-scroll"><table><thead><tr><th>来源引用</th><th>资源路径</th><th>状态</th><th>实际大小</th><th></th></tr></thead><tbody>'+rows+'</tbody></table></div>':ui.state('模型未声明缓冲区或图片引用。')}`;
      };
      const renderGroup=()=>{
        const group=materialGroup(path,files);
        if(!group){
          output.innerHTML=ui.state('未识别出命名材质组。请使用相同名称加通道后缀，例如 wood-basecolor.png 和 wood-normal.png。');
          return;
        }
        const rows=group.members.map(({file,channel})=>`<tr data-channel="${channel}"><td>${channelNames[channel]}</td>
          <td>${esc(file.path)}</td><td>${size(file.size)}</td><td>${open(file.path)}</td></tr>`).join('');
        output.innerHTML=`<div class="ed-inspect-totals"><strong>${esc(group.name)}</strong><span>${group.members.length} 个关联文件</span></div>
          <div class="ed-inspect-scroll"><table><thead><tr><th>通道</th><th>资源路径</th><th>实际大小</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
      };
      async function load(){
        if(!model){renderGroup();return;}
        if(file.size>64*1048576){output.innerHTML=ui.state('当前模型超过 64 MB 的本机检查上限。','error');return;}
        output.innerHTML=ui.state('正在读取模型…','loading');
        try {
          const response=await fetch(ui.url('raw',{path,v:file.etag}),{signal:controller.signal});
          if(!response.ok)throw Error('读取失败');
          const data=new Uint8Array(await response.arrayBuffer());
          if(el.isConnected)renderModel(inspectModel(data,path,files));
        }catch(error){
          if(el.isConnected && !controller.signal.aborted)output.innerHTML=ui.state('模型读取失败，请确认文件内容为有效的 glTF 或 GLB。','error','retry-inspect');
        }
      }
      el.addEventListener('click',e=>{
        const button=e.target.closest('button[data-ed]');
        if(button?.dataset.ed==='open-dependency')close(button.dataset.path);
        else if(button?.dataset.ed==='retry-inspect')load();
      });
      load();
      return ()=>controller.abort();
    }
  });
}
