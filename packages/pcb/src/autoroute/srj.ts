/**
 * Turns a board into the input of the tscircuit autorouter (Simple Route JSON) and the output of the
 * autorouter back into Circuit JSON traces and vias. Pads, holes and keepouts become obstacles; every
 * net with pads on more than one copper island becomes a connection. Existing traces stay and are
 * passed to the autorouter as obstacles. Signal nets get the track width of the settings; power and
 * ground nets and nets with a width of their own get a wider track where the space allows.
 */
import type { CircuitJson, El } from "../model/types";
import { buildNetIndex, copperIslands, portPads } from "../model/nets";

export interface RouteSettings {
  traceWidth: number;
  clearance: number;
  viaDiameter: number;
  viaDrill: number;
  /**
   * The smallest gap from the wall of an unplated hole to the copper of a track or a via. When it is
   * larger than `clearance`, each unplated hole grows by the difference on each side. Default: the
   * clearance.
   */
  holeClearance?: number;
  /**
   * The track width of power and ground nets, such as VCC, 3V3 or GND. Never less than
   * `traceWidth`. Default: 0.4 mm.
   */
  powerTraceWidth?: number;
}

/** The track width of power and ground nets when the settings give none, in millimeters. */
export const DEFAULT_POWER_TRACE_WIDTH = 0.4;
/** The widest track that a net can ask for, in millimeters. */
const MAX_NET_TRACE_WIDTH = 5;

/** Net names of ground and supply nets: GND, AGND, VSS, VCC, VDD, VIN, VBUS, VBAT, 3V3, +5V, 12V and the like. */
const POWER_NET = /^(?:net\.)?[+-]?(?:[AD]?GND\w*|PGND|VSS\w*|VCC\w*|VDD\w*|VEE|VIN\w*|VBUS\w*|VBAT\w*|VSYS|VMOT\w*|PWR\w*|POWER|\d+V\d*|\d+(?:\.\d+)?V|V\d+V?\d*)$/i;

/** True for a power or ground net: the compiler marks the net, or the name is one of a supply or ground net. */
export function isPowerNet(names: string[], sourceNets: El[]): boolean {
  return sourceNets.some((n) => n.is_power || n.is_ground || n.is_positive_voltage_source) || names.some((n) => POWER_NET.test(n.trim()));
}

/**
 * The track width of every net, by the id of the net in the net index: the widest width that the
 * code gives (nominalTraceWidth of a tscircuit net, thickness of a tscircuit trace), else the
 * power width for a power or ground net. Nets without a width of their own are missing from the
 * map; they take the track width of the settings. No width is below the track width of the settings.
 */
export function netTraceWidths(cj: CircuitJson, s: RouteSettings): Map<string, number> {
  const els = cj as El[];
  const nets = buildNetIndex(cj);
  const sourceNets = new Map<string, El[]>();
  for (const e of els) {
    if (e.type !== "source_net") continue;
    const net = nets.netOfSourceNet?.get(e.source_net_id);
    if (net) sourceNets.set(net, [...(sourceNets.get(net) ?? []), e]);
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
  const nets = buildNetIndex(cj);
  const islands = copperIslands(cj, nets);
  const pads = portPads(cj);
  const board = els.find((e) => e.type === "pcb_board");
  const outline: { x: number; y: number }[] | undefined = board?.outline;
  const xs = outline?.map((p) => p.x) ?? [board.center.x - board.width / 2, board.center.x + board.width / 2];
  const ys = outline?.map((p) => p.y) ?? [board.center.y - board.height / 2, board.center.y + board.height / 2];
  const bounds = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };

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
      // No track or via of any net enters a keepout on its layers. A circle keeps its shape; any
      // other shape becomes its bounding box.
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
      // Each existing segment becomes a thin box around the segment.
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

  const widths = netTraceWidths(cj, s);
  const connections: El[] = [];
  for (const net of nets.nets.values()) {
    const groups = new Map<string, string[]>();
    for (const id of net.pcbPortIds) {
      const g = islands.get(id) ?? id;
      groups.set(g, [...(groups.get(g) ?? []), id]);
    }
    if (groups.size < 2) continue;
    // One pad per island is enough: the pads of one island already share copper.
    const points = [...groups.values()].map((ids) => {
      const pad = pads.get(ids[0])!;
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

let n = 0;
/** Turns the traces of the autorouter into Circuit JSON traces and vias. */
export function fromSimplifiedTraces(traces: El[], srj: { connections: El[] }, s: RouteSettings): El[] {
  const byName = new Map(srj.connections.map((c) => [c.name, c]));
  const out: El[] = [];
  for (const t of traces) {
    const conn = byName.get(t.connection_name) ?? byName.get(String(t.connection_name).replace(/_mst\d+$|__.*$/, ""));
    const id = `pcb_trace_auto_${n++}`;
    const route = (t.route as El[]).map((p) => (p.route_type === "wire" ? { route_type: "wire", x: p.x, y: p.y, width: p.width ?? s.traceWidth, layer: p.layer } : { route_type: "via", x: p.x, y: p.y, from_layer: p.from_layer, to_layer: p.to_layer })) as El[];
    out.push({ type: "pcb_trace", pcb_trace_id: id, route, ...(conn?.source_trace_id ? { source_trace_id: conn.source_trace_id } : {}) } as El);
    for (const p of route) {
      // Two traces of one net can pass the same via; the board gets the via once.
      if (p.route_type !== "via" || out.some((e) => e.type === "pcb_via" && Math.hypot(e.x - p.x, e.y - p.y) < 1e-3)) continue;
      out.push({ type: "pcb_via", pcb_via_id: `pcb_via_auto_${n++}`, x: p.x, y: p.y, outer_diameter: s.viaDiameter, hole_diameter: s.viaDrill, layers: ["top", "bottom"], pcb_trace_id: id } as El);
    }
  }
  return out;
}
