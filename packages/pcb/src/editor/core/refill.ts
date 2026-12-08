/**
 * Pour refill: fills the copper zones of a board again after an edit, so a moved part, trace or via
 * never sits in an old fill. Each zone uses its own settings from KiCad (clearance, thinnest fill,
 * thermal relief gap and spoke width, pad connection, island removal, priority) and never goes below
 * the limits of the factory profile (copper clearance, pad to trace, unplated hole to copper, copper
 * to board edge, thinnest trace).
 *
 * The polygon work uses the Manifold 2D kernel (Clipper2 inside), which runs in web workers and in
 * Node. A refill only touches the zones that an edit reaches; the other zones keep their fill.
 *
 * A pour without a zone (a fill from another tool, with no outline or settings) is cut back around
 * copper of other nets with the profile limits; the cut-out area does not fill again.
 */
import { getManifoldModule } from "@tscircuit/manifold-2d";
import type { FactoryLimits } from "../../checks/profile";
import { buildNetIndex, elementId } from "../../model/nets";
import type { CircuitJson, El, Zone, ZoneConnection } from "../../model/types";
import { boardOutline, boxesTouch, ccw, copperItems, pointInPolygon, shapeBox, shapePolygon, signedArea, type Box, type CopperItem, type Layer, type P } from "./shapes";

type Ring = [number, number][];
// The kernel types come from the vendored Manifold bindings; the refill uses a small part of them.
type CS = {
  add(o: CS): CS;
  subtract(o: CS): CS;
  intersect(o: CS): CS;
  offset(delta: number, join?: "Round" | "Square" | "Miter", miterLimit?: number, segments?: number): CS;
  decompose(): CS[];
  toPolygons(): Ring[];
  area(): number;
  isEmpty(): boolean;
  delete(): void;
};
interface Kernel {
  CrossSection: { ofPolygons(p: Ring[], fill?: "NonZero" | "EvenOdd" | "Positive"): CS; union(list: CS[]): CS };
}

export interface RefillRequest {
  zones: Zone[];
  limits: FactoryLimits;
  /** Pad connections that differ from the zone, keyed "R1.2" (reference and pad number). */
  padConnections?: Record<string, ZoneConnection>;
  /** The board edge clearance of the source file, used when larger than the profile limit. */
  edgeClearance?: number;
  /** Only zones that touch one of these areas on one of the layers refill; all zones without it. */
  changed?: { box: Box; layers: Layer[] }[];
}

export interface RefillResult {
  cj: CircuitJson;
  /** Zones and pours that were filled again. */
  zones: string[];
  pours: number;
  ms: number;
}

/** The pours of a board that belong to a zone: same layer, same net, inside the zone outline. */
export function poursOfZone(cj: CircuitJson, zone: Zone, netOfPour: (e: El) => string | undefined): El[] {
  const xs = zone.outline.map((p) => p.x);
  const ys = zone.outline.map((p) => p.y);
  const zb = { minX: Math.min(...xs) - 0.05, minY: Math.min(...ys) - 0.05, maxX: Math.max(...xs) + 0.05, maxY: Math.max(...ys) + 0.05 };
  return (cj as El[]).filter((e) => {
    if (e.type !== "pcb_copper_pour" || e.layer !== zone.layer) return false;
    if (String(e.pcb_copper_pour_id).startsWith(`pcb_copper_pour_${zone.id}_`)) return true;
    if (e.zone_id !== undefined) return e.zone_id === zone.id;
    if (netOfPour(e) !== zone.net) return false;
    const pts = pourRing(e);
    return pts.length > 0 && pts.every((p) => p.x >= zb.minX && p.x <= zb.maxX && p.y >= zb.minY && p.y <= zb.maxY);
  });
}

/** The outer ring of a pour element. */
export function pourRing(e: El): P[] {
  if (Array.isArray(e.points)) return e.points;
  if (e.brep_shape?.outer_ring?.vertices) return e.brep_shape.outer_ring.vertices;
  if (e.shape === "rect" && e.center) {
    const { x, y } = e.center;
    return [
      { x: x - e.width / 2, y: y - e.height / 2 },
      { x: x + e.width / 2, y: y - e.height / 2 },
      { x: x + e.width / 2, y: y + e.height / 2 },
      { x: x - e.width / 2, y: y + e.height / 2 },
    ];
  }
  return [];
}

