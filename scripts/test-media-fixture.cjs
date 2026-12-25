'use strict';

// Original hand-authored fixtures for offline renderer and consent tests.
// They are never registered as built-in presets or shown as model output.
function sailboat(){
  const layers=[],add=(shape,points,fill,shade='none',stroke='none',width=0,opacity=100)=>
    layers.push({shape,points,fill,shade,stroke,width,opacity});
  const oval=(...args)=>add('ellipse',...args),poly=(...args)=>add('polygon',...args);
  const stroke=(points,color,width,opacity=100)=>add('curve',points,'none','none',color,width,opacity);
  const navy='#0b2248';
  oval([500,515,423,423],navy,'#18405d');
  oval([500,502,412,412],'#213970','#177a97','#70d6d9',8);
  oval([700,280,123,123],'#ffe385','none','none',0,9);
  oval([700,280,80,80],'#fffbe0','#ffdd8a');
  oval([672,253,75,75],'#224273','#20527b');
  add('smooth',[109,394,227,349,355,390,410,384,345,424,215,402,115,419],'#97eee6','#25afc4','none',0,20);
  for(const [x,y,r] of [[296,278,27],[205,481,18],[417,181,13],[572,259,19],[819,421,29],[761,483,11]]){
    poly([x,y-r,x+.19*r,y-.21*r,x+r,y,x+.21*r,y+.18*r,x,y+r,x-.22*r,y+.2*r,x-r,y,x-.2*r,y-.19*r],'#fffed4');
  }
  add('rect',[473,221,22,493,11],'#ffd188','#9b4e2e',navy,8);
  poly([483,223,351,239,376,262,343,293,481,265],'#ff8965','#f25050',navy,8);
  add('smooth',[509,268,630,362,730,564,680,554,520,562],'#fff9d4','#ffb767',navy,11);
  poly([512,295,542,371,567,494,722,543,669,550,515,555],'#e98a5e');
  stroke([531,296,608,365,663,444],'#fffceb',10);
  poly([452,300,445,602,210,641,290,518],'#edffff','#76d3d0',navy,12);
  poly([434,351,409,556,244,624,430,595],'#3699b2');
  stroke([314,514,368,438,414,376],'#ffffff',10,87);
  oval([553,628,99,89],'#ffd35e','none','none',0,17);
  add('rect',[515,583,76,93,17],'#fff9bb','#ffb139',navy,9);
  add('line',[507,592,553,559,599,592],'none','none',navy,15);
  stroke([529,620,530,647],'#fffef2',8);
  poly([164,660,389,657,623,645,809,590,733,730,607,794,339,803,249,760],'#20c3ba','#137688',navy,17);
  poly([181,664,419,675,662,654,800,605,775,647,638,689,315,708,208,692],'#ffdf96','#dc8954');
  stroke([171,657,382,658,609,644,806,588],'#fff1b1',15);
  for(const [x,y] of [[341,738],[440,738],[538,733],[635,715]])oval([x,y,14,14],navy,'none','#79dfdb',5);
  add('smooth',[121,731,265,771,382,772,552,793,787,724,879,690,799,770,666,854,458,893,287,843,153,779],'#39daca','#1e5c8f',navy,10);
  stroke([127,725,219,748,342,769,437,769,568,785,726,753,837,687,880,683],'#c8fff5',15);
  stroke([329,809,453,822,550,811],'#5decd8',10);
  stroke([582,831,665,812,756,768],'#c3fdfa',7);
  oval([225,804,12,8],'#a1f1ee');
  return {layers};
}
function melody(){
  const notes=[];
  function add(voice,start,len,pitch,volume=70,pan=0,to=pitch){
    notes.push({voice,start,end:Math.min(1000,start+len),pitch,to,volume,pan});
  }
  for(const [i,n] of [76,79,81,83,84,83,79,76,74,76,79,81,79,76,72].entries()){
    add('pluck',i*62.5,i===14?125:61,n,i%4===0?95:70,-23);
    if(i%2===0)add('bell',i*62.5,100,n+12,29,45);
  }
  for(const [i,chord] of [[48,55,64],[45,52,60],[43,50,59],[48,55,64]].entries()){
    add('bass',i*250,218,chord[0],50,0);
    add('pad',i*250,245,chord[1],38,-18);
    add('pad',i*250,245,chord[2],38,34);
    add('kick',i*250,73,45,36,0,32);add('hat',i*250+125,47,69,24,20);
  }
  return {category:'bgm',echo:19,notes};
}
module.exports={sailboat,melody};
