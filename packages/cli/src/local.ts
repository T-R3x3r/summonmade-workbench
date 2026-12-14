import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { checkFile, reviewMachining, reviewPrint } from "@summonmade/workbench-core/checks";
import { reviewAssembly } from "@summonmade/workbench-core/checks/csv";
import { finishOfKicad, KICAD_RULES_MARK, kicadRules } from "@summonmade/workbench-core/checks/kicad-rules";
import type { FileCheck } from "@summonmade/workbench-core/checks/types";
import { PROCESSES, type ProcessId, profile, context as profileContext, profileLabel, type Rule } from "@summonmade/workbench-core/profile";
import { UsageError } from "./args";

const SKIP_FOLDERS = new Set(["node_modules", ".git", "dist", "build", ".cache", "target"]);

export interface DesignFile {
  path: string;
  name: string;
  kind: "mesh" | "step" | "dwg" | "dxf" | "archive" | "bom" | "pdf" | "image" | "paste" | "firmware" | "kicad-board" | "kicad-schematic" | "board";
  bytes: number;
}

function kindOf(name: string): DesignFile["kind"] | undefined {
  const lower = name.toLowerCase();
  if (lower.endsWith(".board.json") || lower.endsWith(".circuit.json")) return "board";
  const ext = extname(lower);
  if ([".gtp", ".gbp"].includes(ext)) return "paste";
  if ([".bin", ".hex"].includes(ext)) return "firmware";
  if ([".png", ".jpg", ".jpeg"].includes(ext)) return "image";
  if (ext === ".obj" || ext === ".stl" || ext === ".3mf") return "mesh";
  if (ext === ".step" || ext === ".stp") return "step";
  if (ext === ".dwg") return "dwg";
  if (ext === ".dxf") return "dxf";
  if (ext === ".zip" || ext === ".rar") return "archive";
  if ([".csv", ".tsv", ".xls", ".xlsx"].includes(ext)) return "bom";
  if (ext === ".pdf") return "pdf";
  if (ext === ".kicad_pcb") return "kicad-board";
  if (ext === ".kicad_sch") return "kicad-schematic";
  return undefined;
}

export function readDesignFile(path: string) {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new UsageError(`${path} is not a file. Choose a design file.`);
  if (stat.size > 50 * 1024 * 1024) throw new Error(`${path} exceeds the 50 MB upload limit. Export a smaller file.`);
  return readFileSync(path);
}

export function designFiles(folder: string): DesignFile[] {
  const limit = 500;
  const found: DesignFile[] = [];
  const walk = (dir: string, depth: number) => {
    if (found.length >= limit || depth > 6) return;
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries.sort()) {
      if (found.length >= limit) return;
      const path = join(dir, entry);
      let stats;
      try {
        stats = lstatSync(path);
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        if (!SKIP_FOLDERS.has(entry) && !entry.startsWith(".")) walk(path, depth + 1);
        continue;
      }
      if (!stats.isFile()) continue;
      const kind = kindOf(entry);
      if (kind) found.push({ path: relative(folder, path).split(sep).join("/"), name: entry, kind, bytes: stats.size });
    }
  };
  walk(resolve(folder), 0);
  return found;
}

export async function checkPaths(paths: string[], material?: string, process?: string): Promise<{ path: string; check: FileCheck }[]> {
  const files: string[] = [];
  for (const path of paths) {
    if (!existsSync(path)) throw new Error(`${path} does not exist.`);
    if (statSync(path).isDirectory())
      files.push(...designFiles(path).filter((f) => ["mesh", "step", "dwg", "dxf", "archive", "bom", "pdf", "paste", "firmware", "image"].includes(f.kind)).map((f) => join(path, f.path)));
    else files.push(path);
  }
  const out: { path: string; check: FileCheck }[] = [];
  for (const file of files) out.push({ path: file.split(sep).join("/"), check: await checkFile(basename(file), readDesignFile(file)) });
  if (process && !["cnc", "sheet-metal", "3d-print"].includes(process)) throw new Error("Choose cnc, sheet-metal or 3d-print for the file check.");
  for (const { check } of out) {
    if (process === "cnc" || process === "sheet-metal") reviewMachining(check, process, material);
    else if (material) reviewPrint(check, material);
  }
  reviewAssembly(out.map(f => f.check));
  return out;
}

export function profileRules(query = "", process?: string): Rule[] {
  if (process && !PROCESSES.includes(process as ProcessId)) throw new Error(`Unknown process ${process}. The processes: ${PROCESSES.join(", ")}.`);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return profile.rules.filter(
    (r) => (!process || r.process === process) && words.every((w) => r.id.toLowerCase().includes(w) || r.title.toLowerCase().includes(w)),
  );
}

export const profileInfo = () => ({ id: profile.id, title: profile.title, version: profile.version, label: profileLabel, rules: profile.rules.length, processes: PROCESSES });

