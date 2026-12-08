/**
 * The state of one mounted editor: the editor core with the board and its history, and the view
 * state (view, panel, layers, tool, selection, check results). Each <PcbEditor> owns one store, so
 * several editors can share a page. Components read the store through the context with useEditor().
 */
import { createContext, useContext, useSyncExternalStore } from "react";
import type { CheckRun } from "../../checks/run";
import { exportFiles, type ExportResult } from "../../export/files";
import { buildLookSvg, DEFAULT_LAYERS, type LayerState } from "../../render/look";
import type { LayerGroup } from "../../render/scene";
import type { BoardDoc } from "../../model/types";
import type { ApplyResult, Author, EditOp, EditorCore } from "../core/editor";
import type { EditorWorkers } from "./workers";

export type Selection =
  | { kind: "component"; id: string }
  | { kind: "trace"; id: string }
  | { kind: "via"; id: string }
  | { kind: "parts"; ids: string[]; label: string }
  | null;

export type Panel = string;
export type View = "pcb" | "schematic" | "3d";

export interface UiState {
  /** Changes with every new version or refill of the core. */
  rev: number;
  view: View;
  panel: Panel;
  theme: "light" | "dark";
  readOnly: boolean;
  layers: Record<LayerGroup, LayerState>;
  activeLayer: "top" | "bottom";
  showRats: boolean;
  showMarkers: boolean;
  /** "layers": copper in layer colors; "board": the colors of the real board. */
  colors: "layers" | "board";
  tool: "select" | "route";
  selection: Selection;
  finding: number | null;
  checks: { running: boolean; step?: string; run?: CheckRun; doc?: BoardDoc };
  refilling: boolean;
  /** Milliseconds of the last refill in the worker, and the zones it filled. */
  lastRefill?: { ms: number; zones: string[] };
  busy: string | null;
  message: string | null;
}

export interface EditInfo {
  label: string;
  by: Author;
  /** Index of the version in the history. */
  version: number;
  /** True when the zones of the version were filled again, without a new edit. */
  refill?: boolean;
}

export class EditorStore {
  state: UiState;
  private listeners = new Set<() => void>();
  private checkTimer?: ReturnType<typeof setTimeout>;
  private closing?: ReturnType<typeof setTimeout>;
  private off?: () => void;
  onChange?: (doc: BoardDoc, edit: EditInfo) => void;

  constructor(
    readonly core: EditorCore,
    readonly workers: EditorWorkers,
    init: Partial<UiState>,
  ) {
    this.state = {
      rev: 0,
      view: "pcb",
      panel: "checks",
      theme: "light",
      readOnly: false,
      layers: { ...DEFAULT_LAYERS },
      activeLayer: "top",
      showRats: true,
      showMarkers: true,
      colors: "layers",
      tool: "select",
      selection: null,
      finding: null,
      checks: { running: false },
      refilling: false,
      busy: null,
      message: null,
      ...init,
    };
  }

  /** Listens to the core; the editor calls this on mount. */
  attach() {
    clearTimeout(this.closing);
    if (this.off) return;
    const core = this.core;
    this.off = core.subscribe((e) => {
      if (e.type === "version") {
        this.set((s) => ({ rev: s.rev + 1, refilling: !core.version.refilled }));
        const v = core.version;
        this.onChange?.(core.doc, { label: v.label, by: v.by, version: core.current });
      } else if (e.type === "refill") {
        this.set((s) => ({ rev: s.rev + 1, refilling: false, lastRefill: { ms: e.result.ms, zones: e.result.zones } }));
        const v = core.version;
        this.onChange?.(core.doc, { label: v.label, by: v.by, version: core.current, refill: true });
      } else if (e.type === "refill-error") {
        this.set({ refilling: false, message: `The copper zones could not fill again: ${e.error}` });
      } else if (e.type === "settled") {
        this.set({ refilling: false });
        this.scheduleChecks();
      }
    });
  }

  getState = () => this.state;

