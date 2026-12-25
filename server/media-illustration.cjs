'use strict';

// Scan-convert only validated numeric geometry. Open paths get round joins and
// caps. Horizontal coverage is integrated exactly and subrows smooth curves.
const {assert}=require('./project.cjs');
const TAU=Math.PI*2;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function rgb(hex){
  if(hex==='none')return null;
  const n=parseInt(hex.slice(1),16);
  return [n>>>16,n>>>8&255,n&255];
}
function geometry(layer,w,h){
  const {shape,points:p}=layer;
  const open=shape==='line'||shape==='curve';
  const points=[];
  function add(x,y){
    const last=points.at(-1);
    if(!last||last[0]!==x||last[1]!==y)points.push([x,y]);
  }
  const X=w/1000,Y=h/1000;
  if(shape==='ellipse'){
    const a=p[2]*X,b=p[3]*Y,steps=clamp(Math.ceil(5*Math.sqrt(Math.max(a,b))),24,192);
    for(let i=0;i<steps;i++)add(p[0]*X+Math.cos(TAU*i/steps)*a,p[1]*Y+Math.sin(TAU*i/steps)*b);
  }else if(shape==='rect'){
    const x=p[0]*X,y=p[1]*Y,a=p[2]*X,b=p[3]*Y;
    const r=Math.min(p[4]*Math.min(X,Y),a/2,b/2);
    if(!r){add(x,y);add(x+a,y);add(x+a,y+b);add(x,y+b)}
    else{
      const n=clamp(Math.ceil(Math.sqrt(r)*1.4),3,40);
      for(let i=0;i<4;i++){
        const cx=i===0||i===3?x+r:x+a-r,cy=i<2?y+r:y+b-r;
        for(let j=0;j<=n;j++){
          const t=(i+2+j/n)*Math.PI/2;
          add(cx+Math.cos(t)*r,cy+Math.sin(t)*r);
        }
      }
    }
  }else{
    const source=[];
    for(let i=0;i<p.length;i+=2)source.push([p[i]*X,p[i+1]*Y]);
    if(shape==='smooth'||shape==='curve'){
      const n=source.length;
      const at=i=>source[open?clamp(i,0,n-1):(i+n)%n];
      for(let i=0;i<(open?n-1:n);i++){
        const a=at(i-1),b=at(i),c=at(i+1),d=at(i+2);
        const steps=clamp(Math.ceil(1.35*Math.sqrt(Math.hypot(c[0]-b[0],c[1]-b[1]))),4,24);
        // Uniform Catmull–Rom goes through each supplied anchor.
        for(let j=0;j<steps;j++){
          const t=j/steps,t2=t*t,t3=t2*t;
          const A=(-t+2*t2-t3)/2,B=(2-5*t2+3*t3)/2,C=(t+4*t2-3*t3)/2,D=(-t2+t3)/2;
          add(a[0]*A+b[0]*B+c[0]*C+d[0]*D,a[1]*A+b[1]*B+c[1]*C+d[1]*D);
        }
      }
      if(open)add(...source.at(-1));
    }else for(const pair of source)add(...pair);
  }
  return {points,open};
}
function edgesOf(points,open,r){
  const edges=[];
  for(let i=0;i<points.length-(open?1:0);i++){
    const [x,y]=points[i],[u,v]=points[(i+1)%points.length],dx=u-x,dy=v-y;
    const length=Math.hypot(dx,dy);
    if(length<1e-7)continue;
    edges.push({x,y,u,v,dx,dy,slope:dy?dx/dy:0,lo:Math.min(y,v),hi:Math.max(y,v),rLen:r*length});
  }
  return edges;
}
// The row buffer contains differences. A span's interior contributes one
// constant step regardless of width. Edge pixels retain fractional coverage.
function span(row,a,b,w){
  a=Math.max(a,0);b=Math.min(b,w);
  if(b<=a)return;
  const i=Math.floor(a),j=Math.floor(b);
  row[i]+=1-(a-i);row[i+1]+=a-i;
  row[j]-=1-(b-j);row[j+1]-=b-j;
}
function scan(y,edges,points,r,w,fill,stroke,hits,intervals){
  hits.length=0;intervals.length=0;
  for(const e of edges){
    if(fill&&e.lo<=y&&y<e.hi)hits.push(e.x+(y-e.y)*e.slope);
    if(!r||y<e.lo-r||y>e.hi+r)continue;
    // Intersect the finite line strip with this subrow.
    if(e.dy===0){
      intervals.push([Math.min(e.x,e.u),Math.max(e.x,e.u)]);
      continue;
    }
    const x=e.x+(y-e.y)*e.slope,rad=e.rLen/Math.abs(e.dy);
    let a=x-rad,b=x+rad;
    if(e.dx===0){if(y<e.lo||y>e.hi)continue}
    else{
      const t=e.dy/e.dx;
      const x1=e.x-(y-e.y)*t,x2=e.u-(y-e.v)*t;
      a=Math.max(a,Math.min(x1,x2));b=Math.min(b,Math.max(x1,x2));
    }
    if(b>a)intervals.push([a,b]);
  }
  if(fill){
    hits.sort((a,b)=>a-b);
    for(let i=1;i<hits.length;i+=2)span(fill,hits[i-1],hits[i],w);
  }
  if(!r)return;
  for(const [x,cy] of points){
    const d=y-cy;
    if(Math.abs(d)>=r)continue;
    const radius=Math.sqrt(r*r-d*d);
    intervals.push([x-radius,x+radius]);
  }
  intervals.sort((a,b)=>a[0]-b[0]);
  let left=0,right=0;
  for(const [a,b] of intervals){
    if(a>right){span(stroke,left,right,w);left=a;right=b}
    else right=Math.max(right,b);
  }
  span(stroke,left,right,w);
}
function illustrate(w,h,design){
  assert(Number.isInteger(w)&&Number.isInteger(h)&&w>=16&&h>=16&&w<=1024&&h<=1024,'设计稿尺寸超出限制');
  const samples=Math.max(w,h)<=256?8:4;
  const pixels=new Float32Array(4*w*h);
  const fill=new Float64Array(w+2),stroke=new Float64Array(w+2),hits=[],intervals=[];
  let budget=145e6;
  for(const layer of design.layers){
    const {points,open}=geometry(layer,w,h);
    const ink=rgb(layer.stroke),top=open?null:rgb(layer.fill),base=rgb(layer.shade)||top;
    const r=ink?layer.width*Math.min(w,h)/2000:0,opacity=layer.opacity/100;
    if(!opacity||!top&&!r)continue;
    const xs=points.map(v=>v[0]),ys=points.map(v=>v[1]);
    const topY=Math.min(...ys),bottomY=Math.max(...ys);
    const left=Math.max(0,Math.floor(Math.min(...xs)-r)),right=Math.min(w,Math.ceil(Math.max(...xs)+r));
    const start=Math.max(0,Math.floor(topY-r)),stop=Math.min(h,Math.ceil(bottomY+r));
    if(right<=left||stop<=start)continue;
    const edges=edgesOf(points,open,r);
    if(!edges.length&&!r)continue;
    budget-=(stop-start)*((right-left)+samples*points.length*(r?2:1));
    assert(budget>=0,'设计稿图层过密，请减少长曲线或降低分辨率');
    for(let y=start;y<stop;y++){
      fill.fill(0);stroke.fill(0);
      for(let j=0;j<samples;j++)scan(y+(j+.5)/samples,edges,points,r,w,top?fill:null,stroke,hits,intervals);
      const t=clamp((y+.5-topY)/Math.max(.01,bottomY-topY),0,1);
      const fr=top?top[0]+(base[0]-top[0])*t:0;
      const fg=top?top[1]+(base[1]-top[1])*t:0;
      const fb=top?top[2]+(base[2]-top[2])*t:0;
      let f=0,s=0;
      for(let x=left,i=(y*w+left)*4;x<right;x++,i+=4){
        f+=fill[x];s+=stroke[x];
        const coverage=clamp(s/samples,0,1);
        const a=opacity*clamp(f/samples,0,1)*(1-coverage),b=opacity*coverage;
        if(a+b<=1e-6)continue;
        const keep=1-a-b;
        pixels[i]=fr*a+(ink?ink[0]*b:0)+keep*pixels[i];
        pixels[i+1]=fg*a+(ink?ink[1]*b:0)+keep*pixels[i+1];
        pixels[i+2]=fb*a+(ink?ink[2]*b:0)+keep*pixels[i+2];
        pixels[i+3]=a+b+keep*pixels[i+3];
      }
    }
  }
  const out=new Uint8ClampedArray(4*w*h);
  let visible=0;
  for(let i=0;i<pixels.length;i+=4){
    const alpha=pixels[i+3];
    if(alpha<1/510)continue;
    out[i]=pixels[i]/alpha;out[i+1]=pixels[i+1]/alpha;out[i+2]=pixels[i+2]/alpha;
    out[i+3]=alpha*255;visible++;
  }
  assert(visible>0,'设计稿未在画布内绘制可见图形，请调整描述');
  return out;
}
module.exports={illustrate};
