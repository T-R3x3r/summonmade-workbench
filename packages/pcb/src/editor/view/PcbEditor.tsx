import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { CheckRun } from "../../checks/run";
import type { ExportResult } from "../../export/files";
import type { BoardDoc } from "../../model/types";
import { EditorCore, type ApplyResult, type Author, type EditOp } from "../core/editor";
import { Board3D } from "./board-3d";
import { Layers } from "./layers";
import { Dock, type ExtraPanel } from "./panels";
import { PcbView } from "./pcb-view";
import { SchematicView } from "./schematic-view";
import { EditorContext, EditorStore, useEditor, useStore, type EditInfo, type UiState, type View } from "./store";
import { EditorWorkers } from "./workers";
import "./editor.css";

interface PcbEditorApi {
  core: EditorCore;
  store: EditorStore;
  apply(op: EditOp, by?: Author): ApplyResult;
  idle(): Promise<void>;
  runChecks(): Promise<CheckRun | undefined>;
  lookPng(): Promise<{ png: string; width: number; height: number }>;
  exportFiles(): Promise<ExportResult>;
  select(ref: string): void;
  set(patch: Partial<UiState>): void;
}

interface PcbEditorProps {
  doc: BoardDoc;
  theme?: "light" | "dark";
  profile?: unknown;
  profileSource?: string;
  onChange?: (doc: BoardDoc, edit: EditInfo) => void;
  readOnly?: boolean;
  height?: number | string;
  view?: View;
  panel?: string;
  panels?: ExtraPanel[];
  tools?: ReactNode;
  onReady?: (api: PcbEditorApi) => void;
}

function makeStore(props: PcbEditorProps): EditorStore {
  const workers = new EditorWorkers();
  const core = new EditorCore(props.doc, { profile: props.profile, profileSource: props.profileSource, services: workers.services() });
  return new EditorStore(core, workers, { theme: props.theme ?? "light", readOnly: !!props.readOnly, view: props.view ?? "pcb", panel: props.panel ?? "checks" });
}

export function PcbEditor(props: PcbEditorProps) {
  const [store, setStore] = useState(() => makeStore(props));
  const docId = props.doc.id;

  useEffect(() => {
    if (store.core.doc.id === docId) return;
    setStore(makeStore(props));
  }, [docId]);

  useEffect(() => {
    const core = store.core;
    if (props.doc.id !== core.doc.id || props.doc === core.opened || core.versions.some((v) => v.doc === props.doc)) return;
    core.apply({ op: "replace", circuitJson: props.doc.circuitJson, parts: props.doc.parts, code: props.doc.code, label: "Changed outside the editor", doc: props.doc }, "agent");
  }, [props.doc, store]);

  useEffect(() => {
    store.onChange = props.onChange;
  }, [store, props.onChange]);
  useEffect(() => store.set({ theme: props.theme ?? "light" }), [store, props.theme]);
  useEffect(() => store.set({ readOnly: !!props.readOnly }), [store, props.readOnly]);

  useEffect(() => {
    store.attach();
    store.workers.warm();
    store.scheduleChecks(0);
    return () => store.dispose();
  }, [store]);

  const api = useMemo<PcbEditorApi>(
    () => ({
      core: store.core,
      store,
      apply: (op, by = "agent") => store.apply(op, by),
      idle: () => store.core.idle(),
      runChecks: () => store.runChecks(),
      lookPng: () => store.lookPng(),
      exportFiles: () => store.exportFiles(),
      select: (ref) => {
        const pc = store.core.component(ref);
        if (!pc) throw new Error(`No part with the reference ${ref} is on the board.`);
        store.set({ selection: { kind: "component", id: pc.pcb_component_id }, panel: "inspect", view: store.state.view === "3d" ? "pcb" : store.state.view });
      },
      set: (patch) => store.set(patch),
    }),
    [store],
  );
  useEffect(() => props.onReady?.(api), [api]);

  return (
    <EditorContext.Provider value={store}>
      <Shell height={props.height} panels={props.panels} tools={props.tools} />
    </EditorContext.Provider>
  );
}

function Shell({ height, panels, tools }: { height?: number | string; panels?: ExtraPanel[]; tools?: ReactNode }) {
  const view = useEditor((s) => s.view);
  const theme = useEditor((s) => s.theme);
  return (
    <div className={`pcb-editor view-${view}`} data-theme={theme} style={{ height: height ?? "100%" }}>
      <Toolbar tools={tools} />
      <div className="pe-body">
        {view === "pcb" && <Layers />}
        <main className="pe-canvas">{view === "pcb" ? <PcbView /> : view === "schematic" ? <SchematicView /> : <Board3D />}</main>
        <Dock extra={panels} />
      </div>
      <Message />
    </div>
  );
}

function Toolbar({ tools }: { tools?: ReactNode }) {
  const store = useStore();
  useEditor((s) => s.rev);
  const view = useEditor((s) => s.view);
  const tool = useEditor((s) => s.tool);
  const busy = useEditor((s) => s.busy);
  const readOnly = useEditor((s) => s.readOnly);
  const refilling = useEditor((s) => s.refilling);
  const checking = useEditor((s) => s.checks.running);
  const core = store.core;
  const status = busy ?? (refilling ? "Filling the copper zones" : checking ? "Checking" : "");
  return (
    <div className="pe-bar">
      <div className="seg" role="tablist" aria-label="View">
        {(["pcb", "schematic", "3d"] as View[]).map((v) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => store.set({ view: v })}>
            {v === "pcb" ? "PCB" : v === "schematic" ? "Schematic" : "3D"}
          </button>
        ))}
      </div>
      {view === "pcb" && !readOnly && (
        <div className="seg" aria-label="Tool">
          <button type="button" aria-pressed={tool === "select"} onClick={() => store.set({ tool: "select" })}>
            Select and move
          </button>
          <button type="button" aria-pressed={tool === "route"} onClick={() => store.set({ tool: "route" })}>
            Route
          </button>
          {core.doc.source === "code" && (
            <button type="button" disabled={!!busy} onClick={() => void store.autoroute()}>
              Autoroute
            </button>
          )}
        </div>
      )}
      {!readOnly && (
        <div className="seg" aria-label="History">
          <button type="button" disabled={core.current === 0} onClick={() => core.undo()}>
            Undo
          </button>
          <button type="button" disabled={core.current >= core.versions.length - 1} onClick={() => core.redo()}>
            Redo
          </button>
        </div>
      )}
      {tools}
      <span className="pe-status" aria-live="polite">
        {status}
      </span>
    </div>
  );
}

function Message() {
  const store = useStore();
  const message = useEditor((s) => s.message);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => store.set({ message: null }), 5000);
    return () => clearTimeout(t);
  }, [message, store]);
  return message ? (
    <div className="pe-message" role="status">
      {message}
    </div>
  ) : null;
}
