'use strict';
const fs=require('node:fs');
const path=require('node:path');

// The shared helper has no project inputs, reference code or engine dependencies.
function kit(){
  const source=fs.readFileSync(path.join(__dirname,'../templates/helpers/DiscWorld.ts'),'utf8');
  const description=[
    "import { DiscWorld } from './DiscWorld'; const w = new DiscWorld({gravityY,step,iterations,maxSubSteps}); 所有配置可选，y 向上，秒，向下的重力取负值。",
    'w.disc(x,y,r,{vx?,vy?,mass?,friction?,restitution?}?) 返回可读写的圆盘 {x,y,r,vx,vy,mass,enabled,...}，默认质量 r²。',
    'w.segment(ax,ay,bx,by,radius=0) 和 w.top(cx,y,width) 返回双面线段，可 set(ax,ay,bx,by)、move(dx,dy)、rotate(px,py,增量弧度) 或设 enabled。w.contour([[x,y],...],closed=false,radius=0) 返回线段数组。',
    'w.update(dt,afterStep?) 返回固定步数，每步后调用 afterStep(h)，可连续移动障碍；高速运动按半径细分并限位，超预算丢弃积压。用 w.discs 的坐标同步显示。',
    'w.count(cx,cy,width,height) 按圆心在矩形内计数，也可 w.count(d=>条件)，只计 enabled。'
  ].join('\n');
  return {file:'DiscWorld',module:'./DiscWorld',path:'assets/scripts/game/DiscWorld.ts',source,description};
}
module.exports={kit};
