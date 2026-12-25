'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {runSuite,assert}=require('./test-editor-host.cjs');
const prefix='assets/batch/',destination='assets/resources/playcraft/processed/';
const photo=prefix+'icon.png',sound=prefix+'tone.wav',broken=prefix+'broken.mp3';
let image,music;
const modal=page=>page.locator('.ed-batch-dialog');
const check=(page,path)=>page.locator('.ed-tree-scroll input[value="'+path+'"]');
function audio(){
  const buf=Buffer.alloc(16044);
  buf.write('RIFF');buf.writeUInt32LE(16036,4);buf.write('WAVEfmt ',8);
  buf.writeUInt32LE(16,16);buf.writeUInt16LE(1,20);buf.writeUInt16LE(1,22);
  buf.writeUInt32LE(8000,24);buf.writeUInt32LE(16000,28);buf.writeUInt16LE(2,32);
  buf.writeUInt16LE(16,34);buf.write('data',36);buf.writeUInt32LE(16000,40);
  for(let i=0;i<8000;i++)buf.writeInt16LE(Math.round(1100*Math.sin(i*Math.PI/32)),44+2*i);
  return buf;
}
const tests=[
  ['Q01 多选素材、预设、编辑要求、取消或加入聊天草稿，不自动发消息',async({page,api,start,click,snap})=>{
    image=Buffer.from(await page.evaluate(()=>{
      const canvas=document.createElement('canvas');
      canvas.width=512;canvas.height=256;
      const g=canvas.getContext('2d');
      g.fillStyle='#50688c';g.fillRect(20,20,472,216);
      g.fillStyle='#9a86ee';g.beginPath();g.arc(256,128,74,0,Math.PI*2);g.fill();
      return canvas.toDataURL('image/png').split(',')[1];
    }),'base64');
    music=audio();
    for(const [path,data] of [[photo,image],[sound,music],[broken,Buffer.from('invalid')]]){
      await api('upload',{path,base64:data.toString('base64'),etag:null});
    }
    await start();await page.locator('.ed-search input').fill(prefix);await click('multi');
    await check(page,photo).check();await check(page,sound).check();
    await click('agent-task');await click('task-optimize');
    const dialog=page.locator('.ed-asset-task');
    assert.match(await dialog.locator('textarea').inputValue(),/优化/);
    await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>events.some(([e])=>e==='compose')),false);
    await click('agent-task');await click('task-adapt');await dialog.locator('textarea').fill('请核对这些素材。');
    await snap('assets-task');await click('prepare');await dialog.waitFor({state:'hidden'});
    const drafts=await page.evaluate(()=>events.filter(([name])=>name==='compose').map(([,detail])=>detail));
    assert.equal(drafts.length,1);const [{text}]=drafts;
    assert(text.includes('请核对这些素材。')&&text.includes(photo)&&text.includes(sound)&&text.includes('processed'));
    for(const item of (await api('tree')).files.filter(item=>[photo,sound].includes(item.path)))assert(text.includes(item.etag));
  }],
  ['Q02 混合队列逐项处理、透明 JPEG 保护与失败继续',async({page,click})=>{
    await check(page,broken).check();
    await click('batch');const d=modal(page);
    assert.equal(await d.locator('[name=format]').inputValue(),'image/webp');
    assert.equal(await d.locator('[name=sampleRate]').inputValue(),'22050');
    await d.locator('[name=format]').selectOption('image/jpeg');
    await click('start');await d.getByText(/此图片含透明像素/).waitFor();
    await d.locator('.ed-batch-status').filter({hasText:'已处理 3 / 3'}).waitFor();
    assert.equal(await d.locator('button[data-state=failed]').count(),2);
    assert.equal(await d.locator('button[data-state=completed]').count(),1);
    assert(await d.locator('audio').isVisible());
  }],
  ['Q03 PNG 按比缩小、WAV 双声道八位、归一化、逐个预览、关闭保存窗后重试',async({page,click,snap})=>{
    const d=modal(page);
    for(const [key,value] of Object.entries({format:'image/png',maxEdge:'256',sampleRate:'16000',bitDepth:'8',channels:'2'})){
      await d.locator('[name='+key+']').selectOption(value);
    }
    await d.locator('[name=normalize]').check();await click('start');
    await d.locator('.ed-batch-status').filter({hasText:'2 个成功'}).waitFor();
    await d.locator('.ed-results button').filter({hasText:'icon.png'}).click();
    const dims=await d.locator('img').evaluate(async img=>{await img.decode();return [img.naturalWidth,img.naturalHeight];});
    assert.deepEqual(dims,[256,128]);
    await snap('assets-batch');
    await d.locator('.ed-results button').filter({hasText:'tone.wav'}).click();
    await d.locator('audio').evaluate(async node=>{node.muted=true;await node.play();node.pause();});
    await click('save-results');
    await page.locator('.ed-import-list').waitFor();await page.keyboard.press('Escape');
    assert.equal(await d.locator('button[data-state=completed]').count(),2);
  }],
  ['Q04 保存成功项、原件逐字节不变、来源文件过滤历史、核对结果真实规格',async({page,click,source,api,open})=>{
    await click('save-results');const save=page.locator('dialog[aria-label="保存处理结果"]');
    assert.equal(await save.locator('.ed-import-list input').count(),2);
    await click('submit',save);await modal(page).waitFor({state:'hidden'});
    const read=name=>fs.readFileSync(path.join(source,name));
    assert.deepEqual(read(photo),image);assert.deepEqual(read(sound),music);
    const png=read(destination+'icon-processed.png');
    assert.equal(png.readUInt32BE(16),256);assert.equal(png.readUInt32BE(20),128);
    const wav=read(destination+'tone-processed.wav');
    assert.equal(wav.toString('utf8',0,4),'RIFF');assert.equal(wav.readUInt16LE(22),2);
    assert.equal(wav.readUInt16LE(34),8);assert.equal(wav.readUInt32LE(24),16000);
    assert.equal(wav.length,32044);assert(Math.max(...wav.subarray(44))>240);
    const receipt=(await api('asset-history')).items.filter(r=>r.path.startsWith(destination));
    assert.equal(receipt.length,2);assert.equal(new Set(receipt.map(r=>r.batchId)).size,1);
    assert.deepEqual(receipt.map(r=>r.tool).sort(),['batchAudio','batchImage']);
    assert.deepEqual(receipt.map(r=>r.source).sort(),[photo,sound]);
    await open('files',{path:photo});await page.locator('.ed-filename[title="'+photo+'"]').waitFor();
    await click('history');await page.getByText('批量图片处理',{exact:true}).waitFor();
    await page.getByText('批量音频处理',{exact:true}).waitFor();
    await click('current-file',page.locator('dialog.ed-assets-history'));
    assert.equal(await page.getByText('批量音频处理',{exact:true}).count(),0);
    assert.equal(await page.getByText('批量图片处理',{exact:true}).count(),1);
    await page.keyboard.press('Escape');
  }],
  ['Q05 排队期间源文件变化会中止该项，取消处理无额外落盘',async({page,click,api,site})=>{
    await page.locator('.ed-search input').fill(prefix);await click('multi');await check(page,photo).check();
    await click('batch');
    const etag=(await api('file?path='+photo)).etag;
    await api('upload',{path:photo,base64:Buffer.concat([image,Buffer.alloc(2)]).toString('base64'),etag});
    await click('start');await modal(page).getByText(/源文件已发生变化/).waitFor();
    const before=(await api('asset-history')).items.length;
    let unblock;
    const gate=new Promise(resolve=>unblock=resolve);
    await page.route('**/workfiles/raw?*',async route=>{await gate;await route.continue().catch(()=>{});},{times:1});
    try{
      await click('start');await modal(page).getByText('读取中',{exact:true}).waitFor();
      await click('cancel-process');await modal(page).getByText('已取消',{exact:true}).waitFor();
      await page.keyboard.press('Escape');
    }finally{unblock();}
    assert.equal((await api('asset-history')).items.length,before);
  }],
  ['Q06 剪贴板粘贴事件导入图片，记录来源且不读取系统剪贴板',async({page,click,source,api})=>{
    await click('import');await click('clipboard');
    const dialog=page.locator('dialog[aria-label="导入粘贴资产"]');
    await dialog.locator('[name=dir]').fill('assets');
    await dialog.evaluate((el,bytes)=>{
      const data=new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(bytes),ch=>ch.charCodeAt(0))],'粘贴.png',{type:'image/png'}));
      el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    },image.toString('base64'));
    await click('submit',dialog);await dialog.waitFor({state:'hidden'});
    assert.deepEqual(fs.readFileSync(path.join(source,'assets/粘贴.png')),image);
    const saved=(await api('asset-history')).items.find(item=>item.path==='assets/粘贴.png');
    assert.equal(saved.tool,'clipboard');
  }],
  ['Q07 目录选择器导入子文件夹，重复导入整组重命名',async({page,click,source,read})=>{
    const folder=path.resolve(source,'..','..','小样包');
    fs.mkdirSync(path.join(folder,'子目录'),{recursive:true});
    fs.writeFileSync(path.join(folder,'子目录','清单.txt'),'中文目录测试');
    for(const suffix of ['','-2']){
      await click('import');await click('local');
      const dialog=page.locator('dialog[aria-label="本地上传资产"]');
      await dialog.locator('[name=dir]').fill('assets');
      await dialog.locator('input[webkitdirectory]').setInputFiles(folder);
      await click('submit',dialog);await dialog.waitFor({state:'hidden'});
      assert.equal(read('assets/小样包'+suffix+'/子目录/清单.txt'),'中文目录测试');
    }
  }],
  ['Q08 批处理没有页面错误、跨站请求或 CSP 报错',async({pageErrors,consoleErrors,outside})=>{
    assert.deepEqual(pageErrors,[]);assert.deepEqual(consoleErrors,[]);assert.deepEqual(outside,[]);
  }]
];
runSuite('batch',tests).catch(error=>{console.error(error);process.exitCode=1;});
