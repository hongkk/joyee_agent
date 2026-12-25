'use strict';
// Small numbered proof sheets for the model. The project always gets the full,
// validated source pixels, never one of these thumbnails. Same 0-based indices
// as the browser grid, module tools and import manifest.
const {PNG,jpegjs}=require('playwright-core/lib/utilsBundle');
const digits=['111101101101111','010110010010111','111001111100111','111001111001111',
  '101101111001001','111100111001111','111100111101111','111001001001001','111101111101111','111101111001111'];
const BOX=94,COLS=10,ROWS=8,STEP=COLS*ROWS;
function drawIndex(out,x,y,index){
  for(const d of String(index)){
    for(let k=0;k<15;k++){
      if(digits[d][k]!=='1')continue;
      for(let dx=0;dx<2;dx++)for(let dy=0;dy<2;dy++)
        out.data.writeUInt32BE(0xe5edffff,((y+Math.floor(k/3)*2+dy)*out.width+x+(k%3)*2+dx)*4);
    }
    x+=8;
  }
}
function read(t){
  if(t.mime==='image/png')return PNG.sync.read(t.bytes,{checkCRC:true});
  if(t.mime==='image/jpeg')return jpegjs.decode(t.bytes,{useTArray:true,tolerantDecoding:false,maxMemoryUsageInMB:96,maxResolutionInMP:16});
}
function catalogs(textures,limit=4){
  const result=[];
  let left=48*1024*1024;
  for(let start=0;start<textures.length&&result.length<limit&&left>0;start+=STEP){
    const end=Math.min(start+STEP,textures.length),rows=Math.ceil((end-start)/COLS);
    const out=new PNG({width:COLS*BOX,height:rows*BOX});
    for(let p=0;p<out.data.length;p+=4)out.data.writeUInt32BE(0x172139ff,p);
    let used=0;
    for(let i=start;i<end;i++){
      const n=i-start,t=textures[i],x=n%COLS*BOX,y=Math.floor(n/COLS)*BOX;
      drawIndex(out,x+6,y+BOX-14,i);
      if(!Number.isSafeInteger(t.width*t.height)||t.width*t.height>left)continue;
      let img;
      try{left-=t.width*t.height;img=read(t)}catch{continue}
      if(!img||img.width!==t.width||img.height!==t.height)continue;
      const scale=Math.min((BOX-8)/img.width,(BOX-21)/img.height);
      const w=Math.max(1,Math.round(img.width*scale)),h=Math.max(1,Math.round(img.height*scale));
      for(let j=0;j<BOX-18;j++)for(let k=0;k<BOX-4;k++){
        const p=((y+2+j)*out.width+x+2+k)*4;
        const bg=((j>>3)^(k>>3))&1?95:115;
        const col=k-Math.floor((BOX-4-w)/2),row=j-Math.floor((BOX-18-h)/2);
        if(col<0||row<0||col>=w||row>=h){
          out.data.fill(bg,p,p+3);
        }else{
          const idx=(Math.floor((row+.5)*img.height/h)*img.width+Math.floor((col+.5)*img.width/w))*4;
          const a=img.data[idx+3]/255;
          for(let c=0;c<3;c++)out.data[p+c]=Math.round(img.data[idx+c]*a+bg*(1-a));
        }
      }
      used++;
    }
    if(used)result.push({first:start,last:end-1,bytes:PNG.sync.write(out,{deflateLevel:5,filterType:4})});
  }
  return result;
}
module.exports={catalogs};
