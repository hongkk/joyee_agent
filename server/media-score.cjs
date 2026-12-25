'use strict';

// The design protocol intentionally has no free-form strings, scripts, paths,
// markup, text, tool invocations or URLs. Validate again at the renderer.
const {assert}=require('./project.cjs');
const {deflateSync,inflateSync}=require('node:zlib');
const shapes=['ellipse','rect','polygon','smooth','line','curve'];
const voices=['sine','triangle','square','saw','bell','pluck','bass','pad','kick','snare','hat','noise'];
const colorPattern='^(?:#[0-9a-fA-F]{6}|none)$';
const colorRE=new RegExp(colorPattern);
const number=(minimum,maximum)=>({type:'number',minimum,maximum});
const array=(items,minItems,maxItems)=>({type:'array',items,minItems,maxItems});
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const choice=list=>({type:'string',enum:[...list]});
const color=()=>({type:'string',pattern:colorPattern});
function mediaKind(kind){
  assert(kind==='image'||kind==='audio','仅支持图片和音频设计');
}
function designSchema(kind){
  mediaKind(kind);
  return kind==='image'?object({layers:array(object({
    shape:choice(shapes),points:array(number(-500,1500),4,96),fill:color(),shade:color(),stroke:color(),
    width:number(0,80),opacity:number(0,100)
  }),1,96)}):object({category:choice(['bgm','sfx']),echo:number(0,60),notes:array(object({
    voice:choice(voices),start:number(0,999),end:number(1,1000),pitch:number(12,120),to:number(12,120),
    volume:number(1,100),pan:number(-100,100)
  }),1,160)});
}
function designInstructions(kind){
  mediaKind(kind);
  const head='仅输出符合 schema 的原创 JSON 设计，无注释、脚本、外链或文件路径。';
  return head+(kind==='image'?
    '透明画布，独立的 x、y 坐标都从左上角 0 到右下角 1000，允许少量越界。layers 从后景到前景。ellipse 的 points 为 [中心x,中心y,正半径x,正半径y]，rect 为 [左,上,正宽,正高,非负圆角半径]。polygon 直线闭合，smooth 圆滑闭合，至少 3 点。line 折线和 curve 圆滑曲线均为开放描边，至少 2 点。后四者用扁平坐标 [x1,y1,x2,y2,...]，最多 48 点。fill 为填色，shade 为底部渐变色，无渐变填 none。stroke 为描边色，width 为描边宽度。颜色用 #RRGGBB 或 none。开放曲线必须有描边。opacity 是百分比。构图清楚，用 12–35 层搭配轮廓、中间调、投影与局部高光，保留边缘安全区，图标主体外透明。':
    'category 选 sfx 音效或 bgm 音乐。echo 为回声百分比 0–60。notes 可同时发声，start 和 end 为成品总时长的千分位，0 开始，1000 结束，end 必须大于 start。pitch 和 to 是起止 MIDI 音高（60=中央 C，69=440Hz），固定音高时相同，不同时连续滑音。volume 是力度 1–100，pan 声像 -100 左、0 中、100 右。voice 可选 '+voices.join('、')+'。音效要有清晰起音、变化和尾韵，音乐用对齐拍点的旋律、和声、低音与适度打击乐，避免音符过密。');
}
function plain(value,keys,where){
  assert(value&&typeof value==='object'&&!Array.isArray(value)&&
    (Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null)&&
    Reflect.ownKeys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k)&&
      Object.hasOwn(Object.getOwnPropertyDescriptor(value,k),'value')),where+'含有缺失或未知字段');
}
function bounded(value,min,max,where){
  assert(Number.isFinite(value)&&value>=min&&value<=max,where+' 超出 '+min+'–'+max+' 范围');
  return value;
}
function list(value,min,max,where,read){
  assert(Array.isArray(value)&&value.length>=min&&value.length<=max&&Reflect.ownKeys(value).length===value.length+1,
    where+' 数量必须在 '+min+'–'+max+' 之间');
  const clean=[];
  for(let i=0;i<value.length;i++){
    const d=Object.getOwnPropertyDescriptor(value,i);
    assert(d&&Object.hasOwn(d,'value'),where+' 数据不完整');
    clean.push(read(d.value,i));
  }
  return clean;
}
function layer(raw,index){
  const at='图层 '+(index+1)+' ';
  plain(raw,['shape','points','fill','shade','stroke','width','opacity'],at);
  const {shape,fill,shade,stroke,width,opacity}=raw;
  assert(shapes.includes(shape),at+'类型不支持');
  assert([fill,shade,stroke].every(c=>typeof c==='string'&&c.length<=7&&colorRE.test(c)),at+'颜色必须为 #RRGGBB 或 none');
  bounded(width,0,80,at+'描边宽度');bounded(opacity,0,100,at+'不透明度');
  const points=list(raw.points,4,96,at+'坐标',v=>bounded(v,-500,1500,at+'坐标'));
  if(shape==='ellipse')assert(points.length===4&&points[2]>0&&points[3]>0,at+'椭圆需要中心点和两个正半径');
  else if(shape==='rect')assert(points.length===5&&points[2]>0&&points[3]>0&&points[4]>=0,at+'圆角矩形需要左上角、正宽高和非负圆角');
  else{
    const open=shape==='line'||shape==='curve';
    assert(points.length%2===0&&points.length>=(open?4:6),at+'坐标必须由足够的 x,y 对组成');
    assert(!open||stroke!=='none'&&width>0,at+'开放路径需要描边');
  }
  return {shape,points,fill,shade,stroke,width,opacity};
}
function note(raw,index){
  const at='音符 '+(index+1)+' ';
  plain(raw,['voice','start','end','pitch','to','volume','pan'],at);
  const {voice,start,end,pitch,to,volume,pan}=raw;
  assert(voices.includes(voice),at+'音色不支持');
  bounded(start,0,999,at+'开始时间');bounded(end,1,1000,at+'结束时间');
  assert(end>start,at+'结束时间应晚于开始时间');
  bounded(pitch,12,120,at+'起始音高');bounded(to,12,120,at+'结束音高');
  bounded(volume,1,100,at+'音量');bounded(pan,-100,100,at+'声像');
  return {voice,start,end,pitch,to,volume,pan};
}
function readDesign(kind,raw){
  mediaKind(kind);
  if(kind==='image'){
    plain(raw,['layers'],'图像设计');
    return {layers:list(raw.layers,1,96,'图层',layer)};
  }
  plain(raw,['category','echo','notes'],'音频设计');
  const {category,echo}=raw;
  assert(category==='bgm'||category==='sfx','音频分类不支持');
  return {category,echo:bounded(echo,0,60,'回声'),notes:list(raw.notes,1,160,'音符',note)};
}
// Keep adopted designs separate from shared asset metadata. The project task
// list exposes just a flag. Only the explicit download reads numeric layers.
function archiveDesign(design){
  const bytes=Buffer.from(JSON.stringify(design),'utf8');
  assert(bytes.length<=320*1024,'设计稿过大，无法归档');
  return deflateSync(bytes,{level:6}).toString('base64');
}
function restoreDesign(task){
  assert(task?.source==='agent'&&task.settings?.engine==='codex-design'&&typeof task.drawing==='string','未找到该设计稿',404);
  assert(task.drawing.length<=480*1024,'设计稿归档异常',409);
  let raw;
  try{
    const json=inflateSync(Buffer.from(task.drawing,'base64'),{maxOutputLength:320*1024});
    raw=JSON.parse(json.toString('utf8'));
  }catch{assert(false,'设计稿归档已损坏',409)}
  const {kind,settings:{width,height,duration}}=task;
  return {kind,...(kind==='image'?{width,height}:{duration}),design:readDesign(kind,raw)};
}
module.exports={designSchema,designInstructions,readDesign,archiveDesign,restoreDesign};
