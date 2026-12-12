import { finishNames } from "@summonmade/workbench-core/designs/protocol";
import { useMemo, useState, type ReactNode } from "react";
import { LIMIT_LABELS, type LimitKey } from "../../checks/profile";
import { MISSING_RULES, RULES } from "../../checks/run";
import { elementId, ratsnest } from "../../model/nets";
import { formatVolts, groupBom, matchesQuery } from "../../model/parts";
import { MASK_COLORS, SILK_COLORS, type BoardOptions, type El } from "../../model/types";
import { optionChoices } from "../core/options";
import { download, useEditor, useStore } from "./store";
import { zip } from "../../export/zip";

export interface ExtraPanel {
  id: string;
  label: string;
  render: () => ReactNode;
}

const TABS: { id: string; label: string }[] = [
  { id: "inspect", label: "Inspect" },
  { id: "parts", label: "Parts" },
  { id: "board", label: "Board" },
  { id: "checks", label: "Rule checks" },
  { id: "history", label: "History" },
  { id: "export", label: "Export" },
];

export function Dock({ extra = [] }: { extra?: ExtraPanel[] }) {
  const panel = useEditor((s) => s.panel);
  const store = useStore();
  const run = useEditor((s) => s.checks.run);
  const errors = run?.findings.filter((f) => f.severity === "error").length ?? 0;
  const tabs = [...TABS, ...extra.map((p) => ({ id: p.id, label: p.label }))];
  const own = extra.find((p) => p.id === panel);
  return (
    <aside className="dock" aria-label="Panels">
      <div className="dock-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={panel === t.id} className="dock-tab" onClick={() => store.set({ panel: t.id })}>
            {t.label}
            {t.id === "checks" && run ? <span className={`badge${errors ? " error" : ""}`}>{errors || run.findings.filter((f) => f.severity === "warning").length}</span> : null}
          </button>
        ))}
      </div>
      <div className="dock-body">
        {panel === "inspect" && <Inspect />}
        {panel === "parts" && <Parts />}
        {panel === "board" && <BoardPanel />}
        {panel === "checks" && <Checks />}
        {panel === "history" && <History />}
        {panel === "export" && <Export />}
        {own?.render()}
      </div>
    </aside>
  );
}

const mm = (v: number) => `${(Math.round(v * 1000) / 1000).toString()} mm`;

