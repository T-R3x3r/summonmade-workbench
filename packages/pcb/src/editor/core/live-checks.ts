import type { FactoryLimits, LimitKey } from "../../checks/profile";
import { type Box, Grid, growBox } from "../../model/grid";
import { buildNetIndex, type NetIndex } from "../../model/nets";
import type { CircuitJson, El } from "../../model/types";
import { boardOutline, capsule, copperItems, courtyards, moveShape, pointInPolygon, shapeBox, shapeGap, turnShape, type CopperItem, type Layer, type P, type Shape } from "./shapes";

export interface LiveViolation {
  key: string;
  rule: "clearance" | "copper_edge" | "hole" | "courtyard";
  severity: "error" | "warning";
  message: string;
  x: number;
  y: number;
  ids: string[];
  gap: number;
  need: number;
}

const KIND_NAME: Record<CopperItem["kind"], string> = { pad: "pad", trace: "trace", via: "via", hole: "unplated hole" };
const mm = (v: number) => `${+Math.max(0, v).toFixed(3)} mm`;

export function neededGap(a: CopperItem, b: CopperItem, limits: FactoryLimits): { need: number; key: LimitKey } {
  if (a.kind === "hole" || b.kind === "hole") return { need: limits.minHoleToTrack, key: "minHoleToTrack" };
  if (a.kind === "pad" && b.kind === "pad") return { need: limits.minPadToPad, key: "minPadToPad" };
  if (a.kind === "pad" || b.kind === "pad") return { need: limits.minPadToTrack, key: "minPadToTrack" };
  return { need: limits.minClearance, key: "minClearance" };
}

const sameLayer = (a: Layer[], b: Layer[]) => a.some((l) => b.includes(l));
const sameNet = (a: CopperItem, b: CopperItem) => !!a.net && a.net === b.net;

export class LiveChecker {
  readonly nets: NetIndex;
  readonly items: CopperItem[];
  readonly grid: Grid<CopperItem>;
  readonly outline: P[];
  private yards: ReturnType<typeof courtyards>;
  private yardGrid: Grid<{ cmp: string; layer: Layer; shape: Shape; box: Box }>;
  private refs = new Map<string, string>();

  constructor(
    cj: CircuitJson,
    readonly limits: FactoryLimits,
    nets?: NetIndex,
  ) {
    this.nets = nets ?? buildNetIndex(cj);
    this.items = copperItems(cj, this.nets);
    this.grid = new Grid(this.items, 2);
    this.outline = boardOutline(cj);
    this.yards = courtyards(cj);
    const yardItems = [...this.yards].flatMap(([cmp, y]) => y.shapes.map((shape) => ({ cmp, layer: y.layer, shape, box: shapeBox(shape) })));
    this.yardGrid = new Grid(yardItems, 4);
    const names = new Map((cj as El[]).filter((e) => e.type === "source_component").map((e) => [e.source_component_id, e.name as string]));
    for (const e of cj as El[]) if (e.type === "pcb_component") this.refs.set(e.pcb_component_id, names.get(e.source_component_id) ?? "");
  }

  refOf(cmp?: string) {
    return cmp ? this.refs.get(cmp) || cmp : "";
  }

  private describe(it: CopperItem) {
    const ref = this.refOf(it.cmp);
    const net = it.net ? this.nets.nets.get(it.net)?.name : undefined;
    return `${ref ? `${ref} ` : ""}${KIND_NAME[it.kind]}${net && it.kind !== "hole" ? ` on ${net}` : ""}`;
  }

  componentItems(cmp: string): CopperItem[] {
    return this.items.filter((it) => it.cmp === cmp);
  }

