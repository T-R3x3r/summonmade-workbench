/**
 * Nets of a board: which pads, traces, vias and pours belong to which net, and which pads are
 * already joined by copper. The logical nets come from the source traces; the copper connections
 * come from the geometry of traces, vias, plated holes and pours.
 */
import type { CircuitJson, El } from "./types";

class UnionFind {
  parent = new Map<string, string>();
  /** Every key that took part in a union. */
  known = new Set<string>();
  find(a: string): string {
    let p = this.parent.get(a) ?? a;
    if (p !== a) {
      p = this.find(p);
      this.parent.set(a, p);
    }
    return p;
  }
  union(a: string, b: string) {
    this.known.add(a);
    this.known.add(b);
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

export interface NetInfo {
  id: string;
  name: string;
  /** Every name of the net: one net can carry several labels, for example "+3V3" and "P3V3". */
  aliases?: string[];
  pcbPortIds: string[];
  sourceTraceIds: string[];
}

export interface NetIndex {
  nets: Map<string, NetInfo>;
  netOfPcbPort: Map<string, string>;
  netOfElement: Map<string, string>;
  /** The net of each source_net_id. */
  netOfSourceNet?: Map<string, string>;
}

export const elementId = (e: El): string => e[`${e.type}_id`] ?? "";

/** Groups source ports and source nets into nets with the source traces that connect them. */
export function buildNetIndex(cj: CircuitJson): NetIndex {
  const els = cj as El[];
  const uf = new UnionFind();
  const netNames = new Map<string, string>();
  for (const e of els) {
    if (e.type === "source_net") netNames.set(e.source_net_id, e.name);
    if (e.type === "source_trace") {
      const members = [...(e.connected_source_port_ids ?? []), ...(e.connected_source_net_ids ?? [])];
      for (const m of members) uf.union(e.source_trace_id, m);
    }
  }
  const nets = new Map<string, NetInfo>();
  const netOf = (key: string) => {
    const root = uf.find(key);
    let net = nets.get(root);
    if (!net) {
      net = { id: root, name: "", pcbPortIds: [], sourceTraceIds: [] };
      nets.set(root, net);
    }
    return net;
  };
  for (const [id, name] of netNames) {
    const net = netOf(id);
    if (!net.name || (/^unconnected|^Net-/.test(net.name) && !/^unconnected|^Net-/.test(name))) net.name = name;
    if (!(net.aliases ??= []).includes(name)) net.aliases.push(name);
  }
  const netOfPcbPort = new Map<string, string>();
  const netOfElement = new Map<string, string>();
  for (const e of els) {
    if (e.type === "source_trace") {
      const net = netOf(e.source_trace_id);
      net.sourceTraceIds.push(e.source_trace_id);
      // A trace without a net name gets a name from its ends: ".R1 > .pin2 to .D1 > .anode" gives "R1.pin2 to D1.anode".
      if (!net.name && e.display_name) net.name = String(e.display_name).replace(/\.([\w-]+)\s*>\s*\.([\w-]+)/g, "$1.$2");
    }
  }
  for (const e of els) {
    if (e.type === "pcb_port" && e.source_port_id && uf.known.has(e.source_port_id)) {
      const net = netOf(e.source_port_id);
      net.pcbPortIds.push(e.pcb_port_id);
      netOfPcbPort.set(e.pcb_port_id, net.id);
    }
  }
  for (const e of els) {
    if (e.type === "pcb_trace" && e.source_trace_id) netOfElement.set(e.pcb_trace_id, uf.find(e.source_trace_id));
    if ((e.type === "pcb_via" || e.type === "pcb_copper_pour") && e.source_net_id) netOfElement.set(elementId(e), uf.find(e.source_net_id));
    if ((e.type === "pcb_smtpad" || e.type === "pcb_plated_hole") && e.pcb_port_id && netOfPcbPort.has(e.pcb_port_id)) {
      netOfElement.set(elementId(e), netOfPcbPort.get(e.pcb_port_id)!);
    }
  }
  for (const net of nets.values()) if (!net.name) net.name = net.pcbPortIds.length ? `Net ${net.id.replace(/\D+/g, "")}` : net.id;
  const netOfSourceNet = new Map<string, string>();
  for (const id of netNames.keys()) netOfSourceNet.set(id, uf.find(id));
  // Nets without ports (a name without pads) stay out of the list.
  for (const [id, net] of nets) if (!net.pcbPortIds.length && !net.sourceTraceIds.length) nets.delete(id);
  return { nets, netOfPcbPort, netOfElement, netOfSourceNet };
}

/** A pad of a port, with its bounding box and copper layers. */
export interface PortPad {
  pcbPortId: string;
  x: number;
  y: number;
  halfW: number;
  halfH: number;
  layers: string[];
}

export function portPads(cj: CircuitJson): Map<string, PortPad> {
  const pads = new Map<string, PortPad>();
  for (const e of cj as El[]) {
    if (!e.pcb_port_id) continue;
    if (e.type === "pcb_smtpad") {
      const r = e.shape === "circle" ? e.radius : undefined;
      const w = r !== undefined ? r * 2 : e.width ?? 0;
      const h = r !== undefined ? r * 2 : e.height ?? 0;
      const rot = ((e.ccw_rotation ?? 0) % 180 + 180) % 180;
      const swap = rot > 45 && rot < 135;
      const pts = e.shape === "polygon" ? (e.points as { x: number; y: number }[]) : undefined;
      if (pts?.length) {
        const xs = pts.map((p) => p.x);
        const ys = pts.map((p) => p.y);
        pads.set(e.pcb_port_id, { pcbPortId: e.pcb_port_id, x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, halfW: (Math.max(...xs) - Math.min(...xs)) / 2, halfH: (Math.max(...ys) - Math.min(...ys)) / 2, layers: [e.layer] });
      } else {
        pads.set(e.pcb_port_id, { pcbPortId: e.pcb_port_id, x: e.x, y: e.y, halfW: (swap ? h : w) / 2, halfH: (swap ? w : h) / 2, layers: [e.layer] });
      }
    } else if (e.type === "pcb_plated_hole") {
      const w = e.outer_diameter ?? e.rect_pad_width ?? e.outer_width ?? e.hole_diameter ?? 1;
      const h = e.outer_diameter ?? e.rect_pad_height ?? e.outer_height ?? e.hole_diameter ?? 1;
      pads.set(e.pcb_port_id, { pcbPortId: e.pcb_port_id, x: e.x, y: e.y, halfW: w / 2, halfH: h / 2, layers: ["top", "bottom"] });
    }
  }
  for (const e of cj as El[]) {
    if (e.type === "pcb_port" && !pads.has(e.pcb_port_id)) {
      pads.set(e.pcb_port_id, { pcbPortId: e.pcb_port_id, x: e.x, y: e.y, halfW: 0.1, halfH: 0.1, layers: e.layers ?? ["top"] });
    }
  }
  return pads;
}

const key = (layer: string, x: number, y: number) => `${layer}:${Math.round(x * 1000)}:${Math.round(y * 1000)}`;

function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Copper connections: returns, for every port, the id of the copper island it sits on. Two ports
 * with the same island id are joined by traces, vias, plated holes or a pour.
 */
export function copperIslands(cj: CircuitJson, index: NetIndex): Map<string, string> {
  const els = cj as El[];
  const uf = new UnionFind();
  const pads = portPads(cj);
  const points = new Map<string, string[]>();
  const addPoint = (layer: string, x: number, y: number, owner: string) => {
    const k = key(layer, x, y);
    const list = points.get(k);
    if (list) list.push(owner);
    else points.set(k, [owner]);
  };
  const segments: { layer: string; ax: number; ay: number; bx: number; by: number; owner: string }[] = [];
  const ends: { layer: string; x: number; y: number; owner: string }[] = [];
  const vias: { x: number; y: number; r: number; owner: string }[] = [];

  for (const e of els) {
    if (e.type === "pcb_via") vias.push({ x: e.x, y: e.y, r: (e.outer_diameter ?? 0.6) / 2, owner: e.pcb_via_id });
    if (e.type !== "pcb_trace") continue;
    const id = e.pcb_trace_id;
    const route = (e.route ?? []) as El[];
    for (let i = 0; i < route.length; i++) {
      const p = route[i];
      // A trace end joins a pad by geometry; the pad ids in the route do not count on their own.
      if (p.route_type === "via") {
        vias.push({ x: p.x, y: p.y, r: 0.3, owner: id });
        continue;
      }
      addPoint(p.layer, p.x, p.y, id);
      const q = route[i + 1];
      if (q && q.route_type === "wire" && q.layer === p.layer) segments.push({ layer: p.layer, ax: p.x, ay: p.y, bx: q.x, by: q.y, owner: id });
      if (i === 0 || i === route.length - 1 || route[i - 1]?.route_type === "via" || route[i + 1]?.route_type === "via") ends.push({ layer: p.layer, x: p.x, y: p.y, owner: id });
    }
  }
  for (const owners of points.values()) for (const o of owners.slice(1)) uf.union(owners[0], o);

  // Trace ends that touch a pad, a via or another trace.
  const CELL = 2;
  const grid = new Map<string, number[]>();
  segments.forEach((s, i) => {
    for (let gx = Math.floor(Math.min(s.ax, s.bx) / CELL); gx <= Math.floor(Math.max(s.ax, s.bx) / CELL); gx++)
      for (let gy = Math.floor(Math.min(s.ay, s.by) / CELL); gy <= Math.floor(Math.max(s.ay, s.by) / CELL); gy++) {
        const k = `${gx}:${gy}`;
        const list = grid.get(k);
        if (list) list.push(i);
        else grid.set(k, [i]);
      }
  });
  const padList = [...pads.values()];
  const inPad = (x: number, y: number, layer: string | undefined, slack: number) =>
    padList.filter((p) => (!layer || p.layers.includes(layer)) && Math.abs(x - p.x) <= p.halfW + slack && Math.abs(y - p.y) <= p.halfH + slack);
  for (const end of ends) {
    for (const p of inPad(end.x, end.y, end.layer, 0.01)) uf.union(end.owner, p.pcbPortId);
    for (const i of grid.get(`${Math.floor(end.x / CELL)}:${Math.floor(end.y / CELL)}`) ?? []) {
      const s = segments[i];
      if (s.layer === end.layer && s.owner !== end.owner && segmentDistance(end.x, end.y, s.ax, s.ay, s.bx, s.by) < 0.01) uf.union(end.owner, s.owner);
    }
  }
  for (const v of vias) {
    for (const p of inPad(v.x, v.y, undefined, 0)) uf.union(v.owner, p.pcbPortId);
    for (const i of grid.get(`${Math.floor(v.x / CELL)}:${Math.floor(v.y / CELL)}`) ?? []) {
      const s = segments[i];
      if (segmentDistance(v.x, v.y, s.ax, s.ay, s.bx, s.by) <= v.r) uf.union(v.owner, s.owner);
    }
  }
  // A pour joins the pads, vias and traces of its own net that lie inside its outline.
  for (const e of els) {
    if (e.type !== "pcb_copper_pour") continue;
    const net = index.netOfElement.get(e.pcb_copper_pour_id);
    const pts = (e.points ?? e.brep_shape?.outer_ring?.vertices ?? []) as { x: number; y: number }[];
    if (!net || pts.length < 3) continue;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const inside = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
    for (const p of padList) if (index.netOfPcbPort.get(p.pcbPortId) === net && p.layers.includes(e.layer) && inside(p.x, p.y)) uf.union(e.pcb_copper_pour_id, p.pcbPortId);
    for (const v of vias) if (index.netOfElement.get(v.owner) === net && inside(v.x, v.y)) uf.union(e.pcb_copper_pour_id, v.owner);
  }
  const islands = new Map<string, string>();
  for (const p of pads.keys()) islands.set(p, uf.find(p));
  return islands;
}

export interface RatsnestLine {
  net: string;
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

/** Lines between copper islands of one net that still need a connection, shortest first (Prim). */
export function ratsnest(cj: CircuitJson, index = buildNetIndex(cj)): RatsnestLine[] {
  const islands = copperIslands(cj, index);
  const pads = portPads(cj);
  const lines: RatsnestLine[] = [];
  for (const net of index.nets.values()) {
    const groups = new Map<string, PortPad[]>();
    for (const id of net.pcbPortIds) {
      const pad = pads.get(id);
      if (!pad) continue;
      const g = islands.get(id) ?? id;
      const list = groups.get(g);
      if (list) list.push(pad);
      else groups.set(g, [pad]);
    }
    const list = [...groups.values()];
    if (list.length < 2) continue;
    const joined = [list[0]];
    const rest = list.slice(1);
    while (rest.length) {
      let best = { d: Infinity, i: 0, a: list[0][0], b: list[0][0] };
      rest.forEach((g, i) => {
        for (const a of joined.flat()) for (const b of g) {
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d < best.d) best = { d, i, a, b };
        }
      });
      joined.push(rest.splice(best.i, 1)[0]);
      lines.push({ net: net.id, ax: best.a.x, ay: best.a.y, bx: best.b.x, by: best.b.y });
    }
  }
  return lines;
}
