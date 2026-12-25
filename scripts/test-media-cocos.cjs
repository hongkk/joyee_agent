'use strict';
// Run an actual isolated Cocos build and open the packaged preview in Chrome.
// This script never edits the user project, source template or module files.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const {openBrowser}=require('./browser.cjs');
const {waitForMedia}=require('./test-media-wait.cjs');
const temp=path.resolve(__dirname,'../.local/media');
fs.mkdirSync(temp,{recursive:true});
const home=fs.mkdtempSync(path.join(temp,'cocos-'));
process.env.PLAYCRAFT_HOME=home;
delete process.env.PLAYCRAFT_MEDIA_ENDPOINT;
delete process.env.PLAYCRAFT_MEDIA_TOKEN;
const {createStudio}=require('../server/index.cjs');
const {prepareLocalMedia}=require('../server/media-local.cjs');
const {dirOf,buildDir,snapshot,environment}=require('../server/project.cjs');
const app=createStudio({demo:false,agentOptions:{file:null}});
const report={environment:environment(),checks:[],pageErrors:[]};
let browser,page,base,job;
async function send(url,body){
  const r=await fetch(base+url,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
  const data=await r.json();assert.ok(r.ok,data.error||url);return data;
}
function step(text){report.checks.push(text);console.log('✓ '+text)}
function integration(image,audio){
  return `
        // Local media compatibility test in a disposable game.
        const result = win.__playcraftMediaResult = { imageReady:false, audioReady:false, errors:[], playback:[] } as any;
        const root = this.uiRoot!;
        const node = new Node('Local test image');
        node.layer = root.layer;
        root.addChild(node);
        const imageInfo = resources.getInfoWithPath('${image.resource}', ImageAsset);
        const textureInfo = resources.getInfoWithPath('${image.resource}/texture', Texture2D);
        const spriteInfo = resources.getInfoWithPath('${image.resource}/spriteFrame', SpriteFrame);
        result.types = { image:!!imageInfo, texture:!!textureInfo, spriteFrame:!!spriteInfo };
        const migratedImage = 'cocos-port/${image.name.slice(0,-4)}';
        const migratedAudio = 'cocos-port/${audio.name.slice(0,-4)}';
        result.metadata = {
          image:resources.getInfoWithPath(migratedImage, ImageAsset)?.uuid,
          audio:resources.getInfoWithPath(migratedAudio, AudioClip)?.uuid
        };
        resources.load(migratedImage, ImageAsset, (err,img) => {
          if(err || !img){result.errors.push('Imported image '+String(err));return;}
          result.metadata.width=img.width;result.metadata.height=img.height;
        });
        resources.load(migratedAudio, AudioClip, (err,clip) => {
          if(err || !clip){result.errors.push('Imported audio '+String(err));return;}
          result.metadata.duration=clip.getDuration();
        });
        const setSprite = (texture: Texture2D) => {
          const sprite = node.addComponent(Sprite);
          const frame = new SpriteFrame();
          frame.texture = texture;
          sprite.spriteFrame = frame;
          sprite.sizeMode = Sprite.SizeMode.CUSTOM;
          node.getComponent(UITransform)!.setContentSize(310,310);
          result.imageReady = true;
          result.width = texture.width; result.height = texture.height;
        };
        if (imageInfo) {
          resources.load('${image.resource}', ImageAsset, (err,a) => {
            if(err || !a){result.errors.push('ImageAsset '+String(err));return;}
            const texture = new Texture2D();
            texture.image = a;
            setSprite(texture);
          });
        } else {
          resources.load('${image.resource}/texture', Texture2D, (err,t) => {
            if(err || !t){result.errors.push('Texture2D '+String(err));return;}
            setSprite(t);
          });
        }
        resources.load('${audio.resource}', AudioClip, (err,clip) => {
          if(err || !clip){result.errors.push('AudioClip '+String(err));return;}
          const speaker = root.addComponent(AudioSource);
          speaker.playOnAwake = false; speaker.clip = clip; speaker.volume = .1;
          result.audioReady = true;
          result.duration = clip.getDuration();
          win.addEventListener('pointerdown', () => {
            const start = win.performance.now();
            speaker.play();
            // Web Audio can start asynchronously after a click. Keep the original
            // five samples and continue until the clip has advanced and stopped.
            let advanced = false;
            const sample = (ms:number) => {
              const playing = speaker.playing, position = speaker.currentTime;
              result.playback.push({ms,playing,position});
              if(playing && position > 0) advanced = true;
              if(ms >= 850 && ms < 9900 && (playing || !advanced))
                win.setTimeout(()=>sample(Math.round(win.performance.now()-start)),100);
            };
            for(const ms of [50,125,250,500,850]) win.setTimeout(()=>sample(ms),ms);
          }, {once:true});
        });`;
}
async function run(){
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+app.address().port;
  const {project}=await send('/api/projects',{name:'素材 Cocos 验收',kind:'jelly',build:false});
  const dir=dirOf(project.id),original=snapshot(dir);
  const plans=[
    prepareLocalMedia(project.id,{kind:'image',prompt:'金色星星金币',name:'media-coin',preset:'coin',width:256,height:256}),
    prepareLocalMedia(project.id,{kind:'audio',prompt:'收集金币',name:'media-chime',preset:'coin',duration:.75})
  ];
  assert.equal(snapshot(dir),original);step('资源预审未修改游戏');
  const [image,audio]=plans.map(p=>p.commit());
  report.assets=[image,audio];
  for(const x of report.assets)fs.copyFileSync(path.join(dir,x.path),path.join(temp,'cocos-'+x.kind+path.extname(x.path)));
  // Round-trip the same bytes through the library along with sidecars
  // generated by a previous isolated invocation of the same Cocos CLI.
  const media=(op,data)=>send('/api/projects/'+project.id+'/media/'+op,data);
  const sourceFolder='cocos-port',ids=[];
  await media('folders',{paths:[sourceFolder]});
  report.expectedMetadata={};
  for(const item of report.assets){
    for(const suffix of ['','.meta']){
      const bytes=fs.readFileSync(suffix?path.resolve(__dirname,'../docs/evidence/media/cocos-'+item.kind+path.extname(item.path)+suffix):path.join(dir,item.path));
      const saved=await media('upload',{name:item.name+suffix,path:sourceFolder,preserveName:true,duplicate:'copy',data:bytes.toString('base64')});
      if(suffix)report.expectedMetadata[item.kind]=JSON.parse(bytes).uuid;
      ids.push(saved.item.id);
    }
  }
  const migration=await media('import',{ids,sourceFolder,dir:'assets/resources'});
  assert.equal(migration.files.length,4);
  for(const item of report.assets){
    const file=path.join(dir,migration.bundleRoot,item.name+'.meta');
    assert.equal(JSON.parse(fs.readFileSync(file)).uuid,report.expectedMetadata[item.kind]);
  }
  const gamePath=path.join(dir,'assets/scripts/game/GameRoot.ts');
  const before=fs.readFileSync(gamePath,'utf8');
  assert.ok(before.includes('this.uiRoot.addComponent(JellyBoard);'));
  fs.writeFileSync(gamePath,"import { resources, SpriteFrame, Texture2D, Sprite, ImageAsset, AudioClip, AudioSource, UITransform } from 'cc';\n"+
    before.replace('this.uiRoot.addComponent(JellyBoard);','this.uiRoot.addComponent(JellyBoard);'+integration(image,audio)));
  report.sourceHash=snapshot(dir);step('生成资源已写入测试工程，目录导入副本及配对 .meta 保留原始 UUID');
  job=await send('/api/projects/'+project.id+'/build',{mode:'preview'});
  console.log('Cocos 任务 '+job.id);
  const start=Date.now();
  let stage='';
  while(['queued','running'].includes(job.status)){
    if(stage!==job.stage){stage=job.stage;console.log(stage)}
    assert.ok(Date.now()-start<800000,'Cocos 构建超时');await delay(1000);
    job=(await send('/api/state?brief=1')).jobs.find(j=>j.id===job.id);
  }
  report.job={id:job.id,started:job.started,ended:job.ended,status:job.status,hash:job.sourceHash,channels:job.previews?.map(x=>x.id)};
  assert.equal(job.status,'success',job.error);assert.equal(job.sourceHash,report.sourceHash);
  step('Cocos 真实编译与 Devkit 试玩封装成功');
  browser=await openBrowser();
  for(const channel of ['applovin','mintegral']){
    page=await browser.newPage({viewport:{width:420,height:800},locale:'zh-CN'});
    page.on('pageerror',e=>report.pageErrors.push(e.message.slice(0,400)));
    page.on('console',msg=>{if(msg.type()==='error')console.error('预览错误 '+msg.text().slice(0,300))});
    await page.goto(base+'/api/jobs/'+job.id+'/view/'+channel);
    await waitForMedia(page,()=>{const r=window.__playcraftMediaResult;return r&&(r.errors.length||(r.imageReady&&r.audioReady&&r.metadata?.width&&r.metadata?.duration))},45000);
    const visible=await page.evaluate(()=>window.__playcraftMediaResult);
    report[channel]=visible;
    assert.deepEqual(visible.errors,[]);
    assert.equal(visible.width,256);assert.equal(visible.height,256);
    assert.equal(visible.metadata.width,256);assert.equal(visible.metadata.height,256);
    assert.ok(Math.abs(visible.metadata.duration-.75)<.08);
    assert.equal(visible.metadata.image,report.expectedMetadata.image);
    assert.equal(visible.metadata.audio,report.expectedMetadata.audio);
    assert.ok(Math.abs(visible.duration-.75)<.08,'解码音频时长不符');
    await page.waitForTimeout(200);
    await page.screenshot({path:path.join(temp,'cocos-'+channel+'.png')});
    await page.mouse.click(210,378);
    await waitForMedia(page,()=>{
      const samples=window.__playcraftMediaResult.playback,last=samples.at(-1);
      return samples.length>=5 && last.ms>=850 && !last.playing && samples.some(x=>x.playing&&x.position>0);
    },10000);
    const played=await page.evaluate(()=>window.__playcraftMediaResult);
    report[channel]=played;
    assert.ok(played.playback.some(x=>x.playing&&x.position>0),'浏览器未确认音频播放进度');
    assert.ok(played.playback.some(x=>x.ms>=850&&!x.playing),'浏览器未确认音频播放结束');
    step(channel+' 试玩载入 256×256 图片，点击后音频播放进度超过零并结束，导入副本的图片和声音 UUID 保持一致');
    await page.close();page=null;
  }
  assert.deepEqual(report.pageErrors,[]);
  assert.equal(snapshot(dir),report.sourceHash);
  step('两种试玩封装前后源文件一致，无浏览器脚本异常');
}
run().catch(async error=>{
  process.exitCode=1;report.failure=String(error.message||error);console.error(error);
  if(job){
    const log=path.join(buildDir(job.id),'build.log');
    if(fs.existsSync(log))console.log(fs.readFileSync(log,'utf8').slice(-1800));
  }
  if(page){
    report.browserResult=await page.evaluate(()=>window.__playcraftMediaResult).catch(()=>null);
    await page.screenshot({path:path.join(temp,'cocos-failure.png')}).catch(()=>{});
    console.log('运行时',report.browserResult,report.pageErrors.slice(0,4));
  }
}).finally(async()=>{
  if(browser)await browser.close();
  if(app.listening)app.stop();
  fs.writeFileSync(path.join(temp,'cocos-report.json'),JSON.stringify(report,null,2));
  if(!process.exitCode&&fs.realpathSync(path.dirname(home))===fs.realpathSync(temp)&&/^cocos-\w+$/.test(path.basename(home)))fs.rmSync(home,{recursive:true,force:true,maxRetries:4});
});