const pourRings = (e: El): Ring[] => {
  const toRing = (pts: P[]): Ring => ccwRing(pts.map((p) => [p.x, p.y] as [number, number]));
  if (e.brep_shape?.outer_ring) return [toRing(e.brep_shape.outer_ring.vertices), ...(e.brep_shape.inner_rings ?? []).map((r: { vertices: P[] }) => cwRing(r.vertices.map((p) => [p.x, p.y] as [number, number])))];
  return [toRing(pourRing(e))];
};

const ringArea = (r: Ring) => signedArea(r.map(([x, y]) => ({ x, y })));
const ccwRing = (r: Ring): Ring => (ringArea(r) < 0 ? [...r].reverse() : r);
const cwRing = (r: Ring): Ring => (ringArea(r) > 0 ? [...r].reverse() : r);

let kernel: Promise<Kernel> | undefined;
const loadKernel = () => (kernel ??= getManifoldModule() as unknown as Promise<Kernel>);

/** Loads the polygon kernel ahead of the first refill. */
export async function warmRefill(): Promise<void> {
  await loadKernel();
}

/** The pad number of a pad element, for the per-pad zone connections. */
const padKey = (e: El, refs: Map<string, string>) => `${refs.get(e.pcb_component_id) ?? ""}.${(e.port_hints ?? [])[0] ?? ""}`;

