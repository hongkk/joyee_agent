'use strict';
// Test process only. All model turns wait for the test to resolve or cancel them.
const { randomUUID }=require('node:crypto');
const assert=require('node:assert/strict');
function controlledTransport() {
  const model='chat-ui-isolated-fixture';
  const rows=[],notes=[];
  let enabled=true;
  return {
    rows,notes,
    status:()=>({installed:true,authenticated:enabled,version:'browser-fixture',models:[{id:model,name:'浏览器隔离测试',efforts:['low','medium','high'],image:true}],defaultModel:model,
      error:enabled?'':'隔离夹具 · 尚未登录'}),
    async inspect(retry){if (retry) enabled=true;return this.status();},
    offline(){enabled=false;},
    async steer(key,message){assert.ok(rows.some(row=>row.key===key&&!row.done));notes.push({key,message});},
    async run({key,input,signal,onEvent,callTool,tools}) {
      const data=input(true);
      const uid=randomUUID();
      onEvent({type:'thread',threadId:'fixture-thread-'+key.split('/').at(-1),model,fresh:true});
      onEvent({type:'turn',turnId:uid});
      onEvent({type:'tokens',last:{totalTokens:412},total:{inputTokens:430,outputTokens:28,totalTokens:458},modelContextWindow:4096});
      const file='assets/scripts/game/GameRoot.ts';
      if (tools.some(t=>t.name==='read_file')) await callTool('read_file',{path:file,startLine:1,endLine:2});
      return new Promise((resolve,reject)=>{
        const row={uid,key,input:data,done:false,
          delta(answer){onEvent({type:'delta',text:JSON.stringify({answer}).slice(0,-2)});},
          finish(value={}) {
            if (row.done) return;
            row.done=true;
            signal.removeEventListener('abort',abort);
            resolve({text:JSON.stringify({answer:'本地界面测试完成',changes:[],question:'',playtest:[],build:false,...value})});
          },
        };
        function abort() {if (row.done) return;row.done=true;reject(new Error('任务在测试中停止')); }
        signal.addEventListener('abort',abort,{once:true});
        rows.push(row);
        if (signal.aborted) abort();
      });
    },
    release(){},stop(){},
  };
}
module.exports={controlledTransport};
