import {
  _decorator,
  Component,
  Node,
  Sprite,
  SpriteFrame,
  Texture2D,
  UITransform,
  view,
  EventTouch,
  Vec3,
} from 'cc';
import { sdk } from '../platform/playcraft-adsdk';
// PlayCraft Jelly bindings v1
import { THEME_DATA as jellyData, THEME_I18N_OVERRIDE as jellyLabels } from '../platform/theme.generated';
const jellyDefaults: Record<string, [string, string]> = {
  prompt: ['点击相连的同色果冻', 'Tap matching jellies'],
  nudge: ['试试相邻的同色果冻', 'Try adjacent matches'],
  moves: ['剩余 {moves} 步', '{moves} moves'],
  success: ['挑战成功！', 'You win!'],
  failure: ['再试一次', 'Try again'],
  score: ['已消除 {score} 颗果冻', 'Popped {score} jellies'],
  download: ['立即下载', 'Download'],
  retry: ['再玩一次', 'Play again'],
};
// The isolated preview can supply temporary values without writing project files.
// Ordinary builds keep the source constants and compiled theme.
function jellyDraft() {
  return (globalThis as any).__PLAYCRAFT_LOCAL_JELLY_DRAFT__;
}
function jellyTrialNumber(key: string, fallback: number, max: number): number {
  const value = jellyDraft()?.[key];
  return Number.isInteger(value) && value > 0 && value <= max ? value : fallback;
}
function jellyTrialBoard(fallback: number[]): number[] {
  const cells = jellyDraft()?.cells;
  return Array.isArray(cells) && cells.length === fallback.length &&
    cells.every(cell => Number.isInteger(cell) && cell >= 0 && cell < 5) ? cells : fallback;
}
function jellyText(key: string, value = 0) {
  const win = globalThis as any;
  const lang = new URLSearchParams(win.location?.search || '').get('lng') || 'zh';
  const base = lang.split(/[-_]/)[0];
  const id = 'jelly_' + key;
  const rows = win.__PLAYCRAFT_THEME_I18N_OVERRIDE__?.[id] || jellyLabels[id] || {};
  const sentence = jellyDraft()?.labels?.[key] ?? rows[lang] ?? rows[base] ?? jellyDefaults[key][base === 'zh' ? 0 : 1];
  return String(sentence).replace(/\{(?:moves|score)\}/g, String(value));
}
function jellySetting(section: string, key: string) {
  const live = (globalThis as any).__PLAYCRAFT_THEME_DATA__;
  return jellyDraft()?.data?.[section]?.[key] ?? live?.[section]?.[key] ??
    (jellyData[section] as Record<string, unknown> | undefined)?.[key];
}
function jellyColor(key: string, original: number, fallback: string) {
  const n = jellySetting('visual', key);
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 0xffffff || n === original) return fallback;
  return '#' + n.toString(16).padStart(6, '0');
}
function jellyInk() {
  const value = jellySetting('visual', 'textColor');
  return typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value) ? value : '#fff';
}
function jellyHints() {
  return jellySetting('gameplay', 'enableHints') !== false;
}
function jellyGuide(grid: number[], width: number) {
  // Keep the original opening demonstration when possible. Edited boards
  // highlight an actual connected group, including after a retry.
  let best: number[] = [];
  const used = new Set<number>();
  for (const start of [20, ...grid.map((_, i) => i)]) {
    if (used.has(start)) continue;
    const region = [start];
    used.add(start);
    for (const i of region) {
      const next = [i - width, i + width];
      if (i % width) next.push(i - 1);
      if (i % width < width - 1) next.push(i + 1);
      for (const j of next) {
        if (!used.has(j) && grid[j] === grid[start]) {
          region.push(j);
          used.add(j);
        }
      }
    }
    if (region.length > 1 && region.length > best.length) best = region;
    if (start === 20 && best.length >= 4) return best;
  }
  return best;
}
// End PlayCraft Jelly bindings
const { ccclass } = _decorator;

