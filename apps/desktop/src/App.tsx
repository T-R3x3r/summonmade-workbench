import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { checkFile } from "@summonmade/workbench-core/checks";
import type { FileCheck } from "@summonmade/workbench-core/checks/types";
import { guidePictures, Markdown } from "@summonmade/workbench-core/guide";
import { PROCESSES, profile, profileLabel, type Rule } from "@summonmade/workbench-core/profile";
import type { BoardDoc } from "@summonmade/pcb/model/types";
import { systemOf, ThemeSelect, useThemeSetting, WindowButtons } from "./chrome";
import { baseName, type DesignFile, type Host, joinPath, parentOf } from "./host";

/**
 * The Summonmade Workbench. The person opens a folder; the list shows every design file in the
 * folder. Meshes, STEP, DXF, Gerber zips, BOM and placement files, and PDFs get the checks of the
 * standard factory profile, and meshes show in 3D. Boards (KiCad, board documents, Circuit JSON)
 * open in the PCB editor, which checks the board while the person edits and exports the
 * manufacturing files. Markdown files, such as the assembly guide, show with their pictures.
 *
 * The address names the view: #checks, #rules, or the path of a file in the folder, such as
 * #electronics/board.kicad_pcb.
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
  guide: "Guides and notes",
  "kicad-schematic": "KiCad schematics",
};
const KIND_ORDER = ["kicad-board", "board", "guide", "gerber", "bom", "mesh", "step", "dxf", "pdf", "kicad-schematic"];
const PICTURE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const ORDERS_URL = "https://summonmade.com/orders/";

/** What a web page of a read-only folder shows when the person tries to change files, open another folder or order. */
const READ_ONLY = "This example is read-only. Install the Summonmade Workbench to open, change and order your own designs.";

type CheckState = { state: "running" } | { state: "done"; check: FileCheck } | { state: "error"; message: string };
type Page = "files" | "checks" | "rules";

const SYSTEM = systemOf();

// The PCB editor, the KiCad reader, the exports and the 3D view are the largest parts of the app; they load when a file needs them.
const PcbEditor = lazy(() => import("@summonmade/pcb/editor/react").then((m) => ({ default: m.PcbEditor })));
const MeshView = lazy(() => import("./mesh-view").then((m) => ({ default: m.MeshView })));

const kb = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function statusText(check: CheckState | undefined) {
  if (!check) return "";
  if (check.state === "running") return "checking";
  if (check.state === "error") return "not read";
  if (!check.check.ok) return "fails";
  return check.check.warnings.length ? "warnings" : "passes";
}

