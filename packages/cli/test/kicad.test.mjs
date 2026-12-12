import assert from "node:assert/strict";
import { copyFileSync, existsSync, realpathSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { test } from "node:test";
import { workspace } from "./helpers.mjs";

for (const [description, text, message] of [
  ["a truncated quote", '(kicad_pcb (title "unfinished)', /no closing quote/],
  ["an extra closing parenthesis", "(kicad_pcb))", /closing parenthesis without an opening one/],
  ["201 levels", "(".repeat(201) + ")".repeat(201), /nests lists deeper than 200 levels/],
  ["too many values", "(kicad_pcb " + "x ".repeat(1_000_000) + ")", /more than 1,000,000 lists and values/],
  ...["NaN", "Infinity", "1E999"].map((n) => [n + " thickness", `(kicad_pcb (general (thickness ${n})))`, /KiCad measurement is invalid/]),
]) {
  test("KiCad import refuses " + description + " before conversion", async (t) => {
    const { run, home } = workspace(t);
    writeFileSync(join(home, "bad.kicad_pcb"), text);
    const result = await run("board", "check", "bad.kicad_pcb");
    assert.equal(result.code, 1);
    assert.match(result.stderr, message);
  });
}

test("KiCad rules follow the finish and thickness even with long quoted values", async (t) => {
  const { run, home } = workspace(t);
  for (const [thickness, finish, expected, drill] of [[1.6, "HAL lead-free", "hasl-lead-free", 0.15], [0.8, "ENIG", "enig", 0.1]]) {
    writeFileSync(join(home, "thin.kicad_pcb"), `(kicad_pcb (general (thickness ${thickness}))
      (title_block (title "${"\\x".repeat(100_000)}\\""))
      (layers (0 "F.Cu" signal) (31 "B.Cu" signal))
      (setup (stackup (copper_finish "${finish}"))))`);
    const result = await run("kicad", "rules", "thin.kicad_pcb", "--json");
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.json().context.finish, expected);
    const rules = readFileSync(join(home, "thin.kicad_dru"), "utf8");
    assert.match(rules, /\(rule "summonmade pcb.track.width"\n {2}\(constraint track_width \(min 0.1mm\)\)/);
    assert.ok(rules.includes(`(rule "summonmade pcb.via.drill"\n  (condition "A.Type == 'Via'")\n  (constraint hole_size (min ${drill}mm))`));
  }
});

// Node runs the first KiCad argument (sch or pcb) as a script in the project folder.
const program = `
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args.includes("--help")) console.log(process.env.HELP_TEXT);
else {
  fs.writeFileSync("invocation.json", JSON.stringify({ args, executable: process.execPath }));
  fs.writeFileSync(args[args.indexOf("--output") + 1], JSON.stringify({ kicad_version: "9", violations: [] }));
}
`;

test("KiCad receives absolute paths, refills supported zones and leaves no report behind", async (t) => {
  const { env, run, home } = workspace(t);
  env.KICAD_CLI = process.execPath;
  for (const [name, kind, file, help] of [
    ["sch", "erc", "-x.kicad_sch", ""],
    ["pcb", "drc", "board.kicad_pcb", "--schematic-parity"],
    ["pcb", "drc", "board.kicad_pcb", "--refill-zones"],
  ]) {
    writeFileSync(join(home, name), program);
    writeFileSync(join(home, file), name === "sch" ? "(kicad_sch)" : "(kicad_pcb)");
    env.HELP_TEXT = help;
    const result = await run("kicad", kind, "--json", "--", file);
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.json().kicad, "9");
    const { args } = JSON.parse(readFileSync(join(home, "invocation.json")));
    assert.ok(isAbsolute(args.at(-1)));
    assert.equal(realpathSync(args.at(-1)), realpathSync(join(home, file)));
    assert.equal(args.includes("--refill-zones"), help === "--refill-zones");
    assert.equal(args.includes("--schematic-parity"), kind === "drc");
    assert.ok(!existsSync(dirname(args[args.indexOf("--output") + 1])));
  }
});

test("KiCad ignores an executable planted in the current folder", async (t) => {
  const { env, run, home } = workspace(t);
  const name = process.platform === "win32" ? "kicad-cli.exe" : "kicad-cli";
  const trusted = join(home, "bin");
  mkdirSync(trusted);
  copyFileSync(process.execPath, join(home, name));
  copyFileSync(process.execPath, join(trusted, name));
  env[Object.keys(env).find((key) => key.toUpperCase() === "PATH")] = "." + delimiter + trusted;
  writeFileSync(join(home, "pcb"), program);
  writeFileSync(join(home, "board.kicad_pcb"), "(kicad_pcb)");
  const result = await run("kicad", "drc", "board.kicad_pcb");
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(readFileSync(join(home, "invocation.json"))).executable, realpathSync(join(trusted, name)));
});
