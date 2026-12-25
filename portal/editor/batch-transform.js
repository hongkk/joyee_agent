// Pure conversions and task scheduling adapted from the supplied browser
// chunk 99116627f5deab2c, kN / kC / kE / kT / kz / kD / kO.
import {MAX_SELECTION,MAX_TOTAL,MAX_UPLOAD,nameOf} from './rules.js';

const INPUT_LIMIT=32*1048576;
const tooBig='输出超过 16 MiB，请降低尺寸或音频规格。';
const invalid='处理参数无效，请重新选择规格。';
const decode='浏览器无法解码此文件，请检查格式或使用其他文件。';
export const defaults={format:'image/webp',quality:.8,maxEdge:1024,sampleRate:22050,channels:1,bitDepth:16,normalize:false};
export const batchKind=path=>/\.(?:png|jpe?g|webp)$/i.test(path)?'image':
  /\.(?:wav|mp3|ogg|oga|opus|m4a|aac|flac|aiff?|weba)$/i.test(path)?'audio':null;

function check(signal){
  if(signal.aborted)throw new DOMException('已取消','AbortError');
}
export function dimensions(w,h,edge){
  if(![w,h].every(n=>Number.isInteger(n)&&n>0)||w*h>36000000)throw Error('图片尺寸无效或超过 3600 万像素，请先缩小原图。');
  if(!Number.isFinite(edge)||edge<0||edge>8192)throw Error(invalid);
  const scale=edge>0?Math.min(1,edge/Math.max(w,h)):1;
  return {width:Math.max(1,Math.round(w*scale)),height:Math.max(1,Math.round(h*scale))};
}
async function image(blob,options,signal){
  const source=URL.createObjectURL(blob),img=new Image(),canvas=document.createElement('canvas');
  try{
    img.src=source;
    try{await img.decode();}catch{throw Error(decode);}
    check(signal);
    const {width,height}=dimensions(img.naturalWidth,img.naturalHeight,options.maxEdge);
    canvas.width=width;canvas.height=height;
    const g=canvas.getContext('2d',{willReadFrequently:options.format==='image/jpeg'});
    if(!g)throw Error('浏览器无法创建画布。');
    g.drawImage(img,0,0,width,height);
    if(options.format==='image/jpeg'){
      for(let y=0;y<height;y+=128){
        check(signal);
        const data=g.getImageData(0,y,width,Math.min(128,height-y)).data;
        for(let i=3;i<data.length;i+=4){
          if(data[i]<255)throw Error('此图片含透明像素，未转为 JPEG。请选择 PNG 或 WebP 后重试。');
        }
      }
    }
    const output=await new Promise(resolve=>canvas.toBlob(resolve,options.format,options.quality));
    if(output?.type!==options.format)throw Error('浏览器未能编码图片，请尝试其他格式。');
    return output;
  }finally{img.removeAttribute('src');URL.revokeObjectURL(source);canvas.width=0;canvas.height=0;}
}
export function encodeWav(buffer,bits,normalize=false){
  const {numberOfChannels:channels,length,sampleRate}=buffer;
  if(![8,16].includes(bits)||![1,2].includes(channels))throw Error(invalid);
  const bytes=bits/8,rawSize=length*bytes*channels,padded=rawSize+rawSize%2;
  if(padded+44>MAX_UPLOAD)throw Error(tooBig);
  const bytesOut=new ArrayBuffer(44+padded),view=new DataView(bytesOut);
  const label=(at,s)=>{for(let i=0;i<s.length;i++)view.setUint8(at+i,s.charCodeAt(i));};
  const write=(at,value)=>view.setUint32(at,value,true);
  const half=(at,value)=>view.setUint16(at,value,true);
  label(0,'RIFF');write(4,36+padded);label(8,'WAVE');label(12,'fmt ');
  write(16,16);half(20,1);half(22,channels);write(24,sampleRate);write(28,sampleRate*channels*bytes);
  half(32,channels*bytes);half(34,bits);label(36,'data');write(40,rawSize);
  const samples=Array.from({length:channels},(_,i)=>buffer.getChannelData(i));
  let peak=0,offset=44;
  if(normalize)for(const values of samples)for(const value of values)if(Number.isFinite(value))peak=Math.max(peak,Math.abs(value));
  const gain=normalize && peak>0 ? .98/peak : 1;
  for(let i=0;i<length;i++)for(const values of samples){
    const sample=Math.max(-1,Math.min(1,Number.isFinite(values[i])?values[i]*gain:0));
    if(bits===8)view.setUint8(offset,Math.round((sample+1)*127.5));
    else view.setInt16(offset,Math.round(sample*(sample<0?32768:32767)),true);
    offset+=bytes;
  }
  return new Blob([bytesOut],{type:'audio/wav'});
}
async function audio(blob,options,signal){
  const {channels,sampleRate,bitDepth,normalize}=options;
  const reader=new OfflineAudioContext(1,1,sampleRate);
  let original;
  try{original=await reader.decodeAudioData(await blob.arrayBuffer());}catch{throw Error(decode);}
  check(signal);
  if(!Number.isFinite(original.duration)||original.duration<=0||original.duration>900)throw Error('音频时长无效或超过 15 分钟，请先裁剪。');
  const length=original.length;
  if(length*channels*bitDepth/8+44>MAX_UPLOAD)throw Error(tooBig);
  const target=new OfflineAudioContext(channels,length,sampleRate),node=target.createBufferSource();
  node.buffer=original;node.connect(target.destination);node.start();
  try{
    const rendered=await target.startRendering();
    check(signal);
    return encodeWav(rendered,bitDepth,normalize);
  }finally{node.disconnect();node.buffer=null;}
}
export function validateSelection(files){
  if(!files.length)throw Error('请先选择图片或音频文件。');
  if(files.length>MAX_SELECTION)throw Error('一次最多处理 24 个文件，请减少选择数量。');
  if(files.reduce((sum,f)=>sum+f.size,0)>MAX_TOTAL)throw Error('总输入超过 128 MiB，请分批处理。');
}
async function read(ui,item,signal){
  const url=ui.url('raw',{path:item.path,v:item.etag});
  const response=await fetch(url,{signal,redirect:'error',mode:'same-origin'});
  if(!response.ok)throw Error('读取文件失败，请刷新资产列表后重试。');
  if(response.headers.get('etag')!=='"'+item.etag+'"'||Number(response.headers.get('content-length'))!==item.size){
    await response.body?.cancel();
    throw Error('源文件已发生变化，请重新选择最新版本。');
  }
  return response.blob();
}
export async function batchProcess(ui,files,options,signal,notify){
  validateSelection(files);
  const {quality,maxEdge,sampleRate,channels,bitDepth,format}=options;
  if(!['image/png','image/jpeg','image/webp'].includes(format)||!Number.isFinite(quality)||quality<.1||quality>1||
    !Number.isFinite(maxEdge)||maxEdge<0||maxEdge>8192||![16000,22050,44100,48000].includes(sampleRate)||
    ![1,2].includes(channels)||![8,16].includes(bitDepth))throw Error(invalid);
  const rows=files.map(source=>({source,status:'pending'}));
  const update=()=>notify(rows);
  let outputBytes=0;
  update();
  for(let i=0;i<rows.length;i++){
    const item=rows[i],source=item.source,type=batchKind(source.path);
    try{
      check(signal);
      if(!type)throw Error('暂不支持批量处理此类型，请选择 PNG、JPEG、WebP 或音频文件。');
      if(source.size>INPUT_LIMIT)throw Error('原文件超过 32 MiB，未进行处理。');
      item.status='loading';update();
      const input=await read(ui,source,signal);check(signal);
      item.status='processing';update();
      const output=await (type==='image'?image:audio)(input,options,signal);check(signal);
      if(output.size>MAX_UPLOAD)throw Error(tooBig);
      if(outputBytes+output.size>MAX_TOTAL)throw Error('成功输出总量已达到 128 MiB，请保存已有结果后分批处理。');
      outputBytes+=output.size;
      const ext=type==='audio'?'wav':format==='image/jpeg'?'jpg':format.slice(6);
      const name=nameOf(source.path).replace(/\.[^.]+$/,'')+'-processed.'+ext;
      item.output={name,blob:output,source:source.path,tool:type==='image'?'batchImage':'batchAudio'};
      item.status='completed';
    }catch(error){
      if(signal.aborted){
        for(const rest of rows.slice(i))rest.status='cancelled';
        update();return rows;
      }
      item.status='failed';item.error=error.message||'此文件处理失败，其他文件会继续处理。';
    }
    update();
  }
  return rows;
}
