/**
 * Copper geometry of a board for the live checks, the router and the pour refill: every pad, trace
 * segment, via and hole as a simple shape (a capsule or a rounded polygon), exact distances between
 * shapes, and a grid index for fast neighbor queries. Coordinates are board millimeters, y up, as in
 * Circuit JSON. No DOM; runs in web workers and in Node.
 */
import type { CircuitJson, El } from "../../model/types";
import { buildNetIndex, elementId, type NetIndex } from "../../model/nets";

export type P = { x: number; y: number };
export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
export type Layer = "top" | "bottom";

/** A capsule: the points within `r` of the segment a-b (a circle when a equals b). A polygon grown by `r`. */
export type Shape = { kind: "capsule"; ax: number; ay: number; bx: number; by: number; r: number } | { kind: "poly"; pts: P[]; r: number };

export type ItemKind = "pad" | "trace" | "via" | "hole";

export interface CopperItem {
  /** Unique key: the element id, with "#n" for segment n of a trace. */
  key: string;
  /** Circuit JSON id of the element. */
  id: string;
  kind: ItemKind;
  layers: Layer[];
  net?: string;
  cmp?: string;
  port?: string;
  shape: Shape;
  box: Box;
  /** The drill of a via, plated hole or unplated hole. */
  drill?: { x: number; y: number; r: number; plated: boolean };
}

// ---------------------------------------------------------------- shapes

export const circle = (x: number, y: number, r: number): Shape => ({ kind: "capsule", ax: x, ay: y, bx: x, by: y, r });
export const capsule = (ax: number, ay: number, bx: number, by: number, r: number): Shape => ({ kind: "capsule", ax, ay, bx, by, r });

const rot = (x: number, y: number, deg: number): P => {
  const a = (deg * Math.PI) / 180;
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
};

/** A rectangle around (cx, cy), turned counterclockwise by `deg`, with round corners of radius `cr`. */
export function rect(cx: number, cy: number, w: number, h: number, deg = 0, cr = 0): Shape {
  const r = Math.max(0, Math.min(cr, w / 2, h / 2));
  const hw = w / 2 - r;
  const hh = h / 2 - r;
  const pts = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([x, y]) => {
    const p = rot(x, y, deg);
    return { x: cx + p.x, y: cy + p.y };
  });
  return { kind: "poly", pts, r };
}

/** A pill (stadium) of the size w × h, turned by `deg`. */
export function pill(cx: number, cy: number, w: number, h: number, deg = 0): Shape {
  const r = Math.min(w, h) / 2;
  const half = Math.max(w, h) / 2 - r;
  const d = w >= h ? rot(half, 0, deg) : rot(0, half, deg);
  return capsule(cx - d.x, cy - d.y, cx + d.x, cy + d.y, r);
}

export function shapeBox(s: Shape, grow = 0): Box {
  if (s.kind === "capsule") {
    const g = s.r + grow;
    return { minX: Math.min(s.ax, s.bx) - g, minY: Math.min(s.ay, s.by) - g, maxX: Math.max(s.ax, s.bx) + g, maxY: Math.max(s.ay, s.by) + g };
  }
  const g = s.r + grow;
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of s.pts) {
    if (p.x < b.minX) b.minX = p.x;
    if (p.y < b.minY) b.minY = p.y;
    if (p.x > b.maxX) b.maxX = p.x;
    if (p.y > b.maxY) b.maxY = p.y;
  }
  return { minX: b.minX - g, minY: b.minY - g, maxX: b.maxX + g, maxY: b.maxY + g };
}

export const boxesTouch = (a: Box, b: Box) => a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
export const growBox = (b: Box, g: number): Box => ({ minX: b.minX - g, minY: b.minY - g, maxX: b.maxX + g, maxY: b.maxY + g });
export const unionBox = (a: Box, b: Box): Box => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) });