function Inspect() {
  const store = useStore();
  const core = store.core;
  useEditor((s) => s.rev);
  const selection = useEditor((s) => s.selection);
  const readOnly = useEditor((s) => s.readOnly);
  const doc = core.doc;
  const cj = doc.circuitJson;
  const els = cj as El[];
  const nets = core.nets;
  const open = useMemo(() => ratsnest(cj, nets).length, [cj, nets]);

  if (selection?.kind === "component") {
    const pc = els.find((e) => e.type === "pcb_component" && e.pcb_component_id === selection.id);
    if (!pc) return <p className="dock-empty">The part is no longer on the board.</p>;
    const sc = els.find((e) => e.type === "source_component" && e.source_component_id === pc.source_component_id);
    const part = doc.parts.find((p) => p.ref === sc?.name);
    const pads = els.filter((e) => (e.type === "pcb_smtpad" || e.type === "pcb_plated_hole") && e.pcb_component_id === pc.pcb_component_id);
    const netNames = [...new Set(pads.map((p) => nets.nets.get(nets.netOfPcbPort.get(p.pcb_port_id) ?? "")?.name).filter(Boolean))];
    const ref = sc?.name ?? "Part";
    const id = pc.pcb_component_id;
    return (
      <div className="inspect">
        <h2>{ref}</h2>
        <p className="muted">{[part?.value, part?.footprint].filter(Boolean).join(", ") || sc?.ftype?.replace("simple_", "")}</p>
        <div className="fields">
          <NumberField label="X" value={pc.center.x} disabled={readOnly} onCommit={(x) => store.apply({ op: "move", id, x, y: pc.center.y })} />
          <NumberField label="Y" value={pc.center.y} disabled={readOnly} onCommit={(y) => store.apply({ op: "move", id, x: pc.center.x, y })} />
          <NumberField label="Rotation" unit="°" value={pc.rotation ?? 0} disabled={readOnly} onCommit={(r) => store.apply({ op: "rotate", id, degrees: r - (pc.rotation ?? 0) })} />
        </div>
        {!readOnly && (
          <div className="row-buttons">
            <button type="button" className="tool" onClick={() => store.apply({ op: "rotate", id, degrees: 90 })}>
              Turn 90°
            </button>
            <button type="button" className="tool" onClick={() => store.apply({ op: "rotate", id, degrees: -90 })}>
              Turn -90°
            </button>
          </div>
        )}
        <dl className="facts">
          <dt>Side</dt>
          <dd>{pc.layer === "bottom" ? "Bottom" : "Top"}</dd>
          <dt>Pads</dt>
          <dd>{pads.length}</dd>
          {part?.partNumber && (
            <>
              <dt>Part number</dt>
              <dd>{part.partNumber}</dd>
            </>
          )}
          <dt>Nets</dt>
          <dd>{netNames.join(", ") || "None"}</dd>
          <dt>Circuit JSON id</dt>
          <dd>{id}</dd>
        </dl>
      </div>
    );
  }
  if (selection?.kind === "trace" || selection?.kind === "via") {
    const e = els.find((x) => elementId(x) === selection.id);
    if (!e) return <p className="dock-empty">The element is no longer on the board.</p>;
    const net = nets.nets.get(nets.netOfElement.get(selection.id) ?? "")?.name;
    if (e.type === "pcb_via")
      return (
        <div className="inspect">
          <h2>Via</h2>
          <dl className="facts">
            <dt>Net</dt>
            <dd>{net ?? "None"}</dd>
            <dt>Diameter</dt>
            <dd>{mm(e.outer_diameter)}</dd>
            <dt>Drill</dt>
            <dd>{mm(e.hole_diameter)}</dd>
            <dt>Position</dt>
            <dd>{`${mm(e.x)}, ${mm(e.y)}`}</dd>
          </dl>
          {!readOnly && <p className="muted small">Delete removes the via.</p>}
        </div>
      );
    const wires = (e.route as El[]).filter((p) => p.route_type === "wire");
    let length = 0;
    for (let i = 1; i < wires.length; i++) if (wires[i].layer === wires[i - 1].layer) length += Math.hypot(wires[i].x - wires[i - 1].x, wires[i].y - wires[i - 1].y);
    const rules = core.netRules(nets.netOfElement.get(selection.id));
    return (
      <div className="inspect">
        <h2>Trace</h2>
        <div className="fields">
          <NumberField label="Width" value={wires[0]?.width ?? 0.15} disabled={readOnly} onCommit={(w) => store.apply({ op: "set_trace_width", id: e.pcb_trace_id, width: w })} />
        </div>
        <dl className="facts">
          <dt>Net</dt>
          <dd>{net ?? "None"}</dd>
          <dt>Net class</dt>
          <dd>{rules.netClass ? `${rules.netClass}: ${mm(rules.width)} wide, ${mm(rules.clearance)} gap` : `Factory limits: ${mm(rules.width)} wide, ${mm(rules.clearance)} gap`}</dd>
          <dt>Layers</dt>
          <dd>{[...new Set(wires.map((w) => w.layer))].join(", ")}</dd>
          <dt>Length</dt>
          <dd>{mm(length)}</dd>
          <dt>Corners</dt>
          <dd>{Math.max(0, wires.length - 2)}</dd>
        </dl>
        {!readOnly && <p className="muted small">Delete removes the trace.</p>}
      </div>
    );
  }
  const b = els.find((e) => e.type === "pcb_board");
  const xs = b?.outline?.map((p: El) => p.x) ?? [0];
  const ys = b?.outline?.map((p: El) => p.y) ?? [0];
  const count = (t: string) => els.filter((e) => e.type === t).length;
  return (
    <div className="inspect">
      <h2>{doc.name}</h2>
      <p className="muted">Select a part, a trace or a via on the board to see and change it.</p>
      <dl className="facts">
        <dt>Size</dt>
        <dd>{b?.outline ? `${mm(Math.max(...xs) - Math.min(...xs))} by ${mm(Math.max(...ys) - Math.min(...ys))}` : `${mm(b?.width ?? 0)} by ${mm(b?.height ?? 0)}`}</dd>
        <dt>Copper layers</dt>
        <dd>{b?.num_layers ?? 2}</dd>
        <dt>Parts</dt>
        <dd>{count("pcb_component")}</dd>
        <dt>Pads</dt>
        <dd>{count("pcb_smtpad") + count("pcb_plated_hole")}</dd>
        <dt>Traces and vias</dt>
        <dd>{`${count("pcb_trace")} traces, ${count("pcb_via")} vias, ${count("pcb_copper_pour")} pours`}</dd>
        <dt>Copper zones</dt>
        <dd>{doc.zones?.length ? doc.zones.map((z) => `${z.net} on ${z.layer}`).join(", ") : "None"}</dd>
        <dt>Nets</dt>
        <dd>{nets.nets.size}</dd>
        <dt>Open connections</dt>
        <dd>{open}</dd>
        <dt>Circuit JSON</dt>
        <dd>{`${els.length} elements`}</dd>
        <dt>{doc.source === "kicad" ? "KiCad import" : "Compile"}</dt>
        <dd>{doc.buildMs ? `${(doc.buildMs / 1000).toFixed(1)} s` : "Not measured"}</dd>
      </dl>
    </div>
  );
}

