export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const boxesTouch = (a: Box, b: Box) => a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
export const growBox = (b: Box, g: number): Box => ({ minX: b.minX - g, minY: b.minY - g, maxX: b.maxX + g, maxY: b.maxY + g });
export const unionBox = (a: Box, b: Box): Box => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) });

const MAX_CELLS = 4096;

export class Grid<T extends { box: Box }> {
  private cells = new Map<number, T[]>();
  private wide: T[] = [];

  constructor(
    readonly items: T[],
    readonly cell = 2,
  ) {
    let remaining = 1_000_000;
    for (const it of items) {
      const r = this.range(it.box);
      if (!r || r.count > remaining) {
        this.wide.push(it);
        continue;
      }
      remaining -= r.count;
      for (let ix = r.x0; ix <= r.x1; ix++)
        for (let iy = r.y0; iy <= r.y1; iy++) {
          const key = this.key(ix, iy);
          const list = this.cells.get(key);
          if (list) list.push(it);
          else this.cells.set(key, [it]);
        }
    }
  }

  private key(ix: number, iy: number) {
    return (ix + 50000) * 100000 + (iy + 50000);
  }

  private range(b: Box) {
    const c = this.cell;
    const r = { x0: Math.floor(b.minX / c), x1: Math.floor(b.maxX / c), y0: Math.floor(b.minY / c), y1: Math.floor(b.maxY / c) };
    // Beyond safe integer precision, incrementing a cell index can leave the index unchanged.
    if (![r.x0, r.x1, r.y0, r.y1].every(Number.isSafeInteger) || r.x0 > r.x1 || r.y0 > r.y1) return;
    const count = (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
    return count <= MAX_CELLS ? { ...r, count } : undefined;
  }

  query(box: Box): T[] {
    const r = this.range(box);
    if (!r) return this.items.filter((it) => boxesTouch(it.box, box));
    const seen = new Set<T>();
    const out: T[] = [];
    const take = (it: T) => {
      if (seen.has(it) || !boxesTouch(it.box, box)) return;
      seen.add(it);
      out.push(it);
    };
    for (const it of this.wide) take(it);
    for (let ix = r.x0; ix <= r.x1; ix++) for (let iy = r.y0; iy <= r.y1; iy++) for (const it of this.cells.get(this.key(ix, iy)) ?? []) take(it);
    return out;
  }
}
