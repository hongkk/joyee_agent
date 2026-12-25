// Small, engine-independent particle solver. Y points up, time is in seconds.
export interface Disc {
  x: number; y: number; r: number; vx: number; vy: number;
  mass: number; friction: number; restitution: number; enabled: boolean;
}
export type DiscOptions = Partial<Pick<Disc, 'vx' | 'vy' | 'mass' | 'friction' | 'restitution'>>;
export interface WorldOptions {
  gravityY?: number; step?: number; iterations?: number; maxSubSteps?: number;
}

function positive(n: number): number {
  if (!(n > 0 && Number.isFinite(n))) throw new RangeError('Expected a positive finite value');
  return n;
}

// Push apart by inverse mass, then resolve only the approaching normal velocity.
// A segment is an infinite-mass contact with velocity interpolated at the hit.
function resolve(a: Disc, b: Disc | null, dx: number, dy: number, radius: number,
                 vx: number, vy: number, fallbackX: number, fallbackY: number) {
  const rr = dx * dx + dy * dy;
  if (rr > radius * radius) return;
  const dist = Math.sqrt(rr);
  const ux = a.vx - vx, uy = a.vy - vy;
  if (!dist) {
    dx = fallbackX; dy = fallbackY;
    if (dx * ux + dy * uy > 0) { dx = -dx; dy = -dy; }
  }
  const len = dist || Math.sqrt(dx * dx + dy * dy) || 1;
  const nx = dx / len, ny = dy / len;
  const share = b ? b.mass / (a.mass + b.mass) : 1;
  const overlap = radius - dist;
  a.x += nx * overlap * share; a.y += ny * overlap * share;
  if (b) { b.x -= nx * overlap * (1 - share); b.y -= ny * overlap * (1 - share); }
  const speed = ux * nx + uy * ny;
  if (speed >= 0) return;
  const impulse = -speed * (1 + (b ? Math.min(a.restitution, b.restitution) : a.restitution));
  const limit = impulse * (b ? Math.sqrt(a.friction * b.friction) : a.friction);
  const tangent = Math.max(-limit, Math.min(limit, uy * nx - ux * ny));
  const ix = nx * impulse + ny * tangent, iy = ny * impulse - nx * tangent;
  a.vx += ix * share; a.vy += iy * share;
  if (b) { b.vx -= ix * (1 - share); b.vy -= iy * (1 - share); }
}

export class Segment {
  enabled = true;
  ax: number; ay: number; bx: number; by: number; radius: number;
  // Simulated endpoints follow the requested endpoints in bounded increments.
  private x: number; private y: number; private u: number; private v: number;
  private vx = 0; private vy = 0; private vu = 0; private vv = 0;
  private ticks = 1;

  constructor(ax: number, ay: number, bx: number, by: number, radius = 0) {
    if (!(radius >= 0 && Number.isFinite(radius))) throw new RangeError('Invalid segment radius');
    this.x = this.ax = ax; this.y = this.ay = ay;
    this.u = this.bx = bx; this.v = this.by = by; this.radius = radius;
  }
  set(ax: number, ay: number, bx: number, by: number): this {
    this.ax = ax; this.ay = ay; this.bx = bx; this.by = by; this.ticks = 0;
    return this;
  }
  move(dx: number, dy: number): this {
    return this.set(this.ax + dx, this.ay + dy, this.bx + dx, this.by + dy);
  }
  rotate(px: number, py: number, radians: number): this {
    const c = Math.cos(radians), s = Math.sin(radians);
    const a = this.ax - px, b = this.ay - py, d = this.bx - px, e = this.by - py;
    return this.set(px + a*c - b*s, py + a*s + b*c, px + d*c - e*s, py + d*s + e*c);
  }
  /** @internal */
  prepare(ticks: number) { if (!this.ticks) this.ticks = ticks; }
  private distance(): number {
    const ax = this.ax - this.x, ay = this.ay - this.y, bx = this.bx - this.u, by = this.by - this.v;
    return Math.sqrt(Math.max(ax * ax + ay * ay, bx * bx + by * by));
  }
  /** @internal */
  travel(): number {
    return this.distance() / this.ticks;
  }
  /** @internal */
  advance(dt: number, parts: number, index: number, limit: number) {
    const fraction = this.enabled ? Math.min(1 / (this.ticks * parts - index),
                                            limit / (this.distance() || 1)) : 1;
    this.vx = (this.ax - this.x) * fraction / dt; this.vy = (this.ay - this.y) * fraction / dt;
    this.vu = (this.bx - this.u) * fraction / dt; this.vv = (this.by - this.v) * fraction / dt;
    this.x += this.vx * dt; this.y += this.vy * dt;
    this.u += this.vu * dt; this.v += this.vv * dt;
    if (index === parts - 1 && this.ticks > 1) this.ticks--;
  }
  /** @internal */
  collide(discs: Disc[]) {
    const left = Math.min(this.x, this.u) - this.radius, right = Math.max(this.x, this.u) + this.radius;
    const low = Math.min(this.y, this.v) - this.radius, high = Math.max(this.y, this.v) + this.radius;
    const ex = this.u - this.x, ey = this.v - this.y, len2 = ex * ex + ey * ey;
    for (let i = 0; i < discs.length; i++) {
      const d = discs[i];
      if (d.x - d.r > right) break;
      if (d.x + d.r < left || d.y - d.r > high || d.y + d.r < low) continue;
      const dx = d.x - this.x, dy = d.y - this.y;
      const t = len2 ? Math.max(0, Math.min(1, (dx * ex + dy * ey) / len2)) : 0;
      resolve(d, null, dx - ex * t, dy - ey * t, d.r + this.radius,
              this.vx + (this.vu - this.vx) * t, this.vy + (this.vv - this.vy) * t,
              -ey, len2 ? ex : 1);
    }
  }
}

