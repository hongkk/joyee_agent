'use strict';
// Runs before npm. Check the local installation itself so that the desktop
// will never accidentally start against a dependency in a parent folder.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const lock=require('../package-lock.json');
function issues(){
  const missing=[];
  for(const [name,spec] of Object.entries(lock.packages)){
    if(!name||spec.optional)continue;
    try{
      const installed=JSON.parse(fs.readFileSync(path.join(root,name,'package.json'),'utf8'));
      if(installed.version===spec.version)continue;
    }catch{}
    missing.push(name+'@'+spec.version);
  }
  for(const entry of ['fflate','typescript','@playcraft/adsdk/cjs','@playcraft/ads-tracking',
    '@playcraft/devkit/core/artifacts/emit','playwright-core','dompurify','lucide','zod',
    'diff','three','yaml','json5','marked','monaco-editor/min/vs/loader.js']){
    try{if(require.resolve(entry).startsWith(path.join(root,'node_modules')+path.sep))continue}catch{}
    missing.push(entry);
  }
  return missing;
}
if(require.main===module){
  const list=issues();
  if(list.length){
    console.error('需要安装或修复的依赖共 '+list.length+' 项，包括 '+list.slice(0,4).join('、'));
    process.exitCode=1;
  }
}
module.exports={issues};