  set(patch: Partial<UiState> | ((s: UiState) => Partial<UiState>)) {
    const p = typeof patch === "function" ? patch(this.state) : patch;
    this.state = { ...this.state, ...p };
    for (const l of this.listeners) l();
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  /** Applies an edit; a read-only editor accepts edits from agents only. */
  apply(op: EditOp, by: Author = "person"): ApplyResult {
    if (this.state.readOnly && by === "person") return { ok: false, error: "The board is read-only." };
    const r = this.core.apply(op, by);
    if (!r.ok && by === "person") this.set({ message: r.error ?? "The edit did not work." });
    return r;
  }

  scheduleChecks(delay = 150) {
    clearTimeout(this.checkTimer);
    this.checkTimer = setTimeout(() => void this.runChecks(), delay);
  }

  async runChecks(): Promise<CheckRun | undefined> {
    const doc = this.core.doc;
    this.set((s) => ({ checks: { ...s.checks, running: true, step: "Starting" } }));
    try {
      const run = await this.core.runChecks((step) => this.set((s) => ({ checks: { ...s.checks, step } })));
      if (run) this.set({ checks: { running: false, run, doc } });
      return run ?? undefined;
    } catch (e) {
      this.set({ checks: { running: false }, message: `The checks stopped: ${(e as Error).message}` });
      return undefined;
    }
  }

  /** The findings of the last check run, when the run belongs to this board. */
  get run(): CheckRun | undefined {
    return this.state.checks.run;
  }

  async autoroute(by: Author = "person") {
    const l = this.core.limits;
    const rules = this.core.netRules();
    this.set({ busy: "Autorouting" });
    try {
      const result = await this.workers.autoroute(this.core.cj, { traceWidth: rules.width, clearance: Math.max(0.15, rules.clearance), viaDiameter: rules.via.diameter, viaDrill: Math.max(rules.via.drill, l.minViaDrill) }, (p) => this.set({ busy: `Autorouting ${Math.round(p * 100)} %` }));
      if (!result.solved) this.set({ message: `The autorouter did not finish: ${result.error ?? "no route found"}.` });
      else if (!result.connections) this.set({ message: "Every connection already has copper." });
      else this.core.apply({ op: "replace", circuitJson: result.cj, label: `Autorouted ${result.connections} connections: ${result.traces} traces, ${result.vias} vias in ${(result.ms / 1000).toFixed(1)} s` }, by === "person" ? "autorouter" : by);
      return result;
    } finally {
      this.set({ busy: null });
    }
  }

  async exportFiles(): Promise<ExportResult> {
    this.set({ busy: "Writing files" });
    try {
      return await exportFiles(this.core.cj, this.core.doc.id, this.core.doc.parts);
    } finally {
      this.set({ busy: null });
    }
  }

  /** The look image of the board as a PNG data URL, with the numbers of the last check run. */
  async lookPng(): Promise<{ png: string; width: number; height: number }> {
    const s = this.state;
    const { svg, width, height } = buildLookSvg(this.core.cj, this.run, { title: this.core.doc.name, theme: s.theme, layers: s.layers, board: this.core.look, colors: s.colors });
    const img = new Image();
    img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(img, 0, 0);
    URL.revokeObjectURL(img.src);
    return { png: canvas.toDataURL("image/png"), width, height };
  }

  /**
   * Stops listening and ends the workers a moment later; an attach() in that moment (a remount of
   * the same editor) keeps the workers and their jobs.
   */
  dispose() {
    clearTimeout(this.checkTimer);
    this.off?.();
    this.off = undefined;
    clearTimeout(this.closing);
    this.closing = setTimeout(() => this.workers.dispose(), 50);
  }
}

export const EditorContext = createContext<EditorStore | null>(null);

export function useStore(): EditorStore {
  const s = useContext(EditorContext);
  if (!s) throw new Error("useStore needs a <PcbEditor> around the component.");
  return s;
}

export function useEditor<T>(select: (s: UiState) => T): T {
  const store = useStore();
  return useSyncExternalStore(store.subscribe, () => select(store.state));
}

export function download(name: string, data: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
