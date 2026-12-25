'use strict';
// Slice the original Cocos System.register stream on module boundaries. Work on
// text only, in the budgeted parser worker, never load the JS as a Node module.
const {sha}=require('./project.cjs');
const MiB=1024*1024;
const visible=(v,n=160)=>String(v||'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,' ').slice(0,n).toWellFormed();
const irrelevant=/(?:^|\/)(?:cc(?:\.js)?|_virtual_cc[-.].*|system\.bundle\.js|polyfills\.bundle\.js|.*(?:AdapterSDK|AnalyticsSDK|rollupPluginModLoBabelHelpers|debug-view-runtime-control|vconsole|super_html_playable)\.[cm]?[jt]s)$/i;
function plain(value){
  // Drop encoded blobs and likely local paths in debug symbols. No network calls.
  return String(value).replace(/[\w+/=-]{350,}/g,t=>'[编码数据已省略 '+t.length+']')
    .replace(/(?:[a-zA-Z]:[\\/]+(?:Users|Documents and Settings)[\\/]+|\/(?:home|Users)\/)[^/"'\\\s]+/g,'<user>')
    .replace(/\b(?:[a-z0-9_.-]+(?:token|password|secret|api_?key))\s*[:=]\s*["'][^"'\n]{7,500}["']/gi,'[敏感值省略]')
    .replace(/\u0000/g,' ').toWellFormed();
}
function rank(name,body){
  let score=0;
  if(/(?:Game|Board|Level|Play|Grid|Role|Actor|Puzzle|Controller|Chess|Match|Battle|Stage|Piece|Item|Block|关卡|棋盘|合并)/i.test(name))score+=30;
  if(/(?:Config|Data|Map|Check|Physics|Move|Drag|Touch|Timer|Win|Fail)/i.test(name))score+=14;
  if(/(?:Audio|Music|Debug|Sdk|Payment|Install|Download|AdApi|Http|Statistics|Fps|Track)/i.test(name))score-=60;
  const hits=new Set();
  for(const m of body.matchAll(/\b(?:onTouch\w*|touch\w*|merge\w*|drag\w*|combine\w*|check\w*|swap\w*|collision\w*|nextLevel|nextStage|finish\w*|showGuide\w*|gameOver|startGame|checkWin|onClick|initBoard|score\w*|timeLimit|countdown|resetGame)\b/gi)){
    hits.add(m[0].toLowerCase());
    if(hits.size>=35)break;
  }
  return score+hits.size*4+(body.length>600?3:0);
}
function modules(scripts=[]){
  let budget=4*MiB,scan=12*MiB;
  const out=[],seen=new Set();
  for(const file of scripts.slice(0,384)){
    const path=visible(file.path,300),text=file.text;
    if(!path||typeof text!=='string'||irrelevant.test(path)||!text||/^(?:assets\/internal|cocos-js|node_modules|src\/(?:chunks|polyfills\.|system\.))/i.test(path))continue;
    if(text.length>scan)continue;
    scan-=text.length;
    const matches=[];
    for(const m of text.matchAll(/\bSystem\s*\.\s*register\s*\(\s*["']([^"'\n\r]{1,330})["']/g)){
      matches.push({name:m[1],start:m.index});
      if(matches.length===513)break;
    }
    if(!matches.length)matches.push({name:path,start:0});
    for(const [i,m] of matches.slice(0,512).entries()){
      const name=visible(m.name.split('/').pop(),110);
      if(!name||irrelevant.test(name))continue;
      const end=matches[i+1]?.start??text.length,bytes=end-m.start;
      if(bytes<=0||bytes>3*MiB)continue;
      const raw=text.slice(m.start,end), signature=sha(raw);
      if(seen.has(signature))continue;
      seen.add(signature);
      const body=plain(raw.slice(0,768*1024));
      out.push({name,path,offset:m.start,length:bytes,truncated:bytes>768*1024,priority:rank(name,body),
        digest:signature,text:body});
      if(out.length>=512)break;
    }
    if(out.length>=512||scan<1)break;
  }
  const kept=[];
  for(const m of out.sort((a,b)=>b.priority-a.priority||a.offset-b.offset)){
    const size=Buffer.byteLength(m.text);
    if(size>budget||kept.length>=220)continue;
    budget-=size;
    kept.push(m);
  }
  return kept;
}
function moduleSections(scripts){
  return modules(scripts).map(({name,path,offset,length,priority,truncated,digest,text})=>({
    name:'[模块] '+name,text,gameModule:{name,path,offset,length,priority,truncated,digest}
  }));
}
function indexSections(sections){
  const scripts=[];
  sections.forEach((s,section)=>{
    if(!s.gameModule)return;
    scripts.push({...s.gameModule,section,size:s.text.length});
  });
  return scripts;
}
module.exports={moduleSections,indexSections,modules,plain,visible};