export async function refillPours(cj: CircuitJson, req: RefillRequest): Promise<RefillResult> {
  const t0 = performance.now();
  const M = await loadKernel();
  const CS = M.CrossSection;
  const trash: CS[] = [];
  const keep = (c: CS) => (trash.push(c), c);
  const els = cj as El[];
  const nets = buildNetIndex(cj);
  const netOfPour = (e: El) => {
    const info = nets.nets.get(nets.netOfElement.get(e.pcb_copper_pour_id) ?? "");
    const zoneNet = req.zones.find((z) => z.net === info?.name || info?.aliases?.includes(z.net))?.net;
    return zoneNet ?? info?.name ?? e.net_name;
  };
  const sourceNetOf = new Map<string, string>();
  for (const e of els) if (e.type === "source_net" && !sourceNetOf.has(e.name)) sourceNetOf.set(e.name, e.source_net_id);
  const items = copperItems(cj, nets);
  const refs = new Map<string, string>();
  {
    const names = new Map(els.filter((e) => e.type === "source_component").map((e) => [e.source_component_id, e.name as string]));
    for (const e of els) if (e.type === "pcb_component") refs.set(e.pcb_component_id, names.get(e.source_component_id) ?? "");
  }
  const padEls = new Map(els.filter((e) => e.type === "pcb_smtpad" || e.type === "pcb_plated_hole").map((e) => [elementId(e), e]));
  const l = req.limits;
  const edgeGap = Math.max(l.minCopperToEdge, req.edgeClearance ?? 0);
  const outline = boardOutline(cj);
  const board = outline.length > 2 ? keep(keep(CS.ofPolygons([ccwRing(outline.map((p) => [p.x, p.y]))])).offset(-edgeGap, "Round")) : undefined;

  const touches = (box: Box, layer: Layer) => !req.changed || req.changed.some((c) => c.layers.includes(layer) && boxesTouch(c.box, box));
  const zoneBox = (pts: P[]): Box => ({ minX: Math.min(...pts.map((p) => p.x)), minY: Math.min(...pts.map((p) => p.y)), maxX: Math.max(...pts.map((p) => p.x)), maxY: Math.max(...pts.map((p) => p.y)) });

  // Each zone, and each pour without a zone, as a fill job.
  type Job = { zone: Zone; area: () => CS; old: El[] };
  const jobs: Job[] = [];
  const claimed = new Set<El>();
  const zones = [...req.zones].filter((z) => !z.keepout).sort((a, b) => b.priority - a.priority);
  for (const zone of zones) {
    const old = poursOfZone(cj, zone, netOfPour);
    old.forEach((e) => claimed.add(e));
    if (!touches(zoneBox(zone.outline), zone.layer)) continue;
    jobs.push({ zone, old, area: () => keep(CS.ofPolygons([ccwRing(zone.outline.map((p) => [p.x, p.y]))])) });
  }
  for (const e of els) {
    if (e.type !== "pcb_copper_pour" || claimed.has(e)) continue;
    const net = netOfPour(e);
    const layer: Layer = e.layer === "bottom" ? "bottom" : "top";
    const ring = pourRing(e);
    if (!net || ring.length < 3 || !touches(zoneBox(ring), layer)) continue;
    const zone: Zone = { id: `p${elementId(e).replace(/\W+/g, "")}`, net, layer, outline: ring, clearance: l.minClearance, minWidth: l.minTraceWidth, thermalGap: 0, thermalSpoke: 0, connect: "solid", islands: "keep", priority: -1 };
    jobs.push({ zone, old: [e], area: () => keep(CS.ofPolygons(pourRings(e), "EvenOdd")) });
  }

  const filled = new Map<string, { layer: Layer; net: string; cs: CS }>();
  const replaced = new Map<El, El[]>();
  const done: string[] = [];
  let count = 0;
  try {
    for (const { zone, area: makeArea, old } of jobs) {
      const layer = zone.layer;
      const netId = [...nets.nets.values()].find((n) => n.name === zone.net || n.aliases?.includes(zone.net))?.id;
      let area = makeArea();
      if (board) area = keep(area.intersect(board));
      for (const k of req.zones) if (k.keepout && k.layer === layer) area = keep(area.subtract(keep(CS.ofPolygons([ccwRing(k.outline.map((p) => [p.x, p.y]))]))));
      // A local refill: the fill changes only in a window around the edit; the old fill stays
      // outside the window. The fill is worked out on a larger window, so the shrink and grow of
      // the thinnest width and the thermal spokes are right inside the window.
      const changedHere = (req.changed ?? []).filter((c) => c.layers.includes(layer));
      const zoneArea = (zoneBox(zone.outline).maxX - zoneBox(zone.outline).minX) * (zoneBox(zone.outline).maxY - zoneBox(zone.outline).minY);
      const win = changedHere.length ? growBoxBy(changedHere.map((c) => c.box).reduce((a, b) => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) })), 2.5) : undefined;
      const local = !!win && old.length > 0 && zone.priority >= 0 && (win.maxX - win.minX) * (win.maxY - win.minY) < zoneArea * 0.4;
      const big = win && growBoxBy(win, Math.max(zone.clearance, l.minClearance, l.minPadToTrack) + Math.max(zone.minWidth, l.minTraceWidth) + zone.thermalGap + 1.5);
      if (local && big) area = keep(area.intersect(keep(CS.ofPolygons([boxRing(big)]))));
      const zb = local && big ? big : growBoxBy(zoneBox(zone.outline), 2);

      // Copper of other nets, grown by the gap that each kind needs.
      const groups = new Map<number, Ring[]>();
      const push = (gap: number, ring: Ring) => {
        if (ring.length < 3) return;
        const key = Math.round(gap * 1e4) / 1e4;
        const list = groups.get(key);
        if (list) list.push(ccwRing(ring));
        else groups.set(key, [ccwRing(ring)]);
      };
      const same: CopperItem[] = [];
      for (const it of items) {
        if (!it.layers.includes(layer) || !boxesTouch(it.box, zb)) continue;
        if (netId && it.net === netId) {
          same.push(it);
          continue;
        }
        const gap = it.kind === "hole" ? Math.max(zone.clearance, l.minHoleToTrack) : it.kind === "pad" ? Math.max(zone.clearance, l.minPadToTrack) : Math.max(zone.clearance, l.minClearance);
        push(gap, shapePolygon(it.shape, 0, 6));
      }
      for (const [, f] of filled) if (f.layer === layer && f.net !== zone.net) for (const r of f.cs.toPolygons()) push(Math.max(zone.clearance, l.minClearance), r);
      const blocks = [...groups].map(([gap, rings]) => keep(keep(CS.ofPolygons(rings, "NonZero")).offset(gap, "Round")));
      const obstacles = blocks.length ? keep(CS.union(blocks)) : undefined;
      const free = obstacles ? keep(area.subtract(obstacles)) : area;

      // Pads of the zone net: thermal relief, solid, or kept apart.
      const relief: Ring[] = [];
      const apart: Ring[] = [];
      const spokes: Ring[] = [];
      const minWidth = Math.max(zone.minWidth, l.minTraceWidth);
      for (const it of same) {
        if (it.kind !== "pad") continue;
        const el = padEls.get(it.id);
        const own = el ? req.padConnections?.[padKey(el, refs)] : undefined;
        const mode: ZoneConnection = own ?? (zone.connect === "thermal-tht" ? (el?.type === "pcb_plated_hole" ? "thermal" : "solid") : zone.connect);
        if (mode === "solid") continue;
        if (mode === "none") {
          apart.push(...offsetRing(it, Math.max(zone.clearance, l.minPadToTrack)));
          continue;
        }
        relief.push(...offsetRing(it, zone.thermalGap));
        spokes.push(...spokeRings(it, el, zone.thermalGap + minWidth, Math.max(zone.thermalSpoke, minWidth)));
      }
      const reliefCS = relief.length ? keep(keep(CS.ofPolygons(relief, "NonZero")).offset(0, "Round")) : undefined;
      let fill = reliefCS ? keep(free.subtract(reliefCS)) : free;
      if (apart.length) fill = keep(fill.subtract(keep(CS.ofPolygons(apart, "NonZero"))));
      // The thinnest part of the fill: shrink by half the width, then grow back.
      fill = keep(keep(fill.offset(-minWidth / 2, "Round")).offset(minWidth / 2, "Round"));
      if (spokes.length) {
        const spokeCS = keep(keep(CS.ofPolygons(spokes, "NonZero")).intersect(free));
        const parts = spokeCS.decompose();
        parts.forEach(keep);
        const joined = parts.filter((p) => !keep(p.intersect(fill)).isEmpty());
        if (joined.length) fill = keep(fill.add(keep(CS.union(joined))));
      }

      if (local && win) {
        // The new fill inside the window, the old fill outside; closing by a few microns joins the
        // two along the seam.
        const w = keep(CS.ofPolygons([boxRing(win)]));
        const before = keep(CS.ofPolygons(old.flatMap(pourRings), "EvenOdd"));
        fill = keep(keep(before.subtract(w)).add(keep(fill.intersect(w))));
        fill = keep(keep(fill.offset(0.002, "Round")).offset(-0.002, "Round"));
      }

      // Islands: a part of the fill counts when it touches copper of the zone net.
      const parts = fill.decompose();
      parts.forEach(keep);
      const sameAll = local ? items.filter((it) => it.layers.includes(layer) && !!netId && it.net === netId) : same;
      const sameRings = sameAll.map((it) => shapePolygon(it.shape, 0.001, 4)).filter((r) => r.length > 2).map(ccwRing);
      const sameCS = sameRings.length ? keep(CS.ofPolygons(sameRings, "NonZero")) : undefined;
      const kept = parts.filter((p) => {
        if (zone.islands === "keep") return true;
        const joined = sameCS ? !keep(p.intersect(sameCS)).isEmpty() : false;
        if (joined) return true;
        return zone.islands === "area" && p.area() >= (zone.minIslandArea ?? 0);
      });
      const merged = kept.length ? keep(CS.union(kept)) : keep(CS.ofPolygons([]));
      filled.set(zone.id, { layer, net: zone.net, cs: merged });

      const ownSourceNet = [...(nets.netOfSourceNet ?? new Map<string, string>())].find(([, n]) => n === netId)?.[0];
      const sourceNet = old[0]?.source_net_id ?? ownSourceNet ?? sourceNetOf.get(zone.net);
      const fresh: El[] = kept.map((p, k) => {
        const rings = p.toPolygons().map((r) => r.map(([x, y]) => ({ x: round(x), y: round(y) })));
        rings.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)));
        const [outer, ...inner] = rings;
        return {
          type: "pcb_copper_pour",
          pcb_copper_pour_id: `pcb_copper_pour_${zone.id}_${k}`,
          layer,
          ...(sourceNet ? { source_net_id: sourceNet } : {}),
          net_name: zone.net,
          shape: "brep",
          covered_with_solder_mask: true,
          brep_shape: { outer_ring: { vertices: ccw(outer) }, inner_rings: inner.map((r) => ({ vertices: [...ccw(r)].reverse() })) },
        } as El;
      });
      count += fresh.length;
      done.push(zone.id);
      if (old.length) {
        replaced.set(old[0], fresh);
        for (const e of old.slice(1)) replaced.set(e, []);
      } else replaced.set({ type: "__append" } as El, fresh);
    }
  } finally {
    for (const c of trash) {
      try {
        c.delete();
      } catch {
        // Objects that the kernel already freed.
      }
    }
  }
  const out: El[] = [];
  for (const e of els) {
    const r = replaced.get(e);
    if (r) out.push(...r);
    else out.push(e);
  }
  for (const [k, v] of replaced) if (k.type === "__append") out.push(...v);
  return { cj: out as CircuitJson, zones: done, pours: count, ms: Math.round(performance.now() - t0) };
}

