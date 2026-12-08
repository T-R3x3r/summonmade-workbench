import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { profile } from "@summonmade/workbench-core/profile";
import { boardContext, limitsFromProfile } from "@summonmade/pcb/checks/profile";
import { runChecks, sanitize } from "@summonmade/pcb/checks/run";
import { exportFiles } from "@summonmade/pcb/export/files";
import { boardFromText, isBoardFile } from "@summonmade/pcb/io/board-file";
import { readKicadBoardFacts } from "@summonmade/pcb/kicad/footprints";

declare const __TEST_ROOT__: string;
const example = join(__TEST_ROOT__, "packages", "pcb", "examples", "led-board.board.json");

const board = () => boardFromText("led-board.board.json", readFileSync(example, "utf8"));

test("board files are known by their names", () => {
  assert.ok(isBoardFile("led.board.json"));
  assert.ok(isBoardFile("main.kicad_pcb"));
  assert.ok(!isBoardFile("case.stl"));
});

test("the example board loads with its parts", () => {
  const doc = board();
  assert.ok(doc.circuitJson.length > 50);
  assert.deepEqual(
    doc.parts.map((p) => p.ref),
    ["J1", "R1", "D1", "R2", "R3", "C1"],
  );
});

test("the checks of the standard profile find the unrouted nets", async () => {
  const doc = board();
  const limits = limitsFromProfile(profile, "profiles/standard.json", boardContext(doc.circuitJson, doc.look));
  const run = await runChecks(doc.circuitJson, limits);
  const errors = run.findings.filter((f) => f.severity === "error");
  assert.ok(errors.some((f) => f.rule === "connectivity"), "an unrouted board has connectivity errors");
  assert.ok(run.findings.every((f, i) => f.n === i + 1), "findings are numbered from 1");
});

test("the export writes Gerber, drill, BOM, placement and KiCad files", async () => {
  const doc = board();
  const result = await exportFiles(doc.circuitJson, "led-board", doc.parts);
  const names = result.files.map((f) => f.name);
  for (const name of ["gerber/F_Cu.gbr", "gerber/B_Cu.gbr", "gerber/Edge_Cuts.gbr", "bom.csv", "pick-and-place.csv", "kicad/led-board.kicad_pcb"])
    assert.ok(names.includes(name), `${name} in ${names.join(", ")}`);
  assert.ok(names.some((n) => n.endsWith(".drl")));
  assert.ok(result.steps.every((s) => !s.error), JSON.stringify(result.steps.filter((s) => s.error)));
});

test("sanitize hides the words of a hidden supplier", () => {
  assert.equal(sanitize("part acme:X100 does not match", ["acme"]), "part catalog X100 does not match");
  assert.equal(sanitize("no words to hide"), "no words to hide");
});

test("KiCad supplier fields come from the options", () => {
  const text = `(kicad_pcb (version 20240108) (generator "pcbnew")
  (footprint "Resistor_SMD:R_0402" (layer "F.Cu") (at 10 10)
    (property "Reference" "R1") (property "Value" "10k") (property "Acme Part" "A-123"))
)`;
  const plain = readKicadBoardFacts(text);
  const named = readKicadBoardFacts(text, { supplierFields: ["Acme Part"] });
  assert.equal(JSON.stringify(plain).includes("A-123"), false);
  assert.equal(JSON.stringify(named).includes("A-123"), true);
});
