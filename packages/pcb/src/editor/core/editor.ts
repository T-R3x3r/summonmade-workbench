/**
 * The editor core: one board document with its version history, the edit operations that people
 * and agents use, the limits of the factory profile, live checks, the walkaround router and the
 * pour refill. No DOM and no React, so the same core runs in a browser page, a web worker and Node.
 *
 * Every edit makes a new version with its author (person, agent, autorouter, code, import) and a
 * label. After an edit that changes copper, the core fills the copper zones again (`refill`); the
 * refill amends the same version, so the history stays one entry per edit. A host can give the core
 * other refill and check functions, for example web workers.
 */
import { boardContext, DEFAULT_LIMITS, limitsFromProfile, type FactoryLimits } from "../../checks/profile";
import { runChecks, type CheckRun } from "../../checks/run";
import { addTrace, componentCenter, moveComponent, removeElements, rotateComponent, setTraceWidth } from "../../model/edit";
import { buildNetIndex, type NetIndex } from "../../model/nets";
import { normalizeParts } from "../../model/parts";
import type { BoardDoc, BoardLook, BoardOptions, CircuitJson, El, NetClass, PartInfo } from "../../model/types";
import { LiveChecker } from "./live-checks";
import { changeOptions, lookFromOptions, resolveOptions } from "./options";
import { refillPours, type RefillRequest, type RefillResult } from "./refill";
import { Router, type RouteResult, type RoutePoint } from "./router";
import { shapeBox, unionBox, type Box, type CopperItem, type Layer } from "./shapes";

export type Author = "person" | "agent" | "autorouter" | "code" | "import";

/** A pad by name ("R1.2", "D1.anode") or by its pcb_port_id. */
export type PadRef = string;

export type EditOp =
  | { op: "move"; ref?: string; id?: string; dx?: number; dy?: number; x?: number; y?: number }
  | { op: "rotate"; ref?: string; id?: string; degrees: number }
  | { op: "add_trace"; points: RoutePoint[]; width?: number; from?: PadRef; to?: PadRef; net?: string }
  | { op: "route"; from: PadRef; to: PadRef; layer?: Layer; width?: number }
  | { op: "remove"; ids: string[] }
  | { op: "set_trace_width"; id: string; width: number }
  | { op: "set_options"; options: Partial<BoardOptions> }
  | { op: "replace"; circuitJson: CircuitJson; label: string; parts?: PartInfo[]; code?: string; doc?: BoardDoc }
  | { op: "refill" };

export interface Version {
  doc: BoardDoc;
  label: string;
  by: Author;
  at: number;
  op: EditOp["op"] | "open";
  /** False while the copper zones of this version wait for a refill. */
  refilled: boolean;
  /** Areas that changed since the last refilled version. */
  changed?: { box: Box; layers: Layer[] }[];
}

export interface ApplyResult {
  ok: boolean;
  label?: string;
  error?: string;
  /** Ids of new elements, for example the new trace. */
  created?: string[];
  route?: RouteResult;
}

export type CoreEvent = { type: "version" } | { type: "refill"; result: RefillResult } | { type: "refill-error"; error: string } | { type: "settled" };

export interface CoreServices {
  /** Fills the zones again; runs in-process when not given. */
  refill?: (cj: CircuitJson, req: RefillRequest) => Promise<RefillResult>;
  /** Runs the full rule checks; runs in-process when not given. */
  checks?: (cj: CircuitJson, limits: FactoryLimits, onStep?: (step: string) => void) => Promise<CheckRun | null>;
}

export interface EditorCoreOptions {
  /** The factory profile JSON (profiles/standard.json). */
  profile?: unknown;
  /** Where the profile comes from, for the check report. */
  profileSource?: string;
  services?: CoreServices;
  /** Fill the zones after each copper edit; true by default. */
  autoRefill?: boolean;
  /** The author of the first version. */
  openedBy?: Author;
}

/** Track width, clearance and via of a net, from its net class and the factory limits. */
export interface NetRules {
  netClass?: string;
  width: number;
  clearance: number;
  via: { diameter: number; drill: number };
}

