'use strict';
// Only for newly rendered animation frames. The source page PNGs are never
// transcoded. Preserve transparent edges in premultiplied colour space.
const {deflateSync,crc32}=require('node:zlib');
function chunk(type,buf){
  const c=Buffer.alloc(12+buf.length);c.writeUInt32BE(buf.length);c.write(type,4);buf.copy(c,8);
  c.writeUInt32BE(crc32(c.subarray(4,-4)),8+buf.length);return c;
}
function pack(width,height,palette,indices){
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=3;
  const plte=Buffer.alloc(3*palette.length),trns=Buffer.alloc(palette.length);
  for(let i=0;i<palette.length;i++){
    const p=palette[i];plte.set(p.slice(0,3),i*3);trns[i]=p[3];
  }
  const raw=Buffer.alloc((width+1)*height);
  for(let j=0;j<height;j++)raw.set(indices.subarray(j*width,(j+1)*width),j*(width+1)+1);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),chunk('PLTE',plte),chunk('tRNS',trns),chunk('IDAT',deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))]);
}
function stats(colors){
  let n=0,sum=[0,0,0,0],sq=[0,0,0,0];
  for(const c of colors){
    n+=c.n;for(let k=0;k<4;k++){sum[k]+=c[k]*c.n;sq[k]+=c[k]*c[k]*c.n;}
  }
  let peak=-1,axis=-1;
  for(let k=0;k<4;k++){
    const score=(sq[k]-sum[k]*sum[k]/n)*(k===3?1.5:1);
    if(score>peak){peak=score;axis=k;}
  }
  return {colors,peak:colors.length===1?-1:peak,axis,sum,n};
}
function quantize(image,budget,N=256){
  const {width,height,data}=image;
  if(width*height>100000||budget.colors<=0)return null;
  const source=[],pal=new Map();
  for(let i=0; i<width*height;i++){
    const j=i*4,key=data.readUInt32LE(j),a=data[j+3];
    if(!a)continue;
    let c=pal.get(key);
    if(!c){if(--budget.colors<0||pal.size>=18000)return null; c=[data[j]*a/255,data[j+1]*a/255,data[j+2]*a/255,a];c.n=0;pal.set(key,c);}
    c.n++;source[i]=c;
  }
  if (!pal.size) return null;
  let boxes=[stats(Array.from(pal.values()))];
  while(boxes.length+1<N){
    const i=boxes.reduce((bi,v,idx,ar)=>v.peak>ar[bi].peak?idx:bi,0),box=boxes[i];
    if(box.peak<=0)break;
    const {axis,colors,n,sum}=box;
    colors.sort((a,b)=>a[axis]-b[axis]);
    let count=0,pos=0,bestS=-1,best=-1,total=sum[axis];
    for (let k=0;k<colors.length-1;k++){
      count+=colors[k].n;pos+=colors[k][axis]*colors[k].n;
      if(colors[k][axis]===colors[k+1][axis])continue;
      const score=pos*pos/count+(total-pos)*(total-pos)/(n-count);
      if(score>bestS){bestS=score;best=k;}
    }
    if(best<0){box.peak=-1;continue;}
    boxes[i]=stats(colors.slice(0,best+1));
    boxes.push(stats(colors.slice(best+1)));
  }
  for(let round=0;round<2;round++){
    const centers=boxes.map(b=>b.sum.map(v=>v/b.n));
    const next=centers.map(()=>[]);
    for(const c of pal.values()){
      let min=Infinity,idx=0;
      for(let k=0;k<centers.length;k++){
        const m=centers[k],dr=c[0]-m[0],dg=c[1]-m[1],db=c[2]-m[2],da=c[3]-m[3];
        const dist=dr*dr+dg*dg+db*db+da*da*1.5;
        if(dist<min){min=dist;idx=k;}
      }
      next[idx].push(c);
    }
    boxes=next.filter(m=>m.length).map(stats);
  }
  const palette=[[0,0,0,0]];
  let pixels=0,error=0;
  boxes.sort((a,b)=>a.sum[3]/a.n-b.sum[3]/b.n||b.n-a.n);
  for(const b of boxes){
    const a=b.sum[3],index=palette.length;
    const average=b.sum.map(v=>v/b.n);
    for(const c of b.colors){
      c.index=index;
      pixels+=c.n;
      for(let j=0;j<4;j++)error+=c.n*(c[j]-average[j])**2;
    }
    palette.push([Math.round(b.sum[0]*255/a),Math.round(b.sum[1]*255/a),Math.round(b.sum[2]*255/a),Math.round(a/b.n)]);
  }
  if(error>pixels*4*(4.5**2))return null;
  const indices=Buffer.alloc(width*height);
  for(let i=0;i<source.length;i++)if(source[i])indices[i]=source[i].index;
  return pack(width,height,palette,indices);
}

module.exports={quantize};