export function ruleValue(r: Rule): string {
  const unit = r.unit ? ` ${r.unit}` : "";
  const size = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).map((x) => (Array.isArray(x) ? (x as unknown[]).join(" × ") : String(x))).join(" × ") : String(v));
  const parts: string[] = [];
  if (r.min !== undefined) parts.push(`min ${size(r.min)}${unit}`);
  if (r.max !== undefined) parts.push(`max ${size(r.max)}${unit}`);
  if (r.recommended !== undefined) parts.push(`recommended ${r.recommended}${unit}`);
  if (r.value !== undefined) parts.push(`${String(r.value)}${unit}`);
  if (r.options) parts.push(`options: ${r.options.join(", ")}`);
  if (r.params) parts.push(Object.entries(r.params).map(([k, v]) => `${k} ${v}`).join(", "));
  return parts.join(", ") || (r.table ? "table" : "-");
}

export function ruleWhen(r: Rule): string {
  return Object.entries(r.when ?? {})
    .map(([key, c]) => {
      if (Array.isArray(c)) return `${key} ${c.join("/")}`;
      if (c && typeof c === "object") {
        const range = c as { min?: number; max?: number };
        return [range.min !== undefined ? `${key} ≥ ${range.min}` : "", range.max !== undefined ? `${key} ≤ ${range.max}` : ""].filter(Boolean).join(", ");
      }
      return `${key} ${String(c)}`;
    })
    .join(", ");
}

export function kicadProject(path: string) {
  if (statSync(path).isDirectory()) {
    const found = readdirSync(path, { withFileTypes: true }).find((entry) => entry.isFile() && /\.kicad_pcb$/i.test(entry.name));
    if (!found) throw new UsageError(`${path} has no .kicad_pcb file.`);
    path = join(path, found.name);
  }
  if (!/\.kicad_pcb$/i.test(path)) throw new UsageError("Choose a .kicad_pcb board or a KiCad project folder.");
  const sibling = (ext: string) => {
    const file = path.replace(/\.kicad_pcb$/i, ext);
    return lstatSync(file, { throwIfNoEntry: false })?.isFile() ? readDesignFile(file).toString() : undefined;
  };
  return { pcb: readDesignFile(path).toString(), sch: sibling(".kicad_sch"), pro: sibling(".kicad_pro") };
}

async function loadBoard(path: string) {
  const { boardFromText } = await import("@summonmade/pcb/io/board-file");
  const { pcb, sch, pro } = /\.kicad_pcb$/i.test(path) ? kicadProject(path) : { pcb: readDesignFile(path).toString() };
  return boardFromText(basename(path), pcb, { sch, pro });
}

export async function checkBoard(path: string) {
  const board = await loadBoard(path);
  const { runChecks } = await import("@summonmade/pcb/checks/run");
  const { boardContext, limitsFromProfile } = await import("@summonmade/pcb/checks/profile");
  const limits = limitsFromProfile(profile, `profiles/${profile.id}.json`, boardContext(board.circuitJson, board.look));
  const run = await runChecks(board.circuitJson, limits);
  const counts = { error: 0, warning: 0, note: 0 };
  for (const f of run.findings) counts[f.severity]++;
  return {
    board: board.name,
    profile: profileLabel,
    passed: counts.error === 0,
    counts,
    findings: run.findings.map((f) => ({ n: f.n, severity: f.severity, rule: f.rule, message: f.message, x: f.x, y: f.y })),
    ms: Math.round(run.totalMs),
  };
}

const boardStem = (path: string) => basename(path).replace(/\.(board\.json|circuit\.json|kicad_pcb|json)$/i, "");

export async function exportBoard(path: string, outDir?: string) {
  const board = await loadBoard(path);
  const stem = boardStem(path);
  const { exportFiles } = await import("@summonmade/pcb/export/files");
  const { zip } = await import("@summonmade/pcb/export/zip");
  const out = resolve(outDir ?? join(dirname(path), `${stem}-files`));
  const result = await exportFiles(board.circuitJson, stem, board.parts);
  for (const file of result.files) {
    const target = join(out, file.name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content);
  }
  const gerbers = result.files.filter((f) => f.name.startsWith("gerber/")).map((f) => ({ name: f.name.slice("gerber/".length), content: f.content }));
  if (gerbers.length) writeFileSync(join(out, `${stem}-gerber.zip`), zip(gerbers));
  return {
    folder: out.split(sep).join("/"),
    files: [...result.files.map((f) => f.name), ...(gerbers.length ? [`${stem}-gerber.zip`] : [])],
    steps: result.steps,
  };
}