  checkItems(changed: CopperItem[], skip: (it: CopperItem) => boolean = () => false): LiveViolation[] {
    const out: LiveViolation[] = [];
    const l = this.limits;
    const reach = Math.max(l.minClearance, l.minPadToPad, l.minPadToTrack, l.minHoleToTrack, l.minHoleToHole, l.minCopperToEdge) + 0.01;
    for (const a of changed) {
      for (const b of this.grid.query(growBox(a.box, reach))) {
        if (skip(b) || b === a) continue;
        if (sameLayer(a.layers, b.layers) && !sameNet(a, b) && !(a.kind === "hole" && b.kind === "hole")) {
          const { need, key } = neededGap(a, b, l);
          const g = shapeGap(a.shape, b.shape);
          if (g.d < need - 1e-6) {
            out.push({
              key: `${a.key}|${b.key}`,
              rule: a.kind === "hole" || b.kind === "hole" ? "hole" : "clearance",
              severity: l.severity[key] === "warning" ? "warning" : "error",
              message: g.d <= 0 ? `${cap(this.describe(a))} touches ${this.describe(b)}.` : `${cap(this.describe(a))} is ${mm(g.d)} from ${this.describe(b)}. The factory needs ${mm(need)}.`,
              x: g.x,
              y: g.y,
              ids: [a.id, b.id],
              gap: g.d,
              need,
            });
          }
        }
        if (a.drill && b.drill) {
          const viaPair = a.kind === "via" && b.kind === "via";
          const need = viaPair ? l.minViaHoleToHole : l.minHoleToHole;
          const gap = Math.hypot(a.drill.x - b.drill.x, a.drill.y - b.drill.y) - a.drill.r - b.drill.r;
          if (gap < need - 1e-6 && a.id !== b.id) {
            out.push({ key: `${a.key}|${b.key}|drill`, rule: "hole", severity: l.severity[viaPair ? "minViaHoleToHole" : "minHoleToHole"] === "warning" ? "warning" : "error", message: `Two holes are ${mm(gap)} apart. The factory needs ${mm(need)}.`, x: (a.drill.x + b.drill.x) / 2, y: (a.drill.y + b.drill.y) / 2, ids: [a.id, b.id], gap, need });
          }
        }
      }
      if (a.kind !== "hole") {
        const edge = this.edgeGap(a.shape);
        if (edge && edge.d < l.minCopperToEdge - 1e-6) {
          out.push({
            key: `${a.key}|edge`,
            rule: "copper_edge",
            severity: l.severity.minCopperToEdge === "warning" ? "warning" : "error",
            message: edge.outside ? `${cap(this.describe(a))} is outside the board.` : `${cap(this.describe(a))} is ${mm(edge.d)} from the board edge. The factory needs ${mm(l.minCopperToEdge)}.`,
            x: edge.x,
            y: edge.y,
            ids: [a.id],
            gap: edge.d,
            need: l.minCopperToEdge,
          });
        }
      }
    }
    return out;
  }

  edgeGap(s: Shape): { d: number; x: number; y: number; outside: boolean } | undefined {
    const o = this.outline;
    if (o.length < 3) return undefined;
    let best = { d: Infinity, x: 0, y: 0 };
    for (let i = 0; i < o.length; i++) {
      const p = o[i];
      const q = o[(i + 1) % o.length];
      const g = shapeGap(s, capsule(p.x, p.y, q.x, q.y, 0));
      if (g.d < best.d) best = g;
    }
    const c = s.kind === "capsule" ? { x: s.ax, y: s.ay } : s.pts[0];
    const outside = !pointInPolygon(c.x, c.y, o);
    return { ...best, d: outside ? -1 : best.d, outside };
  }

  checkMove(cmp: string, dx: number, dy: number, turn?: { deg: number; cx: number; cy: number }): LiveViolation[] {
    const place = (s: Shape) => moveShape(turn?.deg ? turnShape(s, turn.cx, turn.cy, turn.deg) : s, dx, dy);
    const changed = this.componentItems(cmp).map((it) => {
      const shape = place(it.shape);
      let drill = it.drill;
      if (drill) {
        const d = place({ kind: "capsule", ax: drill.x, ay: drill.y, bx: drill.x, by: drill.y, r: drill.r });
        if (d.kind === "capsule") drill = { ...drill, x: d.ax, y: d.ay };
      }
      return { ...it, shape, drill, box: shapeBox(shape) };
    });
    const out = this.checkItems(changed, (it) => it.cmp === cmp);
    const yard = this.yards.get(cmp);
    if (yard) {
      const seen = new Set<string>();
      for (const s of yard.shapes.map(place)) {
        for (const other of this.yardGrid.query(shapeBox(s))) {
          if (other.cmp === cmp || other.layer !== yard.layer || seen.has(other.cmp)) continue;
          const g = shapeGap(s, other.shape);
          if (g.d < -1e-4) {
            seen.add(other.cmp);
            out.push({ key: `${cmp}|${other.cmp}|yard`, rule: "courtyard", severity: "warning", message: `Courtyards of ${this.refOf(cmp)} and ${this.refOf(other.cmp)} overlap.`, x: g.x, y: g.y, ids: [cmp, other.cmp], gap: g.d, need: 0 });
          }
        }
      }
    }
    return out;
  }

  /** A change of layer between two points is a via. */
  checkTrace(points: { x: number; y: number; layer: Layer }[], width: number, net: string | undefined, via?: { diameter: number; drill: number }): LiveViolation[] {
    const changed: CopperItem[] = [];
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (a.layer !== b.layer) {
        const r = (via?.diameter ?? 0.6) / 2;
        const shape = capsule(a.x, a.y, a.x, a.y, r);
        changed.push({ key: `new-via-${i}`, id: "new-trace", kind: "via", layers: ["top", "bottom"], net, shape, box: shapeBox(shape), drill: { x: a.x, y: a.y, r: (via?.drill ?? 0.3) / 2, plated: true } });
        continue;
      }
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-9) continue;
      const shape = capsule(a.x, a.y, b.x, b.y, width / 2);
      changed.push({ key: `new-${i}`, id: "new-trace", kind: "trace", layers: [a.layer], net, shape, box: shapeBox(shape) });
    }
    return this.checkItems(changed);
  }
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
