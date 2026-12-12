import { buildNetIndex, copperIslands, elementId, portPads } from "../model/nets";
import type { CircuitJson, El } from "../model/types";

export interface RouteSettings {
  traceWidth: number;
  clearance: number;
  viaDiameter: number;
  viaDrill: number;
  holeClearance?: number;
  powerTraceWidth?: number;
}

const DEFAULT_POWER_TRACE_WIDTH = 0.4;
const MAX_NET_TRACE_WIDTH = 5;

const POWER_NET = /^(?:net\.)?[+-]?(?:[AD]?GND\w*|PGND|VSS\w*|VCC\w*|VDD\w*|VEE|VIN\w*|VBUS\w*|VBAT\w*|VSYS|VMOT\w*|PWR\w*|POWER|\d+V\d*|\d+(?:\.\d+)?V|V\d+(?:V\d*)?)$/i;

function isPowerNet(names: string[], sourceNets: El[]): boolean {
  return sourceNets.some((n) => n.is_power || n.is_ground || n.is_positive_voltage_source) || names.some((n) => POWER_NET.test(n.trim()));
}

export function netTraceWidths(cj: CircuitJson, s: RouteSettings, nets = buildNetIndex(cj)): Map<string, number> {
  const els = cj as El[];
  const sourceNets = new Map<string, El[]>();
  for (const e of els) {
    if (e.type !== "source_net") continue;
    const net = nets.netOfSourceNet.get(e.source_net_id);
    if (!net) continue;
    const group = sourceNets.get(net);
    if (group) group.push(e);
    else sourceNets.set(net, [e]);
  }
  const traces = new Map(els.filter((e) => e.type === "source_trace").map((e) => [e.source_trace_id as string, e]));
  const power = Math.max(s.traceWidth, s.powerTraceWidth ?? DEFAULT_POWER_TRACE_WIDTH);
  const widths = new Map<string, number>();
  for (const net of nets.nets.values()) {
    const own = sourceNets.get(net.id) ?? [];
    const given = [...own.map((n) => n.trace_width), ...net.sourceTraceIds.map((id) => traces.get(id)?.min_trace_thickness)].filter((w): w is number => typeof w === "number" && w > 0);
    const width = given.length ? Math.max(...given) : isPowerNet([net.name, ...(net.aliases ?? [])], own) ? power : 0;
    if (width > s.traceWidth + 1e-9) widths.set(net.id, Math.min(MAX_NET_TRACE_WIDTH, width));
  }
  return widths;
}

