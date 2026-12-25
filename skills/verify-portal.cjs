'use strict';
// Full shell browser regression. Uses a private studio and never submits a turn.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const base=path.resolve(__dirname,'../.local/skills');
fs.mkdirSync(base,{recursive:true});
const temp=fs.mkdtempSync(path.join(base,'portal-'));
process.env.PLAYCRAFT_HOME=temp;
const {createStudio}=require('../server/index.cjs');
const {managerBrowser,compareManager}=require('./manager-check.cjs');
async function main() {
  const app=createStudio({demo:false});
  app.listen(0,'127.0.0.1');
  let browser,page;
  const steps=[],errors=[],posted=[];
  const ok=text=>{steps.push(text);console.log('OK',text)};
  try{
    await once(app,'listening');
    const origin='http://127.0.0.1:'+app.address().port;
    const built=await fetch(origin+'/api/projects',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({name:'技能测试 · Cocos',kind:'jelly',build:false})});
    const {project}=await built.json();
    const url=origin+'/agent?workspace='+project.id+'&environment=local';
    browser=await managerBrowser();
    page=await browser.newPage({viewport:{width:1440,height:900}});
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(r.method()==='POST')posted.push(new URL(r.url()).pathname)});
    page.on('response',r=>{if(r.status()>=400&&r.url().startsWith(origin))errors.push(r.status()+' '+new URL(r.url()).pathname)});
    page.setDefaultTimeout(12000);
    const panel=page.locator('.pc-module[data-view="skills"]');
    const modal=page.locator('.pc-skills-dialog[open]').last();
    const chat=page.locator('#conversation');
    const openSkill=async id=>{
      await panel.locator('article[data-id="'+id+'"] .sk-skill-name').click();
      await modal.locator('.sk-md').waitFor();
    };
    const shot=name=>page.screenshot({path:path.join(base,'portal-'+name+'.png')});
    const tab=async label=>{
      await page.locator('#tabs [data-pc="new-tab"]').click();
      await page.locator('.pc-popup').getByText(label,{exact:true}).click();
    };
    const chatSettings=async()=>{
      await chat.getByRole('button',{name:'添加上下文',exact:true}).click();
      const menu=chat.locator('#chat-menu');
      if(!await menu.getByText('Skills 技能',{exact:true}).isVisible())await menu.getByText(/查看已选上下文/).click();
      await menu.getByText('Skills 技能',{exact:true}).click();
      await menu.getByText('管理项目技能',{exact:true}).click();
    };
    await page.goto(url+'&view=skills');
    await panel.getByText('已启用 16 / 共 16 个技能').waitFor();
    await chat.locator('#chat-input').waitFor();
    await page.evaluate(()=>document.fonts.ready);
    await shot('skills');
    ok('Agent 直达技能面板，首屏输入框可见');
    await page.setViewportSize({width:1760,height:1271});
    const manager=page.locator('dialog.pc-skills-manager[open]');
    const settings=async()=>{
      await page.locator('[data-pc=profile]').click();
      await page.locator('.pc-popup').getByText('项目设置',{exact:true}).click();
      await page.locator('#settings-tools').click();
      await page.locator('#pc-setting-body').getByRole('button',{name:'管理技能'}).click();
      await manager.getByText('已启用 16 / 共 16 个技能').waitFor();
      await page.locator('.pc-settings-box').waitFor({state:'detached'});
    };
    await settings();
    await manager.locator('[data-action=refresh]').hover();
    const capture=path.join(base,'portal-manager.png');
    await manager.screenshot({path:capture});
    const compared=await compareManager(page,capture);
    if(compared){
      fs.writeFileSync(path.join(base,'manager-comparison.json'),JSON.stringify(compared,null,2));
      console.log('RGB difference',compared.rgbMeanAbsoluteError,'within threshold',compared.withinThreshold+'/'+compared.pixels);
    }
    await shot('manager-full');
    await manager.locator('article[data-id="playcraft-skill-recommender"] .sk-skill-name').click();
    await modal.locator('[data-action=compose]').click();
    await manager.waitFor({state:'detached'});
    await chat.locator('.chat-chip').getByText('技能与 Atom 推荐',{exact:true}).waitFor();
    await chat.locator('.chat-chip [data-action=remove-context]').click();
    await panel.locator('[data-search]').waitFor();
    ok('项目设置 → 工具配置 → 管理技能。设置层关闭，选中技能返回聊天并保留作品标签页');
    await page.setViewportSize({width:1440,height:900});
    await openSkill('playable-multi-language');
    await shot('detail');
    await modal.locator('[data-action="compose"]').click();
    await chat.locator('.chat-chip').getByText('多语言适配',{exact:true}).waitFor();
    await shot('selected');
    ok('技能详情直接传入聊天草稿');
    await tab('工具配置');
    const tools=page.locator('.pc-module[data-view="tools"]');
    await tools.locator('[data-id="read_skill"]').waitFor();
    const n=await tools.locator('[role="switch"][data-action="toggle"]').count();
    await shot('tools');
    await tools.locator('[data-id="read_skill"]').click();
    await tools.locator('[data-action="save"]').click();
    await tools.getByText('已启用 '+(n-1)+' / 共 '+n+' 项').waitFor();
    await tools.locator('[data-id="read_skill"]').click();
    await tools.locator('[data-action="save"]').click();
    await tools.getByText('已启用 '+n+' / 共 '+n+' 项').waitFor();
    ok('工具配置启停并恢复读技能权限');
    await chatSettings();
    await panel.locator('[data-search]').waitFor();
    ok('从聊天添加上下文菜单重新进入项目技能');
    await openSkill('playcraft-skill-recommender');
    await modal.locator('[data-action="command"]').click();
    await modal.locator('input').fill('为试玩广告加入背景音乐');
    await modal.locator('[data-action="search"]').click();
    await modal.locator('[data-action="choose"][data-id="playcraft-audio-generation"]').click();
    await chat.locator('.chat-chip').getByText('音频设计与生成',{exact:true}).waitFor();
    assert.match(await chat.locator('#chat-input').inputValue(),/背景音乐/);
    ok('推荐结果与已有技能合并到同一草稿');
    await openSkill('playcraft-audio-generation');
    await modal.locator('[data-action="command"]').click();
    await page.locator('.pm-studio').waitFor();
    await shot('audio');
    ok('从音频技能进入真实素材工作室');
    await page.goto(url+'&view=skills');
    await openSkill('playable-multi-language');
    await modal.locator('[data-action="command"]').click();
    await page.locator('.pc-module[data-view="files"]').waitFor();
    await page.locator('.pc-module[data-view="files"] .monaco-editor .view-line').filter({hasText:'loading_title'}).first().waitFor();
    ok('从多语言技能打开实际工程源文件');
    await page.setViewportSize({width:390,height:844});
    await page.goto(url);
    await chat.locator('#chat-input').waitFor();
    await chatSettings();
    await panel.locator('[data-search]').waitFor();
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await shot('mobile');
    await openSkill('playable-template-guard');
    await modal.locator('[data-action="compose"]').click();
    await chat.locator('#chat-input').waitFor();
    await chat.locator('.chat-chip').getByText('模板修改边界',{exact:true}).waitFor();
    ok('390×844 选择技能后自动回到聊天输入框');
    assert.ok(!posted.some(p=>p.endsWith('/agent/turn')));
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(base,'portal-results.json'),JSON.stringify({steps,errors},null,2));
  }catch(error){
    if(page){
      await page.screenshot({path:path.join(temp,'failed.png')}).catch(()=>{});
      console.log((await page.locator('body').innerText().catch(()=>'' )).slice(-1050));
    }
    console.log(temp,errors);throw error;
  }finally{await browser?.close();app.stop()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
