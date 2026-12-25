'use strict';
// Production portal, local HTTP APIs and a real Cocos export in an isolated workspace.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {unzipSync}=require('fflate');
const {openBrowser}=require('./browser.cjs');
const fixture=require('./test-pages-fixture.cjs');
const flowOnly=process.env.PAGES_FLOW_ONLY==='1';
const mode=flowOnly?'evidence-flow':'evidence';
const output=path.join(fixture.sandbox,mode);
fs.mkdirSync(output,{recursive:true});
let browser,page,blocked=[];
const checks=[],errors=[],geometry={},references=[];
let step='';
const start=name=>{step=name;console.log('验证',name)};
const passed=()=>checks.push(step);
const write=(name,data)=>fs.writeFileSync(path.join(output,name),JSON.stringify(data,null,2)+'\n');
async function main(){
  const {url,seed,job,request}=await fixture.setup();
  const base='/api/projects/'+seed.id;
  const api=(op,data)=>request(base+'/pages/'+op,data);
  const route={inspiration:'inspiration',gallery:'gallery',docs:'docs',remixes:'remix',playables:'builds',feedback:'feedbacks'};
  browser=await openBrowser();
  const context=await browser.newContext({viewport:{width:2552,height:1274},locale:'zh-CN',
    deviceScaleFactor:1,acceptDownloads:true,permissions:['clipboard-read','clipboard-write']});
  page=await context.newPage();
  blocked=await fixture.guardBrowser(page);
  page.setDefaultTimeout(16000);
  page.on('pageerror',err=>errors.push('pageerror: '+err.message));
  page.on('response',res=>{
    if(res.status()>=400&&!res.url().includes('/pages/remix'))errors.push(res.status()+' '+new URL(res.url()).pathname);
  });
  const where=selector=>page.locator(selector);
  const act=key=>where('[data-pg="'+key+'"]');
  const box=()=>where('dialog.pg-dialog[open]').last();
  const inBox=key=>box().locator('[data-pg="'+key+'"]');
  const submit=()=>box().locator('button[type=submit]').click();
  const close=()=>inBox('close').first().click();
  const shot=async name=>{
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:path.join(output,name+'.png'),animations:'disabled'});
  };
  const visit=async (name,id=seed.id)=>{
    await page.goto(url+'/'+route[name]+'?workspace='+id,{waitUntil:'domcontentloaded'});
    await where('.pg-screen').waitFor();
    await page.evaluate(()=>document.fonts.ready);
  };
  const answered=async (part,count=0)=>{
    await fixture.waitForDraft(page,part);
    if(count)await where('.chat-uploads .chat-upload').nth(count-1).waitFor();
  };
  const flash=async()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
  const names=Object.keys(route);
  for(const [width,height] of flowOnly?[]:[[2552,1274],[1440,900],[390,844]]){
    await page.setViewportSize({width,height});
    for(const name of names){
      start(name+' '+width+'×'+height+' 视觉布局');
      await visit(name);
      if(width===2552){
        await page.evaluate(async()=>{await Promise.all([...document.querySelectorAll('.pg-screen img')].map(img=>img.decode().catch(()=>{})))});
      }
      await flash();
      const info=await page.evaluate(()=>{
        const el=document.querySelector('.pc-pages')
        const rect=n=>{if(!n)return null;const b=n.getBoundingClientRect();return [b.x,b.y,b.width,b.height].map(Math.round)}
        return {body:rect(el),width:el.clientWidth,content:el.scrollWidth,heading:rect(el.querySelector('h1')),
          toolbar:rect(el.querySelector('.pg-filters')),first:rect(el.querySelector('.pg-phone-card,.pg-idea,.pg-ticket-list,.pg-guides,.pg-table-wrap')),
          clipped:[...el.querySelectorAll('button,select,input')].filter(n=>{
            if(n.closest('.pg-table-wrap,.pg-drawer,.pg-folder-tree'))return false
            const r=n.getBoundingClientRect()
            return r.width>0 && (r.right>innerWidth+1||r.left<0)
          }).map(n=>n.getAttribute('title')||n.textContent.trim()).slice(0,8)}
      });
      geometry[name+'-'+width]=info;
      if(name==='playables'){
        info.columns=await where('.pg-build-table th').evaluateAll(nodes=>nodes.map(n=>Math.round(n.getBoundingClientRect().width)));
        assert(Math.abs(info.columns[0]-68)<=2,'选择列异常 '+JSON.stringify(info.columns));
        assert(Math.abs(info.columns.at(-1)-80)<=2,'操作列异常 '+JSON.stringify(info.columns));
        assert(info.columns[1]>info.columns[2]&&info.columns[2]>info.columns[3],'项目列比例异常 '+JSON.stringify(info.columns));
      }
      await shot(name+'-'+width);
      assert(info.heading && info.heading[1]<height,'标题被遮挡');
      assert(info.content<=info.width+1,'水平溢出 '+JSON.stringify(info));
      assert.equal(info.clipped.length,0,'控件超出屏幕 '+JSON.stringify(info));
      passed();
    }
  }
  await page.setViewportSize({width:1440,height:900});
  start('画廊推荐筛选和模板弹窗');
  await visit('gallery');
  await where('[data-filter=recommended]').fill('空白');
  assert.equal(await where('.pg-template:visible').count(),1);
  await where('.pg-template:visible .pg-card-face').click();
  await box().getByText('从模板创建',{exact:true}).waitFor();
  await close();
  await where('[data-filter=recommended]').fill('');
  passed();
  start('跨项目引用只附带明确勾选的源码');
  const target=(await request('/api/projects',{name:'独立参考目标',kind:'starter',build:false})).project;
  await visit('gallery',target.id);
  await where('.pg-results .pg-card-face[data-key="'+seed.id+'"]').click();
  await box().locator('iframe').waitFor();
  await inBox('pick').click();
  await box().locator('[name=include]').check();
  const searchFiles=box().locator('[data-search-files]');
  await searchFiles.fill('不存在的文件');
  await box().locator('[data-no-match]').waitFor();
  await searchFiles.fill('GameRoot.ts');
  await box().locator('[name=file][value$="GameRoot.ts"]').check();
  await box().locator('[data-selection]').getByText(/已选 1 个文件/).waitFor();
  await shot('reference');
  await submit();
  await answered('参考文件',1);
  await where('.chat-upload [title="GameRoot.ts"]').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('workspace'),target.id);
  await shot('reference-draft');
  passed();

  start('我的 Remixes 收藏、搜索、视图和显示列');
  await visit('remixes');
  const seedCard=()=>where('.pg-phone-card:has([data-key="'+seed.id+'"])').first();
  await seedCard().hover();
  await seedCard().locator('[data-pg=favorite]').click();
  await seedCard().locator('.is-favorite').waitFor();
  await act('favorites').click();
  await where('[data-filter=search]').fill('不存在的名称');
  await where('.pg-results .pg-empty').waitFor();
  await act('clear').click();
  await where('[data-pg=view][data-key=table]').click();
  await act('columns').click();
  await box().locator('[name=tags]').check();
  await submit();
  await where('th').getByText('标签',{exact:true}).waitFor();
  await where('[data-pg=view][data-key=grid]').click();
  assert.equal((await api('list')).items.find(x=>x.id===seed.id).favorite,true);
  passed();

  start('从快照创建副本并校验实际源码');
  await visit('playables');
  await where('.pg-build-file').first().locator('[data-pg=details][title="详情"]').click();
  await inBox('save').click();
  await box().locator('[name=name]').fill('构建副本');
  await box().locator('[name=openAfter]').uncheck();
  await shot('save-remix');
  await submit();
  await where('dialog.pg-dialog').waitFor({state:'hidden'});
  const copy=(await api('list')).items.find(p=>p.name==='构建副本');
  assert(copy);
  assert.equal(copy.sourceHash,job.sourceHash);
  assert.equal(copy.sourceJobId,job.id);
  const git=await request('/api/projects/'+copy.id+'/workfiles/git/init',{});
  assert.equal(git.branch,copy.branch);
  passed();

  start('批量创建、分支规则、对比、目录及移动');
  await visit('remixes');
  await act('create').first().click();
  await inBox('batch').click();
  await box().locator('textarea').fill('创建两个版本：简单、困难');
  await inBox('parse').click();
  assert.equal(await box().locator('[data-draft]').count(),2);
  assert.match(await box().locator('[data-draft] input').nth(1).inputValue(),/^remix-\d{8}-[a-f0-9]{8}$/);
  await submit();
  await where('dialog.pg-dialog').waitFor({state:'hidden'});
  await where('.pg-results .pg-phone-card').nth(4).waitFor();
  await act('folder-add').click();
  await box().locator('[name=name]').fill('版本目录');
  await submit();
  await where('[title="版本目录"]').waitFor();
  const copyCard=()=>where('.pg-phone-card:has([data-key="'+copy.id+'"])').first();
  const menu=async key=>{await copyCard().hover();await copyCard().locator('[data-pg=more]').click();await inBox(key).click()};
  await menu('move');
  await box().locator('select').selectOption({label:'版本目录'});
  await submit();
  await where('[title="版本目录"]').click();
  assert.equal(await where('.pg-results .pg-phone-card').count(),1);
  await menu('compare');
  await box().getByText('两个版本之间没有差异').waitFor();
  await close();
  await menu('rename');
  await box().locator('[name=name]').fill('已移动的副本');
  await submit();
  await where('.pg-results [title="已移动的副本"]').waitFor();
  await shot('folder');
  passed();

  start('标签编辑、筛选、归档与恢复');
  await menu('details');
  await box().locator('[data-pg=tab][data-key=tags]').click();
  await box().locator('[name=tags]').fill('限时，挑战，限时');
  await submit();
  await where('dialog.pg-dialog').waitFor({state:'hidden'});
  await act('tags').click();
  assert.equal(await box().locator('[name=tags]').count(),2);
  await box().locator('[name=tags][value="挑战"]').check();
  await submit();
  await copyCard().waitFor();
  await menu('archive');
  await where('.pc-dialog .pc-shell-form button.strong').click();
  await where('[data-pg=folder][data-key=archived]').click();
  await copyCard().hover();
  assert.equal((await api('list')).items.find(p=>p.id===copy.id).archived,true);
  await copyCard().locator('[data-pg=archive]').click();
  await where('.pc-dialog .pc-shell-form button.strong').click();
  await copyCard().waitFor({state:'hidden'});
  const restored=(await api('list')).items.find(p=>p.id===copy.id);
  assert.equal(restored.archived,false);
  assert.deepEqual(restored.tags,['限时','挑战']);
  passed();

  start('重名冲突不覆盖，修改名字后重提');
  await visit('remixes');
  await act('create').first().click();
  await box().locator('[name=name]').fill(seed.name);
  await box().locator('[name=openAfter]').uncheck();
  await submit();
  await box().locator('.pg-dialog-error').getByText(/工程名已存在/).waitFor();
  assert.equal((await api('list')).items.filter(item=>item.name===seed.name).length,1);
  await box().locator('[name=name]').fill('已修正名称');
  await submit();
  await where('dialog.pg-dialog').waitFor({state:'hidden'});
  await where('.pg-results [title="已修正名称"]').waitFor();
  passed();

  start('历史构建筛选、下载、ZIP、分享与撤回');
  await visit('playables');
  await where('[name=time]').selectOption('custom');
  await inBox('month-back').click();
  await inBox('day').nth(1).click();
  await box().getByText(/再点一下选择结束日期/).waitFor();
  await inBox('day').first().click();
  await where('.pg-builds .pg-empty').waitFor();
  await act('range').click();
  await inBox('today').click();
  await box().locator('[aria-current=date]').click();
  await inBox('day').first().click();
  await where('.pg-build-file').first().waitFor();
  await act('range').click();
  await shot('calendar');
  await inBox('range-clear').click();
  assert.equal(await where('[name=time]').inputValue(),'');
  await where('[name=platform]').selectOption('google');
  assert.equal(await where('.pg-build-file').count(),1);
  await where('[name=platform]').selectOption('');
  await where('[data-group]').first().check();
  const [zip]=await Promise.all([page.waitForEvent('download'),act('zip').click()]);
  const selected=unzipSync(fs.readFileSync(await zip.path()));
  const manifest=JSON.parse(Buffer.from(selected['manifest.json']).toString());
  assert.equal(manifest.length,job.artifacts.length);
  for(const file of job.artifacts) assert.equal(selected[job.id+'/'+file.filename].length,file.bytes);
  await act('share').click();
  await submit();
  await box().locator('[aria-label=本机分享链接]').waitFor();
  const share=await box().locator('[aria-label=本机分享链接]').inputValue();
  await close();
  await page.goto(share);
  await box().locator('iframe').waitFor();
  await close();
  await act('shares').first().click();
  await inBox('revoke').click();
  await submit();
  await box().getByText('暂无分享').waitFor();
  await close();
  assert.equal((await api('shares')).shares.length,0);
  passed();

  start('本机灵感备注、地区标注、刷新直达和筛选');
  await visit('inspiration');
  await where('.pg-idea').first().click();
  await inBox('annotate').click();
  await box().locator('[name=game]').fill('果冻笔记');
  await box().locator('[name=summary]').fill('一组可复查的试玩标注');
  await box().locator('[name=regions]').fill('东亚，欧洲');
  await box().locator('[name=tags]').fill('消除，限步');
  await submit();
  await box().getByText('一组可复查的试玩标注').waitFor();
  await flash();
  assert.match(new URL(page.url()).hash,/^#inspiration\//);
  await page.reload();
  await box().getByText('东亚、欧洲').waitFor();
  await box().frameLocator('iframe').locator('canvas').first().waitFor();
  await page.waitForTimeout(1300);
  await shot('annotations');
  await close();
  await where('[data-pg=select][data-key=regions]').click();
  await box().locator('[value="欧洲"]').check();
  await submit();
  assert.equal(await where('.pg-idea').count(),1);
  await act('reset').click();
  assert.equal(await where('.pg-idea').count(),2);
  passed();

  start('灵感试玩、切换视频、筛选、AI 拆解草稿附完整 HTML 原件');
  await visit('inspiration');
  await where('[data-pg=kind][data-key=video]').click();
  await where('.pg-inspiration-items .pg-empty').waitFor();
  await where('[data-pg=kind][data-key=playable]').click();
  await where('[data-pg=select][data-key=channels]').click();
  await box().locator('[type=checkbox][value="AppLovin"]').check();
  await submit();
  assert.equal(await where('.pg-idea').count(),1);
  await where('.pg-idea').first().click();
  await box().locator('iframe').waitFor();
  await box().frameLocator('iframe').locator('canvas').first().waitFor();
  await page.waitForTimeout(1300);
  await shot('idea-detail');
  await inBox('analyze').click();
  const original=Buffer.from(await (await fetch(url+'/api/jobs/'+job.id+'/download/applovin')).arrayBuffer());
  const reference=await fixture.referenceDraft(page,seed.id,original,'html');
  assert.equal(reference.sha256,job.artifacts.find(f=>f.id==='applovin').sha256);
  assert.equal(reference.filename,'reference-'+job.id+'-applovin.html');
  references.push(reference);
  await answered('请分析参考画面',1);
  await fixture.waitForDraft(page,'渠道 HTML 原文件');
  assert.match(await where('.chat-permission').getAttribute('title'),/只读/);
  assert.deepEqual(blocked,[]);
  await page.waitForTimeout(1500);
  await shot('idea-draft');
  passed();

  start('文档目录、搜索、锚点直达、转入对话');
  await visit('docs');
  await act('guide').first().click();
  await where('[data-filter=search]').fill('修改游戏');
  await where('.pg-doc-nav button').first().click();
  await where('[data-pg=copy-anchor][data-key=change]').click();
  const anchor=await page.evaluate(()=>navigator.clipboard.readText());
  assert.match(anchor,/#doc\/change$/);
  await page.goto(anchor);
  await page.reload();
  await where('[data-pg=doc-action][data-key=change]').click();
  await answered('35 颗');
  await visit('docs');
  await act('guide').last().click();
  await where('.pg-doc-article').waitFor();
  await shot('docs-guide');
  passed();

  start('反馈附件、追问、关闭与重开、刷新、导出');
  await visit('feedback');
  await act('new').first().click();
  await box().locator('[name=title]').fill('本机测试 <事件> & 重开');
  await box().locator('[name=description]').fill('提供可复现的步骤。');
  await box().locator('[type=file]').setInputFiles({name:'说明.log',mimeType:'text/plain',buffer:Buffer.from('本机附件')});
  await shot('feedback-new');
  await submit();
  await where('[name=comment]').fill('附加说明');
  await where('[data-comment] button').click();
  await where('.pg-comment').getByText('附加说明').waitFor();
  await where('[name=ticketStatus]').selectOption('closed');
  await act('reopen').click();
  await where('[name=comment]').waitFor();
  await page.reload();
  await where('.pg-comment').getByText('附加说明').waitFor();
  const [download]=await Promise.all([page.waitForEvent('download'),where('[href*="feedback/export"]').click()]);
  const contents=unzipSync(fs.readFileSync(await download.path()));
  assert.equal(Buffer.from(contents['attachments/1-说明.log']).toString(),'本机附件');
  await act('back').click();
  await where('[data-filter=search]').fill('事件');
  await where('.pg-ticket').waitFor();
  await shot('feedback-list');
  passed();
  start('组件许可与对话框退出');
  await where('[data-pg=notice][data-key="3"]').click();
  await box().locator('details').first().waitFor();
  await page.keyboard.press('Escape');
  await where('dialog.pg-dialog').waitFor({state:'hidden'});
  passed();
  start('重跑、局部失败与渠道状态');
  const parts=await page.evaluate(async()=>{
    const {buildParts}=await import('/portal/pages/playables.js');
    return buildParts({id:'partial',status:'success',artifacts:[{id:'applovin',filename:'file.html'}],
      failures:[{id:'google',channel:'google',error:'导出失败'}]},[]).map(i=>[i.status,i.done]);
  });
  assert.deepEqual(parts,[['success',true],['failed',false]]);
  await visit('playables');
  await where('.pg-build-file').first().locator('[data-pg=details][title="详情"]').click();
  await inBox('retry').click();
  await where('.pc-dialog .pc-shell-form').getByText(/历史源码和配置/).waitFor();
  await where('.pc-dialog [data-pc="close"]').last().click();
  passed();
  start('外部项目入口与仓库类型');
  await visit('remixes');
  await act('import-project').click();
  await where('#project-form [name=original]').waitFor();
  assert(await where('#project-form [name=source][value=repo]').isChecked());
  await page.keyboard.press('Escape');
  const archive=await fetch(url+base+'/source.zip');
  assert.equal(archive.status,200);
  const imported=await request(base+'/importer/zip',{name:'外部源码副本',base64:Buffer.from(await archive.arrayBuffer()).toString('base64')});
  assert.equal(imported.project.projectType,'external');
  await visit('remixes');
  await where('[data-filter=type]').selectOption('external');
  assert.equal(await where('.pg-results .pg-phone-card').count(),1);
  await where('.pg-results [title="外部源码副本"]').waitFor();
  await where('[data-filter=type]').selectOption('internal');
  await where('.pg-results [title="外部源码副本"]').waitFor({state:'hidden'});
  passed();
  assert.deepEqual(blocked,[]);
  assert.deepEqual(errors,[]);
  console.log('已通过',checks.length,'项');
}
main().catch(async err=>{
  process.exitCode=1;
  console.error('失败',step,err,errors);
  if(page){
    console.error((await page.locator('body').innerText().catch(()=>'' )).slice(-420));
    await page.screenshot({path:path.join(output,'failed.png')}).catch(()=>{});
  }
}).finally(async()=>{
  write('result.json',{date:new Date().toISOString(),mode,checks,failed:process.exitCode?step:null,errors,blocked,geometry,references});
  await browser?.close();
  await fixture.stop();
});
