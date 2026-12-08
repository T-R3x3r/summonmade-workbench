/**
 * Edits of a board in Circuit JSON. Every edit returns a new array and leaves the input unchanged,
 * so the editor can keep each version for the history. Agents and people use the same functions.
 */
import type { CircuitJson, El } from "./types";
import type { NetIndex } from "./nets";

type P = { x: number; y: number };

/** Moves and rotates every point of an element with a point function, and turns its rotation by `deg`. */
function transformElement(e: El, fn: (p: P) => P, deg: number): El {
  const n: El = { ...e };
  const pt = (p: P) => ({ ...p, ...fn(p) });
  if (typeof n.x === "number" && typeof n.y === "number") Object.assign(n, fn({ x: n.x, y: n.y }));
  if (n.center && typeof n.center.x === "number") n.center = pt(n.center);
  if (n.anchor_position) n.anchor_position = pt(n.anchor_position);
  if (n.position && typeof n.position.x === "number") n.position = { ...n.position, ...fn(n.position) };
  if (Array.isArray(n.route)) n.route = n.route.map(pt);
  if (Array.isArray(n.points)) n.points = n.points.map(pt);
  if (Array.isArray(n.outline)) n.outline = n.outline.map(pt);
  if (typeof n.x1 === "number") {
    const a = fn({ x: n.x1, y: n.y1 });
    const b = fn({ x: n.x2, y: n.y2 });
    Object.assign(n, { x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  }
  if (deg) {
    const quarter = ((Math.round(deg / 90) % 4) + 4) % 4;
    const exact = Math.abs(deg / 90 - Math.round(deg / 90)) < 1e-9;
    if (e.type === "pcb_component") n.rotation = ((n.rotation ?? 0) + deg + 360) % 360;
    if (e.type === "cad_component" && n.rotation) n.rotation = { ...n.rotation, z: (n.rotation.z ?? 0) + deg };
    if (e.type.endsWith("_text") && n.anchor_position) n.ccw_rotation = ((n.ccw_rotation ?? 0) + deg + 360) % 360;
    const isRect = (e.type === "pcb_smtpad" && (e.shape === "rect" || e.shape === "pill")) || ((e.type === "pcb_courtyard_rect" || e.type.endsWith("_rect")) && !e.type.startsWith("pcb_copper"));
    if (isRect && typeof n.width === "number") {
      if (exact && quarter % 2 === 1) [n.width, n.height] = [n.height, n.width];
      else if (!exact && e.type === "pcb_smtpad") {
        n.shape = e.shape === "pill" ? "rotated_pill" : "rotated_rect";
        n.ccw_rotation = deg;
      }
    } else if (e.type === "pcb_smtpad" && (e.shape === "rotated_rect" || e.shape === "rotated_pill")) {
      n.ccw_rotation = ((n.ccw_rotation ?? 0) + deg + 360) % 360;
    } else if (e.type === "pcb_plated_hole" && e.shape !== "circle") {
      if (exact && quarter % 2 === 1 && !n.ccw_rotation) {
        if (typeof n.outer_width === "number") [n.outer_width, n.outer_height] = [n.outer_height, n.outer_width];
        if (typeof n.rect_pad_width === "number") [n.rect_pad_width, n.rect_pad_height] = [n.rect_pad_height, n.rect_pad_width];
        if (typeof n.hole_width === "number") [n.hole_width, n.hole_height] = [n.hole_height, n.hole_width];
      } else n.ccw_rotation = ((n.ccw_rotation ?? 0) + deg + 360) % 360;
    }
  }
  return n;
}

const belongsTo = (e: El, id: string) => e.pcb_component_id === id && e.type !== "pcb_trace";

export function componentCenter(cj: CircuitJson, id: string): P {
  const c = (cj as El[]).find((e) => e.type === "pcb_component" && e.pcb_component_id === id);
  return c ? { x: c.center.x, y: c.center.y } : { x: 0, y: 0 };
}

/**
 * Traces keep their place when a footprint moves, so their ends no longer touch its pads. The
 * links from those trace ends to the pads (start_pcb_port_id, end_pcb_port_id) go away too, so the
 * checks and the ratsnest see the open connection.
 */
function unlinkTraces(cj: El[], id: string): El[] {
  const ports = new Set(cj.filter((e) => e.type === "pcb_port" && e.pcb_component_id === id).map((e) => e.pcb_port_id));
  return cj.map((e) => {
    if (e.type !== "pcb_trace" || !e.route.some((p: El) => ports.has(p.start_pcb_port_id) || ports.has(p.end_pcb_port_id))) return e;
    const route = e.route.map((p: El) => {
      if (!ports.has(p.start_pcb_port_id) && !ports.has(p.end_pcb_port_id)) return p;
      const q = { ...p };
      if (ports.has(q.start_pcb_port_id)) delete q.start_pcb_port_id;
      if (ports.has(q.end_pcb_port_id)) delete q.end_pcb_port_id;
      return q;
    });
    return { ...e, route };
  });
}

/** Moves a footprint with its pads, holes, ports, silkscreen, courtyard and 3D model. Traces stay. */
export function moveComponent(cj: CircuitJson, id: string, dx: number, dy: number): CircuitJson {
  const fn = (p: P) => ({ x: p.x + dx, y: p.y + dy });
  return unlinkTraces(cj as El[], id).map((e) => (belongsTo(e, id) || (e.type === "pcb_component" && e.pcb_component_id === id) ? transformElement(e, fn, 0) : e)) as CircuitJson;
}

/** Turns a footprint counterclockwise by `deg` degrees around the footprint center. */
export function rotateComponent(cj: CircuitJson, id: string, deg: number): CircuitJson {
  const c = componentCenter(cj, id);
  const r = (deg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const fn = (p: P) => ({ x: c.x + (p.x - c.x) * cos - (p.y - c.y) * sin, y: c.y + (p.x - c.x) * sin + (p.y - c.y) * cos });
  return unlinkTraces(cj as El[], id).map((e) => (belongsTo(e, id) || (e.type === "pcb_component" && e.pcb_component_id === id) ? transformElement(e, fn, deg) : e)) as CircuitJson;
}

let counter = 0;
const newId = (prefix: string) => `${prefix}_edit_${Date.now().toString(36)}_${counter++}`;

export interface NewTrace {
  points: { x: number; y: number; layer: "top" | "bottom" }[];
  width: number;
  startPortId?: string;
  endPortId?: string;
  net?: string;
  /** Size of the vias at a change of layer; 0.6 mm with a 0.3 mm drill when not given. */
  via?: { diameter: number; drill: number };
}

/** Adds a trace; a change of layer between two points becomes a via. */
export function addTrace(cj: CircuitJson, t: NewTrace, nets?: NetIndex): { cj: CircuitJson; id: string } {
  const id = newId("pcb_trace");
  const route: El[] = [];
  const vias: El[] = [];
  t.points.forEach((p, i) => {
    const prev = t.points[i - 1];
    if (prev && prev.layer !== p.layer) {
      route.push({ route_type: "via", x: prev.x, y: prev.y, from_layer: prev.layer, to_layer: p.layer } as El);
      vias.push({ type: "pcb_via", pcb_via_id: newId("pcb_via"), x: prev.x, y: prev.y, outer_diameter: t.via?.diameter ?? 0.6, hole_diameter: t.via?.drill ?? 0.3, layers: ["top", "bottom"], pcb_trace_id: id } as El);
      route.push({ route_type: "wire", x: prev.x, y: prev.y, width: t.width, layer: p.layer } as El);
    }
    const w: El = { route_type: "wire", x: p.x, y: p.y, width: t.width, layer: p.layer } as El;
    if (i === 0 && t.startPortId) w.start_pcb_port_id = t.startPortId;
    if (i === t.points.length - 1 && t.endPortId) w.end_pcb_port_id = t.endPortId;
    route.push(w);
  });
  const sourceTraceId = t.net ? nets?.nets.get(t.net)?.sourceTraceIds[0] : undefined;
  const trace = { type: "pcb_trace", pcb_trace_id: id, route, ...(sourceTraceId ? { source_trace_id: sourceTraceId } : {}) } as El;
  return { cj: [...cj, trace, ...vias] as CircuitJson, id };
}

/** Removes elements by id. */
export function removeElements(cj: CircuitJson, ids: Set<string>): CircuitJson {
  return (cj as El[]).filter((e) => !ids.has(e[`${e.type}_id`])) as CircuitJson;
}

/** Sets the width of every segment of a trace. */
export function setTraceWidth(cj: CircuitJson, id: string, width: number): CircuitJson {
  return (cj as El[]).map((e) => (e.type === "pcb_trace" && e.pcb_trace_id === id ? { ...e, route: e.route.map((p: El) => (p.route_type === "wire" ? { ...p, width } : p)) } : e)) as CircuitJson;
}
