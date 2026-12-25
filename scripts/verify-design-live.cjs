'use strict';
// Explicit opt-in. Sends two original descriptions via the installed account.
// All work, including user-facing "adopt" clicks, stays in a throwaway project.
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {setTimeout:delay}=require('node:timers/promises');
const parent=path.resolve(__dirname,'../.local');
fs.mkdirSync(parent,{recursive:true});
const resume=process.argv.find(x=>x.startsWith('--restore='))?.slice(10);
if(resume)assert(/^model-design-[a-zA-Z0-9_-]{6}$/.test(resume));
else assert(process.argv.includes('--account'),'此项验收需要实际调用本机 Codex，请确认使用账号额度后增加 --account。');
const dest=resume?path.join(parent,resume):fs.mkdtempSync(path.join(parent,'model-design-'));
assert.equal(fs.realpathSync.native(dest),dest);
process.env.PLAYCRAFT_HOME=path.join(dest,'home');
delete process.env.PLAYCRAFT_MEDIA_ENDPOINT;
delete process.env.PLAYCRAFT_MEDIA_TOKEN;
const {createStudio}=require('../server/index.cjs');
const {sha,snapshot}=require('../server/project.cjs');
const {openBrowser}=require('./browser.cjs');
const cases=[
  {kind:'image',name:'lighthouse',width:512,height:512,
    prompt:'为原创休闲游戏《月港点灯》绘制透明底海港灯塔徽章。图形圆润、线条干净的插画。红顶象牙白灯塔、金黄灯窗，脚下青绿色的浪花，背景一轮弯月与两颗小星。深靛蓝轮廓，光从左上方照来。图外透明。无需文字。'},
  {kind:'audio',name:'beacon',duration:4,
    prompt:'原创游戏《月港点灯》胜利时的四秒小乐句。明亮清脆的八音盒主旋律，如远处的灯逐个亮起，穿插轻柔的拨弦和温暖的低音。最后落在安定的大三和弦，有短促残响，结束前自然衰减。'}
];
const record=resume?JSON.parse(fs.readFileSync(path.join(dest,'checks.json'),'utf8')):{checks:[],outputs:[],errors:[]};
if(record.failure){(record.fixed||=[]).push(record.failure);delete record.failure}
function save(){fs.writeFileSync(path.join(dest,'checks.json'),JSON.stringify(record,null,2)+'\n')}
function pass(test){console.log(test);record.checks.push(test);save()}
async function run(){
  console.log('隔离验收路径',path.basename(dest));
  let app,base;
  async function start(offline=false){
    app=createStudio({demo:false,...(offline?{agentOptions:{file:null}}:{})});
    await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
    base='http://127.0.0.1:'+app.address().port;
  }
  async function get(route,body){
    const r=await fetch(base+route,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
    const data=await r.json();
    assert(r.ok,data.error||String(r.status));return data;
  }
  const browser=await openBrowser();
  const page=await browser.newPage({viewport:{width:1600,height:960},acceptDownloads:true});
  const shot=name=>page.screenshot({path:path.join(dest,name+'.png')});
  page.on('pageerror',err=>record.errors.push(err.message.slice(0,140)));
  const d=page.locator('.pm-design');
  const act=name=>d.locator('[data-act=design-'+name+']');
  page.setDefaultTimeout(18000);
  try{
    await start(!!resume);
    const p=resume?(await get('/api/state')).projects.find(t=>t.name==='月港美术与音效'):
      (await get('/api/projects',{name:'月港美术与音效',kind:'starter',build:false})).project;
    assert(p&&p.directory&&p.directory.startsWith(process.env.PLAYCRAFT_HOME+path.sep));
    const api='/api/projects/'+p.id+'/design/';
    const url='/asset-library?workspace='+p.id;
    async function studio(kind){
      await page.goto(base+url);
      await page.locator('#subpage [data-act=studio-'+kind+']').first().click();
      await page.locator('.pm-studio [data-act=design]').first().click();
    }
    for(const spec of cases){
      const {kind,...fields}=spec;
      if(record.outputs.some(o=>o.spec.kind===kind))continue;
      const before=snapshot(p.directory);
      let task;
      if(resume){
        task=await get(api+'status?kind='+kind);
        assert.equal(task.status,'ready');assert.equal(task.prompt,spec.prompt);
        assert.equal(before,record.outputs.at(-1)?.after||before);
      }else{
      await studio(kind);
      await d.locator('[data-status=new]').waitFor();
      for(const [k,v] of Object.entries(fields))await d.locator('[name='+k+']').fill(String(v));
      assert(await act('start').isDisabled());
      await d.locator('[name=consent]').check();
      const pending=page.waitForResponse(r=>r.url().endsWith('/design/start'));
      await act('start').click();
      const res=await pending;task=await res.json();assert.equal(res.status(),202,task.error);
      pass(kind+' 明确许可后提交独立任务');
      await shot(kind+'-request');
      }
      await studio(kind);
      const state=d.locator('[data-status]');
      await state.first().waitFor();
      const until=Date.now()+480000;
      let row;
      while(Date.now()<until){
        row=await get(api+'status?kind='+kind);
        assert.equal(row.id,task.id);
        if(row.status!=='running')break;
        await delay(750);
      }
      assert.equal(row.status,'ready',row.error||row.detail);
      const out=d.locator('[data-status=ready] '+(kind==='audio'?'audio':'img')).first();
      await out.waitFor();
      assert.equal(snapshot(p.directory),before);
      const preview=await fetch(base+row.previewUrl);
      assert(preview.ok);const bytes=Buffer.from(await preview.arrayBuffer());assert.equal(sha(bytes),row.hash);
      assert.equal(Number(preview.headers.get('content-length')),bytes.length);
      const part=await fetch(base+row.previewUrl,{headers:{range:'bytes=12-33'}});
      assert.equal(part.status,206);assert.deepEqual(Buffer.from(await part.arrayBuffer()),bytes.subarray(12,34));
      const count=(row.design.layers||row.design.notes).length;
      assert(count>3,'设计过于简单');
      if(kind==='image'){
        assert.equal(bytes.readUInt32BE(16),spec.width);assert.equal(bytes.readUInt32BE(20),spec.height);
        await out.evaluate(img=>img.decode());assert(await out.evaluate(i=>i.naturalWidth===512));
      }else{
        assert.equal(bytes.toString('utf8',0,4),'RIFF');assert.equal(bytes.readUInt16LE(22),2);
        assert.equal(bytes.readUInt32LE(24),44100);assert.equal(bytes.length,4*44100*4+44);
        const audio=await out.evaluate(async a=>{
          a.muted=true;await a.play();
          const result=[a.duration,a.readyState];a.pause();
          const seeking=new Promise(resolve=>a.addEventListener('seeked',resolve,{once:true}));
          a.currentTime=2.25;await seeking;
          return [...result,a.currentTime];
        });
        assert.equal(audio[2],2.25);
        assert.equal(audio[0],4);assert(audio[1]>=2);
      }
      await shot(kind+'-preview');
      const down=page.waitForEvent('download');await act('export').click();
      const filepath=path.join(dest,kind+'.design.json');await (await down).saveAs(filepath);
      const raw=JSON.parse(fs.readFileSync(filepath,'utf8'));assert.deepEqual(raw.design,row.design);assert(!('prompt' in raw));
      pass(kind+' 刷新后任务一致，预览可解码、导出 '+count+' 项设计，采用前工程摘要完全不变');
      const committing=page.waitForResponse(r=>r.url().endsWith('/design/adopt'));
      await act('adopt').click();
      const adopted=await (await committing).json();assert.equal(adopted.status,'saved',adopted.error);
      await d.locator('[data-status=saved]').waitFor();
      await shot(kind+'-saved');
      assert(adopted.checkpointId);assert.equal(adopted.asset.hash,row.hash);
      assert.deepEqual(fs.readFileSync(path.join(p.directory,adopted.asset.path)),bytes);
      fs.writeFileSync(path.join(dest,adopted.name),bytes);
      const after=snapshot(p.directory);assert.notEqual(before,after);
      assert.deepEqual((await get(api+'adopt',{id:task.id})).asset,adopted.asset);
      record.outputs.push({spec,id:task.id,model:row.model,count,asset:adopted.asset,checkpoint:adopted.checkpointId,before,after});
      pass(kind+' 采用后资源字节一致，生成检查点，重复请求未产生第二份素材');
    }
    const after=snapshot(p.directory);
    await page.goto('about:blank');await app.stop();await start(true);
    for(const spec of cases){
      const row=await get(api+'status?kind='+spec.kind);assert.equal(row.status,'saved');
      const r=await fetch(base+row.previewUrl);assert(r.ok);
      assert.equal(sha(Buffer.from(await r.arrayBuffer())),row.asset.hash);
      await studio(spec.kind);await d.locator('[data-status=saved]').waitFor();
    }
    assert.equal(snapshot(p.directory),after);assert.deepEqual(record.errors,[]);
    pass('服务重启且 CLI 离线，图像和声音均可恢复，重绘字节完全相同');
  }catch(e){
    record.failure=e.message.slice(0,250);save();await shot('failed').catch(()=>{});throw e;
  }finally{await browser.close();app?.stop()}
}
run().catch(e=>{console.error(e.stack.slice(0,550));process.exitCode=1});