export class DiscWorld {
  readonly discs: Disc[] = [];
  readonly segments: Segment[] = [];
  gravityY: number;
  readonly step: number;
  readonly iterations: number;
  readonly maxSubSteps: number;
  private carry = 0;
  private active: Disc[] = [];

  constructor(options: WorldOptions = {}) {
    this.gravityY = options.gravityY ?? -980;
    this.step = positive(options.step ?? 1 / 120);
    this.iterations = positive(Math.floor(options.iterations ?? 5));
    this.maxSubSteps = positive(Math.floor(options.maxSubSteps ?? 12));
  }
  disc(x: number, y: number, r: number, opts: DiscOptions = {}): Disc {
    const d = { x, y, r: positive(r), vx: opts.vx ?? 0, vy: opts.vy ?? 0,
      mass: positive(opts.mass ?? r * r), enabled: true,
      friction: Math.max(0, opts.friction ?? 0.15),
      restitution: Math.max(0, Math.min(1, opts.restitution ?? 0)) };
    this.discs.push(d);
    return d;
  }
  segment(ax: number, ay: number, bx: number, by: number, radius = 0): Segment {
    const edge = new Segment(ax, ay, bx, by, radius);
    this.segments.push(edge);
    return edge;
  }
  top(cx: number, y: number, width: number): Segment {
    const half = positive(width) / 2;
    return this.segment(cx - half, y, cx + half, y);
  }
  contour(points: readonly (readonly number[])[], closed = false, radius = 0): Segment[] {
    const edges: Segment[] = [];
    for (let i = 1; i < points.length + (closed && points.length > 2 ? 1 : 0); i++) {
      const a = points[i - 1], b = points[i % points.length];
      edges.push(this.segment(a[0], a[1], b[0], b[1], radius));
    }
    return edges;
  }
  count(test: (disc: Disc) => boolean): number;
  count(cx: number, cy: number, width: number, height: number): number;
  count(cx: number | ((disc: Disc) => boolean), cy = 0, width = 0, height = 0): number {
    let n = 0;
    for (const d of this.discs) if (d.enabled && (typeof cx === 'function' ? cx(d)
      : Math.abs(d.x - cx) <= width / 2 && Math.abs(d.y - cy) <= height / 2)) n++;
    return n;
  }
  update(dt: number, afterStep?: (h: number) => void): number {
    if (!(dt > 0 && Number.isFinite(dt))) return 0;
    this.carry += dt;
    const due = Math.floor(this.carry / this.step + 1e-9);
    this.carry = Math.max(0, this.carry - due * this.step);
    const steps = Math.min(due, this.maxSubSteps);
    if (steps) for (const edge of this.segments) edge.prepare(steps);
    for (let i = 0; i < steps; i++) {
      this.tick();
      if (afterStep) {
        afterStep(this.step);
        // Changes made in a fixed callback apply over one tick, including at frame boundaries.
        for (const edge of this.segments) edge.prepare(1);
      }
    }
    return steps;
  }
  private tick() {
    const list = this.active;
    let n = 0, limit = Infinity, travel = 0;
    for (const d of this.discs) if (d.enabled) {
      list[n++] = d;
      limit = Math.min(limit, d.r * 0.75);
      travel = Math.max(travel, (Math.hypot(d.vx, d.vy) + Math.abs(this.gravityY) * this.step) * this.step);
    }
    list.length = n;
    for (const edge of this.segments) if (edge.enabled) travel = Math.max(travel, edge.travel());
    // Bound CPU cost and displacement independently, even under extreme velocities.
    const parts = Math.max(1, Math.min(16, Math.ceil(travel / limit)));
    const h = this.step / parts;
    for (let p = 0; p < parts; p++) {
      for (const edge of this.segments) edge.advance(h, parts, p, limit);
      for (const d of list) {
        d.vy += this.gravityY * h;
        const t = Math.min(h, limit / (Math.hypot(d.vx, d.vy) || 1));
        d.x += d.vx * t; d.y += d.vy * t;
      }
      for (let i = 0; i < this.iterations; i++) {
        // Insertion sort by left extent. Discs normally stay nearly ordered.
        for (let k = 1; k < n; k++) {
          const a = list[k], left = a.x - a.r;
          let j = k;
          while (j > 0 && list[j-1].x - list[j-1].r > left) { list[j] = list[j-1]; j--; }
          list[j] = a;
        }
        for (let k = 0; k < n; k++) {
          const a = list[k];
          for (let j = k + 1; j < n; j++) {
            const b = list[j], radius = a.r + b.r;
            if (b.x - a.x > radius) break;
            if (Math.abs(b.y - a.y) <= radius)
              resolve(a, b, a.x - b.x, a.y - b.y, radius, b.vx, b.vy, -1, 0);
          }
        }
        for (const edge of this.segments) if (edge.enabled) edge.collide(list);
      }
    }
  }
}
