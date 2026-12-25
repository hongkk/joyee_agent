'use strict';
const os=require('node:os'),fs=require('node:fs');
const {setTimeout:sleep}=require('node:timers/promises');
const {home}=require('./project.cjs');
const {randomUUID}=require('node:crypto');
const instance=randomUUID().slice(0,8);
let pending,state;
function sample(){
  const info=os.cpus();
  let idle=0,total=0;
  for(const {times} of info){idle+=times.idle;total+=times.user+times.sys+times.nice+times.idle+times.irq}
  return {total,idle,logical:info.length};
}
function meter(used,total) {
  if(!Number.isFinite(used)||!Number.isFinite(total)||total<=0)return null;
  const clean=Math.max(0,Math.min(used,total));
  return {used:clean,total,percent:Math.round(1000*clean/total)/10};
}
async function measure(){
  const a=sample();await sleep(280);
  const b=sample(),elapsed=b.total-a.total;
  let disk=null;
  try{const f=fs.statfsSync(home);disk=meter((f.blocks-f.bavail)*f.bsize,f.blocks*f.bsize)}catch{}
  return {instance,at:Date.now(),uptime:Math.floor(process.uptime()),os:os.platform(),arch:os.arch(),
    cpu:elapsed>0?meter(b.logical*(1-(b.idle-a.idle)/elapsed),b.logical):null,
    memory:meter(os.totalmem()-os.freemem(),os.totalmem()),disk};
}
function getResources(){
  if(state&&Date.now()-state.at<1000)return Promise.resolve(state);
  if(!pending)pending=measure().then(data=>state=data).finally(()=>{pending=null});
  return pending;
}
module.exports={getResources};
