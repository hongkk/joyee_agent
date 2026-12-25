'use strict';
// Local, read-only MCP 2025-06-18 implementation. The process never receives
// an engineering path, working tree, account or environment configuration.
// stdin is JSON-RPC only. A fresh process handles a single short connection.
const {createInterface}=require('node:readline');
const PROTOCOL='2025-06-18';
const modes={
  memory:{name:'memory_find',description:'在本工程通过 MCP 配置保存的设计笔记中搜索，空字符串用于列出已保存内容。'},
  docs:{name:'docs_search',description:'查阅本机 PlayCraft SDK、Cocos 交付格式及可用技能摘要。'}
};
function describe(id) {
  const item=modes[id];
  const fields={query:{type:'string',maxLength:256}};
  if(id==='memory')fields.notes={type:'string',maxLength:6000};
  return {...item,inputSchema:{type:'object',properties:fields,required:Object.keys(fields),additionalProperties:false},
    annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}};
}
function docs(){
  const {deliveryChannels}=require('./delivery-channels.cjs');
  return [
    'Cocos · 在 assets/scripts/game/GameRoot.ts 中保留 Camera、uiRoot 和序列化类名。导入同工程 sdk，检查实际脚本中的方法签名。',
    'SDK · sdk.recordPlaycraftChallengeProgress(百分比) 传入 0–100 的整数，挑战进度首次达到 25%、50%、75% 时产生对应打点。',
    'SDK · 胜利调用 sdk.playcraftRecordSuccess()，失败调用 sdk.playcraftRecordFailed()，结算调用 sdk.playcraftFinish()。以当前模板源码为准。',
    ...deliveryChannels.map(c=>[c.name,c.id,'Cocos '+c.format.toUpperCase(),c.protocol,c.maxSizeText].filter(Boolean).join(' · ')),
    ...require('../skills/catalog.json').map(s=>'技能 · '+s.title+' · '+s.id+' · '+s.description)
  ];
}
function search(id,input){
  if(!input||typeof input.query!=='string'||input.query.length>256||
    (id==='memory'&&(typeof input.notes!=='string'||input.notes.length>6000)))throw Error('bad input');
  const rows=id==='memory'?input.notes.split(/\n/).map(s=>s.trim()).filter(Boolean):docs();
  const norm=s=>s.toLowerCase().normalize('NFKC');
  const words=norm(input.query).split(/[，、。,\s]+/).filter(Boolean);
  const matches=rows.map((s,i)=>({s,i,count:words.reduce((n,w)=>n+Number(norm(s).includes(w)),0)}))
    .filter(x=>!words.length||x.count).sort((a,b)=>b.count-a.count||a.i-b.i);
  const text=matches.map(m=>m.s).join('\n').slice(0,8000)||'没有匹配项。';
  return {content:[{type:'text',text}]};
}
function serve(id){
  if(!Object.hasOwn(modes,id))throw Error('Unknown local service');
  const api=describe(id);
  let state=0;
  const lines=createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false});
  const reply=(id,value)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,...value})+'\n');
  const fail=(id,code,message)=>reply(id,{error:{code,message}});
  lines.on('line',raw=>{
    if(raw.length>48000){lines.close();return}
    let item;
    try{item=JSON.parse(raw)}catch{return fail(null,-32700,'Parse error')}
    if(!item||item.jsonrpc!=='2.0'||typeof item.method!=='string')return fail(null,-32600,'Invalid request');
    const {id:rid,method,params}=item;
    if(rid===undefined){
      if(method==='notifications/initialized'&&state===1)state=2;
      return;
    }
    if(!Number.isInteger(rid)&&typeof rid!=='string')return fail(null,-32600,'Invalid id');
    if(method==='ping')return reply(rid,{result:{}});
    if(!state&&method==='initialize'){
      state=1;
      return reply(rid,{result:{protocolVersion:PROTOCOL,capabilities:{tools:{listChanged:false}},
        serverInfo:{name:'playcraft-'+id,version:'1.0.0'}}});
    }
    if(state!==2)return fail(rid,-32002,'Not initialized');
    if(method==='tools/list')return reply(rid,{result:{tools:[api]}});
    if(method==='tools/call'){
      if(params?.name!==api.name)return fail(rid,-32602,'Unknown tool');
      try{return reply(rid,{result:search(id,params.arguments)})}
      catch{return fail(rid,-32602,'Invalid parameters')}
    }
    return fail(rid,-32601,'Method not found');
  });
}
if(require.main===module)serve(process.argv[2]);
module.exports={describe,PROTOCOL};
