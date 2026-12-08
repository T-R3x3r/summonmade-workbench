import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useMemo, useState } from "react";
import { checkFile } from "@summonmade/workbench-core/checks";
import type { FileCheck } from "@summonmade/workbench-core/checks/types";
import { PROCESSES, profile, profileLabel, type Rule } from "@summonmade/workbench-core/profile";
import { PcbEditor } from "@summonmade/pcb/editor/react";
import { exportFiles } from "@summonmade/pcb/export/files";
import { zip } from "@summonmade/pcb/export/zip";
import { boardFromText } from "@summonmade/pcb/io/board-file";
import type { BoardDoc } from "@summonmade/pcb/model/types";
import { systemOf, ThemeSelect, useThemeSetting, WindowButtons } from "./chrome";
import { baseName, type DesignFile, inApp, joinPath, listDesignFiles, openRecent, parentOf, pickFolder, readBytes, readText, readTextIfExists, recentFolders, startFolder, writeBytes, writeText } from "./native";

/**
 * The Summonmade Workbench on the desktop. The person opens a folder; the list shows every design
 * file in the folder. Meshes, STEP, DXF, Gerber zips, BOM and placement files, and PDFs get the
 * checks of the standard factory profile. Boards (KiCad, board documents, Circuit JSON) open in
 * the PCB editor, which checks the board while the person edits and exports the manufacturing files.
 */

const CHECKED_KINDS = new Set(["mesh", "step", "dxf", "gerber", "bom", "pdf"]);
const BOARD_KINDS = new Set(["kicad-board", "board"]);
const KIND_NAMES: Record<string, string> = {
  mesh: "Meshes",
  step: "STEP models",
  dxf: "Drawings",
  gerber: "Gerber files",
  bom: "BOM and placement",
  pdf: "PDF drawings",
  "kicad-board": "KiCad boards",
  board: "Boards",
  "kicad-schematic": "KiCad schematics",
};
const KIND_ORDER = ["kicad-board", "board", "gerber", "bom", "mesh", "step", "dxf", "pdf", "kicad-schematic"];

type CheckState = { state: "running" } | { state: "done"; check: FileCheck } | { state: "error"; message: string };

const SYSTEM = systemOf();

const kb = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

function statusText(check: CheckState | undefined) {
  if (!check) return "";
  if (check.state === "running") return "checking";
  if (check.state === "error") return "not read";
  if (!check.check.ok) return "fails";
  return check.check.warnings.length ? "warnings" : "passes";
}

