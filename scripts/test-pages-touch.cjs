'use strict';
// A narrow viewport with a mouse does not exercise touch-only controls.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const fixture=require('./test-pages-fixture.cjs');
const {openBrowser}=require('./browser.cjs');
const dest=path.join(fixture.sandbox,'evidence');
fs.mkdirSync(dest,{recursive:true});
const results={width:390,height:844,checks:[],dialogs:[],errors:[]};
let browser,page,step;
async function main(){
  const {url,seed,request,job}=await fixture.setup();
  browser=await openBrowser();
  page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,locale:'zh-CN'});
  const blocked=await fixture.guardBrowser(page);
  page.setDefaultTimeout(12000);
  page.on('pageerror',err=>results.errors.push(err.message));
  const q=s=>page.locator(s);
  const dialog=()=>q('dialog.pg-dialog[open]').last();
  const checkDialog=async()=>{
    const size=await dialog().evaluate(node=>{
      const r=node.getBoundingClientRect(),body=node.querySelector('.pg-dialog-body');
      return {title:node.getAttribute('aria-label'),w:Math.round(r.width),h:Math.round(r.height),
        overflow:body.scrollWidth-body.clientWidth,inside:r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1};
    });
    results.dialogs.push(size);
    assert(size.inside,JSON.stringify(size));
    assert(size.overflow<=1,JSON.stringify(size));
  };
  const act=(name,key)=>q('[data-pg="'+name+'"]'+(key?'[data-key="'+key+'"]':'')).first().tap();
  const boxTap=name=>dialog().locator('[data-pg="'+name+'"]').first().tap();
  const visit=async route=>{
    await page.goto(url+'/'+route+'?workspace='+seed.id);
    await q('.pg-screen').waitFor();
    assert(await page.evaluate(()=>matchMedia('(hover:none)').matches));
  };
  const run=async (name,fn)=>{
    step=name;
    await fn();
    results.checks.push(name);
    console.log('通过',name);
  };
  await run('Remix 触屏操作菜单与指南跳转',async()=>{
    await visit('remix');
    await act('more');
    await checkDialog();
    await boxTap('details');
    await checkDialog();
    await act('tab','guide');
    await boxTap('read-guide');
    await q('#pg-doc-remix').waitFor();
    assert.equal(new URL(page.url()).hash,'#doc/remix');
  });
  await run('文档切换、目录搜索与执行入口',async()=>{
    await act('hub');
    await act('guide','start');
    await q('[data-filter=search]').fill('管理本机素材');
    await q('.pg-doc-nav button').first().tap();
    await q('#pg-doc-assets').waitFor();
    assert.equal(new URL(page.url()).hash,'#doc/assets');
    await act('doc-action','assets');
    await page.waitForURL(u=>!u.pathname.endsWith('/docs'));
  });
  await run('画廊多选、创建合集与预览',async()=>{
    await visit('gallery');
    await act('batch');
    await q('.pg-batch-check').first().tap();
    await act('apply-batch');
    await checkDialog();
    await dialog().locator('[type=submit]').tap();
    await dialog().locator('[aria-label=本机分享链接]').waitFor();
    await checkDialog();
    await boxTap('preview-share');
    await dialog().frameLocator('iframe').locator('canvas').first().waitFor();
    await checkDialog();
    assert.equal((await request('/api/projects/'+seed.id+'/pages/shares')).shares.length,1);
  });
  await run('灵感触屏上一条、下一条与重玩',async()=>{
    await visit('inspiration');
    await q('.pg-idea').first().tap();
    await checkDialog();
    const prev=page.url();
    await boxTap('next');
    assert.notEqual(page.url(),prev);
    await boxTap('previous');
    assert.equal(page.url(),prev);
    await boxTap('replay');
    await dialog().frameLocator('iframe').locator('canvas').first().waitFor();
    await page.waitForTimeout(1000);
    await page.screenshot({path:path.join(dest,'touch-detail.png'),animations:'disabled'});
    await boxTap('create');
    const expected=Buffer.from(await (await fetch(url+'/api/jobs/'+job.id+'/download/applovin')).arrayBuffer());
    results.reference=await fixture.referenceDraft(page,seed.id,expected,'html');
    await fixture.waitForDraft(page,'渠道 HTML 原文件');
    await page.screenshot({path:path.join(dest,'touch-reference.png'),animations:'disabled'});
  });
  await run('Playables 网格折叠、选择与详情',async()=>{
    await visit('builds');
    await q('[name=time]').selectOption('custom');
    await checkDialog();
    await boxTap('month-back');
    await boxTap('month-next');
    await boxTap('close');
    assert.equal(await q('[name=time]').inputValue(),'');
    await act('view','grid');
    const cards=q('.pg-build-card [data-select]');
    if(await cards.count()===2)await act('expand');
    assert.equal(await cards.count(),1);
    await act('expand');
    assert.equal(await cards.count(),2);
    await cards.first().tap();
    await q('[data-pg=zip]').waitFor();
    await act('details');
    await checkDialog();
    await boxTap('close');
  });
  await run('反馈触屏新增与补充说明',async()=>{
    await visit('feedbacks');
    await act('new');
    await checkDialog();
    await dialog().locator('[name=title]').fill('窄窗口操作检查');
    await dialog().locator('[name=description]').fill('点击按钮并录入一条说明。');
    await dialog().locator('[type=submit]').tap();
    await q('[name=comment]').fill('附加的触屏说明');
    await q('[data-comment] button').tap();
    await q('.pg-comment').getByText('附加的触屏说明').waitFor();
  });
  assert.deepEqual(results.errors,[]);
  results.blocked=blocked;
  assert.deepEqual(blocked,[]);
  fs.writeFileSync(path.join(dest,'touch.json'),JSON.stringify(results,null,2)+'\n');
}
main().catch(async err=>{
  console.error(step,err,results.errors);
  process.exitCode=1;
  await page?.screenshot({path:path.join(dest,'touch-failed.png')}).catch(()=>{});
}).finally(async()=>{await browser?.close();await fixture.stop()});
