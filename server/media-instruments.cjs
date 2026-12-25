'use strict';

// Bounded, deterministic stereo synthesis. No SoundFonts, filesystem inputs,
// sample URLs, native plugins, scripts or commands are read from a score.
const {assert}=require('./project.cjs');
const rate=44100,tau=2*Math.PI;
const frequency=midi=>440*2**((midi-69)/12);
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
function pcm(left,right){
  const bytes=Buffer.alloc(44+left.length*4);
  bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);
  bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(2,22);
  bytes.writeUInt32LE(rate,24);bytes.writeUInt32LE(rate*4,28);bytes.writeUInt16LE(4,32);
  bytes.writeUInt16LE(16,34);bytes.write('data',36);bytes.writeUInt32LE(bytes.length-44,40);
  let peak=0,dcL=0,dcR=0;
  for(let i=0;i<left.length;i++){
    dcL+=(left[i]-dcL)*.0018;dcR+=(right[i]-dcR)*.0018;
    left[i]-=dcL;right[i]-=dcR;
    peak=Math.max(peak,Math.abs(left[i]),Math.abs(right[i]));
  }
  assert(peak>.00001,'设计未产生可用声音，请延长音符时值或提高力度');
  const gain=1.25/peak,scale=29300/Math.tanh(1.25);
  const fade=Math.min(rate*.009,Math.floor(left.length/10));
  for(let i=0,pos=44;i<left.length;i++,pos+=4){
    const tail=clamp((left.length-1-i)/fade,0,1),amp=scale*tail*tail*(3-2*tail);
    bytes.writeInt16LE(Math.round(amp*Math.tanh(left[i]*gain)),pos);
    bytes.writeInt16LE(Math.round(amp*Math.tanh(right[i]*gain)),pos+2);
  }
  return bytes;
}
// Smooth discontinuities of swept saw and square oscillators.
function blep(phase,step){
  if(phase<step){const x=phase/step;return x+x-x*x-1}
  if(phase>1-step){const x=(phase-1)/step;return x*x+x+x+1}
  return 0;
}
function renderNote(n,left,right,index){
  const start=Math.round(n.start*left.length/1000),count=Math.round(n.end*left.length/1000)-start;
  if(count<3)return;
  const kind=n.voice;
  const pan=(n.pan+100)*Math.PI/400,gain=n.volume/100;
  const L=gain*Math.cos(pan),R=gain*Math.sin(pan);
  let step=frequency(n.pitch)/rate;
  const glide=2**((n.to-n.pitch)/(12*count));
  const attack=Math.max(1,Math.min(count*.22,rate*(kind==='pad'?.090:kind==='bass'?.007:kind==='noise'?.012:
    kind==='hat'||kind==='kick'||kind==='snare'?.0006:kind==='bell'||kind==='pluck'?.0014:.0035)));
  const release=Math.max(1,Math.min(count*.35,rate*(kind==='pad'?.20:kind==='bell'?.09:kind==='pluck'?.055:.026)));
  let seed=(index+1)*1640531527|0,low=0,lower=0,phase=0;
  for(let i=0;i<count;i++,step*=glide){
    const t=i/rate,u=i/count;
    const a=clamp(i/attack,0,1),r=clamp((count-1-i)/release,0,1);
    const env=(a*a*(3-2*a))*(r*r*(3-2*r));
    const rad=tau*phase,sin=Math.sin(rad);
    let sample;
    switch(kind){
      case 'sine':sample=sin;break;
      case 'triangle':sample=2/Math.PI*Math.asin(sin);break;
      case 'square':{
        const q=phase%1;
        sample=.72*((q<.5?1:-1)+blep(q,step)-blep((q+.5)%1,step));
        break;
      }
      case 'saw':{
        const q=phase%1;
        sample=2*q-1-blep(q,step);break;
      }
      case 'bell':{
        const a=Math.exp(-(u*1.7+t*1.7));
        sample=.73*sin*a;
        if(step<.22)sample+=.28*Math.sin(rad*2.006)*a*a;
        if(step<.16)sample+=.18*Math.sin(rad*2.721)*a**3;
        if(step<.10)sample+=.08*Math.sin(rad*4.16)*a**5;
        break;
      }
      case 'pluck':{
        const a=Math.exp(-t*3.4-u*1.4);
        sample=.70*sin*a;
        if(step<.225)sample+=.3*Math.sin(rad*2.001)*a*a;
        if(step<.15)sample+=.19*Math.sin(rad*3.004)*a**3;
        if(step<.09)sample+=.10*Math.sin(rad*5.007)*a**5;
        break;
      }
      case 'bass':
        sample=(.88*sin+(step<.22?.25*Math.sin(2*rad)*Math.exp(-t*9):0))*(.77+.23*Math.exp(-t*8));break;
      case 'pad':
        sample=(.48*sin+.25*Math.sin(rad*.996)+.25*Math.sin(rad*1.004)+
          (step<.22?.13*Math.sin(rad*2.001):0))*(.94+.06*Math.cos(t*9));break;
      case 'kick':
        sample=sin*Math.exp(-7*t-2.6*u);
        if(step<.15)sample+=.13*Math.sin(rad*2)*Math.exp(-70*t);
        break;
      case 'snare':
      case 'noise':
      case 'hat':{
        seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
        const noise=seed/2147483648;
        low+=(noise-low)*(kind==='hat'?.61:kind==='snare'?.085:clamp(step*12,.026,.985));
        lower+=(low-lower)*.018;
        if(kind==='snare')sample=(.68*(noise-low)+.36*sin*Math.exp(-33*t))*Math.exp(-11*t-1.7*u);
        if(kind==='hat')sample=(noise-low)*.88*Math.exp(-18*t-2.4*u);
        if(kind==='noise')sample=(low-lower)*1.7;
        break;
      }
      default:assert(false,'未知合成音色');
    }
    left[start+i]+=L*sample*env;right[start+i]+=R*sample*env;
    phase+=kind==='kick'?Math.min(.4,step*(1+2.2*Math.exp(-t*64))):step;
  }
}
function perform(duration,design){
  assert(Number.isFinite(duration)&&duration>=.08&&duration<=16,'音频长度必须在 0.08–16 秒之间');
  const count=Math.round(duration*rate);
  const budget=design.notes.reduce((sum,n)=>sum+Math.round((n.end-n.start)/1000*count),0);
  assert(budget<=14*rate*16,'总音符时长过长，请缩短延音或减少重叠声部');
  const left=new Float32Array(count),right=new Float32Array(count);
  design.notes.forEach((n,i)=>renderNote(n,left,right,i));
  if(design.echo){
    const delay=Math.round(Math.min(.23,duration*(design.category==='bgm'?.09375:.185))*rate);
    const feedback=design.echo/100;
    let lowL=0,lowR=0;
    for(let i=delay;i<count;i++){
      lowL+=.49*(left[i-delay]-lowL);lowR+=.49*(right[i-delay]-lowR);
      left[i]+=lowR*feedback;right[i]+=lowL*feedback;
    }
  }
  return pcm(left,right);
}
module.exports={perform};