const round = (v: number) => Math.round(v * 1e4) / 1e4;
const boxRing = (b: Box): Ring => [
  [b.minX, b.minY],
  [b.maxX, b.minY],
  [b.maxX, b.maxY],
  [b.minX, b.maxY],
];
const growBoxBy = (b: Box, g: number): Box => ({ minX: b.minX - g, minY: b.minY - g, maxX: b.maxX + g, maxY: b.maxY + g });

/** The outline of a pad grown by `gap`, as rings. */
function offsetRing(it: CopperItem, gap: number): Ring[] {
  const r = shapePolygon(it.shape, gap, 6);
  return r.length > 2 ? [ccwRing(r)] : [];
}

/**
 * Four spokes of a thermal relief from the center of a pad: along the axes of the pad, each from the
 * center to `reach` beyond the edge of the pad, `width` wide.
 */
function spokeRings(it: CopperItem, el: El | undefined, reach: number, width: number): Ring[] {
  const b = shapeBox(it.shape);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const deg = ((el?.ccw_rotation ?? 0) % 90 + 90) % 90;
  const a = (deg * Math.PI) / 180;
  const out: Ring[] = [];
  const hw = width / 2;
  for (let k = 0; k < 4; k++) {
    const ang = a + (k * Math.PI) / 2;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    // Length from the center to the pad edge along the spoke, plus the reach.
    let len = 0;
    for (let t = 0; t < 40; t++) {
      const d = len + 0.05;
      const inside = it.shape.kind === "capsule" ? capsuleInside(it.shape, cx + dx * d, cy + dy * d) : polyInside(it.shape.pts, it.shape.r, cx + dx * d, cy + dy * d);
      if (!inside) break;
      len = d;
    }
    const L = len + reach;
    const nx = -dy * hw;
    const ny = dx * hw;
    out.push(ccwRing([
      [cx + nx, cy + ny],
      [cx - nx, cy - ny],
      [cx - nx + dx * L, cy - ny + dy * L],
      [cx + nx + dx * L, cy + ny + dy * L],
    ]));
  }
  return out;
}

function capsuleInside(s: { ax: number; ay: number; bx: number; by: number; r: number }, x: number, y: number) {
  const dx = s.bx - s.ax;
  const dy = s.by - s.ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / len)) : 0;
  return Math.hypot(x - (s.ax + t * dx), y - (s.ay + t * dy)) <= s.r;
}

function polyInside(pts: P[], r: number, x: number, y: number) {
  if (pointInPolygon(x, y, pts)) return true;
  if (r <= 0) return false;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (capsuleInside({ ax: a.x, ay: a.y, bx: b.x, by: b.y, r }, x, y)) return true;
  }
  return false;
}