export function App() {
  const [themeSetting, setThemeSetting, theme] = useThemeSetting();
  const [folder, setFolder] = useState<string>();
  const [files, setFiles] = useState<DesignFile[]>([]);
  const [selected, setSelected] = useState<string>();
  const [checks, setChecks] = useState<Record<string, CheckState>>({});
  const [page, setPage] = useState<"files" | "rules">("files");
  const [error, setError] = useState("");

  const load = useCallback(async (path: string) => {
    setError("");
    try {
      const found = await listDesignFiles(path);
      setFolder(path);
      setFiles(found);
      setChecks({});
      setSelected(found.find((f) => BOARD_KINDS.has(f.kind))?.path ?? found[0]?.path);
      setPage("files");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  /** Runs a step that opens a folder on the Rust side, then lists the folder. */
  const openWith = useCallback(
    async (step: () => Promise<string | undefined>) => {
      setError("");
      try {
        const path = await step();
        if (path) await load(path);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [load],
  );
  const pick = () => openWith(pickFolder);

  useEffect(() => {
    if (!inApp()) return;
    void openWith(startFolder);
  }, [openWith]);

  const runCheck = useCallback(async (file: DesignFile) => {
    setChecks((c) => ({ ...c, [file.path]: { state: "running" } }));
    try {
      const check = await checkFile(file.name, await readBytes(file.path));
      setChecks((c) => ({ ...c, [file.path]: { state: "done", check } }));
    } catch (e) {
      setChecks((c) => ({ ...c, [file.path]: { state: "error", message: e instanceof Error ? e.message : String(e) } }));
    }
  }, []);

  const checkAll = async () => {
    for (const file of files.filter((f) => CHECKED_KINDS.has(f.kind))) await runCheck(file);
  };

  const file = files.find((f) => f.path === selected);
  useEffect(() => {
    if (file && CHECKED_KINDS.has(file.kind) && !checks[file.path]) void runCheck(file);
  }, [file, checks, runCheck]);

  const groups = useMemo(
    () =>
      KIND_ORDER.map((kind) => ({ kind, files: files.filter((f) => f.kind === kind) })).filter((g) => g.files.length),
    [files],
  );

  if (!inApp())
    return (
      <main className="empty">
        <h1>Summonmade Workbench.</h1>
        <p>This page runs inside the desktop app. Start the app with npm run desktop.</p>
      </main>
    );

  return (
    <div className="app">
      <header className={`bar ${SYSTEM}`} data-tauri-drag-region="deep">
        <strong className="brand">Summonmade Workbench</strong>
        {folder && (
          <span className="folder" title={folder}>
            {baseName(folder)}
          </span>
        )}
        <span className="spacer" />
        <button type="button" className={page === "rules" ? "quiet on" : "quiet"} onClick={() => setPage(page === "rules" ? "files" : "rules")}>
          Factory rules
        </button>
        {folder && (
          <>
            <button type="button" className="quiet" onClick={() => load(folder)}>
              Reload
            </button>
            <button type="button" className="quiet" onClick={checkAll}>
              Check every file
            </button>
          </>
        )}
        <button type="button" className="quiet" onClick={pick}>
          Open folder
        </button>
        <button type="button" className="primary" onClick={() => openUrl("https://summonmade.com/orders/")}>
          Order
        </button>
        <ThemeSelect setting={themeSetting} onChange={setThemeSetting} />
        {SYSTEM !== "macos" && <WindowButtons />}
      </header>
      {error && (
        <p className="error-line" role="alert">
          {error}
        </p>
      )}
      {page === "rules" ? (
        <RulesPage />
      ) : !folder ? (
        <Start onPick={pick} onOpen={(path) => openWith(() => openRecent(path))} />
      ) : (
        <div className="work">
          <nav className="files" aria-label="Design files">
            {groups.length === 0 && <p className="muted pad">No design files in this folder.</p>}
            {groups.map((group) => (
              <section key={group.kind}>
                <h2>{KIND_NAMES[group.kind]}</h2>
                <ul>
                  {group.files.map((f) => (
                    <li key={f.path}>
                      <button type="button" className={f.path === selected ? "file on" : "file"} onClick={() => setSelected(f.path)} title={f.rel}>
                        <span className="name">{f.rel}</span>
                        <span className={`state ${statusText(checks[f.path]).replace(" ", "-")}`}>{statusText(checks[f.path]) || kb(f.bytes)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </nav>
          <main className="view">
            {!file ? (
              <p className="muted pad">Choose a file on the left.</p>
            ) : BOARD_KINDS.has(file.kind) ? (
              <BoardView key={file.path} file={file} theme={theme} />
            ) : CHECKED_KINDS.has(file.kind) ? (
              <CheckView file={file} check={checks[file.path]} onCheck={() => runCheck(file)} />
            ) : (
              <div className="pad">
                <h1>{file.name}</h1>
                <p className="muted">Open the board file next to this schematic to edit and check the board. For the electrical rule check of KiCad, run summonmade kicad erc {file.rel} in a terminal.</p>
              </div>
            )}
          </main>
        </div>
      )}
    </div>
  );
}

function Start({ onPick, onOpen }: { onPick: () => void; onOpen: (path: string) => void }) {
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    if (inApp()) void recentFolders().then(setRecent, () => setRecent([]));
  }, []);
  return (
    <main className="empty">
      <h1>Open a folder with your design files.</h1>
      <p>The Workbench checks meshes, STEP and DXF files, Gerber zips, BOM and placement files against the rules of the factory, and opens KiCad boards in the PCB editor.</p>
      <button type="button" className="primary large" onClick={onPick}>
        Open folder
      </button>
      {recent.length > 0 && (
        <ul className="recent">
          {recent.map((path) => (
            <li key={path}>
              <button type="button" className="link" onClick={() => onOpen(path)}>
                {path}
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

function CheckView({ file, check, onCheck }: { file: DesignFile; check?: CheckState; onCheck: () => void }) {
  return (
    <div className="pad check">
      <div className="title-row">
        <h1>{file.name}</h1>
        <button type="button" className="quiet" onClick={onCheck}>
          Check again
        </button>
        <button type="button" className="quiet" onClick={() => revealItemInDir(file.path)}>
          Show in folder
        </button>
      </div>
      {!check || check.state === "running" ? (
        <p className="muted">Checking the file against the {profileLabel} profile.</p>
      ) : check.state === "error" ? (
        <p className="danger">The file could not be read: {check.message}</p>
      ) : (
        <CheckResult check={check.check} />
      )}
    </div>
  );
}

function CheckResult({ check }: { check: FileCheck }) {
  return (
    <>
      <p className="verdict">
        <strong className={check.ok ? "" : "danger"}>{check.ok ? "The factory can make this file." : "The factory cannot make this file as it is."}</strong> {check.summary}
      </p>
      {check.problems.length > 0 && (
        <section>
          <h2>Problems</h2>
          <ul className="notes danger">
            {check.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </section>
      )}
      {check.warnings.length > 0 && (
        <section>
          <h2>Warnings</h2>
          <ul className="notes">
            {check.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </section>
      )}
      {(check.rules?.length ?? 0) > 0 && (
        <section>
          <h2>Rules of the {check.profile ?? profileLabel} profile</h2>
          <table>
            <thead>
              <tr>
                <th>Rule</th>
                <th>Result</th>
                <th>Measured</th>
                <th>Limit</th>
              </tr>
            </thead>
            <tbody>
              {check.rules!.map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.title}
                    <div className="muted small">{r.id}</div>
                  </td>
                  <td className={r.status === "fail" ? "danger" : ""}>{r.status === "pass" ? "passes" : r.status === "warn" ? "warning" : "fails"}</td>
                  <td>{r.measured === undefined ? "-" : `${[r.measured].flat().join(" × ")}${r.unit ? ` ${r.unit}` : ""}`}</td>
                  <td>{r.limit === undefined ? "-" : `${[r.limit].flat().join(" × ")}${r.unit ? ` ${r.unit}` : ""}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

async function loadBoard(file: DesignFile): Promise<BoardDoc> {
  const text = await readText(file.path);
  if (file.kind === "kicad-board") {
    const sibling = (ext: string) => readTextIfExists(file.path.replace(/\.kicad_pcb$/i, ext));
    return boardFromText(file.name, text, { sch: await sibling(".kicad_sch"), pro: await sibling(".kicad_pro") });
  }
  return boardFromText(file.name, text);
}

const stemOf = (name: string) => name.replace(/\.(board\.json|circuit\.json|kicad_pcb|json)$/i, "");

function BoardView({ file, theme }: { file: DesignFile; theme: "light" | "dark" }) {
  const [doc, setDoc] = useState<BoardDoc>();
  const [edited, setEdited] = useState<BoardDoc>();
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    loadBoard(file).then(setDoc, (e) => setError(e instanceof Error ? e.message : String(e)));
  }, [file]);

  const current = edited ?? doc;
  const stem = stemOf(file.name);
  const folder = parentOf(file.path);

  const save = async () => {
    if (!current) return;
    const target = joinPath(folder, `${stem}.board.json`);
    await writeText(target, `${JSON.stringify({ ...current, id: stem, name: current.name ?? stem }, null, 2)}\n`);
    setNote(`Saved ${baseName(target)}.`);
  };

  const exportAll = async () => {
    if (!current) return;
    setNote("Writing the files.");
    const out = joinPath(folder, `${stem}-files`);
    const result = await exportFiles(current.circuitJson, stem, current.parts);
    for (const f of result.files) await writeText(joinPath(out, f.name), f.content);
    const gerbers = result.files.filter((f) => f.name.startsWith("gerber/")).map((f) => ({ name: f.name.slice("gerber/".length), content: f.content }));
    if (gerbers.length) await writeBytes(joinPath(out, `${stem}-gerber.zip`), zip(gerbers));
    const failed = result.steps.filter((s) => s.error);
    setNote(failed.length ? `Wrote the files; ${failed.map((s) => s.name).join(", ")} failed.` : `Wrote ${result.files.length + (gerbers.length ? 1 : 0)} files to ${baseName(out)}.`);
    await revealItemInDir(joinPath(out, gerbers.length ? `${stem}-gerber.zip` : result.files[0]?.name ?? ""));
  };

  if (error) return <p className="danger pad">This board could not be opened: {error}</p>;
  if (!doc) return <p className="muted pad">Opening {file.name}.</p>;
  return (
    <div className="board">
      <PcbEditor
        doc={doc}
        theme={theme}
        profile={profile}
        profileSource="profiles/standard.json"
        onChange={(next) => setEdited(next)}
        height="100%"
        tools={
          <>
            <button type="button" className="quiet" onClick={save}>
              Save board
            </button>
            <button type="button" className="quiet" onClick={exportAll}>
              Export files
            </button>
          </>
        }
      />
      {note && <p className="board-note">{note}</p>}
    </div>
  );
}

function ruleText(r: Rule) {
  const unit = r.unit ? ` ${r.unit}` : "";
  const size = (v: unknown) => [v].flat(2).join(" × ");
  const parts: string[] = [];
  if (r.min !== undefined) parts.push(`at least ${size(r.min)}${unit}`);
  if (r.max !== undefined) parts.push(`at most ${size(r.max)}${unit}`);
  if (r.recommended !== undefined) parts.push(`${r.recommended}${unit} recommended`);
  if (r.value !== undefined) parts.push(`${String(r.value)}${unit}`);
  if (r.options) parts.push(r.options.join(", "));
  return parts.join(", ") || "-";
}

function whenText(r: Rule) {
  return Object.entries(r.when ?? {})
    .map(([key, c]) => {
      if (Array.isArray(c)) return `${key} ${c.join(" or ")}`;
      if (c && typeof c === "object") {
        const range = c as { min?: number; max?: number };
        return [range.min !== undefined ? `${key} from ${range.min}` : "", range.max !== undefined ? `${key} up to ${range.max}` : ""].filter(Boolean).join(", ");
      }
      return `${key} ${String(c)}`;
    })
    .join(", ");
}

function RulesPage() {
  const [query, setQuery] = useState("");
  const [process, setProcess] = useState("");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const rules = profile.rules.filter((r) => (!process || r.process === process) && words.every((w) => r.id.toLowerCase().includes(w) || r.title.toLowerCase().includes(w)));
  return (
    <main className="pad rules">
      <h1>The rules of the {profileLabel} factory profile.</h1>
      <p className="muted">Every check of the Workbench, the CLI and the upload on summonmade.com uses these rules.</p>
      <div className="filters">
        <input type="search" placeholder="Search the rules, for example track width" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search the rules" />
        <select value={process} onChange={(e) => setProcess(e.target.value)} aria-label="Process">
          <option value="">Every process</option>
          {PROCESSES.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>
      <table>
        <thead>
          <tr>
            <th>Rule</th>
            <th>Value</th>
            <th>When</th>
          </tr>
        </thead>
        <tbody>
          {rules.map((r, i) => (
            <tr key={`${r.id}-${i}`}>
              <td>
                {r.title}
                <div className="muted small">{r.id}</div>
              </td>
              <td>{ruleText(r)}</td>
              <td className="muted">{whenText(r) || "always"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
