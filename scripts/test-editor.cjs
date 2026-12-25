'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {zipSync,unzipSync}=require('fflate');
const {runSuite,assert}=require('./test-editor-host.cjs');
const original='assets/scripts/game/GameRoot.ts',other='assets/scripts/game/JellyBoard.ts';
const note='assets/编辑回归/目标.ts';
const afterMove='assets/编辑回归/关卡 1.ts';
const base='const target = 35;\nconst moves = 15;\n';
const edit=async(page,text)=>{
  await page.locator('.ed-code[data-engine=monaco] .monaco-editor').first().waitFor();
  await page.keyboard.press('Control+a');await page.keyboard.insertText(text);
  await page.locator('[data-ed=save]:enabled').waitFor();
};
const modal=page=>page.locator('.ed-dialog[open]').last();
const accept=async(page,click)=>{
  const d=modal(page);
  await click('accept',d);await d.waitFor({state:'hidden'});
};
const previewFor=(page,file)=>page.locator('.ed-filename[title="'+file+'"]');
const menuRow=async(row,name)=>row(name).click({button:'right'});
const tests=[
  ['F01 真实资产页、展开、键盘定位、收起和重置宽度',async({page,start,row,click,snap})=>{
    await start();await row('assets').waitFor();
    await snap('assets-reference-size');
    const separator=page.getByRole('separator');
    const width=()=>page.locator('.ed-files aside').evaluate(e=>e.clientWidth);
    assert.equal(await width(),260);await separator.press('Shift+ArrowRight');assert.equal(await width(),300);
    await separator.dblclick();assert.equal(await width(),260);
    await row('assets').press('ArrowRight');await row('assets/scripts').waitFor();
    await row('assets/scripts').press('ArrowRight');await row('assets/scripts/game').press('ArrowRight');
    await row(original).waitFor();await row(original).press('ArrowLeft');
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.fileRow),'assets/scripts/game');
    await click('hide-tree');await click('show-tree');
    await page.evaluate(()=>mounted.update({type:'openFile',path:'assets/scripts/ui'}));
    await row('assets/scripts/ui/LoadingOverlay.ts').waitFor();
  }],
  ['F02 路径搜索、代码类型、按大小降序、网格与多选上限',async({page,row,click})=>{
    const search=page.locator('.ed-search input');
    await search.fill('GameRoot.ts');await row(original).waitFor();
    await page.getByLabel('素材类型').selectOption('code');
    await page.getByLabel('排序方式').selectOption('size');
    assert.equal(await page.locator('[data-ed=direction]').getAttribute('aria-label'),'降序');
    await click('grid');await page.locator('.ed-grid').waitFor();
    await click('clear');await click('multi');await click('select-all');
    const boxes=page.locator('[type=checkbox]');
    assert.equal(await page.locator('[type=checkbox]:checked').count(),Math.min(24,await boxes.count()));
    await click('select-none');await click('multi');await click('tree');
    await page.getByLabel('素材类型').selectOption('all');await page.getByLabel('排序方式').selectOption('name');
  }],
  ['F03 全文搜索匹配与 Monaco 定位、选区上下文',async({page,row,click,read,snap})=>{
    await click('full-text');await page.locator('.ed-search input').fill('class GameRoot');
    await row(original).click();await previewFor(page,original).waitFor();
    await page.locator('.ed-code[data-engine=monaco]').waitFor();
    const expected=read(original).split('\n').findIndex(x=>x.includes('class GameRoot'))+1;
    const line=await page.evaluate(()=>monaco.editor.getEditors()[0].getPosition().lineNumber);
    assert.equal(line,expected);
    await page.evaluate(()=>monaco.editor.getEditors()[0].focus());
    await page.keyboard.press('Shift+End');
    await click('add-context',page.locator('.ed-view-head'));
    const files=await page.evaluate(()=>events.filter(([e])=>e==='compose').at(-1)[1].files);
    assert.deepEqual(files,[{path:original,startLine:expected,endLine:expected}]);
    await snap('assets-search');
    await click('locate');await row(other).waitFor();
  }],
  ['F04 新建目录和源码、真实输入、Ctrl+S 写盘',async({page,row,click,read})=>{
    await click('mkdir');
    await modal(page).locator('input').fill('assets/编辑回归');await accept(page,click);
    await row('assets/编辑回归').waitFor();
    await click('more');await click('new-file');
    await modal(page).locator('input').fill(note);await accept(page,click);
    await edit(page,base);await page.keyboard.press('Control+s');
    await page.locator('[data-ed=edit]').waitFor();assert.equal(read(note),base);
  }],
  ['F05 切换前阻止丢稿、关闭弹窗保留、重挂和刷新恢复',async({open,page,button,click,row})=>{
    await click('edit');await edit(page,base+'// retained');
    await row('package.json').click();await modal(page).waitFor();
    await click('close',modal(page));assert(await button('save').isEnabled());
    await open('files');await page.locator('[data-ed=save]:enabled').waitFor();
    assert.equal(await page.evaluate(()=>monaco.editor.getModels()[0].getValue()),base+'// retained');
    await page.reload();await page.locator('[data-ed=save]:enabled').waitFor();
    await page.locator('.ed-code[data-engine=monaco]').waitFor();
    assert.equal(await page.evaluate(()=>monaco.editor.getModels()[0].getValue()),base+'// retained');
    await click('reload');await accept(page,click);await button('edit').waitFor();
  }],
  ['F06 同一行冲突、合并期间再写入、保留手改结果和最终确认落盘',async({page,click,write,read,snap})=>{
    await click('edit');await edit(page,base.replace('35','36'));
    await write(note,base.replace('35','42'));
    await click('save');await page.locator('.ed-merger').waitFor();
    assert(await page.locator('[data-ed=apply]').isDisabled());
    assert.equal(read(note),base.replace('35','42'));
    await snap('edit-conflict');
    await click('ours');
    await page.locator('.ed-merge-output[data-engine=monaco]').waitFor();
    await page.evaluate(()=>monaco.editor.getEditors().find(e=>e.getDomNode().closest('.ed-merge-output')).focus());
    await page.keyboard.press('Control+End');await page.keyboard.insertText('// retained merge');
    await write(note,base.replace('35','43'));
    await click('apply');
    await page.locator('.ed-sides [data-side="0"] .view-line').filter({hasText:'43'}).waitFor();
    assert.equal(read(note),base.replace('35','43'));
    await click('close',modal(page));await page.locator('.ed-view-head [data-ed=save]:enabled').waitFor();
    const expected=base.replace('35','36')+'// retained merge';
    await page.locator('.ed-code[data-engine=monaco]').waitFor();
    assert.equal(await page.evaluate(()=>monaco.editor.getEditors()[0].getValue()),expected);
    await click('save');await click('ours');await click('apply');await page.locator('.ed-merger').waitFor({state:'hidden'});
    assert.equal(read(note),expected);
  }],
  ['F07 自动合并独立修改、取消后重新确认',async({page,button,click,write,read})=>{
    await button('edit').waitFor();
    const initial='1\n2\n3\n4\n5\n';
    await write(note,initial);
    await click('reload');
    await page.locator('.ed-code .view-line').filter({hasText:/^5$/}).waitFor();
    await click('edit');await edit(page,initial.replace('1','11'));
    await write(note,initial.replace('5','55'));
    await click('save');await page.locator('.ed-merger').waitFor();
    await page.locator('.ed-merge-output[data-engine=monaco]').waitFor();
    const merged=await page.evaluate(()=>monaco.editor.getEditors().find(e=>e.getDomNode().closest('.ed-merge-output')).getValue());
    assert.equal(merged,'11\n2\n3\n4\n55\n');
    await click('close',modal(page));await click('save');await click('apply');
    await page.locator('.ed-merger').waitFor({state:'hidden'});assert.equal(read(note),'11\n2\n3\n4\n55\n');
  }],
  ['F08 重命名、文件内容无损、树和预览同步',async({page,click,row,read,source})=>{
    await menuRow(row,note);await click('rename',page.locator('.ed-pop'));
    await modal(page).locator('input').fill(afterMove);await accept(page,click);
    await previewFor(page,afterMove).waitFor();
    assert(!fs.existsSync(path.join(source,note)));assert.equal(read(afterMove),'11\n2\n3\n4\n55\n');
  }],
  ['F09 文件删除、回收站还原、取消目录删除',async({page,click,row,read,source})=>{
    await menuRow(row,afterMove);await click('delete',page.locator('.ed-pop'));await accept(page,click);
    await row(afterMove).waitFor({state:'hidden'});
    assert(!fs.existsSync(path.join(source,afterMove)));
    await click('more');await click('trash');await click('recover');
    await row(afterMove).waitFor();assert.equal(read(afterMove),'11\n2\n3\n4\n55\n');
    await menuRow(row,'assets/编辑回归');await click('delete',page.locator('.ed-pop'));
    assert(await modal(page).locator('[data-ed=accept]').isDisabled());await click('close',modal(page));
  }],
  ['F10 本地上传、同名自动重命名、跳过和带版本替换',async({page,click,read,source})=>{
    async function upload(mode,text){
      await click('import');await click('local');
      const d=modal(page);
      await d.locator('[name=dir]').fill('assets/编辑回归');
      await d.locator('[name=mode]').selectOption(mode);
      await d.locator('input[type=file]').first().setInputFiles({name:'同名.txt',mimeType:'text/plain',buffer:Buffer.from(text)});
      await click('submit',d);await d.waitFor({state:'hidden'});
    }
    await upload('rename','A');await upload('rename','B');
    assert.equal(read('assets/编辑回归/同名.txt'),'A');assert.equal(read('assets/编辑回归/同名-2.txt'),'B');
    await upload('skip','skip');assert.equal(read('assets/编辑回归/同名.txt'),'A');
    await upload('replace','C');assert.equal(read('assets/编辑回归/同名.txt'),'C');
    assert(!fs.existsSync(path.join(source,'assets/编辑回归/同名-3.txt')));
  }],
  ['F11 ZIP 检查、导入相对目录与 UTF-8 文件名',async({page,click,read})=>{
    await click('import');await click('archive');
    const d=modal(page);
    await d.locator('[name=dir]').fill('assets/编辑回归');
    await d.locator('input[type=file]').first().setInputFiles({name:'完整.zip',mimeType:'application/zip',
      buffer:Buffer.from(zipSync({'目录/文件.txt':Buffer.from('配套文件'),'空目录/':Buffer.alloc(0)}))});
    await d.locator('[data-ed=submit]:enabled').waitFor();
    await click('submit',d);await d.waitFor({state:'hidden'});
    assert.equal(read('assets/编辑回归/完整/目录/文件.txt'),'配套文件');
  }],
  ['F12 本机拖放、PNG 预览和缩放、附件下载',async({page,click,row,snap})=>{
    const data='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await page.locator('.ed-tree-scroll').evaluate((e,b64)=>{
      const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))],'像素.png',{type:'image/png'}));
      e.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
    },data);
    const d=modal(page);await d.locator('[name=dir]').fill('assets/编辑回归');
    await click('submit',d);await d.waitFor({state:'hidden'});
    await row('assets/编辑回归/像素.png').click();await page.locator('.ed-details').filter({hasText:'1 × 1'}).waitFor();
    await click('in');assert.equal(await page.locator('.ed-zoom>span').textContent(),'125%');
    await click('fit');await snap('assets-image');
    const event=page.waitForEvent('download');await click('download',page.locator('.ed-view-head'));
    const download=await event;assert.equal(download.suggestedFilename(),'像素.png');
    assert.equal(fs.readFileSync(await download.path()).toString('base64'),data);
  }],
  ['F13 工程 ZIP 与多选 ZIP 下载内容核验',async({page,click})=>{
    const event=page.waitForEvent('download');
    await click('download-all');await accept(page,click);const download=await event;
    const pack=unzipSync(fs.readFileSync(await download.path()));
    assert(Object.keys(pack).some(name=>name.endsWith(afterMove)));
    await page.locator('.ed-search input').fill('同名');await click('multi');await click('select-all');await click('more');
    const second=page.waitForEvent('download');await click('download-selection');
    const files=unzipSync(fs.readFileSync(await (await second).path()));
    assert.equal(Object.keys(files).length,2);
    await click('multi');await click('clear');
  }],
  ['F14 390 像素窄窗口侧栏、预览来回切换',async({page,click,row,snap})=>{
    await page.setViewportSize({width:390,height:720});
    await click('show-tree');await row(afterMove).click();
    await previewFor(page,afterMove).waitFor();await page.locator('.ed-code[data-engine=monaco]').waitFor();
    assert.equal(await page.locator('.ed-files aside').isVisible(),false);await snap('assets-narrow');
    await click('show-tree');assert(await page.locator('.ed-files aside').isVisible());
    await snap('assets-list-narrow');
  }],
  ['F15 资源加载失败时纯文本回退和保存',async({page,click,read})=>{
    await page.route('**/monaco/vs/loader.js',route=>route.abort());
    await page.reload();
    await page.locator('.ed-search input').fill('关卡 1');
    await page.locator('[data-file-row="'+afterMove+'"]').click();
    await page.locator('[data-engine=plain]').waitFor();
    await click('edit');await page.locator('.ed-plain').fill('native fallback');
    await page.keyboard.press('Control+s');await page.locator('[data-ed=edit]').waitFor();
    assert.equal(read(afterMove),'native fallback');
  }],
  ['F16 无页面异常、外部请求与 CSP 违规',async({pageErrors,consoleErrors,outside})=>{
    assert.deepEqual(pageErrors,[]);assert.deepEqual(outside,[]);
    assert.deepEqual(consoleErrors.filter(x=>!/ERR_FAILED|loader\.js/.test(x)),[]);
  }]
];
runSuite('files',tests).catch(error=>{console.error(error);process.exitCode=1;});