const glob = (pattern: string, name: string) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`).test(name);
const fmt = (v: number) => (Math.round(v * 100) / 100).toString();

export class EditorCore {
  versions: Version[];
  current = 0;
  readonly profile: unknown;
  readonly profileSource: string;
  private services: CoreServices;
  private autoRefill: boolean;
  private listeners = new Set<(e: CoreEvent) => void>();
  private memo = new WeakMap<BoardDoc, { nets?: NetIndex; checker?: LiveChecker; router?: Router; limits?: FactoryLimits }>();
  private refilling: Promise<void> | null = null;
  private refillAgain = false;

  /** The document the core opened with, as the host gave it. */
  readonly opened: BoardDoc;

  constructor(doc: BoardDoc, opts: EditorCoreOptions = {}) {
    this.opened = doc;
    this.profile = opts.profile;
    this.profileSource = opts.profileSource ?? "profiles/standard.json";
    this.services = opts.services ?? {};
    this.autoRefill = opts.autoRefill ?? true;
    const clean: BoardDoc = { ...doc, parts: normalizeParts(doc.parts ?? []) };
    this.versions = [{ doc: clean, label: doc.source === "kicad" ? "Opened from KiCad" : "Compiled from code", by: opts.openedBy ?? (doc.source === "kicad" ? "import" : "code"), at: Date.now(), op: "open", refilled: true }];
  }

  // ------------------------------------------------------------ state

  get version(): Version {
    return this.versions[this.current];
  }
  /** The board document of the open version, with the look of its board options. */
  get doc(): BoardDoc {
    return this.version.doc;
  }
  get cj(): CircuitJson {
    return this.doc.circuitJson;
  }
  get options(): BoardOptions {
    return resolveOptions(this.doc, this.profile);
  }
  get look(): BoardLook {
    return lookFromOptions(this.options);
  }
  private cache() {
    let m = this.memo.get(this.doc);
    if (!m) this.memo.set(this.doc, (m = {}));
    return m;
  }
  get nets(): NetIndex {
    const m = this.cache();
    return (m.nets ??= buildNetIndex(this.cj));
  }
  /** The limits of the factory profile for this board and its options. */
  get limits(): FactoryLimits {
    const m = this.cache();
    return (m.limits ??= this.profile ? limitsFromProfile(this.profile, this.profileSource, boardContext(this.cj, this.look)) : DEFAULT_LIMITS);
  }
  get checker(): LiveChecker {
    const m = this.cache();
    return (m.checker ??= new LiveChecker(this.cj, this.limits, this.nets));
  }
  get router(): Router {
    const m = this.cache();
    return (m.router ??= new Router(this.checker));
  }

  subscribe(fn: (e: CoreEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(e: CoreEvent) {
    for (const fn of this.listeners) fn(e);
  }

  // ------------------------------------------------------------ lookups

  /** The footprint of a reference ("R1") or a pcb_component_id. */
  component(refOrId: string): El | undefined {
    const els = this.cj as El[];
    const byId = els.find((e) => e.type === "pcb_component" && e.pcb_component_id === refOrId);
    if (byId) return byId;
    const sc = els.find((e) => e.type === "source_component" && e.name === refOrId);
    return els.find((e) => e.type === "pcb_component" && e.source_component_id === sc?.source_component_id);
  }

  refOf(pcbComponentId: string): string {
    return this.checker.refOf(pcbComponentId) || pcbComponentId;
  }

  /** A pad by "R1.2", "R1.pin2", "D1.anode" or a pcb_port_id: the port, its copper item and its net. */
  pad(name: PadRef): { portId: string; x: number; y: number; layers: Layer[]; item?: CopperItem; net?: string } {
    const els = this.cj as El[];
    let port = els.find((e) => e.type === "pcb_port" && e.pcb_port_id === name);
    if (!port) {
      const dot = name.lastIndexOf(".");
      const ref = name.slice(0, dot);
      const pin = name.slice(dot + 1);
      const pc = this.component(ref);
      if (!pc) throw new Error(`No part with the reference ${ref} is on the board.`);
      const sources = els.filter((e) => e.type === "source_port" && e.source_component_id === pc.source_component_id);
      const sp = sources.find((p) => p.name === pin || p.name === `pin${pin}` || String(p.pin_number) === pin || (p.port_hints ?? []).includes(pin));
      port = sp ? els.find((e) => e.type === "pcb_port" && e.source_port_id === sp.source_port_id) : undefined;
      if (!port) {
        // KiCad pads carry their number in port_hints.
        const padEl = els.find((e) => (e.type === "pcb_smtpad" || e.type === "pcb_plated_hole") && e.pcb_component_id === pc.pcb_component_id && (e.port_hints ?? []).includes(pin));
        port = padEl ? els.find((e) => e.type === "pcb_port" && e.pcb_port_id === padEl.pcb_port_id) : undefined;
      }
    }
    if (!port) throw new Error(`No pad ${name}.`);
    const item = this.checker.items.find((it) => it.port === port!.pcb_port_id && it.kind === "pad");
    const b = item ? shapeBox(item.shape) : undefined;
    return {
      portId: port.pcb_port_id,
      x: b ? (b.minX + b.maxX) / 2 : port.x,
      y: b ? (b.minY + b.maxY) / 2 : port.y,
      layers: item?.layers ?? (port.layers as Layer[]) ?? ["top"],
      item,
      net: this.nets.netOfPcbPort.get(port.pcb_port_id),
    };
  }

  /** Track width, clearance and via size for a net: the net class of the board, never below the factory limits. */
  netRules(netId?: string): NetRules {
    const l = this.limits;
    const info = netId ? this.nets.nets.get(netId) : undefined;
    const names = info ? [info.name, ...(info.aliases ?? [])] : [];
    const classes: NetClass[] = this.doc.netClasses ?? [];
    const cls = classes.find((c) => c.name !== "Default" && c.nets.some((p) => names.some((n) => glob(p, n)))) || classes.find((c) => c.name === "Default");
    return {
      netClass: cls?.name,
      width: Math.max(l.minTraceWidth, cls?.trackWidth ?? Math.max(0.2, l.minTraceWidth)),
      clearance: Math.max(l.minClearance, cls?.clearance ?? l.minClearance),
      via: { diameter: Math.max(l.minViaDiameter, cls?.viaDiameter ?? 0.6, l.minViaDrill + 2 * l.minAnnularRing), drill: Math.max(l.minViaDrill, cls?.viaDrill ?? 0.3) },
    };
  }

  // ------------------------------------------------------------ edits

  /** Applies an edit as a new version. Copper edits schedule a refill of the zones. */
  apply(op: EditOp, by: Author = "person"): ApplyResult {
    let result: { cj?: CircuitJson; doc?: BoardDoc; label: string; changed?: Version["changed"]; created?: string[]; route?: RouteResult };
    try {
      const r = this.compute(op);
      if ("error" in r) return { ok: false, error: r.error, route: r.route };
      result = r;
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    if (op.op === "refill") {
      void this.refillNow(true);
      return { ok: true, label: "Filled the copper zones again" };
    }
    const prev = this.version;
    const doc: BoardDoc = result.doc ?? { ...prev.doc, circuitJson: result.cj ?? prev.doc.circuitJson };
    const copper = !!result.cj && op.op !== "set_options";
    const changed = copper ? [...(prev.refilled ? [] : (prev.changed ?? [])), ...(result.changed ?? [])] : prev.changed;
    const v: Version = { doc, label: result.label, by, at: Date.now(), op: op.op, refilled: copper ? (op.op === "replace" ? false : !this.hasZones()) : prev.refilled, changed: copper && op.op === "replace" ? undefined : changed };
    this.versions = [...this.versions.slice(0, this.current + 1), v];
    this.current = this.versions.length - 1;
    this.emit({ type: "version" });
    if (!v.refilled && this.autoRefill) void this.refillNow();
    else this.emit({ type: "settled" });
    return { ok: true, label: result.label, created: result.created, route: result.route };
  }

  private hasZones() {
    return (this.doc.zones?.length ?? 0) > 0 || (this.cj as El[]).some((e) => e.type === "pcb_copper_pour");
  }

  /** The area and the layers of a footprint, for the refill. */
  private footprintArea(cmp: string): { box: Box; layers: Layer[] } | undefined {
    const items = this.checker.componentItems(cmp);
    if (!items.length) return undefined;
    const box = items.map((it) => it.box).reduce(unionBox);
    const layers = [...new Set(items.flatMap((it) => it.layers))];
    return { box, layers };
  }

  private compute(op: EditOp): { cj?: CircuitJson; doc?: BoardDoc; label: string; changed?: Version["changed"]; created?: string[]; route?: RouteResult } | { error: string; route?: RouteResult } {
    const cj = this.cj;
    switch (op.op) {
      case "move": {
        const pc = this.component(op.ref ?? op.id ?? "");
        if (!pc) return { error: `No part ${op.ref ?? op.id} is on the board.` };
        const dx = op.x !== undefined ? op.x - pc.center.x : (op.dx ?? 0);
        const dy = op.y !== undefined ? op.y - pc.center.y : (op.dy ?? 0);
        const before = this.footprintArea(pc.pcb_component_id);
        const next = moveComponent(cj, pc.pcb_component_id, dx, dy);
        const after = before && { box: { minX: before.box.minX + dx, minY: before.box.minY + dy, maxX: before.box.maxX + dx, maxY: before.box.maxY + dy }, layers: before.layers };
        const ref = this.refOf(pc.pcb_component_id);
        return { cj: next, label: op.x !== undefined ? `Moved ${ref} to ${fmt(op.x)}, ${fmt(op.y ?? pc.center.y)} mm` : `Moved ${ref} by ${fmt(dx)}, ${fmt(dy)} mm`, changed: [before, after].filter((c): c is NonNullable<typeof c> => !!c) };
      }
      case "rotate": {
        const pc = this.component(op.ref ?? op.id ?? "");
        if (!pc) return { error: `No part ${op.ref ?? op.id} is on the board.` };
        const before = this.footprintArea(pc.pcb_component_id);
        const c = componentCenter(cj, pc.pcb_component_id);
        const next = rotateComponent(cj, pc.pcb_component_id, op.degrees);
        const reach = before ? Math.hypot(before.box.maxX - c.x, before.box.maxY - c.y, before.box.minX - c.x, before.box.minY - c.y) : 5;
        const changed = before ? [{ box: { minX: c.x - reach, minY: c.y - reach, maxX: c.x + reach, maxY: c.y + reach }, layers: before.layers }] : [];
        return { cj: next, label: `Turned ${this.refOf(pc.pcb_component_id)} by ${op.degrees} degrees`, changed };
      }
      case "add_trace": {
        const start = op.from ? this.pad(op.from) : undefined;
        const end = op.to ? this.pad(op.to) : undefined;
        const net = op.net ?? start?.net ?? end?.net;
        if (start?.net && end?.net && start.net !== end.net) return { error: `${op.from} and ${op.to} are on different nets.` };
        const rules = this.netRules(net);
        const width = Math.max(this.limits.minTraceWidth, op.width ?? rules.width);
        const { cj: next, id } = addTrace(cj, { points: op.points, width, startPortId: start?.portId, endPortId: end?.portId, net, via: rules.via }, this.nets);
        const name = net ? this.nets.nets.get(net)?.name : undefined;
        return { cj: next, label: `Routed a trace${name ? ` on ${name}` : ""}`, changed: [traceArea(op.points, width)], created: [id] };
      }
      case "route": {
        const a = this.pad(op.from);
        const b = this.pad(op.to);
        if (a.net && b.net && a.net !== b.net) return { error: `${op.from} and ${op.to} are on different nets.` };
        const net = a.net ?? b.net;
        const rules = this.netRules(net);
        const width = Math.max(this.limits.minTraceWidth, op.width ?? rules.width);
        const route = this.routeBetween(a, b, { layer: op.layer, width, net, rules });
        if (!route.reached) return { error: `No route from ${op.from} to ${op.to} keeps the clearances. ${route.reason ?? ""}`.trim(), route };
        const { cj: next, id } = addTrace(cj, { points: route.points, width: route.width, startPortId: a.portId, endPortId: b.portId, net, via: rules.via }, this.nets);
        const name = net ? this.nets.nets.get(net)?.name : undefined;
        return { cj: next, label: `Routed ${op.from} to ${op.to}${name ? ` on ${name}` : ""}: ${route.points.length - 1} segments, ${route.vias} vias`, changed: [traceArea(route.points, route.width)], created: [id], route };
      }
      case "remove": {
        const ids = new Set(op.ids);
        const els = (cj as El[]).filter((e) => ids.has(e[`${e.type}_id`]));
        if (!els.length) return { error: "None of the elements is on the board." };
        const items = this.checker.items.filter((it) => ids.has(it.id));
        const changed = items.length ? [{ box: items.map((it) => it.box).reduce(unionBox), layers: [...new Set(items.flatMap((it) => it.layers))] }] : [];
        const kinds = [...new Set(els.map((e) => e.type.replace(/^pcb_/, "").replace(/_/g, " ")))].join(" and ");
        return { cj: removeElements(cj, ids), label: `Removed ${els.length === 1 ? `a ${kinds}` : `${els.length} elements (${kinds})`}`, changed };
      }
      case "set_trace_width": {
        if (op.width < this.limits.minTraceWidth - 1e-9) return { error: `The factory needs traces of at least ${this.limits.minTraceWidth} mm.` };
        const items = this.checker.items.filter((it) => it.id === op.id);
        const net = this.nets.nets.get(this.nets.netOfElement.get(op.id) ?? "")?.name;
        const changed = items.length ? [{ box: { ...items.map((it) => it.box).reduce(unionBox) }, layers: [...new Set(items.flatMap((it) => it.layers))] }] : [];
        if (changed[0]) changed[0].box = { minX: changed[0].box.minX - op.width, minY: changed[0].box.minY - op.width, maxX: changed[0].box.maxX + op.width, maxY: changed[0].box.maxY + op.width };
        return { cj: setTraceWidth(cj, op.id, op.width), label: `Set a trace on ${net ?? "a net"} to ${fmt(op.width)} mm`, changed };
      }
      case "set_options": {
        const r = changeOptions(this.doc, this.options, op.options, this.profile);
        if ("error" in r) return { error: r.error };
        const doc: BoardDoc = { ...this.doc, options: { ...(this.doc.options ?? {}), ...op.options, ...(op.options.maskColor && !op.options.silkColor ? { silkColor: r.options.silkColor } : {}) } };
        const words = Object.entries(op.options).map(([k, v]) => `${OPTION_WORDS[k as keyof BoardOptions] ?? k} ${v}`);
        return { doc, label: `Set ${words.join(", ")}` };
      }
      case "replace": {
        // A complete document from the host becomes the version as it is.
        const doc: BoardDoc = op.doc ?? { ...this.doc, circuitJson: op.circuitJson, ...(op.parts ? { parts: normalizeParts(op.parts) } : {}), ...(op.code !== undefined ? { code: op.code } : {}) };
        return { doc, cj: op.circuitJson, label: op.label };
      }
      case "refill":
        return { label: "Filled the copper zones again" };
    }
  }

  /** Finds a route between two pads with the walkaround router; tries larger windows when needed. */
  routeBetween(a: ReturnType<EditorCore["pad"]>, b: ReturnType<EditorCore["pad"]>, o: { layer?: Layer; width: number; net?: string; rules?: NetRules }): RouteResult {
    const rules = o.rules ?? this.netRules(o.net);
    const layers: Layer[] = o.layer ? [o.layer] : ["top", "bottom"];
    const startLayers = a.layers.filter((l) => layers.includes(l));
    let best: RouteResult | undefined;
    for (const margin of [3, 12, 60]) {
      for (const startLayer of startLayers.length ? startLayers : [layers[0]]) {
        for (const width of [o.width, this.limits.minTraceWidth].filter((w, i, all) => all.indexOf(w) === i)) {
          const r = this.router.route({
            start: { x: a.x, y: a.y, layer: startLayer },
            end: { x: b.x, y: b.y, pad: b.item, layer: b.layers.length === 1 ? b.layers[0] : undefined },
            net: o.net,
            width,
            clearance: rules.clearance,
            layers: layers.length > 1 ? layers : [startLayer],
            via: rules.via,
            margin,
            maxCells: margin > 12 ? 600_000 : 200_000,
            maxSteps: 2_000_000,
          });
          if (r.reached) return r;
          if (!best || r.points.length > best.points.length) best = r;
        }
      }
    }
    return best!;
  }

  // ------------------------------------------------------------ history

  goTo(index: number) {
    if (index < 0 || index >= this.versions.length || index === this.current) return;
    this.current = index;
    this.emit({ type: "version" });
    if (!this.version.refilled && this.autoRefill) void this.refillNow();
    else this.emit({ type: "settled" });
  }
  undo() {
    this.goTo(this.current - 1);
  }
  redo() {
    this.goTo(this.current + 1);
  }

  // ------------------------------------------------------------ refill and checks

  /** Fills the zones of the open version again. A call during a refill runs once more afterwards. */
  async refillNow(all = false): Promise<void> {
    if (this.refilling) {
      this.refillAgain = true;
      return this.refilling;
    }
    const run = async () => {
      do {
        this.refillAgain = false;
        const v = this.version;
        if (v.refilled && !all) break;
        const doc = v.doc;
        const req: RefillRequest = { zones: doc.zones ?? [], limits: this.limits, padConnections: doc.padConnections, edgeClearance: doc.rules?.copperEdgeClearance, changed: all ? undefined : v.changed };
        try {
          const result = await (this.services.refill ?? refillPours)(doc.circuitJson, req);
          // The result counts only when the version still holds the same board.
          const idx = this.versions.indexOf(v);
          if (idx >= 0 && this.versions[idx].doc === doc) {
            const amended: Version = { ...v, doc: { ...doc, circuitJson: result.cj }, refilled: true, changed: undefined };
            this.versions = this.versions.map((x) => (x === v ? amended : x));
            this.emit({ type: "refill", result });
          }
        } catch (e) {
          this.emit({ type: "refill-error", error: (e as Error).message });
          const idx = this.versions.indexOf(v);
          if (idx >= 0) this.versions = this.versions.map((x) => (x === v ? { ...v, refilled: true } : x));
        }
        all = false;
      } while (this.refillAgain || !this.version.refilled);
    };
    this.refilling = run().finally(() => {
      this.refilling = null;
      this.emit({ type: "settled" });
    });
    return this.refilling;
  }

  /** Resolves when no refill is running. */
  async idle(): Promise<void> {
    while (this.refilling) await this.refilling;
  }

  /** Runs the full rule checks on the open version. */
  async runChecks(onStep?: (step: string) => void): Promise<CheckRun | null> {
    const fn = this.services.checks ?? ((cj: CircuitJson, limits: FactoryLimits, step?: (s: string) => void) => runChecks(cj, limits, step));
    return fn(this.cj, this.limits, onStep);
  }
}

const OPTION_WORDS: Record<keyof BoardOptions, string> = { maskColor: "solder mask", silkColor: "silkscreen", finish: "finish", thicknessMm: "thickness (mm)", copperOz: "copper (oz)" };

function traceArea(points: RoutePoint[], width: number): { box: Box; layers: Layer[] } {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const g = width + 0.7;
  return { box: { minX: Math.min(...xs) - g, minY: Math.min(...ys) - g, maxX: Math.max(...xs) + g, maxY: Math.max(...ys) + g }, layers: [...new Set(points.map((p) => p.layer))] };
}
