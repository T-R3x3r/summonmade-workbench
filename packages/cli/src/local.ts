import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { checkFile } from "@summonmade/workbench-core/checks";
import { finishOfKicad, KICAD_RULES_MARK, kicadRules } from "@summonmade/workbench-core/checks/kicad-rules";
import type { FileCheck } from "@summonmade/workbench-core/checks/types";
import { PROCESSES, profile, context as profileContext, profileLabel, type ProcessId, type Rule } from "@summonmade/workbench-core/profile";

/**
 * The local tools of the Workbench, for the CLI and the MCP server: file checks against the standard
 * factory profile, the rules of the profile, board checks and board files, KiCad design rules from the
 * profile, and KiCad ERC and DRC through kicad-cli. Nothing here needs an account or the network.
 */

/** File types that the Workbench checks or opens. */
export const DESIGN_EXTENSIONS = [".stl", ".3mf", ".step", ".stp", ".dxf", ".zip", ".csv", ".pdf", ".kicad_pcb", ".kicad_sch", ".json"];
const SKIP_FOLDERS = new Set(["node_modules", ".git", "dist", "build", ".cache", "target"]);

export interface DesignFile {
  path: string;
  name: string;
  kind: "mesh" | "step" | "dxf" | "gerber" | "bom" | "pdf" | "kicad-board" | "kicad-schematic" | "board";
  bytes: number;
}

function kindOf(name: string): DesignFile["kind"] | undefined {
  const lower = name.toLowerCase();
  if (lower.endsWith(".board.json") || lower.endsWith(".circuit.json")) return "board";
  const ext = extname(lower);
  if (ext === ".stl" || ext === ".3mf") return "mesh";
  if (ext === ".step" || ext === ".stp") return "step";
  if (ext === ".dxf") return "dxf";
  if (ext === ".zip") return "gerber";
  if (ext === ".csv") return "bom";
  if (ext === ".pdf") return "pdf";
  if (ext === ".kicad_pcb") return "kicad-board";
  if (ext === ".kicad_sch") return "kicad-schematic";
  return undefined;
}

/** The design files in a folder and its subfolders (at most `limit` files). */
export function designFiles(folder: string, limit = 500): DesignFile[] {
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
        stats = statSync(path);
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        if (!SKIP_FOLDERS.has(entry) && !entry.startsWith(".")) walk(path, depth + 1);
        continue;
      }
      const kind = kindOf(entry);
      if (kind) found.push({ path: relative(folder, path).replace(/\\/g, "/"), name: entry, kind, bytes: stats.size });
    }
  };
  walk(resolve(folder), 0);
  return found;
}

export interface CheckedFile {
  path: string;
  check: FileCheck;
}

/** Checks files against the standard factory profile; a folder gives its design files. */
export async function checkPaths(paths: string[]): Promise<CheckedFile[]> {
  const files: string[] = [];
  for (const path of paths) {
    if (!existsSync(path)) throw new Error(`${path} does not exist.`);
    if (statSync(path).isDirectory())
      files.push(...designFiles(path).filter((f) => ["mesh", "step", "dxf", "gerber", "bom", "pdf"].includes(f.kind)).map((f) => join(path, f.path)));
    else files.push(path);
  }
  const out: CheckedFile[] = [];
  for (const file of files) out.push({ path: file.replace(/\\/g, "/"), check: await checkFile(basename(file), new Uint8Array(readFileSync(file))) });
  return out;
}

/** Rules of the standard factory profile; a query matches the start of the id or words of the title. */
export function profileRules(query = "", process?: string): Rule[] {
  if (process && !PROCESSES.includes(process as ProcessId)) throw new Error(`Unknown process ${process}. The processes: ${PROCESSES.join(", ")}.`);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return profile.rules.filter(
    (r) => (!process || r.process === process) && words.every((w) => r.id.toLowerCase().startsWith(w) || r.id.toLowerCase().includes(w) || r.title.toLowerCase().includes(w)),
  );
}

export const profileInfo = () => ({ id: profile.id, title: profile.title, version: profile.version, label: profileLabel, rules: profile.rules.length, processes: PROCESSES });

/** The text of a rule's value: "min 0.1 mm", "max 500 × 400 mm", "options: green, black". */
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

/** The conditions of a rule variant: "copperOz ≤ 1, layers ≤ 2", or "" for a rule without conditions. */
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

async function loadBoard(path: string) {
  const { boardFromText } = await import("@summonmade/pcb/io/board-file");
  const text = readFileSync(path, "utf8");
  const sibling = (ext: string) => {
    const file = path.replace(/\.kicad_pcb$/i, ext);
    return file !== path && existsSync(file) ? readFileSync(file, "utf8") : undefined;
  };
  return boardFromText(basename(path), text, { sch: sibling(".kicad_sch"), pro: sibling(".kicad_pro") });
}

/** The rule checks of a board against the standard factory profile. */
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

/** The name of a board file without the board extensions: "led.board.json" gives "led". */
export const boardStem = (path: string) => basename(path).replace(/.(board.json|circuit.json|kicad_pcb|json)$/i, "");

/** Gerber and drill files, BOM, pick and place, KiCad files and Circuit JSON of a board, in a folder. */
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
    folder: out.replace(/\\/g, "/"),
    files: [...result.files.map((f) => f.name), ...(gerbers.length ? [`${stem}-gerber.zip`] : [])],
    steps: result.steps,
  };
}

