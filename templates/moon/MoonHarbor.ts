import { Node, Graphics, Label, Color, UITransform, view, BlockInputEvents } from 'cc';
import { sdk } from '../platform/playcraft-adsdk';
import { EventsGlobal, GameEvents } from '../core/GameEvents';

const gold = 0xffda83, ivory = 0xfff2c6, ink = 0x101c42;
const xs = [187.5, 562.5];
const sin = Math.sin;
function rgb(c: number, a = 255): Color {
  return new Color(c >> 16, (c >> 8) & 255, c & 255, Math.round(a));
}
function node(parent: Node, name: string, x = 0, y = 0, w = 750, h = 1334): Node {
  const n = new Node(name);
  n.layer = parent.layer;
  parent.addChild(n);
  n.setPosition(x, y, 0);
  n.addComponent(UITransform).setContentSize(w, h);
  return n;
}
// Illustration coordinates are measured from the top left of the design frame.
class Art {
  readonly g: Graphics;
  constructor(parent: Node, name: string) {
    this.g = node(parent, name).addComponent(Graphics);
  }
  box(x: number, y: number, w: number, h: number, c: number, r = 0, a = 255): void {
    const g = this.g;
    g.fillColor = rgb(c, a);
    if (r) g.roundRect(x - 375, 667 - y - h, w, h, r);
    else g.rect(x - 375, 667 - y - h, w, h);
    g.fill();
  }
  oval(x: number, y: number, rx: number, ry: number, c: number, a = 255): void {
    const g = this.g;
    g.fillColor = rgb(c, a);
    g.ellipse(x - 375, 667 - y, rx, ry);
    g.fill();
  }
  poly(c: number, p: number[], a = 255): void {
    const g = this.g;
    g.fillColor = rgb(c, a);
    g.moveTo(p[0] - 375, 667 - p[1]);
    for (let i = 2; i < p.length; i += 2) g.lineTo(p[i] - 375, 667 - p[i + 1]);
    g.close(); g.fill();
  }
  star(x: number, y: number, s: number, c: number, a = 255): void {
    this.poly(c, [x,y-s*1.5,x+s*.22,y-s*.25,x+s,y,x+s*.22,y+s*.25,x,y+s*1.5,x-s*.22,y+s*.25,x-s,y,x-s*.22,y-s*.25], a);
  }
  glow(x: number, y: number, radius: number, c: number, a: number): void {
    for (let i = 6; i > 0; i--) this.oval(x,y,radius*i/6,radius*i/6,c,a);
  }
  fade(y: number, end: number, from: number, to: number): void {
    const a = rgb(from), b = rgb(to);
    for (let i = 0; i < 72; i++) {
      const t = i / 71;
      const mix = (u: number, v: number) => Math.round(u + (v-u)*t);
      this.box(-2, y + (end-y)*i/72, 754, (end-y)/72+1, (mix(a.r,b.r)<<16) | (mix(a.g,b.g)<<8) | mix(a.b,b.b));
    }
  }
}