export function moveShape(s: Shape, dx: number, dy: number): Shape {
  if (s.kind === "capsule") return { ...s, ax: s.ax + dx, ay: s.ay + dy, bx: s.bx + dx, by: s.by + dy };
  return { ...s, pts: s.pts.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
}

export function turnShape(s: Shape, cx: number, cy: number, deg: number): Shape {
  const t = (x: number, y: number) => {
    const p = rot(x - cx, y - cy, deg);
    return { x: cx + p.x, y: cy + p.y };
  };
  if (s.kind === "capsule") {
    const a = t(s.ax, s.ay);
    const b = t(s.bx, s.by);
    return { ...s, ax: a.x, ay: a.y, bx: b.x, by: b.y };
  }
  return { ...s, pts: s.pts.map((p) => t(p.x, p.y)) };
}

/** The outline of a shape as a polygon with about `n` points per round corner, for the pour refill. */
export function shapePolygon(s: Shape, grow = 0, n = 8): [number, number][] {
  const r = s.r + grow;
  const out: [number, number][] = [];
  const arc = (cx: number, cy: number, a0: number, a1: number) => {
    const steps = Math.max(1, Math.ceil((Math.abs(a1 - a0) / (Math.PI / 2)) * n));
    for (let i = 0; i <= steps; i++) {
      const a = a0 + ((a1 - a0) * i) / steps;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  };
  if (s.kind === "capsule") {
    const ang = Math.hypot(s.bx - s.ax, s.by - s.ay) < 1e-9 ? 0 : Math.atan2(s.by - s.ay, s.bx - s.ax);
    if (r <= 0) return [];
    arc(s.bx, s.by, ang - Math.PI / 2, ang + Math.PI / 2);
    arc(s.ax, s.ay, ang + Math.PI / 2, ang + (3 * Math.PI) / 2);
    return out;
  }
  const pts = ccw(s.pts);
  if (r <= 1e-9) return pts.map((p) => [p.x, p.y]);
  // A polygon grown by r: each corner becomes an arc between the normals of its two edges. Only
  // convex corners get an arc; the polygons of pads are convex.
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[(i + pts.length - 1) % pts.length];
    const p = pts[i];
    const next = pts[(i + 1) % pts.length];
    const a0 = Math.atan2(p.y - prev.y, p.x - prev.x) - Math.PI / 2;
    let a1 = Math.atan2(next.y - p.y, next.x - p.x) - Math.PI / 2;
    while (a1 < a0) a1 += Math.PI * 2;
    arc(p.x, p.y, a0, a1);
  }
  return out;
}

export function signedArea(pts: P[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}
export const ccw = (pts: P[]) => (signedArea(pts) < 0 ? [...pts].reverse() : pts);

// ---------------------------------------------------------------- distances

export function pointSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): { d: number; x: number; y: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  const x = ax + t * dx;
  const y = ay + t * dy;
  return { d: Math.hypot(px - x, py - y), x, y };
}

const cross = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = cross(cx, cy, dx, dy, ax, ay);
  const d2 = cross(cx, cy, dx, dy, bx, by);
  const d3 = cross(ax, ay, bx, by, cx, cy);
  const d4 = cross(ax, ay, bx, by, dx, dy);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Closest points of two segments: the distance and the middle of the two closest points. */
export function segmentSegment(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): { d: number; x: number; y: number } {
  if (segmentsCross(ax, ay, bx, by, cx, cy, dx, dy)) {
    // The crossing point.
    const t = cross(cx, cy, dx, dy, ax, ay) / (cross(cx, cy, dx, dy, ax, ay) - cross(cx, cy, dx, dy, bx, by));
    return { d: 0, x: ax + (bx - ax) * t, y: ay + (by - ay) * t };
  }
  let best = { d: Infinity, x: 0, y: 0 };
  const take = (px: number, py: number, s: { d: number; x: number; y: number }) => {
    if (s.d < best.d) best = { d: s.d, x: (px + s.x) / 2, y: (py + s.y) / 2 };
  };
  take(ax, ay, pointSegment(ax, ay, cx, cy, dx, dy));
  take(bx, by, pointSegment(bx, by, cx, cy, dx, dy));
  take(cx, cy, pointSegment(cx, cy, ax, ay, bx, by));
  take(dx, dy, pointSegment(dx, dy, ax, ay, bx, by));
  return best;
}

export function pointInPolygon(x: number, y: number, pts: P[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Signed distance from a point to a shape: negative inside. */
export function pointDistance(s: Shape, x: number, y: number): number {
  if (s.kind === "capsule") return pointSegment(x, y, s.ax, s.ay, s.bx, s.by).d - s.r;
  let d = Infinity;
  const pts = s.pts;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const q = pointSegment(x, y, a.x, a.y, b.x, b.y).d;
    if (q < d) d = q;
  }
  return (pointInPolygon(x, y, pts) ? -d : d) - s.r;
}

/**
 * The gap between two shapes (negative or zero when they touch or overlap) and the place between
 * the closest points.
 */
export function shapeGap(a: Shape, b: Shape): { d: number; x: number; y: number } {
  if (a.kind === "capsule" && b.kind === "capsule") {
    const s = segmentSegment(a.ax, a.ay, a.bx, a.by, b.ax, b.ay, b.bx, b.by);
    return { d: s.d - a.r - b.r, x: s.x, y: s.y };
  }
  if (a.kind === "capsule") return shapeGap(b, a);
  // a is a polygon.
  const edges = (s: Shape): [number, number, number, number][] =>
    s.kind === "capsule" ? [[s.ax, s.ay, s.bx, s.by]] : s.pts.map((p, i) => [p.x, p.y, s.pts[(i + 1) % s.pts.length].x, s.pts[(i + 1) % s.pts.length].y]);
  const bPts: P[] = b.kind === "capsule" ? [{ x: b.ax, y: b.ay }, { x: b.bx, y: b.by }] : b.pts;
  for (const p of bPts) if (pointInPolygon(p.x, p.y, a.pts)) return { d: -Math.max(a.r, b.r, 0.001), x: p.x, y: p.y };
  if (b.kind === "poly") for (const p of a.pts) if (pointInPolygon(p.x, p.y, b.pts)) return { d: -Math.max(a.r, b.r, 0.001), x: p.x, y: p.y };
  let best = { d: Infinity, x: 0, y: 0 };
  for (const [ax, ay, bx, by] of edges(a))
    for (const [cx, cy, dx, dy] of edges(b)) {
      const s = segmentSegment(ax, ay, bx, by, cx, cy, dx, dy);
      // Crossing edges: the shapes overlap.
      if (s.d === 0) return { d: -Math.max(a.r, b.r, 0.001), x: s.x, y: s.y };
      if (s.d < best.d) best = s;
    }
  return { d: best.d - a.r - b.r, x: best.x, y: best.y };
}

// ---------------------------------------------------------------- items of a board

const L = (layer: unknown): Layer => (layer === "bottom" ? "bottom" : "top");

/** The shape of a pad, plated hole, via or hole element; undefined for other elements. */
export function elementShape(e: El): Shape | undefined {
  if (e.type === "pcb_smtpad") {
    const deg = e.ccw_rotation ?? 0;
    if (e.shape === "circle") return circle(e.x, e.y, e.radius);
    if (e.shape === "polygon" && Array.isArray(e.points)) return { kind: "poly", pts: e.points.map((p: P) => ({ x: p.x, y: p.y })), r: 0 };
    if (e.shape === "pill" || e.shape === "rotated_pill") return pill(e.x, e.y, e.width, e.height, deg);
    return rect(e.x, e.y, e.width ?? 0, e.height ?? 0, deg, e.rect_border_radius ?? e.corner_radius ?? 0);
  }
  if (e.type === "pcb_plated_hole") {
    if (e.shape === "circle") return circle(e.x, e.y, (e.outer_diameter ?? e.hole_diameter ?? 1) / 2);
    const w = e.outer_width ?? e.rect_pad_width ?? e.hole_width ?? e.hole_diameter ?? 1;
    const h = e.outer_height ?? e.rect_pad_height ?? e.hole_height ?? e.hole_diameter ?? 1;
    const deg = e.ccw_rotation ?? 0;
    if (e.shape === "pill" || e.shape === "oval" || e.shape === "pill_hole_with_rect_pad") return e.shape === "pill_hole_with_rect_pad" ? rect(e.x, e.y, w, h, deg) : pill(e.x, e.y, w, h, deg);
    return rect(e.x, e.y, w, h, deg);
  }
  if (e.type === "pcb_via") return circle(e.x, e.y, (e.outer_diameter ?? 0.6) / 2);
  if (e.type === "pcb_hole") {
    if (e.hole_diameter) return circle(e.x, e.y, e.hole_diameter / 2);
    return pill(e.x, e.y, e.hole_width ?? 1, e.hole_height ?? 1, e.ccw_rotation ?? 0);
  }
  return undefined;
}

const drillOf = (e: El): CopperItem["drill"] => {
  if (e.type === "pcb_via") return { x: e.x, y: e.y, r: (e.hole_diameter ?? 0.3) / 2, plated: true };
  if (e.type === "pcb_plated_hole") return { x: e.x, y: e.y, r: (e.hole_diameter ?? Math.min(e.hole_width ?? 1, e.hole_height ?? 1)) / 2, plated: true };
  if (e.type === "pcb_hole") return { x: e.x, y: e.y, r: (e.hole_diameter ?? Math.min(e.hole_width ?? 1, e.hole_height ?? 1)) / 2, plated: false };
  return undefined;
};

/** Every copper item of a board (pads, plated holes, vias, trace segments) and the unplated holes. */
export function copperItems(cj: CircuitJson, nets: NetIndex = buildNetIndex(cj)): CopperItem[] {
  const items: CopperItem[] = [];
  const add = (it: Omit<CopperItem, "box">) => items.push({ ...it, box: shapeBox(it.shape) });
  for (const e of cj as El[]) {
    const id = elementId(e);
    const net = nets.netOfElement.get(id);
    switch (e.type) {
      case "pcb_smtpad":
      case "pcb_plated_hole": {
        const shape = elementShape(e);
        if (!shape) break;
        const layers: Layer[] = e.type === "pcb_smtpad" ? [L(e.layer)] : ["top", "bottom"];
        add({ key: id, id, kind: "pad", layers, net, cmp: e.pcb_component_id, port: e.pcb_port_id, shape, drill: drillOf(e) });
        break;
      }
      case "pcb_via":
        add({ key: id, id, kind: "via", layers: ["top", "bottom"], net, shape: elementShape(e)!, drill: drillOf(e) });
        break;
      case "pcb_hole":
        add({ key: id, id, kind: "hole", layers: ["top", "bottom"], cmp: e.pcb_component_id, shape: elementShape(e)!, drill: drillOf(e) });
        break;
      case "pcb_trace": {
        const route = (e.route ?? []) as El[];
        for (let i = 0; i + 1 < route.length; i++) {
          const a = route[i];
          const b = route[i + 1];
          if (a.route_type === "via") {
            add({ key: `${id}#v${i}`, id, kind: "via", layers: ["top", "bottom"], net, shape: circle(a.x, a.y, 0.3), drill: { x: a.x, y: a.y, r: 0.15, plated: true } });
            continue;
          }
          if (b.route_type !== "wire" || a.layer !== b.layer) continue;
          add({ key: `${id}#${i}`, id, kind: "trace", layers: [L(a.layer)], net, shape: capsule(a.x, a.y, b.x, b.y, (a.width ?? 0.15) / 2) });
        }
        break;
      }
    }
  }
  return items;
}

/** The board outline as a closed list of points (y up). */
export function boardOutline(cj: CircuitJson): P[] {
  const b = (cj as El[]).find((e) => e.type === "pcb_board");
  if (!b) return [];
  if (b.outline?.length) return b.outline.map((p: P) => ({ x: p.x, y: p.y }));
  const { x, y } = b.center ?? { x: 0, y: 0 };
  return [
    { x: x - b.width / 2, y: y - b.height / 2 },
    { x: x + b.width / 2, y: y - b.height / 2 },
    { x: x + b.width / 2, y: y + b.height / 2 },
    { x: x - b.width / 2, y: y + b.height / 2 },
  ];
}

/** Courtyard shapes of every footprint, with the side of the footprint. */
export function courtyards(cj: CircuitJson): Map<string, { layer: Layer; shapes: Shape[] }> {
  const out = new Map<string, { layer: Layer; shapes: Shape[] }>();
  for (const e of cj as El[]) {
    if (!e.type.startsWith("pcb_courtyard") || !e.pcb_component_id) continue;
    let s: Shape | undefined;
    if (e.type === "pcb_courtyard_rect" && e.center) s = rect(e.center.x, e.center.y, e.width, e.height, e.ccw_rotation ?? 0);
    else if (e.type === "pcb_courtyard_outline" && e.outline?.length > 2) s = { kind: "poly", pts: e.outline.map((p: P) => ({ x: p.x, y: p.y })), r: 0 };
    else if (e.type === "pcb_courtyard_circle" && e.center) s = circle(e.center.x, e.center.y, e.radius);
    if (!s) continue;
    const entry = out.get(e.pcb_component_id) ?? { layer: L(e.layer), shapes: [] };
    entry.shapes.push(s);
    out.set(e.pcb_component_id, entry);
  }
  return out;
}

// ---------------------------------------------------------------- grid index

/** A uniform grid over item boxes for neighbor queries. */
export class Grid<T extends { box: Box }> {
  private cells = new Map<number, T[]>();
  constructor(
    readonly items: T[],
    readonly cell = 2,
  ) {
    for (const it of items) this.insert(it);
  }
  private k(ix: number, iy: number) {
    return (ix + 50000) * 100000 + (iy + 50000);
  }
  insert(it: T) {
    const c = this.cell;
    for (let ix = Math.floor(it.box.minX / c); ix <= Math.floor(it.box.maxX / c); ix++)
      for (let iy = Math.floor(it.box.minY / c); iy <= Math.floor(it.box.maxY / c); iy++) {
        const key = this.k(ix, iy);
        const list = this.cells.get(key);
        if (list) list.push(it);
        else this.cells.set(key, [it]);
      }
  }
  /** Items whose box touches `box`, each once. */
  query(box: Box): T[] {
    const c = this.cell;
    const seen = new Set<T>();
    const out: T[] = [];
    for (let ix = Math.floor(box.minX / c); ix <= Math.floor(box.maxX / c); ix++)
      for (let iy = Math.floor(box.minY / c); iy <= Math.floor(box.maxY / c); iy++)
        for (const it of this.cells.get(this.k(ix, iy)) ?? []) {
          if (seen.has(it) || !boxesTouch(it.box, box)) continue;
          seen.add(it);
          out.push(it);
        }
    return out;
  }
}