/** The page and the file that the address names. */
function placeOf(hash: string): { page: Page; rel?: string } {
  const value = decodeURIComponent(hash.replace(/^#/, ""));
  if (value === "checks" || value === "rules") return { page: value };
  return { page: "files", rel: value || undefined };
}

export function App({ host }: { host: Host }) {
  const [themeSetting, setThemeSetting, theme] = useThemeSetting();
  const [folder, setFolder] = useState<string>();
  const [files, setFiles] = useState<DesignFile[]>([]);
  const [selected, setSelected] = useState<string>();
  const [checks, setChecks] = useState<Record<string, CheckState>>({});
  const checksNow = useRef(checks);
  const [round, setRound] = useState(0);
  const [page, setPage] = useState<Page>(() => placeOf(location.hash).page);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(
    async (path: string) => {
      setError("");
      try {
        const found = await host.listDesignFiles(path);
        const named = found.find((f) => f.rel === placeOf(location.hash).rel);
        setFolder(path);
        setFiles(found);
        checksNow.current = {};
        setChecks({});
        setSelected((named ?? found.find((f) => BOARD_KINDS.has(f.kind)) ?? found[0])?.path);
      } catch (e) {
        setError(message(e));
      }
    },
    [host],
  );

  /** Runs a step that opens a folder, then lists the folder. */
  const openWith = useCallback(
    async (step: () => Promise<string | undefined>) => {
      setError("");
      try {
        const path = await step();
        if (path) await load(path);
      } catch (e) {
        setError(message(e));
      }
    },
    [load],
  );

  useEffect(() => {
    void openWith(host.startFolder);
  }, [host, openWith]);

  /** A step that needs the desktop app: the step runs there, and a web page shows the read-only sentence. */
  const onDesktop = (step: (desktop: Extract<Host, { kind: "desktop" }>) => Promise<unknown>) => () => {
    setNote("");
    if (host.kind === "desktop") void step(host).catch((e) => setError(message(e)));
    else setNote(READ_ONLY);
  };
  const pick = onDesktop((desktop) => openWith(desktop.pickFolder));

  const runCheck = useCallback(
    async (file: DesignFile) => {
      const set = (state: CheckState) => {
        checksNow.current = { ...checksNow.current, [file.path]: state };
        setChecks(checksNow.current);
      };
      set({ state: "running" });
      try {
        set({ state: "done", check: await checkFile(file.name, await host.readBytes(file.path)) });
      } catch (e) {
        set({ state: "error", message: message(e) });
      }
    },
    [host],
  );

  // The checks page checks every file that has no result yet, one file after the other.
  useEffect(() => {
    if (page !== "checks") return;
    let live = true;
    void (async () => {
      for (const f of files) {
        if (!live) return;
        if (CHECKED_KINDS.has(f.kind) && !checksNow.current[f.path]) await runCheck(f);
      }
    })();
    return () => {
      live = false;
    };
  }, [page, files, round, runCheck]);

  const checkAll = () => {
    checksNow.current = {};
    setChecks({});
    setRound((r) => r + 1);
    setPage("checks");
  };

  const file = files.find((f) => f.path === selected);
  useEffect(() => setNote(""), [page, selected]);
  useEffect(() => {
    if (page === "files" && file && CHECKED_KINDS.has(file.kind) && !checksNow.current[file.path]) void runCheck(file);
  }, [page, file, runCheck]);

  // The address follows the view once the folder is listed, and a new address (a link or the back
  // button) changes the view.
  useEffect(() => {
    if (!folder) return;
    const hash = page === "files" ? (file ? `#${encodeURI(file.rel)}` : "") : `#${page}`;
    if (location.hash !== hash) history.replaceState(null, "", `${location.pathname}${location.search}${hash}`);
  }, [folder, page, file]);
  useEffect(() => {
    const follow = () => {
      const place = placeOf(location.hash);
      setPage(place.page);
      const named = files.find((f) => f.rel === place.rel);
      if (named) setSelected(named.path);
    };
    addEventListener("hashchange", follow);
    return () => removeEventListener("hashchange", follow);
  }, [files]);

  const groups = useMemo(() => KIND_ORDER.map((kind) => ({ kind, files: files.filter((f) => f.kind === kind) })).filter((g) => g.files.length), [files]);

  const open = (path: string) => {
    setSelected(path);
    setPage("files");
  };

  return (
    <div className="app">
      <header className={`bar ${host.kind === "desktop" ? SYSTEM : "web"}`} data-tauri-drag-region="deep">
        <strong className="brand">Summonmade Workbench</strong>
        {folder && (
          <span className="folder" title={folder}>
            {baseName(folder)}
          </span>
        )}
        <span className="spacer" />
        <span className="actions">
          <button type="button" className={page === "rules" ? "quiet on" : "quiet"} onClick={() => setPage(page === "rules" ? "files" : "rules")}>
            Factory rules
          </button>
          {folder && (
            <>
              <button type="button" className="quiet" onClick={() => load(folder)}>
                Reload
              </button>
              <button type="button" className={page === "checks" ? "quiet on" : "quiet"} onClick={checkAll}>
                Check every file
              </button>
            </>
          )}
          <button type="button" className="quiet" onClick={pick}>
            Open folder
          </button>
          <button type="button" className="primary" onClick={onDesktop((desktop) => desktop.openUrl(ORDERS_URL))}>
            Order
          </button>
          <ThemeSelect setting={themeSetting} onChange={setThemeSetting} />
        </span>
        {host.kind === "desktop" && SYSTEM !== "macos" && <WindowButtons />}
      </header>
      {(error || note) && (
        <p className={error ? "message-line danger" : "message-line"} role={error ? "alert" : "status"}>
          {error || note}
        </p>
      )}
      {page === "rules" ? (
        <RulesPage />
      ) : !folder ? (
        <Start host={host} onPick={pick} onOpen={(path) => host.kind === "desktop" && openWith(() => host.openRecent(path))} />
      ) : page === "checks" ? (
        <ChecksPage files={files} checks={checks} onOpen={open} />
      ) : (
        <div className="work">
          <nav className="file-list" aria-label="Design files">
            {groups.length === 0 && <p className="muted pad">No design files in this folder.</p>}
            {groups.map((group) => (
              <section key={group.kind}>
                <h2>{KIND_NAMES[group.kind]}</h2>
                <ul>
                  {group.files.map((f) => (
                    <li key={f.path}>
                      <button type="button" className={f.path === selected ? "file on" : "file"} onClick={() => open(f.path)} title={f.rel}>
                        <span className="name">
                          {f.name}
                          {f.rel !== f.name && <span className="dir">{f.rel.slice(0, -f.name.length - 1)}</span>}
                        </span>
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
              <p className="muted pad">Choose a file in the list.</p>
            ) : BOARD_KINDS.has(file.kind) ? (
              <BoardView key={file.path} host={host} file={file} theme={theme} />
            ) : file.kind === "guide" ? (
              <GuideView key={file.path} host={host} file={file} />
            ) : CHECKED_KINDS.has(file.kind) ? (
              <CheckView key={file.path} host={host} file={file} theme={theme} check={checks[file.path]} onCheck={() => runCheck(file)} />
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

function Start({ host, onPick, onOpen }: { host: Host; onPick: () => void; onOpen: (path: string) => void }) {
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    if (host.kind === "desktop") void host.recentFolders().then(setRecent, () => setRecent([]));
  }, [host]);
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

function ChecksPage({ files, checks, onOpen }: { files: DesignFile[]; checks: Record<string, CheckState>; onOpen: (path: string) => void }) {
  const checked = files.filter((f) => CHECKED_KINDS.has(f.kind));
  const count = (status: string) => checked.filter((f) => statusText(checks[f.path]) === status).length;
  const waiting = checked.length - count("passes") - count("warnings") - count("fails") - count("not read");
  const boards = files.filter((f) => BOARD_KINDS.has(f.kind));
  return (
    <main className="pad page">
      <h1>The checks of every file.</h1>
      <p className="muted">
        {waiting
          ? `Checking ${checked.length} files against the ${profileLabel} profile: ${waiting} to go.`
          : `${count("passes")} of ${checked.length} files pass, ${count("warnings")} with warnings, ${count("fails")} fail.`}
        {boards.length > 0 && " Open a board to see the checks of the board while you edit."}
      </p>
      <table>
        <thead>
          <tr>
            <th>File</th>
            <th>Result</th>
            <th>What the check found</th>
          </tr>
        </thead>
        <tbody>
          {checked.map((f) => {
            const check = checks[f.path];
            return (
              <tr key={f.path}>
                <td>
                  <button type="button" className="link" onClick={() => onOpen(f.path)}>
                    {f.rel}
                  </button>
                </td>
                <td className={check?.state === "error" || (check?.state === "done" && !check.check.ok) ? "danger" : ""}>{statusText(check) || "waiting"}</td>
                <td className="muted">{check?.state === "done" ? check.check.summary : check?.state === "error" ? check.message : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </main>
  );
}

function CheckView({ host, file, theme, check, onCheck }: { host: Host; file: DesignFile; theme: "light" | "dark"; check?: CheckState; onCheck: () => void }) {
  const [bytes, setBytes] = useState<Uint8Array>();
  useEffect(() => {
    if (file.kind !== "mesh") return;
    let live = true;
    host.readBytes(file.path).then(
      (b) => live && setBytes(b),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [host, file]);
  return (
    <div className="pad check">
      <div className="title-row">
        <h1>{file.name}</h1>
        <button type="button" className="quiet" onClick={onCheck}>
          Check again
        </button>
        {host.kind === "desktop" && (
          <button type="button" className="quiet" onClick={() => host.reveal(file.path)}>
            Show in folder
          </button>
        )}
      </div>
      {bytes && (
        <Suspense fallback={<div className="mesh-view mesh-stage" />}>
          <MeshView name={file.name} bytes={bytes} theme={theme} />
        </Suspense>
      )}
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
          <div className="table-scroll">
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
          </div>
        </section>
      )}
    </>
  );
}

/** A Markdown file with the pictures that it names in its folder. */
function GuideView({ host, file }: { host: Host; file: DesignFile }) {
  const [guide, setGuide] = useState<{ source: string; pictures: Map<string, string> }>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const urls: string[] = [];
    const picture = async (rel: string): Promise<[string, string] | undefined> => {
      const type = PICTURE_TYPES[rel.slice(rel.lastIndexOf(".") + 1).toLowerCase()];
      if (!type) return undefined;
      try {
        const bytes = await host.readBytes(joinPath(parentOf(file.path), rel));
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
        urls.push(url);
        return [rel, url];
      } catch {
        // A picture that cannot be read shows as its Markdown text.
        return undefined;
      }
    };
    void (async () => {
      const source = await host.readText(file.path);
      const pictures = new Map((await Promise.all(guidePictures(source).map(picture))).filter((p) => p !== undefined));
      if (live) setGuide({ source, pictures });
      else for (const url of urls) URL.revokeObjectURL(url);
    })().catch((e) => live && setError(message(e)));
    return () => {
      live = false;
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [host, file]);
  if (error) return <p className="danger pad">{file.name} could not be read: {error}</p>;
  if (!guide) return <p className="muted pad">Opening {file.name}.</p>;
  return (
    <div className="pad guide">
      <Markdown source={guide.source} picture={(rel) => guide.pictures.get(rel)} />
    </div>
  );
}

async function loadBoard(host: Host, file: DesignFile): Promise<BoardDoc> {
  const [text, { boardFromText }] = await Promise.all([host.readText(file.path), import("@summonmade/pcb/io/board-file")]);
  if (file.kind === "kicad-board") {
    const sibling = (ext: string) => host.readTextIfExists(file.path.replace(/\.kicad_pcb$/i, ext));
    return boardFromText(file.name, text, { sch: await sibling(".kicad_sch"), pro: await sibling(".kicad_pro") });
  }
  return boardFromText(file.name, text);
}

const stemOf = (name: string) => name.replace(/\.(board\.json|circuit\.json|kicad_pcb|json)$/i, "");

function BoardView({ host, file, theme }: { host: Host; file: DesignFile; theme: "light" | "dark" }) {
  const [doc, setDoc] = useState<BoardDoc>();
  const [edited, setEdited] = useState<BoardDoc>();
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    loadBoard(host, file).then(setDoc, (e) => setError(message(e)));
  }, [host, file]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(""), 6000);
    return () => clearTimeout(t);
  }, [note]);

  const current = edited ?? doc;
  const stem = stemOf(file.name);
  const folder = parentOf(file.path);

  const save = async () => {
    if (!current) return;
    if (host.kind !== "desktop") return setNote(READ_ONLY);
    const target = joinPath(folder, `${stem}.board.json`);
    await host.writeText(target, `${JSON.stringify({ ...current, id: stem, name: current.name ?? stem }, null, 2)}\n`);
    setNote(`Saved ${baseName(target)}.`);
  };

  const exportAll = async () => {
    if (!current) return;
    if (host.kind !== "desktop") return setNote(READ_ONLY);
    setNote("Writing the files.");
    const out = joinPath(folder, `${stem}-files`);
    const [{ exportFiles }, { zip }] = await Promise.all([import("@summonmade/pcb/export/files"), import("@summonmade/pcb/export/zip")]);
    const result = await exportFiles(current.circuitJson, stem, current.parts);
    for (const f of result.files) await host.writeText(joinPath(out, f.name), f.content);
    const gerbers = result.files.filter((f) => f.name.startsWith("gerber/")).map((f) => ({ name: f.name.slice("gerber/".length), content: f.content }));
    if (gerbers.length) await host.writeBytes(joinPath(out, `${stem}-gerber.zip`), zip(gerbers));
    const failed = result.steps.filter((s) => s.error);
    setNote(failed.length ? `Wrote the files; ${failed.map((s) => s.name).join(", ")} failed.` : `Wrote ${result.files.length + (gerbers.length ? 1 : 0)} files to ${baseName(out)}.`);
    await host.reveal(joinPath(out, gerbers.length ? `${stem}-gerber.zip` : (result.files[0]?.name ?? "")));
  };

  if (error) return <p className="danger pad">This board could not be opened: {error}</p>;
  if (!doc) return <p className="muted pad">Opening {file.name}.</p>;
  return (
    <div className="board">
      <Suspense fallback={<p className="muted pad">Opening {file.name}.</p>}>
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
      </Suspense>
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
    <main className="pad page">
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
      <div className="table-scroll">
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
      </div>
    </main>
  );
}