type Brush = CanvasRenderingContext2D;
type Particle = { x: number; y: number; vx: number; vy: number; r: number; color: string };
const SIDE = 6,
  GOAL = 28,
  TURNS = 12;
const colors = [
  ['#ff9ac8', '#ff448e', '#c42272', '#91245e'], // berry
  ['#fff693', '#ffc629', '#f88b13', '#c45b30'], // lemon
  ['#80ffff', '#22d3ff', '#1593e3', '#2352af'], // blue
  ['#d5ff8a', '#76e741', '#33bb51', '#158960'], // lime
  ['#e8b3ff', '#b66aff', '#8f45eb', '#602eb1'], // grape
];
const level = [
  0, 0, 2, 1, 1, 3, 0, 2, 2, 1, 4, 4, 3, 1, 4, 4, 4, 2, 3, 3, 0, 0, 1, 2, 2, 3, 0, 0, 1, 1, 2, 1, 1, 3, 4, 0,
];

function rect(
  c: Brush,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string | CanvasGradient
) {
  const a = Math.min(w / 2, h / 2, r);
  c.beginPath();
  c.moveTo(x + a, y);
  c.arcTo(x + w, y, x + w, y + h, a);
  c.arcTo(x + w, y + h, x, y + h, a);
  c.arcTo(x, y + h, x, y, a);
  c.arcTo(x, y, x + w, y, a);
  c.closePath();
  c.fillStyle = fill;
  c.fill();
}
function oval(c: Brush, x: number, y: number, rx: number, ry: number, t: string, rot = 0) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
  c.fillStyle = t;
  c.fill();
}
function grad(c: Brush, y1: number, y2: number, ...stops: string[]) {
  const g = c.createLinearGradient(0, y1, 0, y2);
  stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
  return g;
}
function word(
  c: Brush,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string | CanvasGradient,
  edge = '',
  weight = 6
) {
  c.font = '1000 ' + size + 'px "Arial Black","Microsoft YaHei",Arial,sans-serif';
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  if (edge) {
    c.lineWidth = weight;
    c.strokeStyle = edge;
    c.strokeText(text, x, y + 1, 485);
  }
  c.fillStyle = color;
  c.fillText(text, x, y + 1, 485);
}
function star(c: Brush, x: number, y: number, r: number, angle = 0) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5 - Math.PI / 2,
      d = i % 2 ? r * 0.55 : r;
    c.lineTo(Math.cos(a) * d, Math.sin(a) * d);
  }
  c.closePath();
  c.lineJoin = 'round';
  c.strokeStyle = '#de7124';
  c.lineWidth = r * 0.19;
  c.stroke();
  c.fillStyle = grad(c, -r, r, '#fffba7', '#ffda1b', '#ffa217');
  c.fill();
  oval(c, -r * 0.18, -r * 0.38, r * 0.13, r * 0.19, '#fffbc1', 0.6);
  c.restore();
}
function shine(c: Brush, x: number, y: number, r: number) {
  c.save();
  c.translate(x, y);
  c.beginPath();
  for (let i = 0; i < 4; i++) {
    c.moveTo(0, -r);
    c.quadraticCurveTo(1, -1, r, 0);
    c.lineTo(0, 0);
    c.closePath();
    c.rotate(Math.PI / 2);
  }
  c.fillStyle = '#fffef5';
  c.fill();
  c.restore();
}
function candy(id: number, variant: number) {
  const paper = document.createElement('canvas');
  paper.width = paper.height = 160;
  const c = paper.getContext('2d')!;
  c.translate(80, 80);
  c.scale(1.6, 1.6);
  const k = colors[id],
    r = [27, 30, 23, 29, 24][id];
  rect(c, -48, -44, 96, 94, r + 2, 'rgba(24,11,88,.45)');
  rect(c, -47, -46, 94, 93, r, k[3]);
  rect(c, -45, -45, 90, 88, r, grad(c, -45, 39, k[0], k[1], k[2]));
  rect(c, -43, -43, 86, 77, r - 1, grad(c, -43, 33, k[0], k[1], k[1]));
  c.save();
  c.globalAlpha = 0.44;
  rect(c, -36, -39, 72, 38, 18, grad(c, -40, -6, 'white', k[0], k[1]));
  c.restore();
  oval(c, -26, -31, 10, 5, '#fff', -0.53);
  oval(c, -13, -35, 3.5, 2.5, '#ffffffdd');
  oval(c, 26, 27, 9, 3, '#ffffff40', -0.32);
  const ink = ['#771140', '#823407', '#123879', '#185538', '#451071'][id];
  for (const side of [-1, 1]) {
    const u = side * 17;
    oval(c, side * 27, 10, 8, 4, id === 0 ? '#de1c6c77' : '#ff64987a');
    if (variant === 1 && (side === 1 || id === 3)) {
      c.strokeStyle = ink;
      c.lineWidth = 4.5;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(u - 5, 1);
      c.quadraticCurveTo(u, -10, u + 5, 1);
      c.stroke();
    } else {
      oval(c, u, -1, 5.5, 8.4, ink);
      oval(c, u - 1.5, -4, 2.3, 2.8, 'white');
    }
  }
  if (variant === 0 || id === 1) {
    c.beginPath();
    c.moveTo(-9, 6);
    c.quadraticCurveTo(0, 8, 9, 6);
    c.bezierCurveTo(8, 23, -8, 23, -9, 6);
    c.fillStyle = ink;
    c.fill();
    oval(c, 0, 15, 5, 2.5, '#ff8283');
  } else {
    c.strokeStyle = ink;
    c.lineWidth = 3.7;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-6, 8);
    c.quadraticCurveTo(0, 16, 6, 8);
    c.stroke();
  }
  return paper;
}
function logo(c: Brush, x: number, y: number, scale: number) {
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  c.rotate(-0.066);
  const logoWord = (txt: string, y: number, font: number, col: string[], gap: number) => {
    const n = txt.length;
    c.font = '1000 ' + font + 'px "Arial Black",Impact,Arial,sans-serif';
    c.lineJoin = 'round';
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    const w = [...txt].map((s) => c.measureText(s).width + gap);
    const half = w.reduce((a, b) => a + b, 0) / 2;
    for (let pass = 0; pass < 5; pass++) {
      let u = -half;
      [...txt].forEach((s, i) => {
        const xx = u + w[i] / 2;
        u += w[i];
        c.save();
        c.translate(xx, y + Math.pow(xx / half, 2) * 11);
        c.rotate((i % 2 ? 0.045 : -0.045) + xx * 0.00046);
        if (pass < 4) {
          c.strokeStyle = ['#322068', '#582596', '#fff9fb', col[2]][pass];
          c.lineWidth = [33, 30, 17, 8][pass];
          c.strokeText(s, 0, [15, 9, 0, 4][pass]);
        } else {
          c.fillStyle = grad(c, -font * 0.42, font * 0.29, ...col);
          c.fillText(s, 0, 0);
        }
        c.restore();
      });
    }
  };
  logoWord('JELLY', -44, 123, ['#fffda3', '#ffde2f', '#ff961d'], -4);
  logoWord('POP!', 47, 128, ['#ffceef', '#ff6fc2', '#fa2480'], -4);
  star(c, -200, 25, 26, -0.2);
  star(c, 187, 44, 32, 0.25);
  shine(c, 148, -83, 17);
  shine(c, -133, 52, 12);
  c.restore();
}
function cloud(c: Brush, x: number, y: number, s: number) {
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  for (let j = 0; j < 2; j++) {
    const tint = j ? '#f7feff' : '#bfefff';
    const m = j ? 0 : 13;
    oval(c, 0, m, 100, 24, tint);
    oval(c, -56, m - 13, 41, 31, tint);
    oval(c, -10, m - 28, 50, 49, tint);
    oval(c, 42, m - 11, 41, 32, tint);
  }
  c.restore();
}
function scenery(c: Brush, w: number, h: number) {
  rect(c, 0, 0, w, h, 0, grad(c, 0, h, jellyColor('backgroundColor', 0x1c1c1c, '#558cff'), '#49c8ff', '#bff9fb', '#fff6bf', '#72dfb8'));
  c.save();
  c.translate(0.5 * w, 0.24 * h);
  for (let i = 0; i < 19; i++) {
    c.rotate((Math.PI * 2) / 19);
    c.fillStyle = 'rgba(255,255,255,.095)';
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(-35, -h);
    c.lineTo(134, -h);
    c.fill();
  }
  c.restore();
  cloud(c, 14, h * 0.18, 1.19);
  cloud(c, w - 5, h * 0.23, 1.33);
  cloud(c, w * 0.27, h * 0.31, 0.74);
  cloud(c, w * 0.8, h * 0.075, 0.58);
  for (let i = 0; i < 11; i++) {
    const x = (i * w) / 9 - 40,
      y = h * (0.7 + 0.052 * Math.sin(i * 13.2));
    const t = i % 2 ? '#8c9af7' : '#8474ee';
    rect(c, x - 74, y, 150, h * 0.58, 75, t);
    oval(c, x - 36, y + 52, 14, 25, '#ffffff43', 0.4);
  }
  for (let i = 0; i < 10; i++) {
    const x = (i * w) / 8 - 40,
      y = h * (0.89 + 0.035 * Math.cos(i * 18.3)),
      r = 125;
    oval(c, x, y + 15, r, 104, '#37bdae');
    oval(c, x, y, r, 96, '#72eca2');
    oval(c, x - 32, y - 60, 15, 9, '#baef8c', -0.3);
    oval(c, x - 7, y - 69, 7, 5, '#ecf98d');
  }
  rect(c, 0, h * 0.96, w, h * 0.15, 0, '#36c298');
  for (const i of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) {
    shine(c, (i * 137 + 61) % w, (i * 191 + 122) % (h - 100), i % 2 ? 13 : 8);
  }
  for (const side of [-1, 1]) {
    c.save();
    c.translate(side === 1 ? w - 16 : 17, h * 0.918);
    c.rotate(0.3 * side);
    rect(c, -7, -65, 14, 170, 6, '#fff5cb');
    oval(c, 0, -70, 54, 55, '#d63b8d');
    oval(c, 0, -75, 51, 51, '#ff64b5');
    c.strokeStyle = '#ffefcb';
    c.lineWidth = 10;
    c.lineCap = 'round';
    c.beginPath();
    for (let j = 0; j < 92; j++) {
      const a = j * 0.146,
        r = j * 0.45;
      c.lineTo(r * Math.cos(a), -75 + r * Math.sin(a));
    }
    c.stroke();
    c.restore();
  }
}
function pointer(c: Brush, x: number, y: number) {
  c.save();
  c.translate(x, y);
  c.rotate(-0.35);
  c.beginPath();
  c.moveTo(-10, 28);
  c.lineTo(-10, -24);
  c.bezierCurveTo(-10, -41, 11, -41, 11, -24);
  c.lineTo(11, 2);
  c.quadraticCurveTo(24, -7, 30, 7);
  c.quadraticCurveTo(43, 2, 48, 15);
  c.quadraticCurveTo(64, 12, 63, 32);
  c.lineTo(56, 65);
  c.quadraticCurveTo(52, 81, 38, 81);
  c.lineTo(10, 81);
  c.quadraticCurveTo(-4, 79, -20, 58);
  c.lineTo(-43, 26);
  c.bezierCurveTo(-51, 9, -33, 4, -23, 14);
  c.closePath();
  c.lineWidth = 9;
  c.strokeStyle = '#462464';
  c.lineJoin = 'round';
  c.stroke();
  c.fillStyle = grad(c, 29, 84, '#fff', '#ece8ff', '#c6bbff');
  c.fill();
  rect(c, -5, 70, 63, 19, 9, '#462464');
  rect(c, -1, 72, 55, 12, 6, '#fbfbff');
  c.restore();
}