export async function writeKicadRules(board: string, out?: string, force = false) {
  if (!/\.kicad_pcb$/i.test(board)) throw new Error(`${board} is not a KiCad board. Name a .kicad_pcb file.`);
  if (!existsSync(board)) throw new Error(`${board} does not exist.`);
  const { readKicadBoardFacts } = await import("@summonmade/pcb/kicad/footprints");
  const facts = readKicadBoardFacts(readDesignFile(board).toString());
  const known = { layers: facts.copperLayers, copperOz: facts.copperOz, thicknessMm: facts.thickness, finish: finishOfKicad(facts.finish) };
  const used = profileContext("pcb", known);
  const text = kicadRules(known);
  const file = resolve(out ?? board.replace(/\.kicad_pcb$/i, ".kicad_dru"));
  if (!force && existsSync(file) && !readFileSync(file, "utf8").includes(KICAD_RULES_MARK))
    throw new Error(`${file} holds design rules that the Workbench did not write. Give --force to replace them, or --out for another file.`);
  writeFileSync(file, text);
  const context = { layers: used.layers, copperOz: used.copperOz, thicknessMm: used.thicknessMm, finish: used.finish };
  return { file: file.split(sep).join("/"), profile: profileLabel, context, rules: (text.match(/^\(rule /gm) ?? []).length };
}

/** Only absolute folders of PATH: Windows looks in the current folder first, where a project could plant a program. */
function kicadCli(): string | undefined {
  if (process.env.KICAD_CLI) {
    if (!isAbsolute(process.env.KICAD_CLI)) throw new Error("Set KICAD_CLI to the full path of kicad-cli.");
    return process.env.KICAD_CLI;
  }
  const name = process.platform === "win32" ? "kicad-cli.exe" : "kicad-cli";
  const onPath = (process.env.PATH ?? "")
    .split(delimiter)
    .filter((folder) => isAbsolute(folder))
    .map((folder) => join(folder, name))
    .find((file) => existsSync(file));
  if (onPath) return onPath;
  const candidates =
    process.platform === "win32"
      ? ["10.0", "9.0", "8.0"].map((v) => `C:\\Program Files\\KiCad\\${v}\\bin\\kicad-cli.exe`)
      : process.platform === "darwin"
        ? ["/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli"]
        : ["/usr/bin/kicad-cli", "/usr/local/bin/kicad-cli"];
  return candidates.find((c) => existsSync(c));
}

/**
 * `drcHelp` is the help text of `kicad-cli pcb drc`: only newer KiCad releases can refill the zones.
 * The board is an absolute path, so a file name that starts with a dash is never read as an option.
 */
function kicadArgs(kind: "erc" | "drc", file: string, report: string, drcHelp = ""): string[] {
  if (kind === "erc") return ["sch", "erc", "--format", "json", "--severity-all", "--output", report, resolve(file)];
  const refill = drcHelp.includes("--refill-zones") ? ["--refill-zones"] : [];
  return ["pcb", "drc", "--format", "json", "--severity-all", "--schematic-parity", ...refill, "--output", report, resolve(file)];
}

export function kicadCheck(kind: "erc" | "drc", file: string) {
  if (!existsSync(file)) throw new Error(`${file} does not exist.`);
  const cli = kicadCli();
  if (!cli) throw new Error("kicad-cli was not found. Install KiCad 8 or newer, or set KICAD_CLI to the path of kicad-cli.");
  const folder = mkdtempSync(join(tmpdir(), "summonmade-kicad-"));
  let data: Record<string, unknown>;
  try {
    const report = join(folder, "report.json");
    const help = kind === "drc" ? spawnSync(cli, ["pcb", "drc", "--help"], { encoding: "utf8" }) : undefined;
    const run = spawnSync(cli, kicadArgs(kind, file, report, help ? `${help.stdout ?? ""}${help.stderr ?? ""}` : ""), { encoding: "utf8" });
    if (!existsSync(report)) throw new Error(`kicad-cli ${kind} failed: ${(run.stderr || run.stdout || "").trim()}`);
    data = JSON.parse(readFileSync(report, "utf8")) as Record<string, unknown>;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  const lists = kind === "erc" ? ((data.sheets as { violations?: unknown[] }[] | undefined) ?? []).flatMap((s) => s.violations ?? []) : [...((data.violations as unknown[]) ?? []), ...((data.unconnected_items as unknown[]) ?? []), ...((data.schematic_parity as unknown[]) ?? [])];
  const violations = (lists as Record<string, unknown>[]).map((v) => ({
    severity: String(v.severity ?? "error"),
    type: String(v.type ?? ""),
    description: String(v.description ?? ""),
    items: ((v.items as { description?: string }[] | undefined) ?? []).map((i) => String(i.description ?? "")),
  }));
  return {
    file: file.split(sep).join("/"),
    kicad: String(data.kicad_version ?? ""),
    passed: !violations.some((v) => v.severity === "error"),
    errors: violations.filter((v) => v.severity === "error").length,
    warnings: violations.filter((v) => v.severity !== "error").length,
    violations,
  };
}
