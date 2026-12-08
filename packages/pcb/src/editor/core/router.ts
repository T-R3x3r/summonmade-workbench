/**
 * The walkaround router: finds a trace from a start point to an end point (or a pad) that keeps the
 * clearance of the factory profile and of the net class to the copper of other nets, keeps away
 * from the board edge, and bends only at 45 and 90 degrees. The router does not move other traces
 * (no push and shove).
 *
 * Method: an A* search on a grid in a window around the start and the end. A grid cell is blocked
 * when the center of the cell is nearer than the needed gap plus half the trace width plus 0.71
 * grid steps to other copper; the extra 0.71 steps make every straight or diagonal step between two
 * free cells keep the gap. The search adds a cost for each bend and for each via, then the path is
 * straightened and every segment is checked again with exact geometry.
 */
import type { FactoryLimits } from "../../checks/profile";
import type { LiveChecker } from "./live-checks";
import { neededGap } from "./live-checks";
import { capsule, growBox, pointDistance, pointSegment, shapeBox, shapeGap, type Box, type CopperItem, type Layer, type P } from "./shapes";

export interface RoutePoint {
  x: number;
  y: number;
  layer: Layer;
}

export interface RouteRequest {
  start: RoutePoint;
  /** The end point. With `pad`, the trace ends on the pad; `layer` limits the end layer. */
  end: { x: number; y: number; layer?: Layer; pad?: CopperItem };
  net?: string;
  width: number;
  /** Gap to other nets from the net class; the router uses the larger of this and the profile gap. */
  clearance?: number;
  /** Layers the trace may use. A second layer needs `via`. */
  layers?: Layer[];
  via?: { diameter: number; drill: number };
  /** Space around the start and the end that the search may use, in mm. */
  margin?: number;
  /** Most grid cells per layer; a larger window gets a coarser grid. */
  maxCells?: number;
  /** Most search steps before the router stops at the point nearest to the end. */
  maxSteps?: number;
}

export interface RouteResult {
  points: RoutePoint[];
  /** True when the trace ends at the end point or on the end pad. */
  reached: boolean;
  width: number;
  vias: number;
  grid: number;
  ms: number;
  reason?: string;
}

const DIRS: [number, number][] = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];
const TURN = [0, 0.35, 1.6, Infinity, Infinity];

/** A binary heap of node ids, ordered by a cost array. */
class Heap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size() {
    return this.ids.length;
  }
  push(id: number, key: number) {
    const ids = this.ids;
    const keys = this.keys;
    let i = ids.length;
    ids.push(id);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      ids[i] = ids[p];
      keys[i] = keys[p];
      i = p;
    }
    ids[i] = id;
    keys[i] = key;
  }
  pop(): number {
    const ids = this.ids;
    const keys = this.keys;
    const top = ids[0];
    const lastId = ids.pop()!;
    const lastKey = keys.pop()!;
    if (ids.length) {
      let i = 0;
      const n = ids.length;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && keys[r] < keys[l] ? r : l;
        if (keys[c] >= lastKey) break;
        ids[i] = ids[c];
        keys[i] = keys[c];
        i = c;
      }
      ids[i] = lastId;
      keys[i] = lastKey;
    }
    return top;
  }
}

interface Field {
  ox: number;
  oy: number;
  g: number;
  nx: number;
  ny: number;
  layers: Layer[];
  /** Per layer: bit 1 blocks a trace, bit 2 blocks a via. */
  cells: Uint8Array[];
  key: string;
  box: Box;
}

/** A 45-degree path from a to b: a straight part and a diagonal part. */
export function bend(a: P, b: P, diagonalFirst: boolean): P[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.min(Math.abs(dx), Math.abs(dy));
  const diag = { x: Math.sign(dx) * d, y: Math.sign(dy) * d };
  const mid = diagonalFirst ? { x: a.x + diag.x, y: a.y + diag.y } : { x: b.x - diag.x, y: b.y - diag.y };
  const pts = [a, mid, b];
  return pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) > 1e-6);
}

export class Router {
  private field?: Field;

  constructor(readonly checker: LiveChecker) {}

  get limits(): FactoryLimits {
    return this.checker.limits;
  }

