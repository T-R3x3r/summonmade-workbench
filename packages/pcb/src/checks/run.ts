/**
 * Rule checks of a board. The checks of @tscircuit/checks cover clearances, connectivity, placement
 * and pours; the Summonmade checks in this file cover the manufacturing limits that @tscircuit/checks
 * does not check (trace width, drill sizes, annular ring, hole spacing, silkscreen, board size).
 * Every result becomes a Finding with a number, a place on the board and the ids of the elements
 * to highlight, so people see the same results as agents.
 */
import * as tsc from "@tscircuit/checks";
import type { CircuitJson, El } from "../model/types";
import { buildNetIndex, elementId } from "../model/nets";
import { ratedVoltageOf } from "../model/parts";
import { DEFAULT_LIMITS, type FactoryLimits, type LimitKey } from "./profile";
import { displayText } from "../render/scene";

export type Severity = "error" | "warning" | "note";

export interface Finding {
  /** The number on the board and in the list, 1 for the first finding. */
  n: number;
  key: string;
  severity: Severity;
  rule: RuleKey;
  message: string;
  x?: number;
  y?: number;
  ids: string[];
  source: "tscircuit" | "summonmade";
}

export type RuleKey =
  | "trace_width"
  | "clearance"
  | "drill"
  | "via"
  | "annular_ring"
  | "hole_spacing"
  | "copper_edge"
  | "silkscreen"
  | "board_size"
  | "connectivity"
  | "placement"
  | "pours"
  | "netlist";

export interface RuleInfo {
  key: RuleKey;
  title: string;
  by: string;
}

/** What each rule checks and which code checks it. */
export const RULES: RuleInfo[] = [
  { key: "trace_width", title: "Trace width", by: "Summonmade" },
  { key: "clearance", title: "Copper clearance: pad, trace and via", by: "tscircuit" },
  { key: "drill", title: "Drill sizes", by: "Summonmade" },
  { key: "via", title: "Via diameter", by: "Summonmade" },
  { key: "annular_ring", title: "Annular ring", by: "Summonmade" },
  { key: "hole_spacing", title: "Hole to hole", by: "tscircuit and Summonmade" },
  { key: "copper_edge", title: "Copper to board edge", by: "tscircuit" },
  { key: "silkscreen", title: "Silkscreen width, text height and pads", by: "Summonmade" },
  { key: "board_size", title: "Board size", by: "Summonmade" },
  { key: "connectivity", title: "Unrouted and broken connections", by: "tscircuit" },
  { key: "placement", title: "Parts and copper outside the board", by: "tscircuit" },
  { key: "pours", title: "Pour shorts and islands", by: "tscircuit" },
  { key: "netlist", title: "Pins and nets from the schematic", by: "tscircuit" },
];

/** Manufacturing rules that neither set of checks covers yet. */
export const MISSING_RULES = [
  "Solder mask web between pads",
  "Copper slivers and acid traps",
  "Thermal relief spokes",
  "Paste openings for assembly",
  "Drill to copper on inner layers",
  "Controlled impedance",
];

export interface CheckRun {
  findings: Finding[];
  /** Milliseconds per check. */
  timings: { name: string; ms: number; count: number }[];
  limits: FactoryLimits;
  /** Results that the checks dropped as artifacts of the KiCad import, with the reason. */
  dropped: { reason: string; count: number }[];
  totalMs: number;
}

type Raw = Omit<Finding, "n">;

const escapeWord = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Removes the names of suppliers from messages of the parts engine: each hidden word of the profile
 * becomes "catalog", and the phrases about supplier parts become plain words.
 */
export const sanitize = (s: string, hiddenWords: string[] = []) =>
  (hiddenWords.length ? s.replace(new RegExp(`\\b(${hiddenWords.map(escapeWord).join("|")})\\b:?\\s*`, "gi"), "catalog ") : s)
    .replace(/supplier part catalog/gi, "catalog part")
    .replace(/supplier footprint catalog/gi, "catalog footprint")
    .replace(/\bsupplier part numbers?\b/gi, "part number")
    .replace(/\bsupplier parts?\b/gi, "catalog part");

const point = (e: El | undefined): { x: number; y: number } | undefined => {
  if (!e) return undefined;
  if (typeof e.x === "number" && typeof e.y === "number") return { x: e.x, y: e.y };
  if (e.center && typeof e.center.x === "number") return e.center;
  if (e.anchor_position) return e.anchor_position;
  if (Array.isArray(e.route) && e.route.length) return e.route[Math.floor(e.route.length / 2)];
  if (Array.isArray(e.points) && e.points.length) return e.points[0];
  return undefined;
};