@ccclass('JellyBoard')
export class JellyBoard extends Component {
  private paper = document.createElement('canvas');
  private bg = document.createElement('canvas');
  private candies = colors.map((_, i) => [candy(i, 0), candy(i, 1), candy(i, 2)]);
  private surface!: Node;
  private frame: SpriteFrame | null = null;
  private readonly goal = jellyTrialNumber('goal', GOAL, 9999);
  private readonly turns = jellyTrialNumber('turns', TURNS, 999);
  private readonly opening = jellyTrialBoard(level);
  private pieces = this.opening.slice();
  private guide = jellyGuide(this.opening, SIDE);
  private drop = new Array<number>(36).fill(0);
  private confetti: Particle[] = [];
  private score = 0;
  private moves = this.turns;
  private elapsed = 0;
  private started = false;
  private ended = false;
  private changing = 0;
  private miss = -1;
  private missAt = 0;
  private nudge = 0;
  private box = { x: 0, y: 0, d: 0 };
  private scaleX = 1;
  private scaleY = 1;
  private frameTimer = 0;
  private lastSize = '';
  private pending = 0;
  private get w() {
    return this.paper.width;
  }
  private get h() {
    return this.paper.height;
  }
  private get wide() {
    return this.w > this.h;
  }

  onLoad() {
    const node = new Node('Jelly board');
    this.node.addChild(node);
    node.layer = this.node.layer;
    this.surface = node;
    node.addComponent(UITransform);
    const sprite = node.addComponent(Sprite);
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    sprite.trim = false;
    this.fit();
    node.on(Node.EventType.TOUCH_END, this.tap, this);
  }
  private fit() {
    const size = view.getVisibleSize();
    if (size.width < 1 || size.height < 1) return;
    const k = size.width + 'x' + size.height;
    if (k === this.lastSize) return;
    this.lastSize = k;
    const res = Math.min(1440 / Math.max(size.width, size.height), 780 / Math.min(size.width, size.height));
    this.paper.width = this.bg.width = Math.round(size.width * res);
    this.paper.height = this.bg.height = Math.round(size.height * res);
    this.scaleX = this.w / size.width;
    this.scaleY = this.h / size.height;
    const c = this.bg.getContext('2d')!;
    scenery(c, this.w, this.h);
    const sizeBoard = Math.min(this.w * (this.wide ? 0.5 : 0.865), this.h * (this.wide ? 0.856 : 0.493));
    const d = sizeBoard / SIDE,
      x = (this.wide ? this.w * 0.708 : this.w * 0.5) - sizeBoard / 2,
      y = (this.wide ? this.h * 0.5 : this.h * 0.528) - sizeBoard / 2;
    this.box = { x, y, d };
    const left = this.wide ? this.w * 0.225 : this.w * 0.5;
    const zoom = this.wide ? Math.min(this.w / 1420, this.h / 680) : Math.min(this.w / 720, this.h / 1280);
    logo(c, left, this.h * (this.wide ? 0.24 : 0.123), zoom);
    rect(c, x - 22, y - 16, sizeBoard + 44, sizeBoard + 53, 48, '#45218798');
    rect(c, x - 22, y - 23, sizeBoard + 44, sizeBoard + 50, 47, '#7550cf');
    rect(c, x - 22, y - 24, sizeBoard + 44, sizeBoard + 44, 47, '#efe8ff');
    rect(
      c,
      x - 17,
      y - 18,
      sizeBoard + 34,
      sizeBoard + 34,
      42,
      grad(c, y, y + sizeBoard, jellyColor('primaryColor', 0x4a90e2, '#6147c6'), '#412281')
    );
    rect(c, x - 10, y - 10, sizeBoard + 20, sizeBoard + 20, 36, '#37216d');
    for (let r = 0; r < SIDE; r++)
      for (let col = 0; col < SIDE; col++)
        rect(c, x + col * d + 1, y + r * d + 1, d - 2, d - 2, d * 0.27, jellyColor('secondaryColor', 0x3498db, '#52328b'));
    this.paint();
    const old = this.frame;
    this.frame = SpriteFrame.createWithImage(this.paper);
    this.surface.getComponent(Sprite)!.spriteFrame = this.frame;
    this.surface.getComponent(UITransform)!.setContentSize(size.width, size.height);
    this.surface.setPosition(0, 0, 0);
    if (old) {
      old.texture.destroy();
      old.destroy();
    }
  }
  onDestroy() {
    this.surface?.off(Node.EventType.TOUCH_END, this.tap, this);
    if (this.frame) {
      this.frame.texture.destroy();
      this.frame.destroy();
    }
  }
  private near(i: number) {
    const candidates: number[] = [];
    if (i % SIDE > 0) candidates.push(i - 1);
    if (i % SIDE < SIDE - 1) candidates.push(i + 1);
    if (i >= SIDE) candidates.push(i - SIDE);
    if (i < 30) candidates.push(i + SIDE);
    return candidates;
  }
  private group(i: number) {
    const a = [i];
    for (let j = 0; j < a.length; j++)
      for (const v of this.near(a[j])) if (this.pieces[v] === this.pieces[i] && !a.includes(v)) a.push(v);
    return a;
  }
  private point(e: EventTouch) {
    const pos = e.getUILocation(),
      v = this.surface.getComponent(UITransform)!.convertToNodeSpaceAR(new Vec3(pos.x, pos.y, 0));
    return { px: this.w / 2 + v.x * this.scaleX, py: this.h / 2 - v.y * this.scaleY };
  }
  private tap(e: EventTouch) {
    const { px, py } = this.point(e);
    if (this.ended) {
      const q = Math.min(this.w / 720, this.h / 930, 1.3),
        x = (px - this.w / 2) / q,
        y = (py - this.h / 2) / q;
      if (Math.abs(x) < 208 && y >= 53 && y <= 163) sdk.playcraftInstall();
      if (Math.abs(x) < 202 && y >= 175 && y <= 273) {
        sdk.playcraftRetry();
        this.reset();
      }
      return;
    }
    if (this.changing > 0 || this.pending > 0) return;
    const { x, y, d } = this.box;
    const col = Math.floor((px - x) / d),
      row = Math.floor((py - y) / d);
    if (row < 0 || row >= SIDE || col < 0 || col >= SIDE) return;
    if (!this.started) {
      this.started = true;
      sdk.playcraftChallengeStart();
    }
    const index = row * SIDE + col,
      group = this.group(index);
    if (group.length < 2) {
      this.miss = index;
      this.missAt = 0.42;
      this.nudge = 1.6;
      return;
    }
    this.nudge = 0;
    for (const i of group) {
      for (let j = 0; j < 9; j++) {
        const angle = (Math.PI * 2 * j) / 9,
          speed = 150 + Math.random() * 380;
        this.confetti.push({
          x: x + ((i % SIDE) + 0.5) * d,
          y: y + (Math.floor(i / SIDE) + 0.5) * d,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 130,
          r: 6 + Math.random() * 11,
          color: colors[this.pieces[i]][j % 2],
        });
      }
    }
    this.score = Math.min(this.goal, this.score + group.length);
    this.moves--;
    sdk.recordPlaycraftChallengeProgress(Math.floor((this.score / this.goal) * 100));
    for (let j = 0; j < SIDE; j++) {
      let dst = SIDE - 1;
      for (let i = SIDE - 1; i >= 0; i--) {
        if (group.includes(i * SIDE + j)) continue;
        this.pieces[dst * SIDE + j] = this.pieces[i * SIDE + j];
        this.drop[dst * SIDE + j] = (dst - i) * d;
        dst--;
      }
      const missing = dst + 1;
      for (; dst >= 0; dst--) {
        this.pieces[dst * SIDE + j] = Math.floor(Math.random() * colors.length);
        this.drop[dst * SIDE + j] = missing * d;
      }
    }
    if (!this.pieces.some((k, i) => this.near(i).some((j) => this.pieces[j] === k)))
      this.pieces[1] = this.pieces[0];
    this.changing = 0.28;
    if (this.score >= this.goal || this.moves === 0) this.pending = 0.56;
  }
  private reset() {
    this.pieces = this.opening.slice();
    this.score = 0;
    this.moves = this.turns;
    this.drop.fill(0);
    this.confetti = [];
    this.started = false;
    this.ended = false;
    this.pending = 0;
    this.changing = 0;
    this.nudge = 0;
  }
  update(dt: number) {
    this.fit();
    this.elapsed += dt;
    this.frameTimer += dt;
    const fps =
      this.pending || this.changing || this.missAt > 0 || this.confetti.length
        ? 40
        : this.started && !this.ended
          ? 5
          : 21;
    if (this.frameTimer < 1 / fps) return;
    const t = Math.min(0.25, this.frameTimer);
    this.frameTimer = 0;
    this.changing = Math.max(0, this.changing - t);
    this.missAt = Math.max(0, this.missAt - t);
    this.nudge = Math.max(0, this.nudge - t);
    if (this.pending > 0 && (this.pending -= t) <= 0) {
      this.pending = 0;
      this.ended = true;
      if (this.score >= this.goal) sdk.playcraftRecordSuccess();
      else sdk.playcraftRecordFailed();
      sdk.playcraftFinish();
    }
    this.confetti = this.confetti.filter((f) => {
      f.x += f.vx * t;
      f.y += f.vy * t;
      f.vy += 1100 * t;
      f.r -= 27 * t;
      return f.r > 0.1;
    });
    this.paint();
    if (this.frame) (this.frame.texture as Texture2D).uploadData(this.paper);
  }
  private paint() {
    const c = this.paper.getContext('2d')!,
      { w, h } = this,
      { x, y, d } = this.box;
    c.drawImage(this.bg, 0, 0);
    const zoom = this.wide ? Math.min(w / 1420, h / 680) : Math.min(w / 720, h / 1280);
    const left = this.wide ? w * 0.225 : w * 0.5,
      top = this.wide ? h * 0.51 : y - 105 * zoom;
    c.save();
    c.translate(left, top);
    c.scale(zoom, zoom);
    rect(c, -264, -38, 528, 93, 44, '#4b368a66');
    rect(c, -264, -46, 528, 92, 44, '#fff');
    rect(c, -256, -38, 512, 75, 39, '#553599');
    rect(c, -246, -30, 491, 60, 34, '#412476');
    if (this.score > 0)
      rect(
        c,
        -246,
        -30,
        Math.max(44, (491 * this.score) / this.goal),
        60,
        30,
        grad(c, -30, 30, '#e5ff6c', '#8def49', '#38bd52')
      );
    star(c, -231, -7, 64, -0.16);
    word(c, this.score + ' / ' + this.goal, 18, 0, 44, '#fff', '#46276d', 7);
    c.restore();

    c.save();
    c.beginPath();
    c.rect(x - 4, y - 4, d * SIDE + 8, d * SIDE + 8);
    c.clip();
    for (let i = 0; i < 36; i++) {
      const u = x + ((i % SIDE) + 0.5) * d,
        v = y + (Math.floor(i / SIDE) + 0.5) * d;
      const hop = this.drop[i] * Math.pow(this.changing / 0.28, 2);
      const demo = !this.started && jellyHints() && this.guide.includes(i);
      const scale = demo ? 1 + Math.sin(this.elapsed * 5) * 0.045 : 1;
      const jiggle = i === this.miss && this.missAt > 0 ? 7 * Math.sin(this.elapsed * 54) : 0;
      if (demo) {
        c.save();
        c.shadowColor = '#fffba2';
        c.shadowBlur = 20;
        rect(c, u - d * 0.49, v - d * 0.49, d * 0.98, d * 0.98, d * 0.29, '#fff59f');
        c.restore();
      }
      const side = d * scale;
      c.drawImage(
        this.candies[this.pieces[i]][(i * 7 + Math.floor(i / 6)) % 3],
        u - side / 2 + jiggle,
        v - side / 2 - hop,
        side,
        side
      );
    }
    c.restore();
    for (const f of this.confetti) {
      c.save();
      c.translate(f.x, f.y);
      c.rotate(f.y * 0.013);
      rect(c, -f.r, -f.r * 0.72, 2 * f.r, f.r * 1.44, 4, f.color);
      c.restore();
    }
    const low = this.wide ? h * 0.71 : y + 6 * d + 115 * zoom;
    c.save();
    c.translate(left, low);
    c.scale(zoom, zoom);
    if (this.started) {
      rect(c, -136, -38, 272, 88, 42, '#38888577');
      rect(c, -136, -45, 272, 84, 41, '#fff');
      word(c, jellyText('moves', this.moves), 0, -2, 40, '#5c3899');
      if (this.nudge && jellyHints()) word(c, jellyText('nudge'), 0, 92, 33, 'white', '#48288a', 9);
    } else {
      rect(c, -265, -42, 530, 104, 50, '#40598088');
      rect(c, -265, -54, 530, 104, 52, '#823ea5');
      rect(c, -265, -58, 530, 98, 48, '#fff');
      rect(c, -258, -52, 516, 86, 44, grad(c, -48, 35, '#ffb542', '#ff8533', '#ff652e'));
      word(c, jellyText('prompt'), 0, -5, 41, jellyInk(), '#c75220', 4);
      shine(c, -265, -33, 24);
      shine(c, 260, 23, 19);
    }
    c.restore();
    if (!this.started && jellyHints() && this.guide.length) {
      const wave = Math.sin(this.elapsed * 4),
        s = d / 102;
      c.save();
      c.translate(x + (this.guide[0] % SIDE + 1.09) * d, y + (Math.floor(this.guide[0] / SIDE) + 0.95) * d + 8 * wave);
      c.scale(1.46 * s, 1.46 * s);
      c.beginPath();
      c.arc(-8, -25, 22 + Math.max(0, wave) * 8, 0, 2 * Math.PI);
      c.strokeStyle = 'rgba(255,255,255,.84)';
      c.lineWidth = 5;
      c.stroke();
      pointer(c, 2, 4);
      c.restore();
    }
    if (this.ended) {
      const win = this.score >= this.goal;
      rect(c, 0, 0, w, h, 0, 'rgba(38,16,87,.7)');
      c.save();
      c.translate(w / 2, h / 2);
      const q = Math.min(w / 720, h / 930, 1.3);
      c.scale(q, q);
      rect(c, -299, -249, 598, 554, 65, '#542389');
      rect(c, -299, -263, 598, 546, 65, 'white');
      rect(c, -285, -249, 570, 518, 51, grad(c, -218, 258, '#e7faff', '#fff3e3'));
      star(c, -142, -239, 64, -0.39);
      star(c, 140, -239, 64, 0.4);
      star(c, 0, -267, 98, 0);
      word(c, jellyText(win ? 'success' : 'failure'), 0, -115, 75, '#ffab28', '#80399e', 15);
      word(c, jellyText('score', this.score), 0, -22, 37, '#543288');
      rect(c, -204, 66, 408, 102, 43, '#ce512a');
      rect(c, -204, 55, 408, 102, 43, grad(c, 55, 147, '#ffc94e', '#ff7b32'));
      word(c, jellyText('download'), 0, 105, 48, jellyInk(), '#c85323', 4);
      word(c, jellyText('retry'), 0, 220, 36, '#5f3f9f');
      c.restore();
    }
  }
}