type Phase = 'home' | 'sail' | 'won' | 'lost';
export class MoonHarbor {
  private frame: Node;
  private fx: Art;
  private lights: Art;
  private boat: Node;
  private hud: Node;
  private header: Label;
  private shadow: Label;
  private hint: Label;
  private meter: Art;
  private start: Node;
  private retry: Node;
  private install: Node;
  private targets: Node[] = [];
  private phase: Phase = 'home';
  private count = 0;
  private time = 0;
  private elapsed = 0;
  private boatX = 375;
  private boatY = 927;
  private seed = 712;
  private width = 0;
  private height = 0;
  constructor(root: Node, private first: () => void) {
    this.frame = node(root, 'MoonHarbor');
    this.background(new Art(this.frame, 'Indigo sky and tidal bay'));
    this.fx = new Art(this.frame, 'Starlight and ripples');
    const shore = new Art(this.frame, 'Twin beacons');
    xs.forEach((x, i) => this.tower(shore, x, i));
    this.lights = new Art(this.frame, 'Signal');
    this.boat = this.sailboat();
    this.hud = node(this.frame, 'Voyage');
    this.shadow = this.text(this.hud, '', 80, 294, 0x11153e);
    this.header = this.text(this.hud, '', 80, 288, ivory);
    this.hint = this.text(this.hud, '', 32, 385, 0xd4f5f4);
    this.meter = new Art(this.hud, 'Route');
    xs.forEach((x,i) => {
      const target = node(this.hud, i ? 'Right tower' : 'Left tower', x-375, 667-765, 324, 408);
      target.on(Node.EventType.TOUCH_END, () => this.choose(i));
      this.targets.push(target);
    });
    this.start = this.button('开始航行', 1014, true, () => {
      if (this.phase !== 'home') return;
      this.first(); this.begin();
    });
    this.retry = this.button('再试一次', 934, true, () => {
      if (!this.ended()) return;
      sdk.playcraftRetry(); this.begin();
    });
    this.install = this.button('下载', 1094, false, () => {
      if (this.ended()) sdk.playcraftInstall();
    });
    this.refresh(); this.update(0);
  }
  private random(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }
  private text(parent: Node, value: string, size: number, y: number, c: number, width = 710): Label {
    const n = node(parent, 'Caption', 0, 667-y, width, size+30);
    const l = n.addComponent(Label);
    l.fontSize = size; l.lineHeight = size+12;
    l.overflow = Label.Overflow.SHRINK;
    l.horizontalAlign = Label.HorizontalAlign.CENTER;
    l.verticalAlign = Label.VerticalAlign.CENTER;
    l.isBold = size >= 40; l.color = rgb(c); l.string = value;
    return l;
  }
  private button(title: string, y: number, warm: boolean, action: () => void): Node {
    const n = node(this.hud, title, 0, 667-y, 448, 116);
    const p = new Art(n, 'Enamel');
    p.box(148,615,454,119,0x08172f,58,180);
    p.box(151,609,448,114,warm ? 0xb77336 : 0x246c83,56);
    p.box(151,609,448,106,warm ? ivory : 0x9ce7df,52);
    p.box(155,613,440,98,warm ? 0xffcf71 : 0x12365b,48);
    p.box(166,617,418,43,warm ? 0xffe09a : 0x224966,21);
    for (const x of [212,538]) p.star(x,662,10,warm ? 0xb67939 : gold);
    this.text(n,title,42,663,warm ? ink : ivory,310);
    n.addComponent(BlockInputEvents);
    n.on(Node.EventType.TOUCH_START, () => n.setScale(.97,.97,1));
    n.on(Node.EventType.TOUCH_CANCEL, () => n.setScale(1,1,1));
    n.on(Node.EventType.TOUCH_END, () => { n.setScale(1,1,1); action(); });
    return n;
  }
  private ended(): boolean { return this.phase === 'won' || this.phase === 'lost'; }
  private begin(): void {
    this.phase = 'sail'; this.count = 0; this.elapsed = 0;
    this.boatX = 375; this.boatY = 927;
    this.refresh();
  }
  private choose(side: number): void {
    if (this.phase !== 'sail') return;
    this.elapsed = 0;
    if (side !== this.count % 2) this.phase = 'lost';
    else {
      this.count++;
      sdk.recordPlaycraftChallengeProgress(Math.floor(this.count * 100 / 6));
      if (this.count === 6) this.phase = 'won';
    }
    this.refresh();
    if (!this.ended()) return;
    if (this.phase === 'won') sdk.playcraftRecordSuccess();
    else sdk.playcraftRecordFailed();
    sdk.playcraftFinish();
    EventsGlobal.emit(GameEvents.gameEnd);
  }
  private refresh(): void {
    const home = this.phase === 'home', sailing = this.phase === 'sail';
    this.start.active = home;
    this.retry.active = this.install.active = this.ended();
    this.targets.forEach(n => n.active = sailing);
    this.header.string = this.shadow.string = home ? '月 港 点 灯' : sailing ? '引 航 之 夜' : this.phase === 'won' ? '航 行 胜 利' : '航 行 失 败';
    this.hint.string = home ? '循着灯火，送小船归港' : sailing ? `点击发光的${this.count % 2 ? '右' : '左'}塔    ${this.count} / 6` : this.phase === 'won' ? '六盏航灯点亮，小船平安到港' : `点错灯塔，已完成 ${this.count} / 6`;
    const p = this.meter; p.g.clear();
    if (home) {
      p.box(248,447,104,2,gold,0,135); p.box(398,447,104,2,gold,0,135); p.star(375,448,11,gold);
    } else {
      p.box(225,449,300,3,0x85aeca,0,145);
      for (let i=0;i<6;i++) {
        const x = 225+60*i;
        p.oval(x,450,14,14,ink); p.oval(x,450,11,11,i<this.count ? gold : 0x6f92b7);
        if (i>=this.count) p.oval(x,450,7,7,0x23366a);
        else p.star(x,450,6,ivory);
      }
    }
    this.animateLights();
  }
  private background(p: Art): void {
    p.fade(-2,420,0x080f36,0x293875);
    p.fade(420,688,0x293875,0x757bad);
    for (let i=0;i<155;i++) {
      const x=this.random()*750, y=this.random()*600;
      if (x>110 && x<640 && y>228 && y<470) continue;
      const r=.7+this.random()*1.6;
      p.oval(x,y,r,r,i%3 ? 0xbad8ff : ivory,100+this.random()*155);
    }
    p.glow(375,143,132,gold,10);
    // A single crescent silhouette with two offset curved edges.
    const g=p.g;
    g.fillColor=rgb(ivory); g.moveTo(18,590);
    g.bezierCurveTo(-69,596,-92,484,-14,463);
    g.bezierCurveTo(24,451,61,474,67,508);
    g.bezierCurveTo(10,472,-48,548,18,590); g.close(); g.fill();
    p.star(413,129,13,gold); p.star(452,88,5,ivory);
    for (let i=0;i<12;i++) {
      const x=this.random()*750, y=480+this.random()*148;
      p.oval(x,y,35+this.random()*105,3+this.random()*6,0xbac5ef,19);
    }
    p.poly(0x414d84,[0,538,72,576,135,561,258,639,310,616,424,663,510,598,537,601,676,526,750,554,750,700,0,700]);
    p.poly(0x273c70,[0,589,61,606,154,652,227,635,339,676,430,676,557,626,613,643,750,569,750,700,0,700]);
    for(let i=0;i<53;i++) {
      const x=i*15, h=10+this.random()*31+Math.abs(x-375)*.09;
      const y=695-h;
      p.box(x,y,16,h,0x1a315e); p.poly(0x1a315e,[x-2,y,x+8,y-9,x+18,y]);
      if(i%3) p.box(x+5,y+6,4,6,gold,1,190);
    }
    p.fade(690,950,0x318b99,0x105272);
    p.fade(950,1337,0x105272,0x0a183d);
    p.box(0,690,750,3,0xacf3dc,0,139);
    for(let i=0;i<185;i++) {
      const x=this.random()*750, y=695+this.random()*638;
      const w=7+this.random()*(22+(y-690)*.13);
      p.poly(i%3 ? 0x7fe2db : 0x062349,[x-w,y,x,y-1.7,x+w*.3,y,x-w*.4,y+2],22+this.random()*48);
    }
    for(let i=0;i<36;i++) {
      const y=696+i*6.6, w=8+this.random()*(26+i*1.7);
      p.box(375-w/2+(this.random()-.5)*(35+i*2),y,w,2+this.random()*2,ivory,1,125-i*2);
    }
    for(const side of [0,1]) {
      const x=(v:number) => side ? 750-v : v;
      p.poly(0x0b193a,[x(0),1178,x(54),1209,x(81),1255,x(152),1262,x(216),1335,x(0),1335]);
      p.poly(0x173453,[x(0),1178,x(54),1209,x(81),1255,x(24),1226]);
      for(let i=0;i<8;i++) {
        const base=i*13, y=1245+i*10;
        p.poly(0x0a203c,[x(base),y,x(base-9),y-64-this.random()*56,x(base+10),y-29,x(base+19),y]);
      }
    }
  }
  private tower(p: Art, x: number, side: number): void {
    const s = side ? -1 : 1;
    const shape = (c:number, pts:number[], a=255) => p.poly(c,pts.map((v,i)=>i%2 ? v : x+v*s),a);
    const rect = (dx:number,y:number,w:number,h:number,c:number,r=0) => p.box(x+dx,y,w,h,c,r);
    p.oval(x,884,136,12,0x72d2c6,90);
    shape(0x0c2146,[-205,784,-148,802,-93,839,-34,824,55,832,106,852,132,886,-205,886]);
    shape(0x27496a,[-205,784,-148,802,-93,839,-116,850,-171,828]);
    shape(0x42607a,[-98,845,-49,824,58,830,107,852,35,844,-36,850]);
    shape(0x1f395d,[35,844,107,852,132,886,71,870]);
    shape(0x829fc0,[-34,656,34,656,62,836,-62,836]);
    shape(0xd9e1d7,[-17,656,34,656,62,836,-22,836]);
    shape(0xffefc8,[19,656,34,656,62,836,35,836]);
    shape(0x99435a,[-41,700,41,700,47,738,-47,738]);
    shape(0xe37360,[-19,700,41,700,47,738,-20,738]);
    shape(0xff9b6f,[24,700,41,700,47,738,29,738]);
    shape(0x23375b,[-35,662,35,662,38,679,-38,679],130);
    rect(-66,827,132,14,0x18284b,4); rect(-62,824,124,6,0x627b99,3);
    rect(-15,781,30,44,0x29375b,12); rect(-15,801,30,23,0x29375b);
    rect(-8,790,16,17,0xffbc67,6); rect(-1,790,2,18,ink);
    rect(-9,744,18,27,ink,8); rect(-5,748,10,18,gold,5);
    rect(-8,677,16,20,ink,7); rect(-4,681,8,12,gold,4);
    rect(-50,653,100,13,ink,4); rect(-55,647,110,8,0x536b8b,3);
    rect(-36,591,72,55,ink,4); rect(-30,598,60,44,0x34577b,2);
    rect(-24,601,12,37,0x6086a2,2); rect(12,601,12,37,0x6086a2,2);
    for(let i=-2;i<=2;i++) rect(i*25-1.5,629,3,20,ink);
    rect(-52,628,104,4,ink,2); rect(-46,587,92,10,ink,3);
    shape(0x873748,[-45,587,0,545,45,587]);
    shape(0xe16757,[-17,587,0,545,45,587]);
    shape(0xffac73,[0,545,45,587,31,587]);
    rect(-3,521,6,31,ink,2); p.oval(x,521,6,6,gold);
    shape(0xf48264,[2,524,39,530,2,541]);
    rect(-47,586,94,4,gold,2);
    for(let i=0;i<3;i++) {
      const dx = s*(-108-i*25), y=836-i*9;
      p.poly(0x112644,[x+dx-15,y,x+dx,y-52-i*8,x+dx+15,y]);
    }
  }
  private sailboat(): Node {
    const n=node(this.frame,'Little voyager');
    const p=new Art(n,'Sails');
    p.oval(375,673,78,8,0x072746,145);
    p.oval(375,672,62,4,0x73e3d6,150);
    p.box(372,562,5,94,ink,2);
    p.poly(0xff9169,[376,562,413,570,376,577]);
    p.poly(0xffebbb,[369,577,369,643,322,643,342,625]);
    p.poly(0xefaa62,[369,577,369,643,357,643]);
    p.poly(0xffce84,[381,591,424,640,381,640]);
    p.poly(0xfff3d2,[381,591,409,640,381,640]);
    p.poly(0x122043,[307,646,438,646,416,669,332,669]);
    p.poly(0xad4e45,[318,653,429,653,421,661,326,661]);
    p.box(308,645,131,5,gold,2);
    p.glow(418,638,21,gold,30); p.oval(418,638,5,6,ivory);
    return n;
  }
  private animateLights(): void {
    const p=this.lights, t=this.time; p.g.clear();
    xs.forEach((x,i) => {
      const active = this.phase==='sail' && this.count%2===i;
      const lit = active || this.phase==='home' || this.phase==='won';
      if (!lit) return;
      const pulse = .5+.5*sin(t*3.7+i);
      const end = i ? 275 : 475;
      const y = 739+24*sin(t*1.35+i);
      p.poly(0xffe39b,[x,603,end,y-68,end,y+55,x,637],active ? 60 : 22);
      p.poly(ivory,[x,611,end,y-30,end,y+5,x,630],active ? 45 : 18);
      p.glow(x,620,(active ? 131 : 84)+pulse*13,0xffb536,active ? 31 : 18);
      p.box(x-30,598,60,44,0xffad35,3);
      p.box(x-23,600,46,40,ivory,3);
      p.box(x-16,599,3,43,0xce8233); p.box(x+13,599,3,43,0xce8233);
      p.oval(x,619,10,17,0xffffeb);
      if(active) {
        const h=490+sin(t*4)*7;
        p.poly(gold,[x-23,h,x,h+13,x+23,h,x,h+29]);
        p.star(x-69,584+sin(t*3)*8,10,ivory);
        p.star(x+74,642+sin(t*3+2)*8,8,gold);
        p.glow(x,752,79,gold,12);
      }
      for(let j=0;j<12;j++) {
        const w=15+20*(1+sin(j*4+t*2));
        p.box(x-w/2+sin(t*1.7+j*14)*18,892+j*9,w,3,gold,1,(active ? 180 : 95)*(1-j/13));
      }
    });
    if(this.count>0 && this.elapsed<.55 && this.phase!=='lost') {
      const f=this.elapsed/.55, x=xs[(this.count-1)%2];
      for(let i=0;i<10;i++) {
        const a=i*Math.PI/5;
        p.star(x+Math.cos(a)*(40+85*f),620+sin(a)*(40+85*f)-25*f,7*(1-f),ivory,255*(1-f));
      }
    }
  }
  update(dt: number): void {
    const vis=view.getVisibleSize();
    if(vis.width!==this.width || vis.height!==this.height) {
      this.width=vis.width; this.height=vis.height;
      this.frame.setScale(vis.width/750,vis.height/1334,1);
    }
    dt=Math.min(dt,.08); this.time+=dt; this.elapsed+=dt;
    const t=this.time, p=this.fx; p.g.clear();
    for(let i=0;i<24;i++) {
      const x=25+(i*137)%700, y=40+(i*91)%490;
      if(x>125 && x<625 && y>215 && y<470) continue;
      p.star(x,y,4+2*sin(t*1.8+i*5),i%3 ? ivory : 0xacebff,165+85*sin(t*1.8+i*5));
    }
    for(let i=0;i<43;i++) {
      const x=(i*173)%750+sin(t+i)*14, y=704+(i*97)%597;
      const w=13+(1+sin(t*1.6+i*5))*16;
      p.box(x-w/2,y+sin(t*1.3+i)*2,w,2.6,0x9ff6e5,1,68+45*sin(i*3+t));
    }
    const goalX = this.count>0 && this.count<6 ? 375+(this.count%2 ? -49 : 49) : 375;
    const goalY = this.phase==='lost' ? 822 : 927-this.count*33;
    const k=1-Math.exp(-5*dt);
    this.boatX+=(goalX-this.boatX)*k; this.boatY+=(goalY-this.boatY)*k;
    const scale=1-this.count*.052;
    this.boat.setScale(scale,scale,1);
    this.boat.setPosition(this.boatX-375+sin(t*1.18)*5,667-this.boatY+sin(t*2.2)*4,0);
    this.boat.angle=sin(t*1.65)*2.6;
    this.animateLights();
  }
}
