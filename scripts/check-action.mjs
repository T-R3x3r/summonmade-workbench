/**
 * The checks of the Summonmade GitHub Action (action.yml): `summonmade check` on the folder,
 * `summonmade board check` on every board file in the folder, and `summonmade kicad drc` on every
 * KiCad board when KICAD is true. Writes the job summary, one annotation for each problem and the
 * step output `result` (pass, warn, fail or skip). The exit code is 1 when the job must fail.
 *
 * Environment: SUMMONMADE_CLI (the path of summonmade.mjs), CHECK_PATH, FAIL_ON (fail or warn),
 * KICAD (true or false), and GITHUB_STEP_SUMMARY and GITHUB_OUTPUT of the runner.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { join } from "node:path";

const cli = process.env.SUMMONMADE_CLI;
const folder = process.env.CHECK_PATH || ".";
const failOn = process.env.FAIL_ON === "warn" ? "warn" : "fail";
const kicad = process.env.KICAD === "true";
const MAX_ANNOTATIONS = 50;

function summonmade(...args) {
  const run = spawnSync(process.execPath, [cli, ...args, "--json", "--no-color"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  try {
    return JSON.parse(run.stdout);
  } catch {
    return { error: { message: (run.stderr || run.stdout || `The CLI stopped with exit code ${run.status}.`).trim() } };
  }
}

const slash = (path) => path.replace(/\\/g, "/");
const statusOf = (problems, warnings) => (problems.length ? "fail" : warnings.length ? "warn" : "pass");
const failed = (check, file, error) => ({ check, file, status: "fail", summary: error.message, problems: [error.message], warnings: [] });

const rows = [];

const files = summonmade("check", folder);
if (files.error) rows.push(failed("Files", slash(folder), files.error));
else
  for (const { path, check } of files) {
    const problems = check.ok ? check.problems : check.problems.length ? check.problems : [check.summary];
    rows.push({ check: "File", file: slash(path), status: statusOf(problems, check.warnings), summary: check.summary, problems, warnings: check.warnings });
  }

const listed = summonmade("files", "list", folder);
const boards = (listed.error ? [] : listed).filter((f) => f.kind === "board" || f.kind === "kicad-board").map((f) => ({ ...f, path: slash(join(folder, f.path)) }));
for (const board of boards) {
  const report = summonmade("board", "check", board.path);
  if (report.error) {
    rows.push(failed("Board", board.path, report.error));
    continue;
  }
  const said = (severity) => report.findings.filter((f) => f.severity === severity).map((f) => `${f.message} (${f.rule})`);
  const problems = said("error");
  const warnings = said("warning");
  rows.push({ check: "Board", file: board.path, status: statusOf(problems, warnings), summary: `${report.counts.error} errors, ${report.counts.warning} warnings against ${report.profile}.`, problems, warnings });
}

if (kicad)
  for (const board of boards.filter((b) => b.kind === "kicad-board")) {
    const report = summonmade("kicad", "drc", board.path);
    if (report.error) {
      rows.push(failed("KiCad DRC", board.path, report.error));
      continue;
    }
    const said = (error) => report.violations.filter((v) => (v.severity === "error") === error).map((v) => `${v.description}${v.items.length ? ` (${v.items.join("; ")})` : ""}`);
    const problems = said(true);
    const warnings = said(false);
    rows.push({ check: "KiCad DRC", file: board.path, status: statusOf(problems, warnings), summary: `${report.errors} errors, ${report.warnings} warnings in KiCad ${report.kicad}.`, problems, warnings });
  }

const count = (status) => rows.filter((r) => r.status === status).length;
const result = !rows.length ? "skip" : count("fail") ? "fail" : count("warn") ? "warn" : "pass";

const escape = (text) => String(text).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
let annotations = 0;
for (const row of rows)
  for (const [level, messages] of [["error", row.problems], ["warning", row.warnings]])
    for (const message of messages)
      if (annotations++ < MAX_ANNOTATIONS) console.log(`::${level} file=${escape(row.file)},title=${escape(`Summonmade ${row.check.toLowerCase()} check`)}::${escape(message)}`);

const cell = (text) => String(text).replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");
const profile = summonmade("profile", "--process", "pcb").profile?.label ?? "standard";
const list = (title, key) => {
  const lines = rows.flatMap((r) => r[key].map((m) => `- \`${r.file}\` (${r.check}): ${cell(m)}`));
  return lines.length ? [`### ${title}`, "", ...lines, ""] : [];
};
const summary = [
  `## Summonmade checks: ${result}`,
  "",
  rows.length
    ? `${rows.length} checks of \`${slash(folder)}\` against the factory profile ${profile}: ${count("pass")} pass, ${count("warn")} warn, ${count("fail")} fail.`
    : `\`${slash(folder)}\` has no design files to check: meshes, STEP, DXF, Gerber zips, BOM and placement files, PDF drawings or boards.`,
  "",
  ...(rows.length ? ["| Check | File | Result | Summary |", "| --- | --- | --- | --- |", ...rows.map((r) => `| ${r.check} | \`${cell(r.file)}\` | ${r.status} | ${cell(r.summary)} |`), ""] : []),
  ...list("What the factory cannot make", "problems"),
  ...list("What to look at", "warnings"),
].join("\n");

console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `result=${result}\n`);
if (result === "fail" || (result === "warn" && failOn === "warn")) {
  console.log(`::error title=Summonmade checks::The checks ${result === "fail" ? "found parts that the factory cannot make" : "found warnings, and fail-on is warn"}. See the job summary.`);
  process.exit(1);
}
