import {kind,prettyTime,size} from './rules.js';

const tools={
  imageCompress:'图片压缩',imageCrop:'图片裁剪',imageLayers:'图层分离',audioEdit:'音频编辑',
  modelPack:'模型打包',modelScreenshot:'模型截图',textureExport:'纹理导出',
  batchImage:'批量图片处理',batchAudio:'批量音频处理',upload:'本地上传',
  '素材库导入':'素材库导入','素材库替换':'素材库替换','Agent 本机生成':'Agent 本机生成','文件上传':'文件上传',
  project:'工程文件',agent:'Agent',image:'图片',audio:'音频',model:'三维模型',
  animation:'帧动画',sprite:'精灵图',video:'视频',clipboard:'剪贴板粘贴',archive:'压缩包导入'
};
const label=key=>Object.hasOwn(tools,key)?tools[key]:'文件写入';

export function savedItems(items,files,filter=''){
  const index=new Map(files.filter(f=>f.type==='file').map(f=>[f.path,f]));
  const groups=new Map();
  for(const item of items){
    if(filter && item.path!==filter && item.source!==filter)continue;
    const output=index.get(item.path);
    const state=!output?'missing':output.etag!==item.etag?'changed':'current';
    const key=item.batchId||item.id;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push({...item,state});
  }
  return Array.from(groups.values());
}

// Only persisted server receipts belong here. Unsaved generations remain under AIGC tasks.
export async function assetHistory(ui,path) {
  const {button:b,icon,esc}=ui;
  return ui.dialog({
    title:'素材处理历史',className:'ed-assets-history',width:840,
    html:`<p>查看项目保存的处理记录。生成完成但尚未保存的结果不属于持久历史。</p>
      <div class="ed-actions">
      ${b('all-files','全部文件','',{text:true,pressed:true})}
      ${b('current-file','当前文件','',{text:true,disabled:!path,pressed:false,title:path||'请先选择一个文件'})}
      ${b('refresh','刷新','refresh-cw',{style:'ed-end'})}</div><div class="ed-receipts"></div>`,
    footer:b('close','关闭','',{text:true,style:'ed-outline'}),
    mount(el,{close,problem}){
      const q=s=>el.querySelector(s),list=q('.ed-receipts');
      const all=q('[data-ed=all-files]'),current=q('[data-ed=current-file]'),refresh=q('[data-ed=refresh]');
      let mode='',items=[],files=[],max=24,ticket=0,loaded=false;
      const row=item=>{
        const missing=item.state==='missing',changed=item.state==='changed';
        return `<div class="ed-receipt" data-output="${esc(item.path)}" data-state="${item.state}">
          ${icon(({image:'image',audio:'music-2',video:'film',model:'box'})[kind(item.path)]||'file',17)}
          <div><strong>${label(item.tool)}</strong> · 已保存 · ${size(item.size)}
          <span>来源文件　${esc(item.source||'未记录来源')}</span>
          <span>输出文件　${esc(item.path)}</span>
          <small>保存时间　${prettyTime(item.created)}　原始操作标识　${esc(item.id)}</small>
          ${missing?'<p>输出文件已不存在，无法打开。</p>':changed?'<p>输出已被修改，打开时展示项目中的当前版本。</p>':''}
          ${!item.tool?'<small>该写入记录没有工具元数据，无法确认使用了哪项处理工具。</small>':''}
          </div>${b('output','打开结果','arrow-up-right',{text:true,style:'ed-outline',disabled:missing,path:item.path})}</div>`;
      };
      function render(){
        all.setAttribute('aria-pressed',String(!mode));
        current.setAttribute('aria-pressed',String(!!mode));
        if(!loaded)return;
        const groups=savedItems(items,files,mode);
        list.innerHTML=groups.length?groups.slice(0,max).map(rows=>
          `<article><h4>${rows.length>1?'批次 · '+rows.length+' 个文件':'单文件记录'}${rows[0].batchId?'　批次标识　'+esc(rows[0].batchId):''}</h4>${rows.map(row).join('')}</article>`
        ).join('')+(max<groups.length?b('more-history','显示更多记录','chevron-down',{text:true}):''):ui.state('暂无相关保存记录。');
      }
      async function load(){
        const request=++ticket;
        loaded=false;refresh.disabled=true;problem();
        list.innerHTML=ui.state('正在加载处理记录…','loading');
        try{
          const [history,tree]=await Promise.all([ui.get('asset-history'),ui.get('tree')]);
          if(!el.isConnected||ticket!==request)return;
          items=history.items;files=tree.files;loaded=true;
          render();
        }catch(e){
          if(el.isConnected&&ticket===request){
            list.innerHTML=ui.state('处理记录加载失败，请刷新重试。','error','refresh');
            problem(e.message);
          }
        }finally{refresh.disabled=false;}
      }
      el.addEventListener('click',e=>{
        const button=e.target.closest('[data-ed]');
        if(!button||button.disabled)return;
        switch(button.dataset.ed){
          case 'output':return close(button.dataset.path);
          case 'refresh':return load();
          case 'current-file':mode=path;max=24;break;
          case 'all-files':mode='';max=24;break;
          case 'more-history':max+=24;break;
          default:return;
        }
        render();
      });
      load();
    }
  });
}
