// Adapted pure rules from 99116627f5deab2c (kn, ks, ko, kl and kd).
// Match declared local resources only. Reference URIs are never requested.
import {nameOf,dirname,validPath} from './rules.js';

const channels={
  basecolor:'baseColor',base_color:'baseColor','base-color':'baseColor',albedo:'baseColor',diffuse:'baseColor',color:'baseColor',
  normal:'normal',normalmap:'normal',norm:'normal',nrm:'normal',roughness:'roughness',rough:'roughness',rgh:'roughness',
  metallic:'metallic',metalness:'metallic',metal:'metallic',ao:'occlusion',ambient_occlusion:'occlusion',
  'ambient-occlusion':'occlusion',occlusion:'occlusion',height:'height',displacement:'height',disp:'height',
  emissive:'emissive',emission:'emissive',emiss:'emissive',glow:'emissive',orm:'packed',arm:'packed',rma:'packed'
};
export const channelNames={baseColor:'基础色',normal:'法线',roughness:'粗糙度',metallic:'金属度',occlusion:'环境遮蔽',height:'高度',emissive:'自发光',packed:'组合纹理'};
const order=Object.keys(channelNames);
const texture=/\.(?:png|jpe?g|webp|avif|tga|tiff?|bmp|ktx2?|dds|hdr|exr)$/i;
export const inspectionType=path=>/\.(?:glb|gltf)$/i.test(path)?'model':texture.test(path)?'material':null;

