/** Coordinates are [column, row], with row zero at the bottom. */
export type MergePoint = readonly [number, number];
export type MergeTable = readonly (readonly (readonly number[])[])[];
export interface MergeRule {
  readonly preferred: readonly (readonly number[])[];
  readonly scan: readonly (readonly number[])[];
}
export interface MergeTile {
  readonly id: number;
  readonly kind: number;
  readonly rank: number;
  readonly full: boolean;
  readonly x: number;
  readonly y: number;
}
export interface MergeSnapshot {
  readonly tiles: readonly MergeTile[];
  readonly heights: readonly number[];
  readonly remaining: number;
}
export interface MergeMove {
  readonly from: MergePoint;
  readonly to: MergePoint | null;
}
export interface MergeFall {
  readonly id: number;
  readonly from: MergePoint;
  readonly to: MergePoint;
}
export interface MergeStep extends MergeMove {
  readonly automatic: boolean;
  readonly before: MergeSnapshot;
  readonly after: MergeSnapshot;
  readonly removed: MergeTile;
  readonly upgraded: MergeTile | null;
  readonly falls: readonly MergeFall[];
}

function position(tile: MergeTile): MergePoint {
  return [tile.x, tile.y];
}

function directions(input: MergeRule['scan'], forward: boolean): MergePoint[] {
  const count = forward ? 2 : 4;
  if (!Array.isArray(input) || input.length !== count) throw new RangeError('Invalid direction count');
  const result: MergePoint[] = [];
  for (const pair of input) {
    if (!Array.isArray(pair) || pair.length !== 2) throw new RangeError('Invalid direction');
    const [x, y] = pair;
    if (!Number.isInteger(x) || !Number.isInteger(y) || Math.abs(x) + Math.abs(y) !== 1 ||
        (forward && (x < 0 || y < 0)) || result.some(([u, v]) => u === x && v === y)) {
      throw new RangeError('Invalid direction');
    }
    result.push([x, y]);
  }
  return result;
}

/** Pure board state. Each successful call removes one tile and compacts its column. */
export class MergeGrid {
  readonly cols: number;
  readonly rows: number;
  private readonly columns: MergeTile[][];
  private readonly limits: readonly number[];
  private readonly preferred: MergePoint[];
  private readonly scan: MergePoint[];
  private pair: readonly [MergeTile, MergeTile] | null = null;

  constructor(table: MergeTable, maxLevels: readonly number[], rule: MergeRule) {
    this.preferred = directions(rule.preferred, false);
    this.scan = directions(rule.scan, true);
    this.limits = maxLevels.slice();
    this.rows = table.length;
    this.cols = table[0]?.length || 0;
    if (!this.cols || table.some(row => !Array.isArray(row) || row.length !== this.cols)) {
      throw new RangeError('Expected a nonempty rectangular table');
    }
    this.columns = Array.from({ length: this.cols }, (_, x) =>
      Array.from({ length: this.rows }, (_, y) => {
        const cell = table[y]?.[x];
        if (!Array.isArray(cell) || cell.length !== 2) throw new RangeError('Invalid cell');
        const [kind, rank] = cell;
        const limit = this.limits[kind];
        if (!Number.isSafeInteger(kind) || kind < 0 || !Number.isSafeInteger(limit) ||
            !Number.isSafeInteger(rank) || rank < 1 || rank > limit) {
          throw new RangeError('Invalid kind, rank or maximum');
        }
        return Object.freeze({ id: y * this.cols + x + 1, kind, rank, full: rank === limit, x, y });
      }));
  }

  get pending(): boolean { return this.pair !== null; }

  at(x: number, y: number): MergeTile | null {
    if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
    return this.columns[x]?.[y] ?? null;
  }

  snapshot(): MergeSnapshot {
    const tiles: MergeTile[] = [];
    for (const column of this.columns) tiles.push(...column);
    return { tiles, heights: this.columns.map(col => col.length), remaining: tiles.length };
  }

  private compatible(a: MergeTile, b: MergeTile): boolean {
    return a.id !== b.id && !a.full && a.kind === b.kind && a.rank === b.rank;
  }

  matches(from: MergePoint, to: MergePoint): boolean {
    const a = this.at(...from), b = this.at(...to);
    return !!a && !!b && this.compatible(a, b);
  }

  /** First legal manual action in column order, without modifying the board. */
  recommend(): MergeMove | null {
    if (this.pending) return null;
    const { tiles } = this.snapshot();
    for (const a of tiles) {
      if (a.full) return { from: position(a), to: null };
      const b = tiles.find(tile => this.compatible(a, tile));
      if (b) return { from: position(a), to: position(b) };
    }
    return null;
  }

  drag(from: MergePoint, to: MergePoint): MergeStep | null {
    const a = this.at(...from), b = this.at(...to);
    return !this.pending && a && b && this.compatible(a, b) ? this.apply(a, b, false) : null;
  }

  tap(from: MergePoint): MergeStep | null {
    const a = this.at(...from);
    return !this.pending && a?.full ? this.apply(a, null, false) : null;
  }

  /** Consume at most one automatic pair. Initializing a board never starts a chain. */
  next(): MergeStep | null {
    return this.pair ? this.apply(this.pair[0], this.pair[1], true) : null;
  }

  private adjacent(receiver: MergeTile | null): readonly [MergeTile, MergeTile] | null {
    const match = (a: MergeTile, dirs: MergePoint[]) => {
      for (const [dx, dy] of dirs) {
        const b = this.at(a.x + dx, a.y + dy);
        if (b && this.compatible(a, b)) return [a, b] as const;
      }
      return null;
    };
    if (receiver) {
      const pair = match(receiver, this.preferred);
      if (pair) return pair;
    }
    for (const column of this.columns) for (const tile of column) {
      const pair = match(tile, this.scan);
      if (pair) return pair;
    }
    return null;
  }

  private apply(source: MergeTile, target: MergeTile | null, automatic: boolean): MergeStep {
    const before = this.snapshot();
    const column = this.columns[source.x];
    column.splice(source.y, 1);
    const falls: MergeFall[] = [];
    for (let y = source.y; y < column.length; y++) {
      const old = column[y];
      const tile = column[y] = Object.freeze({ ...old, y });
      falls.push({ id: tile.id, from: position(old), to: position(tile) });
    }
    let upgraded: MergeTile | null = null;
    if (target) {
      // A receiver higher in the source column also moved down by one.
      const y = target.x === source.x && target.y > source.y ? target.y - 1 : target.y;
      const rank = target.rank + 1;
      upgraded = Object.freeze({ ...target, y, rank, full: rank === this.limits[target.kind] });
      this.columns[target.x][y] = upgraded;
    }
    this.pair = this.adjacent(upgraded);
    return { from: position(source), to: target && position(target), automatic,
      before, after: this.snapshot(), removed: source, upgraded, falls };
  }
}
