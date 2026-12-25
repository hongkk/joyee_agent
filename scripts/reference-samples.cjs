
'use strict';
// Media for the optional image and video acceptance runs. The drawing and
// interaction come only from our bundled silent canvas fixture. No audio track.
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {captureHtml}=require('../server/reference-capture.cjs');
const html=path.resolve(__dirname,'../test/fixtures/lantern-playable.html');
const points=[[.5,.76],[.5,.5],[.5,.76],[.198,.5],[.5,.875],[.5,.76]];
const taps=points.map(([x,y],i)=>({type:'tap',x,y,atMs:400+900*i}));
const frames=[0,850,1750,2650,3550,4450,5350];
const captureOptions={width:390,height:844,actions:taps,times:frames};
// A single screenshot does not specify lamp positions. The image-only test
// follows the visible gold and red lamps even when the game shuffles them.
// This never changes the timeline used for any similarity measurement.
function chooseLamp(tap,bytes){
  const won=tap.atMs===taps[1].atMs,lose=tap.atMs===taps[3].atMs;
  if(!bytes||(!won&&!lose))return;
  const {width,height,data}=require('playwright-core/lib/utilsBundle').PNG.sync.read(bytes);
  const candidates=[.19,.5,.81].map(x=>{
    let hits=0;
    for(let i=Math.round((x-.096)*width);i<(x+.096)*width;i++)
      for(let y=Math.round(.39*height);y<.57*height;y++){
        const k=(i+width*y)*4;
        if(data[k]>215&&(won?data[k+1]>164&&data[k+2]<157:data[k+1]<150&&data[k+2]<158))hits++;
      }
    return {x,y:.48,hits};
  }).sort((a,b)=>b.hits-a.hits);
  return candidates[0].hits>=100?candidates[0]:undefined;
}
async function samples(dir,kind){
  const source=fs.readFileSync(html);
  if(kind==='html')return {name:'lantern.html',mimeType:'text/html',buffer:source};
  const results=await captureHtml(source,kind==='image'?{...captureOptions,times:[0],actions:[]}:captureOptions);
  if(kind==='image')return {name:'lantern.png',mimeType:'image/png',buffer:results.frames[0].bytes};
  const base=fs.mkdtempSync(path.join(dir,'fixture-'));
  for(const [i,f] of results.frames.entries())fs.writeFileSync(path.join(base,'frame-'+i+'.png'),f.bytes,{flag:'wx'});
  // Use the known action times instead of introducing transitions that never
  // happened in the original. Duplicating the last frame preserves its hold.
  const timeline=results.frames.map((_,i)=>'file frame-'+i+'.png\nduration '+
    (((taps[i]?.atMs||5950)-(taps[i-1]?.atMs||0))/1000)).join('\n')+'\nfile frame-6.png\n';
  fs.writeFileSync(path.join(base,'timeline.txt'),timeline,{flag:'wx'});
  const bin=path.isAbsolute(process.env.FFMPEG_PATH||'')?process.env.FFMPEG_PATH:'ffmpeg';
  execFileSync(bin,['-loglevel','error','-nostdin','-f','concat','-safe','1','-i','timeline.txt','-an','-vf','fps=20,format=yuv420p',
    '-vcodec','libx264','-preset','fast','-crf','15','-movflags','+faststart','reference.mp4'],
    {cwd:base,windowsHide:true,timeout:45000});
  return {name:'lantern.mp4',mimeType:'video/mp4',buffer:fs.readFileSync(path.join(base,'reference.mp4'))};
}
async function markVideo(page){
  await page.locator('.rf-dialog [data-times]').fill(frames.map(t=>String(t/1000)).join(', '));
  await page.locator('.rf-dialog [data-delete]').first().click();
  for(const a of taps){
    await page.locator('.rf-dialog [data-add=tap]').click();
    const dialog=page.locator('.rf-dialog');
    await dialog.locator('[data-at]').fill(String(a.atMs/1000));
    await dialog.locator('[data-coord=x]').fill(String(a.x*100));
    await dialog.locator('[data-coord=y]').fill(String(a.y*100));
    await dialog.locator('[data-done]').click();
  }
}
if(require.main===module)(async()=>{
  const root=path.resolve(__dirname,'../.local/p0-reference');
  fs.mkdirSync(root,{recursive:true});
  const dir=fs.mkdtempSync(path.join(root,'examples-'));
  for(const kind of ['html','image','video']){
    const file=await samples(dir,kind);
    fs.writeFileSync(path.join(dir,file.name),file.buffer,{flag:'wx'});
    console.log(file.name,file.buffer.length);
  }
  console.log(dir);
})().catch(e=>{console.error(e);process.exitCode=1});
module.exports={samples,markVideo,captureOptions,chooseLamp};
