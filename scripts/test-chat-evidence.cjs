'use strict';
// Build compact, shareable proof from locally captured browser tests. Nothing is
// sent to the original service. Capture only the known public interface regions.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {openBrowser}=require('./browser.cjs');
const root=path.resolve(__dirname,'..');
const tests=path.join(root,'.local','chat');
const reference=path.join(root,'.local','reference');
const evidence=path.join(root,'docs','evidence','chat');
const read=(dir,name)=>fs.readFileSync(path.join(dir,name));
const ui=JSON.parse(read(tests,'ui-report.json'));
const service=JSON.parse(read(tests,'service-report.json'));
const plan={U:60,S:25};
const results=[];
for(const [key,data] of [['U',ui],['S',service]]) {
  assert.equal(data.results.length,plan[key],'测试未全部执行');
  assert.deepEqual(data.errors,[],'请先检查测试错误');
  for(const [n,{name,pass}] of data.results.entries()) {
    const id=key+String(n+1).padStart(2,'0');
    assert.ok(pass && name.startsWith(key==='U'?id.slice(1):id),id+' 未通过');
    results.push({id,test:name.slice(name.indexOf(' ')+1),pass});
  }
}
const digest={
  scope:'U 为独立聊天组件和受控事件。S 为完整网页、本地 HTTP/SSE、工程和 Git。模型使用受控测试传输，S18 走 CLI 不可用路径。此处没有真实模型或构建调用。',
  checked:{U:ui.when,S:service.when},
  plan,passed:results.length,partial:0,failed:0,blocked:0,untested:0,
  testTransportRuns:service.modelCalls,
  viewport:{desktop:[2552,1274],settings:[2552,1267],narrow:[390,768],unit:'CSS px'},
  geometry:service.geometry,results,
};
const imageURI=(dir,name)=>'data:image/'+(name.endsWith('.png')?'png':'jpeg')+';base64,'+read(dir,name).toString('base64');
const style=`<meta charset="utf-8"><style>
  *{box-sizing:border-box}
  body{margin:0;background:#0e1522;color:#e2ecfd;font:16px "Microsoft YaHei",sans-serif}
  main{display:flex;align-items:flex-start;gap:16px;padding:16px;width:max-content}
  article{display:flex;flex-direction:column;gap:8px;align-items:flex-start}
  h1,p{margin:0} h1{font-size:17px;font-weight:600;line-height:28px}
  p{color:#9eb0cc;font-size:14px;line-height:22px} figure{margin:0;position:relative;overflow:hidden;flex:none}
  img{display:block;position:absolute;max-width:none}
</style>`;
function clip(url,x,y,width,height) {
  // Render at native resolution. Original project names, avatars, account names
  // and the project navigation are excluded, even when the output is zoomed in.
  return `<figure style="width:${width}px;height:${height}px"><img style="left:-${x}px;top:-${y}px" src="${url}"></figure>`;
}
function panel(title,note,...regions) {
  return `<article><h1>${title}</h1><p>${note}</p>${regions.join('')}</article>`;
}
async function main(){
  fs.mkdirSync(evidence,{recursive:true});
  const browser=await openBrowser();
  try {
    const page=await browser.newPage({viewport:{width:2272,height:1200},deviceScaleFactor:1});
    await page.route(/^https?:\/\//,r=>r.abort());
    async function capture(name,...items) {
      await page.setContent(style+'<main>'+items.join('')+'</main>');
      assert.ok(await page.evaluate(()=>[...document.querySelectorAll('img')].every(img=>{
        const p=img.parentElement;
        return img.naturalWidth>=p.clientWidth-img.offsetLeft && img.naturalHeight>=p.clientHeight-img.offsetTop;
      })),'请检查截取范围 '+name);
      await page.locator('main').screenshot({path:path.join(evidence,name+'.png')});
    }
    const original=imageURI(reference,'home.jpg');
    const local=imageURI(tests,'service-wide.png');
    const areas=url=>[clip(url,1000,60,1074,185),clip(url,1000,1064,1074,190)];
    await capture('conversation',
      panel('原站 · 已有会话','2552 × 1274，消息区和输入区按相同坐标截取',...areas(original)),
      panel('本地 · S17','隔离模型测试，耗时、模型和上下文数值随运行变化',...areas(local)));
    await capture('context',
      panel('原站 · 添加上下文','菜单顶部与滚动到底部',
        clip(imageURI(reference,'attach.jpg'),83,278,400,330),
        clip(imageURI(reference,'attach-bottom.jpg'),28,13,400,330)),
      panel('本地 · S17','菜单实测 400 × 330，滚动条随浏览器变化',
        clip(imageURI(tests,'service-menu-top.png'),0,0,400,330),
        clip(imageURI(tests,'service-menu-bottom.png'),0,0,400,330)));
    await capture('settings',
      panel('原站 · 权限、模型、顶部操作','原图裁剪，模型和权限说明来自原站',
        clip(imageURI(reference,'permission-panel.jpg'),3,3,288,247),
        clip(imageURI(reference,'model-popup.jpg'),5,5,278,85),
        clip(imageURI(reference,'home-hq.jpg'),2365,12,187,90)),
      panel('本地 · S22','本机权限说明和受控测试模型',
        clip(imageURI(tests,'service-permission.png'),0,0,288,247),
        clip(imageURI(tests,'service-model.png'),0,0,278,85),
        clip(imageURI(tests,'service-header.png'),2365,12,187,90)));
    await capture('assistance',
      panel('S23 · 搜索聊天','实际会话与键盘快捷操作',
        clip(imageURI(tests,'service-search.png'),0,0,640,Math.floor(service.geometry['#search'].height))),
      panel('S24 · 按 Tab 接受本机建议','仅将建议写入草稿，未发起新的模型请求和构建。下方为 U52 错误原因和 U54 受控听写。',
        clip(imageURI(tests,'service-prediction.png'),0,0,1024,152),
        clip(imageURI(tests,'cause.png'),0,0,972,94),
        clip(imageURI(tests,'speech.png'),0,0,964,32)));
    const screen=(name)=>clip(imageURI(tests,'service-'+name+'.png'),533,12,476,876);
    await capture('recovery',
      panel('S05 · 执行期间断开事件流','本机 HTTP 服务运行中，双标签页断线重连',screen('disconnect')),
      panel('S08 · 修改前确认','受控模型提出改动，拒绝后源码哈希不变',screen('approval')),
      panel('S18 · CLI 不可用','本地服务未配置可执行路径，保留草稿',
        clip(imageURI(tests,'service-offline.png'),0,0,390,768)));
    fs.copyFileSync(path.join(tests,'service-narrow.png'),path.join(evidence,'narrow.png'));
    fs.writeFileSync(path.join(evidence,'checks.json'),JSON.stringify(digest,null,2)+'\n');
    console.log('已生成对话证据 · '+results.length+' 项 · docs/evidence/chat');
  } finally {await browser.close();}
}
main().catch(err=>{console.error(err);process.exitCode=1;});