function identify(path){
  if(!texture.test(path))return;
  const name=nameOf(path).replace(/\.[^.]+$/,'');
  const match=/^(.*?)[_. -](base[_-]?color|albedo|diffuse|color|normalmap|normal|norm|nrm|roughness|rough|rgh|metallic|metalness|metal|ambient[_-]occlusion|occlusion|ao|height|displacement|disp|emissive|emission|emiss|glow|orm|arm|rma)(?:([_. -])([1248]k|\d{3,5}))?$/i.exec(name);
  if(match?.[1])return {directory:dirname(path),stem:match[1]+(match[4]?match[3]+match[4]:''),channel:channels[match[2].toLowerCase()]};
}
export function materialGroup(path,files){
  const source=identify(path);
  if(!source)return;
  const members=[];
  for(const file of files){
    if(file.type==='directory')continue;
    const other=identify(file.path);
    if(other?.directory===source.directory && other.stem.toLowerCase()===source.stem.toLowerCase()){
      members.push({file,channel:other.channel});
    }
  }
  members.sort((a,b)=>order.indexOf(a.channel)-order.indexOf(b.channel)||a.file.path.localeCompare(b.file.path,'en'));
  return {members,name:source.stem,directory:source.directory};
}
const asArray=value=>Array.isArray(value)?value:[];
const uint=value=>Number.isSafeInteger(value)&&value>=0?value:undefined;
function dataSize(uri){
  const comma=uri.indexOf(',');
  if(comma<0)return;
  const data=uri.slice(comma+1);
  if(/;base64$/i.test(uri.slice(0,comma))){
    if(data.length%4||/[^A-Za-z0-9+/=]/.test(data)||!/^[^=]*={0,2}$/.test(data))return;
    return data.length/4*3-(data.endsWith('==')?2:Number(data.endsWith('=')));
  }
  try{return new TextEncoder().encode(decodeURIComponent(data)).byteLength;}catch{}
}
function relativePath(uri,base){
  try{
    const bare=decodeURIComponent(uri.split(/[?#]/,1)[0]);
    if(!bare||bare.startsWith('/')||/[\\\x00-\x1f]/.test(bare)||/%(?:2e|2f|5c|00)/i.test(bare))return;
    const parts=base.split('/').slice(0,-1);
    for(const part of bare.split('/')){
      if(part==='..'){if(!parts.length)return;parts.pop();}
      else if(part && part!=='.')parts.push(part);
    }
    const out=parts.join('/');
    if(validPath(out)&&!parts.some(part=>part.toLowerCase()==='.playcraft'))return out;
  }catch{}
}
function resolve(uri,base,lookup){
  if(typeof uri!=='string'||!uri||uri!==uri.trim()||/[\x00-\x1f\\]/.test(uri))return {status:'unsafe'};
  if(/^data:/i.test(uri)){
    const size=dataSize(uri);
    return size===undefined?{status:'unsafe'}:{status:'embedded',size};
  }
  const reference=uri.length>240?uri.slice(0,237)+'…':uri;
  if(/^(?:https?:\/\/|\/\/)/i.test(uri))return {status:'external',reference};
  if(/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(uri))return {status:'unsafe',reference};
  const path=relativePath(uri,base);
  if(!path)return {status:'unsafe',reference};
  const file=lookup.get(path);
  return file?{status:'present',path,reference,size:file.size}:{status:'missing',path,reference};
}

// GLB v2 starts with a 12-byte header and one required JSON chunk. Keep
// only the BIN span length, including the possible alignment padding.
function parse(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const read=offset=>view.getUint32(offset,true);
  let json=bytes,binary;
  if(bytes.byteLength>=12&&read(0)===0x46546c67){
    if(read(4)!==2 ||read(8)!==bytes.byteLength)throw Error('invalid_glb');
    for(let offset=12;offset<bytes.byteLength;){
      const length=read(offset),type=read(offset+4);
      const begin=offset+8,end=begin+length;
      if(length%4 || end>bytes.byteLength)throw Error('invalid_glb_chunk');
      if(offset===12){
        if(type!==0x4e4f534a)throw Error('missing_json');
        json=bytes.subarray(begin,end);
      }else if(type===0x004e4942&&binary===undefined)binary=length;
      offset=end;
    }
  }
  const doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(json));
  if(doc?.asset?.version!=='2.0')throw Error('invalid_model');
  return {doc,binary};
}
export function inspectModel(bytes,path,files){
  const {doc,binary}=parse(bytes);
  const buffers=asArray(doc.buffers),images=asArray(doc.images),views=asArray(doc.bufferViews);
  const index=new Map(files.filter(f=>f.type!=='directory').map(f=>[f.path,f]));
  const dependencies=[];
  for(const [i,buffer] of buffers.slice(0,1000).entries()){
    const declaredSize=uint(buffer?.byteLength);
    const info=buffer?.uri===undefined&&i===0&&declaredSize<=binary?
      {status:'embedded',size:declaredSize}:resolve(buffer?.uri,path,index);
    dependencies.push({kind:'buffer',source:'buffers['+i+']',declaredSize,...info});
  }
  for(const [i,image] of images.slice(0,1000-dependencies.length).entries()){
    let info;
    if(image?.uri===undefined&&uint(image?.bufferView)!==undefined){
      const view=views[image.bufferView],target=uint(view?.buffer);
      const length=uint(view?.byteLength),offset=view?.byteOffset===undefined?0:uint(view.byteOffset);
      const limit=uint(buffers[target]?.byteLength),buffer=dependencies[target];
      if(buffer&&target<buffers.length&&length+offset<=limit){
        info=buffer.status==='embedded'&&offset+length<=buffer.size?
          {status:'embedded',size:length}:{status:buffer.status,path:buffer.path,size:buffer.size,
            reference:'bufferViews['+image.bufferView+']',declaredSize:length};
      }
    }
    dependencies.push({kind:'image',source:'images['+i+']',...(info||resolve(image?.uri,path,index))});
  }
  const statistics=Object.fromEntries(['meshes','materials','textures','animations'].map(key=>[key,asArray(doc[key]).length]));
  const total=[...new Map(dependencies.filter(d=>d.status==='present').map(d=>[d.path,d.size])).values()].reduce((sum,value)=>sum+(value||0),0);
  return {dependencies,total,truncated:buffers.length+images.length>1000,statistics};
}
