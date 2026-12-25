import { currentLink, copyText, searchMatch, setHash } from './ui.js'

// Local guides describe only the workflows shipped with this installation.
const guides = [
  { title:'快速开始', icon:'rocket', sections:[
    ['start','创建第一个可玩广告',[
      '从左侧进入 Remix 画廊，在系统推荐中选择果冻消除、月港点灯或 Cocos 空白模板。填入工程名并选择是否立即编译预览。',
      '创建后进入 Agent。在输入框中说明玩法、目标、失败条件和结束引导。先让 Agent 读取工程，可以确认当前版本是否符合预期。',
      '查看新构建编号和执行日志。确认目标与步数生效，再测试重试、胜利、失败与下载按钮。',
    ],'gallery','打开 Remix 画廊'],
    ['chat','第一轮对话',[
      '请先选择果冻示例，再把下面的需求填入对话。填入对话框后仍需你手动发送。',
    ],'prompt','填入对话','读取当前工程，告诉我通关目标和步数上限，并指出定义它们的文件，先不要修改。'],
    ['change','让 Agent 修改游戏',[
      '切换到允许修改工程的权限，再发送需求。构建成功后核对实际试玩结果。若最新编译失败，应先检查错误日志，之前可玩的版本仍可能显示在预览中。',
    ],'prompt','填入对话','把目标改为 35 颗，步数改为 15，保留现有玩法和埋点，编译并试玩。'],
  ]},
  { title:'Agent 与技能', icon:'bot', sections:[
    ['context','会话和上下文',[
      '先在左侧确认当前项目，再新建或切换会话。追问同一需求时保留当前会话。进入其他项目后，请再次确认工作目录与会话名称。',
      '可以引用工程文件、选定技能或附加本机图片和源码。引用其他 Remix 时请核对勾选的文件。名称和描述无法替代源文件。',
    ],'agent','打开 Agent'],
    ['skills','使用技能',[
      '选择与任务相关的技能，明确输入、目标和可接受的修改范围。技能可以帮助组织工作步骤，所需的引擎、媒体生成服务和账号权限仍需实际可用。',
    ],'skills','查看技能'],
    ['mcp','配置项目 MCP 工具',[
      '在项目设置的“工具配置”中找到“MCP 配置”，点“配置”。选择“添加本地服务”，可添加 Memory 本地或 PlayCraft 文档。先用“检查服务”核对可用工具，然后启用并保存。下轮对话开始使用修改后的配置。',
      'Memory 笔记只为当前工程保存，上限 6000 个字符。启用后，联网模型可能读取工具结果。不要写入凭据或隐私信息。可视化与 JSON 编辑同一份项目配置。',
      '远程服务只接受机主预设的本机回环只读接口。未预设时可保留停用项。确认配置后，在问题中明确提及 MCP 或远程文档，再核对实际调用结果。',
    ],'mcp','打开 MCP 配置'],
    ['permissions','权限与账号',[
      '本机服务通过已登录的 Codex CLI 调用模型。模型请求可能联网并消耗当前账号额度，发送前请移除凭据和不应外传的内容。',
      '只讨论时请选只读权限。允许修改时请核对审批提示，必要时停止当前任务。外部发布、广告平台入库和远程仓库推送均需要单独核实。',
    ]],
  ]},
  { title:'模板与 Remix', icon:'git-fork', sections:[
    ['gallery','选择基础版本',[
      '画廊中的系统推荐来自本机安装的模板。团队区显示当前工作区里设为团队可见的工程。将作品设为私密可从画廊隐藏，仍可在我的 Remixes 中管理。',
      '选中作品后可以查看详情、试玩、复制版本或将参考资料带入对话。试玩内容来自最近成功的构建。',
    ],'gallery','查看画廊'],
    ['moon','月港点灯与灯塔交互',[
      '在“系统推荐”按“点灯引航”筛选，点击月港点灯。给新工程命名，勾选“创建后编译预览”，再点“创建工程”。新项目使用独立目录，之前的项目继续保留。',
      '试玩时点“开始航行”，从左塔开始，按发光提示交替点击左右塔，连续点对六次到港。点错会失败，可以点“再试一次”。在结算页核对下载按钮和事件。',
      '入口在 assets/scripts/game/GameRoot.ts，主要玩法和画面在同目录的 MoonHarbor.ts。修改过程需要重新编译，先核对当前项目名称和构建编号。',
    ],'moon','从月港点灯创建'],
    ['remix','创建与批量创建',[
      '在我的 Remixes 选择创建 Remix，检查基础版本，输入展示名字和分支名字。分支名字仅支持字母、数字、连字符和下划线。',
      '批量创建时可填 easy, normal, hard 或用编号列出多个版本。先检查解析结果，再点击创建。每个副本保存在独立的本机工程目录，不会更新模板或远程 Git。',
      '归档只影响作品列表。打开已归档可以恢复作品。删除目录后工程保留在未分类中。',
    ],'remixes','管理 Remixes'],
    ['inspiration','从灵感到创作',[
      '灵感收录本机可玩构建、素材库视频和试玩录屏。筛选后打开创意详情，选择来源并将创作需求带入 Agent。请使用有权使用的素材，描述希望保留的玩法与需要重新设计的部分。',
    ],'inspiration','查看灵感'],
  ]},
  { title:'工程与素材', icon:'files', sections:[
    ['source','源码与配置',[
      '在工程文件中打开 assets/scripts/game/GameRoot.ts 检查默认游戏入口。果冻模板的棋盘逻辑位于 assets/scripts/game/JellyBoard.ts。新工程可能由 Agent 创建其他脚本。',
      '修改前先确认当前工程及目标文件。保存后查看差异并重新编译，以验证改动确实生效。',
    ],'files','打开文件'],
    ['versions','版本与恢复',[
      '在版本面板核对变更、提交或检查点。恢复会改变工作区内容，操作前请先保存仍要保留的修改，或创建独立 Remix。恢复后需要再次编译。',
    ],'git','打开版本管理'],
    ['bundle','导出和恢复 Git .bundle 备份',[
      '打开“版本”，在分支菜单或“同步与备份”中选“导出 .bundle”。导出包含已提交的本机分支历史，可能包含曾删除的文件。未提交的修改、聊天和检查点不会导出。',
      '选择“导入 .bundle”，拖入可信的工作台备份。未初始化 Git 也能导入。上限为 128 MiB、64 个分支和 1024 次提交。检查文件摘要、分支和提交，填写新项目名。检查结果 10 分钟内有效。',
      '点“查看并确认”，再点“恢复并打开”。工作台另建工程，原工程与未提交的修改继续保留。恢复不会自动编译。先核对文件与渠道设置，再启动预览。',
    ],'git','打开版本与备份'],
    ['assets','管理本机素材',[
      '把授权图片、音频和视频导入素材库后，再选择要写入当前工程的文件。素材库和游戏源码分别保存。替换文件后请检查引用路径、加载结果和导出体积。',
    ],'assets','打开素材库'],
    ['designimage','用 Codex 设计图片',[
      '在 Agent 右侧添加 AIGC 面板，点“新建”，选择图片，再点“Codex 设计”。描述需要的轮廓、配色和透明背景，设置 16 至 1024 像素的宽高。',
      '描述和规格会交给联网的 Codex，使用已登录的账号额度。需要勾选本次同意后再提交。Codex 编排矢量图层，本机绘制 PNG。先检查预览，可以导出图层 JSON。',
      '点击“采用到工程和素材库”后，系统先建检查点，再保存到 assets/resources/aigc/images/ 和本机素材库。关闭预览不会自动采用。',
    ],'design-image','打开图片设计'],
    ['designaudio','用 Codex 设计音频',[
      '在 AIGC 面板“新建”中选择音频，点“Codex 设计”。说明节奏、音色和用途，设置 0.08 至 16 秒的时长。勾选同意本次联网后才可提交。模型调用可能消耗账号额度。',
      'Codex 编排音符，本机合成双声道 WAV。试听后可以导出音符 JSON。确认“采用到工程和素材库”时先建检查点，再写入 assets/resources/aigc/audio/ 和本机素材库。',
    ],'design-audio','打开音频设计'],
  ]},
  { title:'试玩与交付', icon:'package', sections:[
    ['preview','试玩检查',[
      '编译后核对预览对应的构建编号。分别检查竖屏、横屏和触摸交互。至少通过一次胜利和失败路径，并确认重试可以恢复初始状态。',
      '预览容器可以模拟广告宿主。点击下载按钮不会在本机测试中真实购买或安装应用。',
    ],'preview','打开试玩'],
    ['tracking','事件检测',[
      '在游戏内完成点击、过关和下载等操作，核对事件名称、时间与顺序。源码埋点、打包注入、本地收到事件和广告平台真实入库需要分别检查。',
      '本机能收到事件仅能证明本地链路。真实渠道入库需要在相应平台使用已授权的测试或投放环境验证。',
    ],'tracking','打开事件检测'],
    ['export','构建与下载',[
      '进入交付页面选择渠道、包格式和商店链接，检查对应体积限制及压缩选项。构建结束后，在我的 Playables 筛选状态或渠道，打开详情、试玩并下载单个包或多个包。',
      '重跑使用保留的历史源码和渠道设置。复制配置后重新导出会读取当前工程。需要修改旧版本时，先从成功构建记录创建独立 Remix。',
    ],'playables','我的 Playables'],
  ]},
  { title:'故障与反馈', icon:'life-buoy', sections:[
    ['failure','排查失败',[
      '会话无法启动时先检查本机 Codex CLI 登录状态与服务提示。构建失败时打开日志，定位最早的错误信息，并确认当前工程依赖和 Cocos 引擎可用。',
      '遇到预览与源码不一致，检查成功构建时间和摘要。需要时切换到新构建，再刷新试玩区域。',
    ],'history','查看任务记录'],
    ['feedback','提交反馈',[
      '在我的反馈里记录复现步骤、预期结果、实际现象和关联项目，可添加截图或日志。补充说明与状态由你在本机维护。',
      '可导出包含反馈内容和附件的 ZIP。交给其他人之前请检查是否含有隐私内容、用户信息或访问凭据。',
    ],'feedback','我的反馈'],
  ]},
]