function NumberField({ label, value, unit = "mm", disabled, onCommit }: { label: string; value: number; unit?: string; disabled?: boolean; onCommit: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? String(Math.round(value * 1000) / 1000);
  const done = () => {
    if (text !== null) {
      const v = Number(text.replace(",", "."));
      if (Number.isFinite(v) && Math.abs(v - value) > 1e-9) onCommit(v);
      setText(null);
    }
  };
  return (
    <label className="num">
      <span>{label}</span>
      <span className="num-input">
        <input inputMode="decimal" value={shown} disabled={disabled} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && done()} />
        <em>{unit}</em>
      </span>
    </label>
  );
}

function Parts() {
  const store = useStore();
  useEditor((s) => s.rev);
  const doc = store.core.doc;
  const [query, setQuery] = useState("");
  const rows = useMemo(() => groupBom(doc.parts ?? []), [doc.parts]);
  const shown = rows.filter((r) => matchesQuery(r, query));
  const select = (refs: string[], label: string) => {
    const els = doc.circuitJson as El[];
    const sids = new Set(els.filter((e) => e.type === "source_component" && refs.includes(e.name)).map((e) => e.source_component_id));
    const ids = els.filter((e) => e.type === "pcb_component" && sids.has(e.source_component_id)).map((e) => e.pcb_component_id);
    store.set({ selection: { kind: "parts", ids, label } });
  };
  return (
    <div className="parts">
      <label className="search">
        <span className="visually-hidden">Search the parts</span>
        <input type="search" placeholder="Search: 10k 0603, 100n, LED, R12" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <p className="muted small">{query ? `${shown.length} of ${rows.length} lines match.` : `${rows.length} lines, ${rows.reduce((n, r) => n + r.qty, 0)} parts.`}</p>
      <table className="bom">
        <thead>
          <tr>
            <th>Value</th>
            <th>Footprint</th>
            <th className="n">Qty</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={`${r.value}|${r.footprint}|${r.refs[0]}`} onClick={() => select(r.refs, r.value)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && select(r.refs, r.value)}>
              <td>
                <strong>
                  {r.value || "No value"}
                  {r.ratedVoltage !== undefined ? ` ${formatVolts(r.ratedVoltage)}` : ""}
                </strong>
                <span className="refs">{r.refs.length > 8 ? `${r.refs.slice(0, 8).join(", ")} and ${r.refs.length - 8} more` : r.refs.join(", ")}</span>
              </td>
              <td>
                {r.footprint}
                {r.partNumber ? <span className="refs">{r.partNumber}</span> : null}
              </td>
              <td className="n">{r.qty}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const OPTION_ROWS: { key: keyof BoardOptions; label: string; unit?: string }[] = [
  { key: "maskColor", label: "Solder mask" },
  { key: "silkColor", label: "Silkscreen" },
  { key: "finish", label: "Surface finish" },
  { key: "thicknessMm", label: "Board thickness", unit: "mm" },
  { key: "copperOz", label: "Outer copper", unit: "oz" },
];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function BoardPanel() {
  const store = useStore();
  useEditor((s) => s.rev);
  const readOnly = useEditor((s) => s.readOnly);
  const core = store.core;
  const options = core.options;
  const choices = optionChoices(core.doc, options, core.profile);
  const set = (change: Partial<BoardOptions>) => store.apply({ op: "set_options", options: change }, "person");
  const swatch = (key: "maskColor" | "silkColor", value: string) => (key === "maskColor" ? MASK_COLORS[value] : SILK_COLORS[value]);
  return (
    <div className="board-options">
      <p className="muted small">The order uses these options. The list offers only the values that the factory makes for this board ({`${(core.cj as El[]).find((e) => e.type === "pcb_board")?.num_layers ?? 2} copper layers`}).</p>
      {OPTION_ROWS.map(({ key, label, unit }) => {
        const values = choices[key] as (string | number)[];
        const current = options[key];
        return (
          <fieldset key={key} className="option-row" disabled={readOnly}>
            <legend>{label}</legend>
            <div className="option-values" role="radiogroup" aria-label={label}>
              {values.map((v) => {
                const on = typeof v === "number" ? Math.abs(v - Number(current)) < 1e-9 : v === current;
                const color = key === "maskColor" || key === "silkColor" ? swatch(key, String(v)) : undefined;
                return (
                  <button key={String(v)} type="button" role="radio" aria-checked={on} className={`option${on ? " on" : ""}`} onClick={() => !on && set({ [key]: v } as Partial<BoardOptions>)}>
                    {color && <span className="swatch" style={{ background: color }} />}
                    {key === "finish" ? finishNames[v as keyof typeof finishNames] : unit ? `${v} ${unit}` : cap(String(v))}
                  </button>
                );
              })}
            </div>
            <span className="refs">{`Rule ${choices.rules[key]}`}</span>
          </fieldset>
        );
      })}
      {core.doc.look?.maskName && core.doc.look.maskName !== options.maskColor && !core.doc.options?.maskColor && (
        <p className="muted small">{`The source file names a ${core.doc.look.maskName} solder mask. The board shows the default green until a mask color is chosen here.`}</p>
      )}
    </div>
  );
}

function Checks() {
  const store = useStore();
  const checks = useEditor((s) => s.checks);
  useEditor((s) => s.rev);
  const findingN = useEditor((s) => s.finding);
  const limits = store.core.limits;
  const [showNotes, setShowNotes] = useState(false);
  const run = checks.run;
  const list = run?.findings.filter((f) => showNotes || f.severity !== "note") ?? [];
  const count = (sev: string) => run?.findings.filter((f) => f.severity === sev).length ?? 0;
  return (
    <div className="checks">
      <div className="checks-head">
        <div>
          <h2>{run ? (count("error") ? `${count("error")} errors, ${count("warning")} warnings.` : `No errors. ${count("warning")} warnings.`) : "No results yet."}</h2>
          <p className="muted small">
            {checks.running ? `Checking: ${checks.step ?? ""}` : run ? `Checked in ${(run.totalMs / 1000).toFixed(1)} s against ${run.limits.name.toLowerCase()}. ${count("note")} notes.` : "The checks run after every change."}
          </p>
        </div>
        <button type="button" className="tool" disabled={checks.running} onClick={() => void store.runChecks()}>
          {checks.running ? "Checking" : "Check again"}
        </button>
      </div>
      <ol className="findings">
        {list.map((f) => (
          <li key={f.key} className={`${f.severity}${f.n === findingN ? " on" : ""}`}>
            <button type="button" onClick={() => store.set({ finding: f.n, selection: null })}>
              <span className="num-badge">{f.n}</span>
              <span>
                {f.message}
                <span className="refs">{`${RULES.find((r) => r.key === f.rule)?.title ?? f.rule}. Checked by ${f.source === "tscircuit" ? "tscircuit" : "Summonmade"}.`}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
      {run && count("note") > 0 && (
        <button type="button" className="link" onClick={() => setShowNotes(!showNotes)}>
          {showNotes ? "Hide the notes" : `Show ${count("note")} notes`}
        </button>
      )}
      {run?.dropped.map((d) => (
        <p key={d.reason} className="muted small">{`Not counted: ${d.count} results for "${d.reason}".`}</p>
      ))}
      <details className="limits">
        <summary>{`Limits: ${limits.name}`}</summary>
        <p className="muted small">
          {limits.source === "default"
            ? "No factory profile. These are typical limits of a standard two-layer process."
            : `From ${limits.source}, for ${Object.entries(limits.context).filter(([k]) => ["layers", "copperOz", "thicknessMm", "maskColor", "finish", "edge"].includes(k)).map(([k, v]) => `${k} ${v}`).join(", ")}. Errors for limits, warnings for advice.`}
        </p>
        <table>
          <tbody>
            {(Object.keys(LIMIT_LABELS) as LimitKey[]).map((k) => (
              <tr key={k}>
                <td>{LIMIT_LABELS[k]}</td>
                <td className="n">{mm(limits[k])}</td>
                <td className="muted small">{limits.fields[k] ? `${limits.fields[k]}${limits.severity[k] === "warning" ? ", advice" : ""}` : limits.source === "default" ? "" : "not in the profile"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <details className="limits">
        <summary>What the checks cover</summary>
        <table>
          <tbody>
            {RULES.map((r) => (
              <tr key={r.key}>
                <td>{r.title}</td>
                <td className="muted small">{r.by}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small">Not checked yet: {MISSING_RULES.join(", ").toLowerCase()}.</p>
      </details>
      {run && (
        <details className="limits">
          <summary>Time per check</summary>
          <table>
            <tbody>
              {run.timings.map((t) => (
                <tr key={t.name}>
                  <td>{t.name}</td>
                  <td className="n">{`${t.ms} ms`}</td>
                  <td className="n muted">{t.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}

const WHO: Record<string, string> = { person: "Person", agent: "Agent", autorouter: "Autorouter", code: "Code", import: "Import" };

function History() {
  const store = useStore();
  useEditor((s) => s.rev);
  const core = store.core;
  return (
    <div className="history">
      <p className="muted small">Every change is a version. Agents and people change the same board; select a version to go back to it.</p>
      <ol>
        {core.versions
          .map((v, i) => ({ v, i }))
          .reverse()
          .map(({ v, i }) => (
            <li key={i} className={i === core.current ? "on" : i > core.current ? "undone" : ""}>
              <button type="button" onClick={() => core.goTo(i)}>
                <span className={`who ${v.by}`}>{WHO[v.by]}</span>
                <span>
                  {v.label}
                  <span className="refs">{`Version ${i + 1}, ${new Date(v.at).toLocaleTimeString()}${i === core.current ? ", open now" : ""}${v.refilled ? "" : ", zones not filled yet"}`}</span>
                </span>
              </button>
            </li>
          ))}
      </ol>
    </div>
  );
}

function Export() {
  const store = useStore();
  useEditor((s) => s.rev);
  const [saved, setSaved] = useState<{ doc: typeof store.core.doc; result: Awaited<ReturnType<typeof store.exportFiles>> }>();
  const doc = store.core.doc;
  const result = saved?.doc === doc ? saved.result : undefined;
  const makeFiles = async () => {
    setSaved(undefined);
    try {
      setSaved({ doc, result: await store.exportFiles() });
    } catch (error) {
      store.set({ message: (error as Error).message });
    }
  };
  const id = store.core.doc.id;
  const file = (name: string) => result?.files.find((f) => f.name.endsWith(name));
  const save = (name: string, content: string, type = "text/plain") => download(name.split("/").pop()!, new Blob([content], { type }));
  return (
    <div className="export">
      <p className="muted small">The files come from the Circuit JSON of the open version, in this browser.</p>
      <button type="button" className="primary" onClick={makeFiles}>
        Make the files
      </button>
      {result && (
        <>
          <ul className="files">
            <li>
              <span>Gerber and drill files</span>
              <button type="button" disabled={!result.files.some((f) => f.name.startsWith("gerber/"))} className="tool" onClick={() => download(`${id}-gerber.zip`, new Blob([zip(result.files.filter((f) => f.name.startsWith("gerber/")).map((f) => ({ ...f, name: f.name.slice(7) }))) as Uint8Array<ArrayBuffer>], { type: "application/zip" }))}>
                Download
              </button>
            </li>
            {[
              ["bom.csv", "Bill of materials"],
              ["pick-and-place.csv", "Pick and place"],
              [".kicad_pcb", "KiCad board"],
              [".kicad_sch", "KiCad schematic"],
              [".circuit.json", "Circuit JSON"],
            ].map(([suffix, label]) =>
              file(suffix) ? (
                <li key={suffix}>
                  <span>{label}</span>
                  <button type="button" className="tool" onClick={() => save(file(suffix)!.name, file(suffix)!.content)}>
                    Download
                  </button>
                </li>
              ) : null,
            )}
            <li>
              <span>Look image for agents</span>
              <button type="button" className="tool" onClick={async () => download(`${id}-look.png`, await (await fetch((await store.lookPng()).png)).blob())}>
                Download
              </button>
            </li>
          </ul>
          <table>
            <tbody>
              {result.steps.map((s) => (
                <tr key={s.name}>
                  <td>{s.name}</td>
                  <td className="n">{s.error ?? `${s.files} files`}</td>
                  <td className="n muted">{`${s.ms} ms`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.steps.filter((s) => s.error).map((s) => (
            <p key={s.name} className="error small">{`${s.name}: ${s.error}`}</p>
          ))}
        </>
      )}
    </div>
  );
}
