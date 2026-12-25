import {button,E,folderOptions,formatSize,mediaKind,modes,options,symbols,thumbnail} from './ui.js'

export const titles={image:'AI 生图工作室',audio:'AI 音频工作室',model:'三维模型',sprite:'AI 精灵图分析器',animation:'帧动画',video:'视频工具'}
const descriptions={image:'生成或处理图片素材，保存到本机素材库',audio:'为可玩广告生成 BGM 和音效，保存到本机素材库',model:'用程序化几何体生成原创 GLB 模型',sprite:'图集布局分析、切片与拼接',animation:'生成可播放的帧动画图集和坐标文件',video:'将图片制成 WebM 视频，或从视频抽取画面'}
const shapes={auto:'跟随提示词',gem:'水晶',coin:'金币',star:'星星',heart:'爱心',button:'游戏按钮',landscape:'山林背景',tile:'无缝方砖纹理'}
const background={transparent:'透明',color:'纯色','#00ff00':'绿幕','#0000ff':'蓝幕','#ff00ff':'品红幕'}
const alphaModes={none:'标准（无特殊处理）',split:'RGB+Alpha 分屏',merge:'合并分屏透明图',chroma:'纯色底（Chroma Key）'}
const soundTypes={auto:'跟随提示词',coin:'金币拾取',click:'点击',jump:'跳跃',hit:'碰撞',win:'通关',fail:'失败',swoosh:'滑动',laser:'激光'}
const placeholders={image:'描述你想生成的图片，如“卡通风格的游戏按钮，金色渐变”...',audio:'如“清脆的金币拾取声”或 crisp UI click',sprite:'例如，蓝色宝石或金色星星',model:'例如，红色火箭、蓝色药水瓶、松树',video:'例如，红色爱心跳跃',animation:'例如，一颗旋转的紫色水晶'}
const note=s=>`<p class="pm-note">${E(s)}</p>`
const pair=(...args)=>`<div class="pm-pair">${args.join('')}</div>`
const group=(title,body,open=false)=>`<details class="pm-advanced" ${open?'open':''}><summary>${E(title)}</summary><div class="pm-form">${body}</div></details>`
const ratioMap={'1:1':[512,512],'16:9':[768,432],'9:16':[432,768],'4:3':[640,480],'3:4':[480,640]}
export function ratios(){return ratioMap}
export function header(ctx,kind){
  const action=(...args)=>button(ctx,...args)
  return `<div class="pm-studio-head"><div><h1>${titles[kind]}</h1><p>${descriptions[kind]}</p></div>
    <div class="pm-row">
      ${['image','audio'].includes(kind)?action('design','sparkles','Codex 设计','pm-design-entry','用本机 Codex 设计原创素材，确认后联网') : ''}
      ${kind==='image'||kind==='sprite'?`<div class="pm-segment">${action('mode-image','','AI 生图','pm-quiet '+(kind==='image'?'pm-on':''))}${action('mode-sprite','','AI 精灵图','pm-quiet '+(kind==='sprite'?'pm-on':''))}</div>`:''}
      ${kind==='audio'?action('board','grid-2x2','音效板')+action('spectral','chart-no-axes-column-increasing','频谱编辑器')+action('mixer','sliders-horizontal','在多轨混音器中打开'):''}
      ${action('back','arrow-left','返回素材库')}</div></div>`
}
export function controls(ctx,{kind,db,sources,state:v,prompt,bgm,processing}){
  const btn=(...a)=>button(ctx,...a)
  const select=(key,title,choices,value)=>`<label>${E(title)}<select name="${key}">${options(choices,v[key]??value)}</select></label>`
  const input=(key,title,value='',attrs='')=>`<label>${E(title)}<input name="${key}" value="${E(v[key]??value)}" ${attrs}></label>`
  const num=(key,title,value,min,max,step=1,placeholder='')=>input(key,title,value,`type="number" min="${min}" max="${max}" step="${step}" placeholder="${E(placeholder)}" ${value!==''?'required':''}`)
  const check=(key,title,value=false)=>`<label class="pm-inline"><input type="checkbox" name="${key}" ${(v[key]??value)?'checked':''}>${E(title)}</label>`
  const color=(key,title,value)=>input(key,title,value,'type="color"')
  const field=(key,label,text,hint,max=4000)=>`<label><span>${E(label)}${max<=800?`<small data-counter="${key}">${text.length}/${max}</small>`:''}</span><textarea name="${key}" maxlength="${max}" placeholder="${E(hint)}">${E(text)}</textarea></label>`
  const sourceKind=kind==='audio'?'audio':kind==='video'&&v.videoAction==='extract'?'video':'image'
  const target=select('provider',kind==='image'?'生图模型':'生成方式',{local:kind==='audio'?'本机音频合成（离线）':kind==='model'?'程序化建模（本机）':'本机绘制 / 处理（离线）',...(db.origin?{endpoint:'已配置接口 · '+db.origin}:{})},'local')+
    note(db.origin?'使用生成接口前需单独确认。':db.invalid?'生成接口配置无效，当前仅使用本机工具。':['image','audio'].includes(kind)?'默认使用本机工具。可在顶部选择 Codex 设计。':'未配置远程模型，当前使用本机工具。')
  const sourceTitle=sourceKind==='video'?'视频文件':sourceKind==='audio'?'音频文件':kind==='sprite'?'精灵图 / 图集':kind==='image'&&!processing?'参考图（可选）':'图片素材'
  const source=`<div class="pm-source-box"><strong>${sourceTitle}</strong>
    <input type="file" hidden data-input-files multiple accept="${sourceKind}/*">
    <button type="button" class="pm-drop" data-act="source">${ctx.icon('upload',22)}点击或拖拽上传${sourceTitle.replace('（可选）','')}<small>${kind==='image'&&!processing?'本机生图从参考图提取配色':'选择或拖放本机文件'}</small></button>
    ${sources.length?`<div class="pm-source-rows">${sources.map((x,i)=>`<div><button type="button" class="pm-thumb" data-act="peek" data-index="${i}">${thumbnail(ctx,x)}</button>
      <span title="${E(x.name)}">${E(x.name)}<small>${formatSize(x.size)}</small></span>${btn('remove-source','x','','pm-quiet','移除 '+x.name,'data-index="'+i+'"')}</div>`).join('')}</div>`:''}
    <div class="pm-row">${btn('library','package','素材库')+((kind==='image'||kind==='sprite')?btn('sketch','pen-tool','手绘草图'):'')}
      ${sources.length&&kind==='image'?btn('toggle-input','sliders-horizontal',processing?'改作参考':'处理原图'):''}</div></div>`
  const shape=select('shape','图案',kind==='sprite'?{varied:'多种图标',...shapes}:shapes,kind==='sprite'?'varied':'auto')
  const paint=pair(check('customColor','自定颜色'),color('color','主色','#37b4f5'))+num('seed','随机种子',1,0,999999)
  const bg=pair(select('background','背景',background,'transparent'),color('bgColor','底色','#212443'))
  const dimensions=pair(num('width','宽度',processing?'':512,1,4096,1,'原宽'),num('height','高度',processing?'':512,1,4096,1,'原高'))
  const format=pair(select('format','输出格式',{png:'PNG',webp:'WebP',jpg:'JPEG'},'png'),num('quality','有损质量（%）',92,1,100))
  const timeRange=pair(num('from','开始（秒）',0,0,3600,.01),num('to','结束（秒）','',0,3600,.01,'至结尾'))
  const variants=num('variants','候选数量',1,1,4)
  const loop=select('loop','播放模式',{loop:'循环',once:'单次',pingpong:'往返'},'loop')
  const gen=(action,label,icon='sparkles')=>btn(action,icon,label,'pm-primary pm-generate')
  const promptBox=field('prompt','提示词',prompt,placeholders[kind])
  const advanced=`<div class="pm-row pm-other-tools">${Object.entries(modes).filter(([k])=>k!==kind).map(([k,v])=>btn('mode-'+k,symbols[k],v,'pm-quiet')).join('')}</div>`
  const soundOptions=group('合成与导出设置',
    select('preset','音效类型',soundTypes,'auto')+pair(select('wave','波形',{sine:'正弦波',triangle:'三角波',square:'方波',saw:'锯齿波'},'sine'),num('pitch','移调（半音）',0,-24,24))+
    pair(num('bars','音乐小节',4,1,16),variants)+num('seed','随机种子',1,0,999999)+check('recipe','另存生成参数 JSON'))
  const mix=pair(num('gain','音量（%）',85,0,200),num('echo','回声（%）',0,0,80))+
    pair(num('fadeIn','淡入（秒）',0,0,60,.01),num('fadeOut','淡出（秒）',0,0,60,.01))+
    pair(select('rate','采样率',{8000:'8 kHz',16000:'16 kHz',22050:'22.05 kHz',44100:'44.1 kHz',48000:'48 kHz'},44100),select('bits','量化精度',{8:'8 位',16:'16 位'},16))+check('normalize','峰值归一化',true)
  const equalizer=group('频谱与均衡器',num('low','低频 210 Hz（dB）',0,-18,18,.5)+num('mid','中频 1.2 kHz（dB）',0,-18,18,.5)+num('high','高频 5.4 kHz（dB）',0,-18,18,.5)+check('spectrum','显示最响片段的频谱'),!!v.spectrum)
  let html=''
  if(kind==='image'&&!processing){
    const ratios=`<div class="pm-ratio-group"><strong>宽高比</strong><div>${Object.entries(ratioMap).map(([label,[w,h]])=>`<button type="button" data-act="ratio" data-ratio="${label}" class="${(v.ratio||'1:1')===label?'pm-chosen':''}"><i style="width:${Math.min(28,24*w/h)}px;height:${Math.min(28,24*h/w)}px"></i>${label}</button>`).join('')}</div></div>`
    html=promptBox+select('alpha','特殊图片生成',{none:alphaModes.none,split:alphaModes.split,chroma:alphaModes.chroma},'none')+
      note('普通生图，可在结果卡片中手动选择抠图方式')+ratios+target+source+gen('generate','生成图片')+
      group('本机绘制参数',shape+input('label','按钮文字','','maxlength="18" placeholder="开始游戏"')+paint+bg+dimensions+format+variants+check('sparkles','高光粒子',true))
  }else if(kind==='image'){
    html=source+select('operation','处理方式',{transform:'裁剪、缩放与调色',layers:'按亮度分层',diff:'双图差异对比'},'transform')+
      pair(num('left','左侧起点',0,0,8191),num('top','顶部起点',0,0,8191))+
      pair(num('cropWidth','裁剪宽度','',1,8192,1,'至右边缘'),num('cropHeight','裁剪高度','',1,8192,1,'至下边缘'))+dimensions+
      pair(select('fit','缩放',{contain:'完整显示',cover:'填满裁剪',stretch:'拉伸'},'contain'),select('rotate','旋转',{0:'0°',90:'90°',180:'180°',270:'270°'},0))+
      pair(check('flipX','水平翻转'),check('flipY','垂直翻转'))+
      select('remove','背景移除',{none:'无（原图）',edge:'边缘 Floodfill',green:'绿幕 Chroma Key',blue:'蓝幕 Chroma Key',magenta:'品红幕 Chroma Key',custom:'自定颜色'},'none')+
      pair(num('tolerance','容差',35,0,255),color('keyColor','移除颜色','#ffffff'))+
      pair(check('trim','裁去透明边'),check('pixel','像素风缩放'))+format+gen('generate',sources.length>1?'批量处理':'应用处理','sliders-horizontal')+
      group('颜色与透明通道',pair(num('brightness','亮度（%）',100,0,300),num('contrast','对比度（%）',100,0,300))+
        pair(num('saturation','饱和度（%）',100,0,300),num('hue','色相（°）',0,-180,180))+
        pair(check('opaque','填充底色'),color('bgColor','背景色','#ffffff'))+
        select('alpha','透明通道',{none:'保留',split:alphaModes.split,merge:alphaModes.merge},'none')+num('layers','亮度分层数量',3,2,6))
  }else if(kind==='audio'&&!processing){
    html=`<section class="pm-sound-card"><h3>${ctx.icon('volume-2',18)}生成音效（SFX）</h3>
        ${field('prompt','描述',prompt,placeholders.audio,200)}
        <p class="pm-caution">本机工具支持中英文关键词，使用波形生成音效，不合成人声。</p>
        ${num('duration','时长（秒）','',.08,10,.01,'自动')}${check('repeat','启用循环')}${gen('generate','生成音效','volume-2')}</section>
      <section class="pm-sound-card"><h3>${ctx.icon('music-2',18)}生成背景音乐（BGM）</h3>
        ${field('bgm','描述',bgm,'描述背景音乐风格，如“轻快休闲的游戏配乐”...',800)}${note('本机程序音乐支持中英文描述')}
        ${pair(select('style','风格',{auto:'自动',soft:'柔和',arcade:'街机',minor:'小调'},'auto'),num('bpm','BPM','',40,240,1,'自动'))}
        ${gen('bgm','生成 BGM','music-2')}</section>
      <div class="pm-extra-controls">${target}${soundOptions}${group('混音与压缩',mix)}${equalizer}${btn('mixer','audio-lines','导入并处理音频')}</div>`
  }else if(kind==='audio'){
    html=source+select('combine','多文件处理',{mix:'多轨混音',concat:'顺序拼接',batch:'逐个处理'},'mix')+
      (sources.length?group('音轨音量与起点',sources.map((file,i)=>`<span>${E(file.name)}</span>${pair(num('volume'+i,'音量（%）',100,0,200),num('offset'+i,'延迟（秒）',0,0,90,.01))}`).join(''),sources.length>1):'')+
      timeRange+pair(num('speed','速度',1,.25,3,.05),num('repeats','循环次数',1,1,8))+check('reverse','反向播放')+mix+equalizer+
      gen('generate','处理音频','audio-lines')+btn('toggle-input','music-2','返回音频生成')
  }else if(kind==='sprite'){
    html=source+select('method','分析方式',{grid:'固定网格',auto:'CV 快速 · 连通域',nine:'九宫格',pack:'合成图集'},'grid')+
      pair(num('cols','列数',3,1,120),num('rows','行数',3,1,120))+
      pair(num('cell','单格尺寸',128,8,1024),num('padding','内边距',0,0,512))+
      pair(num('minArea','最小面积',16,1,999999),num('tolerance','背景容差',32,0,255))+
      pair(num('borderX','九宫格左右','',1,4096,1,'自动'),num('borderY','九宫格上下','',1,4096,1,'自动'))+
      check('split','保存各个切片',true)+gen('generate',sources.length?'分析布局':'生成精灵图')+
      group('本机生成与参考',promptBox+shape+paint+target,!sources.length)
  }else if(kind==='model'){
    html=promptBox+select('mesh','形状',{auto:'跟随提示词',tree:'松树',gem:'水晶',coin:'金币',potion:'药水瓶',rocket:'火箭'},'auto')+
      pair(num('detail','环面细分',12,5,48),num('scale','模型缩放',1,.1,10,.1))+paint+target+gen('generate','生成模型','box')
  }else if(kind==='animation'||kind==='video'){
    const video=kind==='video',extract=video&&v.videoAction==='extract'
    html=(video?select('videoAction','工作模式',{encode:'图片转视频',extract:'视频抽帧'},'encode'):'')+source+
      (extract?timeRange+num('frames','抽帧数量',8,1,48)+num('width','最大宽度',1280,32,3840):promptBox+
        select('motion','动作',{auto:'跟随提示词',bounce:'抛物线弹跳',spin:'匀速旋转',burst:'粒子爆发',sequence:'顺序播放'},'auto')+
        pair(num('fps','帧率',12,1,30),video?num('seconds','时长（秒）',2,.5,20,.1):num('frames','帧数',12,2,48))+
        (video?pair(num('width','宽度',720,64,1920,2),num('height','高度',720,64,1920,2)):
          num('cell','单帧尺寸',256,16,1024)+note('推荐 6、8、12 或 16 帧，单帧尺寸 128、256 或 512。其他尺寸按本机扩展格式保存。'))+
        loop+(video?color('bgColor','视频背景','#151935'):bg+check('split','另存单帧 PNG')))+
      gen('generate',extract?'提取画面':video?'生成视频':'生成帧动画',symbols[kind])+
      (!extract?group('本机绘制与生成方式',shape+paint+target):'')
  }
  return html+group('保存选项',input('name','素材名称',v.name||modes[kind],'maxlength="120" required')+
    `<label>目录<select name="path">${folderOptions(db,v.path||'')}</select></label>`+
    input('tags','标签','','placeholder="多个标签用逗号分隔"')+check('autoSave','自动保存到本机素材库',true))+
    group('更多工具',advanced)+btn('agent','messages-square','交给 Agent 继续设计','pm-quiet')
}