export function docs(ui) {
  const {el,ctx,h,icon,q,tool,button,search,heading,empty,on,register,signal}=ui
  const sections = guides.flatMap(g=>g.sections)
  const find = key => guides.find(g=>g.sections.some(([id])=>id===key))
  const fromHash = () => location.hash.match(/^#doc\/([a-z]+)$/)?.[1]
  let term='', current=fromHash() || 'start'
  if (!find(current)) current='start'
  const nav = ()=>{
    const matches=guides.map(g=>({...g,sections:g.sections.filter(s=>searchMatch([g.title,s[1],...s[2],s[5]].join(' '),term))})).filter(g=>g.sections.length)
    q('.pg-doc-nav').innerHTML=matches.map(g=>`<div><b>${icon(g.icon)}${h(g.title)}</b>
      ${g.sections.map(([key,title])=>button('section',title,null,key,key===current?'is-active':'')).join('')}</div>`).join('')
      || empty('search','没有匹配的文档')
  }
  const draw=(scroll=false)=>{
    const guide=find(current)
    const index=guides.indexOf(guide)
    nav()
    const area=q('.pg-doc-article')
    area.innerHTML=`<h2>${h(guide.title)}</h2>${guide.sections.map(([id,title,paragraphs,action,label,sample])=>
      `<section id="pg-doc-${id}"><div class="pg-row"><h3>${h(title)}</h3>${tool('copy-anchor','复制此小节链接','link',id)}</div>
      ${paragraphs.map(text=>`<p>${h(text)}</p>`).join('')}
      ${sample?`<pre>${h(sample)}</pre>`:''}
      ${action?button('doc-action',label,'arrow-up-right',id,'pg-outlined'):''}</section>`).join('')}
      <div class="pg-line">${index>0?button('section',guides[index-1].title,'arrow-left',guides[index-1].sections[0][0]):''}
      <span class="pg-spacer"></span>${index<guides.length-1?button('section',guides[index+1].title,'arrow-right',guides[index+1].sections[0][0]):''}</div>`
    if(scroll) q('#pg-doc-'+current)?.scrollIntoView({block:'start'})
  }
  const hub=()=>{
    el.innerHTML=`<div class="pg-screen pg-docs">${heading('文档','浏览可玩广告开发相关的文档和指南')}
      <div class="pg-guides">${[
        ['start','PlayCraft 使用指南','PlayCraft 是一个 AI 驱动的可玩广告生产平台，旨在帮助工作室高效、规模化生产高质量可玩广告。'],
        ['context','PlayCraft Agent 使用指南','PlayCraft Agent 提供一个高自由度的可玩创意制作环境。你可以通过输入创意想法、引用本机的模板与素材，让 Agent 帮助制作可玩创意（Playable），并支持一键导出交付。'],
      ].map(([id,title,intro])=>`<button type="button" data-pg="guide" data-key="${id}"><span class="pg-row">
        <span>${icon('file-text',18)}</span><strong>${title}</strong>${icon('external-link',14)}</span><p>${intro}</p></button>`).join('')}</div>${ui.footer()}</div>`
  }
  const article=id=>{
    current=id
    el.innerHTML=`<div class="pg-screen pg-docs">${heading('文档','浏览可玩广告开发相关的文档和指南',button('hub','返回文档','arrow-left','','pg-outlined'))}
      <div class="pg-doc-shell"><aside>${search('搜索文档…',term)}<nav class="pg-doc-nav"></nav></aside>
      <article class="pg-doc-article"></article></div></div>`
    draw()
    el.scrollTop=0
  }
  register({
    guide:id=>{setHash('doc/'+id);article(id)},
    hub:()=>{setHash('');hub()},
    section:id=>{current=id;setHash('doc/'+id);draw(true)},
    'copy-anchor':id=>copyText(currentLink('doc/'+id),ctx,'小节链接已复制'),
    'doc-action':async id=>{
      const s=sections.find(s=>s[0]===id)
      if(s[3]==='moon')return ctx.open('gallery',{template:'moon'})
      if(s[3]==='mcp'){
        const {showMcp}=await import('../mcp.js')
        if(signal.aborted)return
        const close=showMcp(ctx)
        signal.addEventListener('abort',()=>close?.(true),{once:true})
        return
      }
      if(s[3]==='design-image'||s[3]==='design-audio'){
        const {designStudio}=await import('../media/design.js')
        if(!signal.aborted)return designStudio(ctx,{kind:s[3].slice(7),signal})
        return
      }
      return s[3]==='prompt'?ctx.open('agent',{compose:{text:s[5]}}):ctx.open(s[3])
    },
  })
  on('input','[data-filter=search]',n=>{term=n.value;nav()})
  on('keydown','[data-filter=search]',(n,e)=>{
    if(e.key==='Enter'&&!e.isComposing) q('.pg-doc-nav button')?.click()
  })
  window.addEventListener('hashchange',()=>{
    if(find(fromHash())) {article(fromHash());draw(true)}
    else hub()
  },{signal})
  return {load(){
    if(find(fromHash())) {article(current);draw(true)}
    else hub()
  }}
}