export async function runChecks(cj: CircuitJson, limits: FactoryLimits = DEFAULT_LIMITS, onProgress?: (name: string) => void): Promise<CheckRun> {
  const t0 = performance.now();
  const els = cj as El[];
  const byId = new Map<string, El>();
  for (const e of els) {
    const id = elementId(e);
    if (id) byId.set(id, e);
  }
  const nets = buildNetIndex(cj);
  const sourceNames = new Map(els.filter((e) => e.type === "source_component").map((e) => [e.source_component_id, e.name as string]));
  const names = new Map(els.filter((e) => e.type === "pcb_component").map((e) => [e.pcb_component_id as string, sourceNames.get(e.source_component_id) ?? ""]));
  const raw: Raw[] = [];
  const timings: CheckRun["timings"] = [];
  const dropped = new Map<string, number>();
  const drop = (reason: string) => dropped.set(reason, (dropped.get(reason) ?? 0) + 1);

  // The tscircuit edge check reads the limit from the board; a 5 µm tolerance absorbs the rounding of
  // pours that KiCad fills to exactly the limit.
  const board = els.find((e) => e.type === "pcb_board");
  const withLimits = els.map((e) =>
    e === board ? { ...e, min_board_edge_clearance: limits.minCopperToEdge - 0.005, min_trace_width: limits.minTraceWidth } : e,
  ) as CircuitJson;

  const locate = (err: El): { x?: number; y?: number; ids: string[] } => {
    const ids: string[] = [];
    for (const [k, v] of Object.entries(err)) {
      if (k === `${err.type}_id` || k.startsWith("source_") || k === "subcircuit_id") continue;
      if (k.endsWith("_id") && typeof v === "string" && byId.has(v)) ids.push(v);
      if (k.endsWith("_ids") && Array.isArray(v)) for (const id of v) if (typeof id === "string" && byId.has(id)) ids.push(id);
    }
    const c = err.center ?? err.pcb_center ?? err.position;
    if (c && typeof c.x === "number") return { x: c.x, y: c.y, ids };
    for (const id of ids) {
      const p = point(byId.get(id));
      if (p) return { ...p, ids };
    }
    return { ids };
  };

  const tscircuitStep = async (name: string, rule: RuleKey, fn: () => unknown, severity: Severity = "error") => {
    onProgress?.(name);
    const t = performance.now();
    let count = 0;
    try {
      const result = (await fn()) as El[];
      for (const err of result ?? []) {
        if (err.type === "pcb_port_not_connected_error") {
          const net = nets.netOfPcbPort.get(err.pcb_port_ids?.[0]);
          const info = net ? nets.nets.get(net) : undefined;
          if (!info || info.pcbPortIds.length < 2 || /^unconnected/i.test(info.name)) {
            drop("A pad that is alone on its net (KiCad marks these as unconnected)");
            continue;
          }
        }
        const sev: Severity = err.warning_type || /warning/.test(err.type) ? "warning" : severity;
        raw.push({ key: elementId(err) || `${name}-${count}`, severity: sev, rule, message: sanitize(String(err.message ?? err.type), limits.hiddenWords), ...locate(err), source: "tscircuit" });
        count++;
      }
    } catch (e) {
      raw.push({ key: `${name}-failed`, severity: "note", rule, message: `The check "${name}" could not run: ${(e as Error).message}`, ids: [], source: "tscircuit" });
    }
    timings.push({ name, ms: Math.round(performance.now() - t), count });
  };

  const c = limits.minClearance;
  const sev = (key: LimitKey): Severity => limits.severity[key] ?? "error";
  await tscircuitStep("Pad to pad", "clearance", () => tsc.checkPadPadClearance(withLimits, { minClearance: limits.minPadToPad }), sev("minPadToPad"));
  await tscircuitStep("Pad to trace", "clearance", () => tsc.checkPadTraceClearance(withLimits, { minClearance: limits.minPadToTrack }), sev("minPadToTrack"));
  await tscircuitStep("Trace to trace", "clearance", () => tsc.checkEachPcbTraceNonOverlapping(withLimits, { minClearance: c }), sev("minClearance"));
  await tscircuitStep("Via to trace", "clearance", () => tsc.checkViaTraceClearance(withLimits, { minClearance: c }), sev("minClearance"));
  await tscircuitStep("Via to pad", "clearance", () => tsc.checkViaPadClearance(withLimits, { minClearance: c }), sev("minClearance"));
  await tscircuitStep("Via to via", "clearance", () => tsc.checkDifferentNetViaSpacing(withLimits, { minClearance: c }), sev("minClearance"));
  await tscircuitStep("Hole to trace", "clearance", () => tsc.checkHoleTraceClearance(withLimits, { minClearance: limits.minHoleToTrack }), sev("minHoleToTrack"));
  await tscircuitStep("Copper to edge", "copper_edge", () => tsc.checkCopperToBoardEdgeClearance(withLimits), sev("minCopperToEdge"));
  await tscircuitStep("Parts outside the board", "placement", () => tsc.checkPcbComponentsOutOfBoard(withLimits));
  await tscircuitStep("Traces outside the board", "placement", () => tsc.checkPcbTracesOutOfBoard(withLimits));
  await tscircuitStep("Vias outside the board", "placement", () => tsc.checkViasOffBoard(withLimits));
  await tscircuitStep("Overlapping parts", "placement", () => tsc.checkPcbComponentOverlap(withLimits), "warning");
  await tscircuitStep("Unrouted pads", "connectivity", () => tsc.checkEachPcbPortConnectedToPcbTraces(withLimits));
  await tscircuitStep("Broken traces", "connectivity", () => tsc.checkTracesAreContiguous(withLimits));
  await tscircuitStep("Pour shorts", "pours", () => tsc.checkCopperPourShorts(withLimits));
  await tscircuitStep("Pour islands", "pours", () => tsc.checkCopperPourIslands(withLimits), "warning");

  const own = (name: string, fn: () => void) => {
    onProgress?.(name);
    const t = performance.now();
    const before = raw.length;
    fn();
    timings.push({ name, ms: Math.round(performance.now() - t), count: raw.length - before });
  };
  const add = (r: Omit<Raw, "source">) => raw.push({ ...r, source: "summonmade" });
  const mm = (v: number) => `${+v.toFixed(3)} mm`;

  own("Trace width", () => {
    for (const e of els) {
      if (e.type !== "pcb_trace") continue;
      const thin = (e.route ?? []).find((p: El) => p.route_type === "wire" && p.width < limits.minTraceWidth - 1e-6);
      if (thin) add({ key: `width-${e.pcb_trace_id}`, severity: sev("minTraceWidth"), rule: "trace_width", message: `Trace is ${mm(thin.width)} wide. The factory needs at least ${mm(limits.minTraceWidth)}.`, x: thin.x, y: thin.y, ids: [e.pcb_trace_id] });
    }
  });

  type Hole = { id: string; x: number; y: number; d: number; kind: string };
  const holes: Hole[] = [];
  own("Drills, vias and annular rings", () => {
    for (const e of els) {
      if (e.type === "pcb_via") {
        holes.push({ id: e.pcb_via_id, x: e.x, y: e.y, d: e.hole_diameter, kind: "via" });
        if (e.hole_diameter < limits.minViaDrill - 1e-6) add({ key: `vdrill-${e.pcb_via_id}`, severity: sev("minViaDrill"), rule: "drill", message: `Via drill is ${mm(e.hole_diameter)}. The factory needs at least ${mm(limits.minViaDrill)}.`, x: e.x, y: e.y, ids: [e.pcb_via_id] });
        if (e.outer_diameter < limits.minViaDiameter - 1e-6) add({ key: `vdia-${e.pcb_via_id}`, severity: sev("minViaDiameter"), rule: "via", message: `Via is ${mm(e.outer_diameter)} across. The factory needs at least ${mm(limits.minViaDiameter)}.`, x: e.x, y: e.y, ids: [e.pcb_via_id] });
        const ring = (e.outer_diameter - e.hole_diameter) / 2;
        if (ring < limits.minAnnularRing - 1e-6) add({ key: `vring-${e.pcb_via_id}`, severity: sev("minAnnularRing"), rule: "annular_ring", message: `Via ring is ${mm(ring)}. The factory needs at least ${mm(limits.minAnnularRing)}.`, x: e.x, y: e.y, ids: [e.pcb_via_id] });
      }
      if (e.type === "pcb_plated_hole" || e.type === "pcb_hole") {
        const id = elementId(e);
        const d = e.hole_diameter ?? Math.min(e.hole_width ?? Infinity, e.hole_height ?? Infinity);
        if (!Number.isFinite(d)) continue;
        holes.push({ id, x: e.x, y: e.y, d, kind: e.type === "pcb_hole" ? "hole" : "plated hole" });
        const [minD, minKey]: [number, LimitKey] = e.type === "pcb_hole" ? [limits.minNpthDrill, "minNpthDrill"] : [limits.minDrill, "minDrill"];
        if (d < minD - 1e-6) add({ key: `drill-${id}`, severity: sev(minKey), rule: "drill", message: `${e.type === "pcb_hole" ? "Unplated hole" : "Drill"} is ${mm(d)}. The factory needs at least ${mm(minD)}.`, x: e.x, y: e.y, ids: [id] });
        if (d > limits.maxDrill + 1e-6) add({ key: `maxdrill-${id}`, severity: sev("maxDrill"), rule: "drill", message: `Drill is ${mm(d)}. The factory drills at most ${mm(limits.maxDrill)}.`, x: e.x, y: e.y, ids: [id] });
        if (e.type === "pcb_plated_hole") {
          const outer = e.outer_diameter ?? Math.min(e.rect_pad_width ?? e.outer_width ?? Infinity, e.rect_pad_height ?? e.outer_height ?? Infinity);
          const ring = (outer - d) / 2;
          if (Number.isFinite(ring) && ring < limits.minPthRing - 1e-6) add({ key: `ring-${id}`, severity: sev("minPthRing"), rule: "annular_ring", message: `Plated hole ring is ${mm(ring)}. The factory needs at least ${mm(limits.minPthRing)}.`, x: e.x, y: e.y, ids: [id] });
        }
      }
    }
  });

  own("Hole to hole", () => {
    const cell = 3;
    const grid = new Map<string, Hole[]>();
    for (const h of holes) {
      const k = `${Math.floor(h.x / cell)}:${Math.floor(h.y / cell)}`;
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(h);
    }
    const seen = new Set<string>();
    for (const a of holes) {
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const b of grid.get(`${Math.floor(a.x / cell) + dx}:${Math.floor(a.y / cell) + dy}`) ?? []) {
            if (a.id >= b.id) continue;
            const gap = Math.hypot(a.x - b.x, a.y - b.y) - (a.d + b.d) / 2;
            const k = `${a.id}|${b.id}`;
            const [min, key]: [number, LimitKey] = a.kind === "via" && b.kind === "via" ? [limits.minViaHoleToHole, "minViaHoleToHole"] : [limits.minHoleToHole, "minHoleToHole"];
            if (gap < min - 1e-6 && !seen.has(k)) {
              seen.add(k);
              add({ key: `h2h-${k}`, severity: sev(key), rule: "hole_spacing", message: `Two holes are ${mm(Math.max(0, gap))} apart. The factory needs at least ${mm(min)}.`, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, ids: [a.id, b.id] });
            }
          }
    }
  });

  own("Unplated hole to pad", () => {
    // tscircuit checks unplated holes against traces only; pads of the same footprint can come
    // too close as well, for example the locating pegs of a connector.
    const pads = els.filter((e) => e.type === "pcb_smtpad" && e.shape !== "polygon");
    for (const h of els) {
      if (h.type !== "pcb_hole") continue;
      const r = (h.hole_diameter ?? Math.max(h.hole_width ?? 0, h.hole_height ?? 0)) / 2;
      for (const pad of pads) {
        const rot = ((pad.ccw_rotation ?? 0) % 180 + 180) % 180;
        const [w, hgt] = pad.shape === "circle" ? [pad.radius * 2, pad.radius * 2] : rot > 45 && rot < 135 ? [pad.height, pad.width] : [pad.width, pad.height];
        const dx = Math.max(Math.abs(h.x - pad.x) - w / 2, 0);
        const dy = Math.max(Math.abs(h.y - pad.y) - hgt / 2, 0);
        const gap = Math.hypot(dx, dy) - r;
        if (gap < limits.minHoleToTrack - 1e-6) {
          add({ key: `hpad-${h.pcb_hole_id}-${pad.pcb_smtpad_id}`, severity: sev("minHoleToTrack"), rule: "clearance", message: `An unplated hole is ${mm(Math.max(0, gap))} from a pad. The factory needs at least ${mm(limits.minHoleToTrack)}.`, x: (h.x + pad.x) / 2, y: (h.y + pad.y) / 2, ids: [h.pcb_hole_id, pad.pcb_smtpad_id] });
        }
      }
    }
  });

  own("Silkscreen", () => {
    const pads = els.filter((e) => e.type === "pcb_smtpad" && e.shape !== "polygon");
    const thin: El[] = [];
    const smallText = new Set<string>();
    const overPad = new Map<string, { x: number; y: number; pads: Set<string>; paths: Set<string>; overlaps: boolean }>();
    for (const e of els) {
      if (e.type === "pcb_silkscreen_path" && e.stroke_width > 0 && e.stroke_width < limits.minSilkWidth - 1e-6) {
        thin.push(e);
      }
      if (e.type === "pcb_silkscreen_text" && (e.font_size ?? 1) < limits.minSilkTextHeight - 1e-6) {
        const k = e.pcb_silkscreen_text_id;
        if (!smallText.has(k)) {
          smallText.add(k);
          add({ key: `silkt-${k}`, severity: sev("minSilkTextHeight"), rule: "silkscreen", message: `Text "${displayText(String(e.text))}" is ${mm(e.font_size)} high. The factory prints text from ${mm(limits.minSilkTextHeight)}.`, x: e.anchor_position.x, y: e.anchor_position.y, ids: [k] });
        }
      }
      if (e.type === "pcb_silkscreen_path" && Array.isArray(e.route)) {
        for (let i = 0; i + 1 < e.route.length; i++) {
          const a = e.route[i];
          const b = e.route[i + 1];
          for (const pad of pads) {
            if (pad.layer !== e.layer) continue;
            const hw = (pad.shape === "circle" ? pad.radius : pad.width / 2) + limits.minSilkToPad + (e.stroke_width ?? 0) / 2;
            const hh = (pad.shape === "circle" ? pad.radius : pad.height / 2) + limits.minSilkToPad + (e.stroke_width ?? 0) / 2;
            const rot = ((pad.ccw_rotation ?? 0) % 180 + 180) % 180;
            const [w2, h2] = rot > 45 && rot < 135 ? [hh, hw] : [hw, hh];
            if (Math.max(a.x, b.x) < pad.x - w2 || Math.min(a.x, b.x) > pad.x + w2 || Math.max(a.y, b.y) < pad.y - h2 || Math.min(a.y, b.y) > pad.y + h2) continue;
            // The segment enters the box around the pad when the closest point of the segment to the pad center lies inside the box.
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = dx * dx + dy * dy;
            const t = len ? Math.max(0, Math.min(1, ((pad.x - a.x) * dx + (pad.y - a.y) * dy) / len)) : 0;
            const px = a.x + t * dx;
            const py = a.y + t * dy;
            if (Math.abs(px - pad.x) <= w2 && Math.abs(py - pad.y) <= h2) {
              const k = e.pcb_component_id ?? e.pcb_silkscreen_path_id;
              const pw = w2 - limits.minSilkToPad;
              const ph = h2 - limits.minSilkToPad;
              const overlaps = Math.abs(px - pad.x) <= pw && Math.abs(py - pad.y) <= ph;
              const entry = overPad.get(k) ?? { x: px, y: py, pads: new Set<string>(), paths: new Set<string>(), overlaps: false };
              entry.pads.add(pad.pcb_smtpad_id);
              entry.paths.add(e.pcb_silkscreen_path_id);
              entry.overlaps ||= overlaps;
              overPad.set(k, entry);
            }
          }
        }
      }
    }
    // One finding for every thin silkscreen line of the board, with the footprints named.
    if (thin.length) {
      const refs = [...new Set(thin.map((e) => names.get(e.pcb_component_id) ?? "").filter(Boolean))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
      const widths = [...new Set(thin.map((e) => mm(e.stroke_width)))].join(", ");
      const list = refs.length > 6 ? `${refs.slice(0, 6).join(", ")} and ${refs.length - 6} more` : refs.join(", ");
      const p = thin[0].route[0];
      add({ key: "silk-width", severity: sev("minSilkWidth"), rule: "silkscreen", message: `${thin.length} silkscreen lines are ${widths} wide (${list}). The factory prints lines from ${mm(limits.minSilkWidth)}; thinner lines can fade.`, x: p.x, y: p.y, ids: thin.map((e) => e.pcb_silkscreen_path_id) });
    }
    // One finding per footprint. Silkscreen on a pad is a warning; silkscreen near a pad is a note,
    // because the factory only trims the line there.
    for (const [k, v] of overPad) {
      const ref = names.get(k);
      const who = ref ? `${ref}: silkscreen` : "Silkscreen";
      add({
        key: `silkpad-${k}`,
        severity: v.overlaps ? sev("minSilkToPad") : "note",
        rule: "silkscreen",
        message: v.overlaps
          ? `${who} lies on ${v.pads.size} ${v.pads.size === 1 ? "pad" : "pads"}. The factory removes silkscreen from pads.`
          : `${who} comes closer than ${mm(limits.minSilkToPad)} to ${v.pads.size} ${v.pads.size === 1 ? "pad" : "pads"}. The factory trims the line there.`,
        x: v.x,
        y: v.y,
        ids: [...v.paths, ...v.pads],
      });
    }
  });

  // One note for the placed capacitors without a rated voltage and without a part number: the BOM
  // then names no voltage, and the part match of the factory can take a part of any rating.
  own("Capacitor voltage", () => {
    const placed = new Map(els.filter((e) => e.type === "pcb_component" && !e.do_not_place).map((e) => [e.source_component_id as string, e]));
    const unrated = els.filter(
      (e) =>
        e.type === "source_component" &&
        e.ftype === "simple_capacitor" &&
        placed.has(e.source_component_id) &&
        ratedVoltageOf(e) === undefined &&
        !e.manufacturer_part_number &&
        !Object.values(e.supplier_part_numbers ?? {}).flat().length,
    );
    if (!unrated.length) return;
    const refs = unrated.map((e) => String(e.name)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    const list = refs.length > 6 ? `${refs.slice(0, 6).join(", ")} and ${refs.length - 6} more` : refs.join(", ");
    const first = placed.get(unrated[0].source_component_id);
    add({
      key: "cap-voltage",
      severity: "note",
      rule: "netlist",
      message: `${list}: the rated voltage is not given, so the BOM names no voltage and the factory can choose a capacitor with a lower rating. Give the rated voltage: maxVoltageRating="16V" in tscircuit code, or the voltage in the value of a KiCad part, such as 100n 16V. A manufacturer part number also sets the rating.`,
      x: first?.center?.x,
      y: first?.center?.y,
      ids: unrated.map((e) => placed.get(e.source_component_id)?.pcb_component_id).filter((id): id is string => typeof id === "string"),
    });
  });

  own("Board size", () => {
    if (!board) return;
    const pts = board.outline?.length ? (board.outline as { x: number; y: number }[]) : null;
    const w = pts ? Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x)) : board.width;
    const h = pts ? Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y)) : board.height;
    const [lo, hi] = [Math.min(w, h), Math.max(w, h)];
    const loLimit = Math.min(limits.minBoardWidth, limits.minBoardHeight);
    const hiLimit = Math.max(limits.maxBoardWidth, limits.maxBoardHeight);
    const at = point(board) ?? { x: 0, y: 0 };
    if (lo < loLimit) add({ key: "board-small", severity: "error", rule: "board_size", message: `Board is ${mm(w)} by ${mm(h)}. The factory makes boards from ${mm(loLimit)}.`, ...at, ids: [board.pcb_board_id] });
    if (hi > hiLimit) add({ key: "board-large", severity: "error", rule: "board_size", message: `Board is ${mm(w)} by ${mm(h)}. The factory makes boards up to ${mm(hiLimit)}.`, ...at, ids: [board.pcb_board_id] });
  });

  // Errors and warnings that the compiler or the parts engine wrote into the Circuit JSON.
  for (const e of els) {
    if (!/_error$|_warning$/.test(e.type) || e.type.startsWith("schematic")) continue;
    if (/^source_pin_missing_trace|missing_sheet/.test(e.type)) continue;
    const style = /is missing a name/.test(String(e.message));
    raw.push({ key: elementId(e) || e.type, severity: /_error$/.test(e.type) ? "error" : style ? "note" : "warning", rule: e.type.startsWith("source") || e.type.startsWith("supplier") ? "netlist" : "placement", message: sanitize(String(e.message ?? e.type), limits.hiddenWords), ...locate(e), source: "tscircuit" });
  }

  // Numbers: errors first, then warnings and notes; inside a group from left to right, top to bottom.
  const rank: Record<Severity, number> = { error: 0, warning: 1, note: 2 };
  const unique = [...new Map(raw.map((r) => [r.key, r])).values()];
  unique.sort((a, b) => rank[a.severity] - rank[b.severity] || (b.y ?? 0) - (a.y ?? 0) || (a.x ?? 0) - (b.x ?? 0));
  const findings = unique.map((r, i) => ({ ...r, n: i + 1 }));
  return { findings, timings, limits, dropped: [...dropped].map(([reason, count]) => ({ reason, count })), totalMs: Math.round(performance.now() - t0) };
}