  /** The gap a trace (or a via) of `net` needs to an item, with the net class clearance. */
  private need(it: CopperItem, clearance: number, asVia = false): number {
    const probe = { kind: asVia ? "via" : "trace" } as CopperItem;
    const base = neededGap(probe, it, this.limits).need;
    return it.kind === "hole" ? base : Math.max(base, clearance);
  }

  /** Builds or reuses the blocked cells of a window. */
  private buildField(req: RouteRequest, box: Box, g: number, layers: Layer[]): Field {
    const clearance = req.clearance ?? 0;
    const viaR = (req.via?.diameter ?? 0.6) / 2;
    const key = `${req.net}|${req.width}|${clearance}|${layers.join()}|${viaR}|${g}|${req.start.x}|${req.start.y}`;
    const f = this.field;
    if (f && f.key === key && f.box.minX <= box.minX && f.box.minY <= box.minY && f.box.maxX >= box.maxX && f.box.maxY >= box.maxY) return f;
    // The grid passes through the start point.
    const ox = req.start.x - Math.ceil((req.start.x - box.minX) / g) * g;
    const oy = req.start.y - Math.ceil((req.start.y - box.minY) / g) * g;
    const nx = Math.ceil((box.maxX - ox) / g) + 1;
    const ny = Math.ceil((box.maxY - oy) / g) + 1;
    const cells = layers.map(() => new Uint8Array(nx * ny));
    const slack = g * 0.71;
    const half = req.width / 2;
    const l = this.limits;
    const drillGap = l.minHoleToHole;
    const viaDrillR = (req.via?.drill ?? 0.3) / 2;
    const items = this.checker.grid.query(growBox(box, 2));
    const paint = (layerIndex: number, it: CopperItem, rTrace: number, rVia: number) => {
      const reach = Math.max(rTrace, rVia);
      const b = growBox(it.box, reach);
      const i0 = Math.max(0, Math.floor((b.minX - ox) / g));
      const i1 = Math.min(nx - 1, Math.ceil((b.maxX - ox) / g));
      const j0 = Math.max(0, Math.floor((b.minY - oy) / g));
      const j1 = Math.min(ny - 1, Math.ceil((b.maxY - oy) / g));
      const c = cells[layerIndex];
      for (let j = j0; j <= j1; j++) {
        const y = oy + j * g;
        for (let i = i0; i <= i1; i++) {
          const x = ox + i * g;
          const d = pointDistance(it.shape, x, y);
          if (d < rTrace) c[j * nx + i] |= 1;
          if (d < rVia) c[j * nx + i] |= 2;
        }
      }
    };
    for (const it of items) {
      const same = !!req.net && it.net === req.net;
      layers.forEach((layer, li) => {
        if (!it.layers.includes(layer)) return;
        if (!same) paint(li, it, this.need(it, clearance) + half + slack, this.need(it, clearance, true) + viaR + slack);
        else if (it.drill) {
          // A via of the same net still keeps the hole spacing to other holes.
          const r = Math.max(0, drillGap + it.drill.r + viaDrillR - (it.shape.kind === "capsule" ? it.shape.r : 0)) + slack;
          paint(li, it, -Infinity, r);
        }
      });
    }
    // The board edge and the area outside the board.
    const o = this.checker.outline;
    if (o.length > 2) {
      const rEdge = l.minCopperToEdge + half + slack;
      const rEdgeVia = l.minCopperToEdge + viaR + slack;
      for (let j = 0; j < ny; j++) {
        const y = oy + j * g;
        const xs: number[] = [];
        for (let k = 0; k < o.length; k++) {
          const a = o[k];
          const b = o[(k + 1) % o.length];
          if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
        }
        xs.sort((p, q) => p - q);
        for (let i = 0; i < nx; i++) {
          const x = ox + i * g;
          let inside = false;
          for (const sx of xs) if (sx < x) inside = !inside;
          if (!inside) for (const c of cells) c[j * nx + i] |= 3;
        }
      }
      for (let k = 0; k < o.length; k++) {
        const a = o[k];
        const b = o[(k + 1) % o.length];
        const seg = capsule(a.x, a.y, b.x, b.y, 0);
        const sb = growBox(shapeBox(seg), rEdgeVia);
        if (sb.maxX < ox || sb.maxY < oy || sb.minX > ox + nx * g || sb.minY > oy + ny * g) continue;
        const i0 = Math.max(0, Math.floor((sb.minX - ox) / g));
        const i1 = Math.min(nx - 1, Math.ceil((sb.maxX - ox) / g));
        const j0 = Math.max(0, Math.floor((sb.minY - oy) / g));
        const j1 = Math.min(ny - 1, Math.ceil((sb.maxY - oy) / g));
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const d = pointSegment(ox + i * g, oy + j * g, a.x, a.y, b.x, b.y).d;
            for (const c of cells) {
              if (d < rEdge) c[j * nx + i] |= 1;
              if (d < rEdgeVia) c[j * nx + i] |= 2;
            }
          }
      }
    }
    const field = { ox, oy, g, nx, ny, layers, cells, key, box: { minX: ox, minY: oy, maxX: ox + (nx - 1) * g, maxY: oy + (ny - 1) * g } };
    this.field = field;
    return field;
  }

  /** True when a straight segment keeps every gap (exact geometry). */
  segmentClear(a: P, b: P, layer: Layer, width: number, net: string | undefined, clearance = 0): boolean {
    const s = capsule(a.x, a.y, b.x, b.y, width / 2);
    const l = this.limits;
    for (const it of this.checker.grid.query(growBox(shapeBox(s), 1))) {
      if (!it.layers.includes(layer) || (net && it.net === net)) continue;
      if (shapeGap(s, it.shape).d < this.need(it, clearance) - 1e-6) return false;
    }
    const e = this.checker.edgeGap(s);
    return !e || e.d >= l.minCopperToEdge - 1e-6;
  }

  /** True when a via fits at a point (both layers, holes and the board edge). */
  viaFits(x: number, y: number, net: string | undefined, via: { diameter: number; drill: number }, clearance = 0): boolean {
    const s = capsule(x, y, x, y, via.diameter / 2);
    const l = this.limits;
    for (const it of this.checker.grid.query(growBox(shapeBox(s), 1))) {
      if (it.drill && Math.hypot(it.drill.x - x, it.drill.y - y) - it.drill.r - via.drill / 2 < (it.kind === "via" ? l.minViaHoleToHole : l.minHoleToHole) - 1e-6) return false;
      if (net && it.net === net) continue;
      if (shapeGap(s, it.shape).d < this.need(it, clearance, true) - 1e-6) return false;
    }
    const e = this.checker.edgeGap(s);
    return !e || e.d >= l.minCopperToEdge - 1e-6;
  }

  private pathClear(pts: RoutePoint[], req: RouteRequest): boolean {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (a.layer !== b.layer) continue;
      if (!this.segmentClear(a, b, a.layer, req.width, req.net, req.clearance ?? 0)) return false;
    }
    return true;
  }

  route(req: RouteRequest): RouteResult {
    const t0 = performance.now();
    const layers = req.layers?.length ? req.layers : [req.start.layer];
    const allowVia = layers.length > 1 && !!req.via;
    const dist = Math.hypot(req.end.x - req.start.x, req.end.y - req.start.y);
    const margin = req.margin ?? Math.max(3, dist * 0.6);
    const board = this.checker.outline.length ? this.checker.outline.reduce<Box>((b, p) => ({ minX: Math.min(b.minX, p.x), minY: Math.min(b.minY, p.y), maxX: Math.max(b.maxX, p.x), maxY: Math.max(b.maxY, p.y) }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }) : undefined;
    let box: Box = growBox({ minX: Math.min(req.start.x, req.end.x), minY: Math.min(req.start.y, req.end.y), maxX: Math.max(req.start.x, req.end.x), maxY: Math.max(req.start.y, req.end.y) }, margin);
    if (board) box = { minX: Math.max(box.minX, board.minX - 0.5), minY: Math.max(box.minY, board.minY - 0.5), maxX: Math.min(box.maxX, board.maxX + 0.5), maxY: Math.min(box.maxY, board.maxY + 0.5) };
    const maxCells = req.maxCells ?? 160_000;
    const area = Math.max(1e-6, (box.maxX - box.minX) * (box.maxY - box.minY));
    const g = Math.max(0.05, Math.ceil(Math.sqrt(area / maxCells) / 0.025) * 0.025);
    const F = this.buildField(req, box, g, layers);
    const { ox, oy, nx, ny, cells } = F;
    const N = nx * ny;
    const cellOf = (x: number, y: number) => {
      const i = Math.round((x - ox) / g);
      const j = Math.round((y - oy) / g);
      return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i;
    };
    const startCell = cellOf(req.start.x, req.start.y);
    const startLayer = layers.indexOf(req.start.layer);
    const fail = (reason: string): RouteResult => ({ points: [req.start], reached: false, width: req.width, vias: 0, grid: g, ms: performance.now() - t0, reason });
    if (startCell < 0) return fail("The start is outside the search area.");

    const endLayers = req.end.layer ? [layers.indexOf(req.end.layer)].filter((i) => i >= 0) : layers.map((_, i) => i);
    const pad = req.end.pad;
    const endCell = cellOf(req.end.x, req.end.y);
    const isGoal = (li: number, c: number) => {
      if (!endLayers.includes(li)) return false;
      if (pad) {
        if (!pad.layers.includes(layers[li])) return false;
        const i = c % nx;
        const j = (c - i) / nx;
        return pointDistance(pad.shape, ox + i * g, oy + j * g) <= -Math.min(0.02, g / 2);
      }
      return c === endCell;
    };

    const total = N * layers.length;
    const cost = new Float32Array(total).fill(Infinity);
    const parent = new Int32Array(total).fill(-1);
    const dirOf = new Int8Array(total).fill(-1);
    const done = new Uint8Array(total);
    const heap = new Heap();
    const ex = (req.end.x - ox) / g;
    const ey = (req.end.y - oy) / g;
    const h = (c: number) => {
      const i = c % nx;
      const j = (c - i) / nx;
      const dx = Math.abs(i - ex);
      const dy = Math.abs(j - ey);
      return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
    };
    const viaCost = 2.5 / g;
    const starts = startLayer >= 0 ? [startLayer] : [];
    for (const li of starts) {
      const id = li * N + startCell;
      cost[id] = 0;
      heap.push(id, h(startCell));
    }
    let best = { id: starts.length ? starts[0] * N + startCell : -1, h: h(startCell) };
    let goal = -1;
    let steps = 0;
    const maxSteps = req.maxSteps ?? 400_000;
    while (heap.size) {
      const id = heap.pop();
      if (done[id]) continue;
      done[id] = 1;
      const li = Math.floor(id / N);
      const c = id - li * N;
      if (isGoal(li, c)) {
        goal = id;
        break;
      }
      const hc = h(c);
      if (hc < best.h) best = { id, h: hc };
      if (++steps > maxSteps) break;
      const i = c % nx;
      const j = (c - i) / nx;
      const cl = cells[li];
      const pd = dirOf[id];
      const base = cost[id];
      for (let d = 0; d < 8; d++) {
        let turn = 0;
        if (pd >= 0) {
          const diff = Math.abs(d - pd);
          turn = TURN[Math.min(diff, 8 - diff)];
          if (turn === Infinity) continue;
        }
        const ni = i + DIRS[d][0];
        const nj = j + DIRS[d][1];
        if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
        const nc = nj * nx + ni;
        if (cl[nc] & 1) continue;
        const nid = li * N + nc;
        if (done[nid]) continue;
        const ng = base + (d & 1 ? Math.SQRT2 : 1) + turn;
        if (ng < cost[nid]) {
          cost[nid] = ng;
          parent[nid] = id;
          dirOf[nid] = d;
          heap.push(nid, ng + h(nc));
        }
      }
      if (allowVia && !(cl[c] & 2)) {
        for (let lj = 0; lj < layers.length; lj++) {
          if (lj === li || cells[lj][c] & 2) continue;
          const nid = lj * N + c;
          if (done[nid]) continue;
          const ng = base + viaCost;
          if (ng < cost[nid]) {
            cost[nid] = ng;
            parent[nid] = id;
            dirOf[nid] = -1;
            heap.push(nid, ng + h(c));
          }
        }
      }
    }
    const reached = goal >= 0;
    const last = reached ? goal : best.id;
    if (last < 0) return fail("No free path from the start.");

    // Nodes back to points; a change of layer keeps the place and becomes a via.
    const nodes: RoutePoint[] = [];
    for (let id = last; id >= 0; id = parent[id]) {
      const li = Math.floor(id / N);
      const c = id - li * N;
      const i = c % nx;
      const j = (c - i) / nx;
      nodes.push({ x: ox + i * g, y: oy + j * g, layer: layers[li] });
    }
    nodes.reverse();
    nodes[0] = { ...req.start, layer: nodes[0].layer };
    let pts = simplify(nodes);
    if (reached && pad) {
      // The last part goes to the pad center when that keeps every gap.
      const endPt = { x: req.end.x, y: req.end.y };
      const tail = pts[pts.length - 1];
      const prev = pts.length > 1 && pts[pts.length - 2].layer === tail.layer ? pts[pts.length - 2] : undefined;
      let joined = false;
      if (prev) {
        for (const diagonalFirst of [false, true]) {
          const b = bend(prev, endPt, diagonalFirst).map((p) => ({ ...p, layer: tail.layer }));
          if (this.pathClear(b, req)) {
            pts = [...pts.slice(0, -2), ...b];
            joined = true;
            break;
          }
        }
      }
      if (!joined && this.segmentClear(tail, endPt, tail.layer, req.width, req.net, req.clearance ?? 0)) pts.push({ ...endPt, layer: tail.layer });
    } else if (reached && !pad && Math.hypot(pts[pts.length - 1].x - req.end.x, pts[pts.length - 1].y - req.end.y) > 1e-6) {
      const tail = pts[pts.length - 1];
      if (this.segmentClear(tail, req.end, tail.layer, req.width, req.net, req.clearance ?? 0)) pts.push({ x: req.end.x, y: req.end.y, layer: tail.layer });
    }
    pts = this.straighten(pts, req);
    // Every segment again with exact geometry; the path stops before a segment that fails.
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (a.layer === b.layer && !this.segmentClear(a, b, a.layer, req.width, req.net, req.clearance ?? 0)) {
        pts = pts.slice(0, i + 1);
        return { points: pts, reached: false, width: req.width, vias: countVias(pts), grid: g, ms: performance.now() - t0, reason: "A segment came too close to other copper." };
      }
    }
    return { points: pts, reached, width: req.width, vias: countVias(pts), grid: g, ms: performance.now() - t0, reason: reached ? undefined : "The end is not reachable without a violation; the trace stops at the nearest free point." };
  }

  /** Replaces runs of short steps with one 45-degree bend where the bend keeps every gap. */
  private straighten(pts: RoutePoint[], req: RouteRequest): RoutePoint[] {
    let out = pts;
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      const next: RoutePoint[] = [out[0]];
      let i = 0;
      while (i < out.length - 1) {
        let jumped = false;
        for (let j = Math.min(out.length - 1, i + 6); j >= i + 2; j--) {
          const layer = out[i].layer;
          if (out.slice(i, j + 1).some((p) => p.layer !== layer)) continue;
          for (const diagonalFirst of [false, true]) {
            const b = bend(out[i], out[j], diagonalFirst).map((p) => ({ ...p, layer }));
            if (b.length - 1 < j - i && this.pathClear(b, req)) {
              next.push(...b.slice(1));
              i = j;
              jumped = changed = true;
              break;
            }
          }
          if (jumped) break;
        }
        if (!jumped) {
          next.push(out[i + 1]);
          i++;
        }
      }
      out = simplify(next);
      if (!changed) break;
    }
    return out;
  }
}

/** Removes points in the middle of straight runs. */
function simplify(pts: RoutePoint[]): RoutePoint[] {
  const out: RoutePoint[] = [];
  for (const p of pts) {
    const n = out.length;
    if (n && Math.hypot(out[n - 1].x - p.x, out[n - 1].y - p.y) < 1e-9 && out[n - 1].layer === p.layer) continue;
    if (n >= 2) {
      const a = out[n - 2];
      const b = out[n - 1];
      if (a.layer === b.layer && b.layer === p.layer) {
        const crossZ = (b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x);
        const dot = (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y);
        if (Math.abs(crossZ) < 1e-9 && dot >= 0) {
          out[n - 1] = p;
          continue;
        }
      }
    }
    out.push(p);
  }
  return out;
}

const countVias = (pts: RoutePoint[]) => pts.reduce((n, p, i) => n + (i > 0 && pts[i - 1].layer !== p.layer ? 1 : 0), 0);