export function toSimpleRouteJson(cj: CircuitJson, s: RouteSettings) {
  const els = cj as El[];
  let size = els.length;
  for (const e of els) {
    for (const list of [e.route, e.outline, e.points, e.connected_source_port_ids, e.connected_source_net_ids]) if (Array.isArray(list)) size += list.length;
    if (size > 50_000) throw new Error("The board is too large to autoroute. Route a smaller board or draw the traces by hand.");
  }
  const nets = buildNetIndex(cj);
  const islands = copperIslands(cj, nets);
  const pads = portPads(cj);
  const board = els.find((e) => e.type === "pcb_board");
  if (!board) throw new Error("Add a board outline before autorouting.");
  const outline: { x: number; y: number }[] | undefined = board?.outline;
  const xs = outline?.map((p) => p.x) ?? [board.center.x - board.width / 2, board.center.x + board.width / 2];
  const ys = outline?.map((p) => p.y) ?? [board.center.y - board.height / 2, board.center.y + board.height / 2];
  const bounds = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };

  if (!Object.values(bounds).every((n) => Number.isFinite(n) && Math.abs(n) <= 10_000) || bounds.minX >= bounds.maxX || bounds.minY >= bounds.maxY) {
    throw new Error("Check the size and position of the board outline before autorouting.");
  }
  if (![s.traceWidth, s.viaDiameter, s.viaDrill].every((n) => Number.isFinite(n) && n >= 0.001) || !Number.isFinite(s.clearance) || s.clearance < 0) {
    throw new Error("Check the trace width, clearance and via dimensions before autorouting.");
  }
  const obstacles: El[] = [];
  const holeExtra = Math.max(0, (s.holeClearance ?? s.clearance) - s.clearance);
  for (const pad of pads.values()) {
    const net = nets.netOfPcbPort.get(pad.pcbPortId);
    obstacles.push({ type: "rect", layers: pad.layers, center: { x: pad.x, y: pad.y }, width: pad.halfW * 2, height: pad.halfH * 2, connectedTo: net ? [pad.pcbPortId, net] : [pad.pcbPortId] });
  }
  for (const e of els) {
    if (e.type === "pcb_hole") {
      const d = (e.hole_diameter ?? Math.max(e.hole_width ?? 1, e.hole_height ?? 1)) + 2 * holeExtra;
      obstacles.push({ type: "rect", shape: "circle", obstacleId: e.pcb_hole_id, layers: ["top", "bottom"], center: { x: e.x, y: e.y }, width: d, height: d, connectedTo: [], isNonPlatedHole: true });
    }
    if (e.type === "pcb_keepout") {
      const layers = ((e.layers as string[] | undefined) ?? ["top", "bottom"]).filter((l) => l === "top" || l === "bottom");
      const points = (e.outline ?? e.points) as { x: number; y: number }[] | undefined;
      if (e.shape === "circle" && e.center && e.radius) obstacles.push({ type: "rect", shape: "circle", obstacleId: e.pcb_keepout_id, layers, center: e.center, width: e.radius * 2, height: e.radius * 2, connectedTo: [] });
      else if (e.center && e.width && e.height) obstacles.push({ type: "rect", obstacleId: e.pcb_keepout_id, layers, center: e.center, width: e.width, height: e.height, connectedTo: [] });
      else if (points?.length) {
        const kx = points.map((p) => p.x);
        const ky = points.map((p) => p.y);
        const [x0, x1, y0, y1] = [Math.min(...kx), Math.max(...kx), Math.min(...ky), Math.max(...ky)];
        obstacles.push({ type: "rect", obstacleId: e.pcb_keepout_id, layers, center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, width: x1 - x0, height: y1 - y0, connectedTo: [] });
      }
    }
    if (e.type === "pcb_trace") {
      const net = nets.netOfElement.get(e.pcb_trace_id);
      const r = e.route as El[];
      for (let i = 0; i + 1 < r.length; i++) {
        const a = r[i];
        const b = r[i + 1];
        if (a.route_type !== "wire" || b.route_type !== "wire" || a.layer !== b.layer) continue;
        const w = a.width ?? s.traceWidth;
        obstacles.push({ type: "rect", layers: [a.layer], center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, width: Math.abs(a.x - b.x) + w, height: Math.abs(a.y - b.y) + w, connectedTo: net ? [net] : [] });
      }
    }
    if (e.type === "pcb_via") {
      const net = nets.netOfElement.get(e.pcb_via_id);
      obstacles.push({ type: "rect", layers: ["top", "bottom"], center: { x: e.x, y: e.y }, width: e.outer_diameter, height: e.outer_diameter, connectedTo: net ? [net] : [] });
    }
  }

  for (const obstacle of obstacles) {
    if (![obstacle.center.x, obstacle.center.y, obstacle.width, obstacle.height].every((n) => Number.isFinite(n) && Math.abs(n) <= 10_000)) {
      throw new Error("Check the dimensions and positions of the board elements before autorouting.");
    }
  }
  const widths = netTraceWidths(cj, s, nets);
  const connections: El[] = [];
  for (const net of nets.nets.values()) {
    const groups = new Map<string, string>();
    for (const id of net.pcbPortIds) {
      const g = islands.get(id) ?? id;
      if (pads.has(id) && !groups.has(g)) groups.set(g, id);
    }
    if (groups.size < 2) continue;
    const points = [...groups.values()].map((id) => {
      const pad = pads.get(id)!;
      return { x: pad.x, y: pad.y, layer: pad.layers[0], pcb_port_id: pad.pcbPortId };
    });
    connections.push({ name: net.id, source_trace_id: net.sourceTraceIds[0], pointsToConnect: points, nominalTraceWidth: widths.get(net.id) ?? s.traceWidth });
  }

  return {
    layerCount: 2,
    minTraceWidth: s.traceWidth,
    nominalTraceWidth: s.traceWidth,
    minViaDiameter: s.viaDiameter,
    minViaPadDiameter: s.viaDiameter,
    minViaHoleDiameter: s.viaDrill,
    defaultObstacleMargin: s.clearance,
    minTraceToPadEdgeClearance: s.clearance,
    minTraceToHoleEdgeClearance: s.clearance,
    obstacles,
    connections,
    bounds,
    outline,
  };
}

export function fromSimplifiedTraces(traces: El[], srj: { connections: El[] }, s: RouteSettings, cj: CircuitJson): El[] {
  const byName = new Map(srj.connections.map((c) => [c.name, c]));
  const taken = new Set((cj as El[]).map(elementId));
  let n = 0;
  const freshId = (prefix: string) => {
    while (taken.has(`${prefix}_${n}`)) n++;
    return `${prefix}_${n++}`;
  };
  const out: El[] = [];
  for (const t of traces) {
    const conn = byName.get(t.connection_name) ?? byName.get(String(t.connection_name).replace(/_mst\d+$|__.*$/, ""));
    const id = freshId("pcb_trace_auto");
    const route = (t.route as El[]).map((p) => (p.route_type === "wire" ? { route_type: "wire", x: p.x, y: p.y, width: p.width ?? s.traceWidth, layer: p.layer } : { route_type: "via", x: p.x, y: p.y, from_layer: p.from_layer, to_layer: p.to_layer })) as El[];
    out.push({ type: "pcb_trace", pcb_trace_id: id, route, ...(conn?.source_trace_id ? { source_trace_id: conn.source_trace_id } : {}) } as El);
    for (const p of route) {
      // Two traces of one net can pass the same via; the board gets the via once.
      if (p.route_type !== "via" || out.some((e) => e.type === "pcb_via" && Math.hypot(e.x - p.x, e.y - p.y) < 1e-3)) continue;
      out.push({ type: "pcb_via", pcb_via_id: freshId("pcb_via_auto"), x: p.x, y: p.y, outer_diameter: s.viaDiameter, hole_diameter: s.viaDrill, layers: ["top", "bottom"], pcb_trace_id: id } as El);
    }
  }
  return out;
}