/**
 * Writes a KiCad custom design rules file with the limits of the standard factory profile for a
 * .kicad_pcb board: <board>.kicad_dru next to the board by default, which KiCad reads. A rules file
 * that the Workbench did not write stays unless `force` is true.
 */
export async function writeKicadRules(board: string, out?: string, force = false) {
  if (!/\.kicad_pcb$/i.test(board)) throw new Error(`${board} is not a KiCad board. Name a .kicad_pcb file.`);
  if (!existsSync(board)) throw new Error(`${board} does not exist.`);
  const { readKicadBoardFacts } = await import("@summonmade/pcb/kicad/footprints");
  const facts = readKicadBoardFacts(readFileSync(board, "utf8"));
  const known = { layers: facts.copperLayers, copperOz: facts.copperOz, thicknessMm: facts.thickness, finish: finishOfKicad(facts.finish) };
  const used = profileContext("pcb", known);
  const text = kicadRules(known);
  const file = resolve(out ?? board.replace(/\.kicad_pcb$/i, ".kicad_dru"));
  if (!force && existsSync(file) && !readFileSync(file, "utf8").includes(KICAD_RULES_MARK))
    throw new Error(`${file} holds design rules that the Workbench did not write. Give --force to replace them, or --out for another file.`);
  writeFileSync(file, text);
  const context = { layers: used.layers, copperOz: used.copperOz, thicknessMm: used.thicknessMm, finish: used.finish };
  return { file: file.replace(/\\/g, "/"), profile: profileLabel, context, rules: (text.match(/^\(rule /gm) ?? []).length };
}

/** kicad-cli: KICAD_CLI, else kicad-cli on the PATH, else the usual install folders. */
export function kicadCli(): string | undefined {
  if (process.env.KICAD_CLI) return process.env.KICAD_CLI;
  const onPath = spawnSync(process.platform === "win32" ? "where" : "which", ["kicad-cli"], { encoding: "utf8" });
  if (onPath.status === 0 && onPath.stdout.trim()) return onPath.stdout.trim().split(/\r?\n/)[0];
  const candidates =
    process.platform === "win32"
      ? ["10.0", "9.0", "8.0"].map((v) => `C:\\Program Files\\KiCad\\${v}\\bin\\kicad-cli.exe`)
      : process.platform === "darwin"
        ? ["/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli"]
        : ["/usr/bin/kicad-cli", "/usr/local/bin/kicad-cli"];
  return candidates.find((c) => existsSync(c));
}

export interface KicadViolation {
  severity: string;
  type: string;
  description: string;
  items: string[];
}

/**
 * The arguments of kicad-cli for a check. `drcHelp` is the help text of `kicad-cli pcb drc`: only
 * newer KiCad releases have the option that refills the zones before the check.
 */
export function kicadArgs(kind: "erc" | "drc", file: string, report: string, drcHelp = ""): string[] {
  if (kind === "erc") return ["sch", "erc", "--format", "json", "--severity-all", "--output", report, file];
  const refill = drcHelp.includes("--refill-zones") ? ["--refill-zones"] : [];
  return ["pcb", "drc", "--format", "json", "--severity-all", "--schematic-parity", ...refill, "--output", report, file];
}

/** Runs the electrical rule check (a .kicad_sch) or the design rule check (a .kicad_pcb) of KiCad. */
export function kicadCheck(kind: "erc" | "drc", file: string) {
  const cli = kicadCli();
  if (!cli) throw new Error("kicad-cli was not found. Install KiCad 8 or newer, or set KICAD_CLI to the path of kicad-cli.");
  const report = join(tmpdir(), `summonmade-${kind}-${process.pid}-${Date.now()}.json`);
  const help = kind === "drc" ? spawnSync(cli, ["pcb", "drc", "--help"], { encoding: "utf8" }) : undefined;
  const args = kicadArgs(kind, file, report, help ? `${help.stdout ?? ""}${help.stderr ?? ""}` : "");
  const run = spawnSync(cli, args, { encoding: "utf8" });
  if (!existsSync(report)) throw new Error(`kicad-cli ${kind} failed: ${(run.stderr || run.stdout || "").trim()}`);
  const data = JSON.parse(readFileSync(report, "utf8")) as Record<string, unknown>;
  const lists = kind === "erc" ? ((data.sheets as { violations?: unknown[] }[] | undefined) ?? []).flatMap((s) => s.violations ?? []) : [...((data.violations as unknown[]) ?? []), ...((data.unconnected_items as unknown[]) ?? []), ...((data.schematic_parity as unknown[]) ?? [])];
  const violations: KicadViolation[] = (lists as Record<string, unknown>[]).map((v) => ({
    severity: String(v.severity ?? "error"),
    type: String(v.type ?? ""),
    description: String(v.description ?? ""),
    items: ((v.items as { description?: string }[] | undefined) ?? []).map((i) => String(i.description ?? "")),
  }));
  return {
    file: file.replace(/\\/g, "/"),
    kicad: String(data.kicad_version ?? ""),
    passed: !violations.some((v) => v.severity === "error"),
    errors: violations.filter((v) => v.severity === "error").length,
    warnings: violations.filter((v) => v.severity !== "error").length,
    violations,
  };
}
