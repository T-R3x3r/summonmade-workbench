import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkFile } from "@summonmade/workbench-core/checks";
import type { FileCheck } from "@summonmade/workbench-core/checks/types";
import { boardRules, drillSizes, thinnestLine } from "@summonmade/workbench-core/checks/board-rules";
import { CsvError, readBom } from "@summonmade/workbench-core/checks/csv";
import { classify } from "@summonmade/workbench-core/checks/gerber";
import { type Context, material, type ProcessId, profile, profileLabel, rule, technology, validateProfile } from "@summonmade/workbench-core/profile";

declare const __TEST_ROOT__: string;
const core = join(__TEST_ROOT__, "packages", "core");
const fixtures = join(core, "test", "fixtures");

const check = (name: string) => checkFile(name, new Uint8Array(readFileSync(join(fixtures, name))));
const near = (a: number | undefined, b: number, tolerance = 0.05) => a !== undefined && Math.abs(a - b) <= tolerance;
const sizeIs = (c: FileCheck, size: number[], tolerance = 0.05) => !!c.sizeMm && c.sizeMm.length === size.length && size.every((v, i) => near(c.sizeMm![i], v, tolerance));

test("a closed binary STL passes with its size and volume", async () => {
  const box = await check("box.stl");
  assert.ok(box.ok, box.problems.join(" "));
  assert.equal(box.format, "Binary STL");
  assert.ok(sizeIs(box, [40, 20, 10]), JSON.stringify(box.sizeMm));
  assert.ok(near(box.volumeCm3, 8, 0.001));
  assert.equal(box.closed, true);
});

test("an open ASCII STL fails and names the open edges", async () => {
  const open = await check("open-box.stl");
  assert.equal(open.ok, false);
  assert.equal(open.format, "ASCII STL");
  assert.match(open.problems[0] ?? "", /not closed: 4 edges/);
});

test("a 3MF with two placed parts", async () => {
  const part = await check("part.3mf");
  assert.ok(part.ok, part.problems.join(" "));
  assert.equal(part.parts, 2);
  assert.ok(sizeIs(part, [50, 20, 20]));
  assert.ok(near(part.volumeCm3, 16, 0.001));
});

test("a STEP AP214 file in mm", async () => {
  const step = await check("boss.step");
  assert.ok(step.ok, step.problems.join(" "));
  assert.equal(step.format, "STEP AP214");
  assert.equal(step.units, "mm");
  assert.ok(sizeIs(step, [20, 20, 20]));
});

test("a DXF drawing", async () => {
  const dxf = await check("panel.dxf");
  assert.ok(dxf.ok, dxf.problems.join(" "));
  assert.equal(dxf.kind, "dxf");
  assert.ok(sizeIs(dxf, [120, 80], 0.01), JSON.stringify(dxf.sizeMm));
});

test("a Gerber zip with two copper layers, the outline and the drill file", async () => {
  const gerber = await check("clock-board.zip");
  assert.ok(gerber.ok, gerber.problems.join(" "));
  assert.equal(gerber.copperLayers, 2);
  assert.ok(sizeIs(gerber, [50, 30], 0.01));
  assert.equal(gerber.outline, true);
  assert.equal(gerber.drill, true);
  assert.equal(gerber.units, "mm");
  assert.equal(gerber.profile, profileLabel);
  const rules = Object.fromEntries((gerber.rules ?? []).map((r) => [r.id, r]));
  assert.equal(rules["pcb.size.max"]?.status, "pass");
  assert.equal(rules["pcb.hole.size"]?.status, "pass");
});

test("drill file names of KiCad, Altium and Fusion read as drill files", () => {
  for (const name of ["board-PTH.drl", "board-NPTH.drl", "Board-Plated.TXT", "Board-NonPlated.TXT", "Board-RoundHoles-Plated.TXT", "NC Drill/drill_1_16.xln"])
    assert.equal(classify(name), "drill", name);
  for (const name of ["Board.TXT", "readme.txt", "Board-Report.TXT"]) assert.equal(classify(name), null, name);
});

test("a Gerber zip without an outline fails", async () => {
  const gerber = await check("no-outline.zip");
  assert.equal(gerber.ok, false);
  assert.match(gerber.problems.join(" "), /no board outline/);
});

test("a BOM with a manufacturer part number column", async () => {
  const bom = await check("clock-bom.csv");
  assert.equal(bom.kind, "bom");
  assert.ok(bom.ok, bom.problems.join(" "));
  assert.equal(bom.components, 3);
  assert.equal(bom.rows, 2);
  assert.equal(bom.componentCostCents, 68);
});

test("the lines of a BOM come with every designator of a range and the known columns", async () => {
  const text = 'Comment,Designator,Footprint,Rated voltage,Shop Part #,MPN\n100nF,"C1, C3-C5",C_0402_1005Metric,16V,X-1,GRM155R71C104KA88D\n';
  const [line] = readBom(new TextEncoder().encode(text));
  assert.deepEqual(line.designators, ["C1", "C3", "C4", "C5"]);
  assert.equal(line.value, "100nF");
  assert.equal(line.footprint, "C_0402_1005Metric");
  assert.equal(line.ratedVoltage, "16V");
  assert.equal(line.partNumber, "GRM155R71C104KA88D", "a known part number column wins over a part number column with a shop name");
  assert.equal(line.cells["Shop Part #"], "X-1");
  assert.deepEqual(readBom(new TextEncoder().encode("no,header\n1,2\n")), []);
  const huge = new TextEncoder().encode(`Designator,Value\n"${"R1-R999 ".repeat(200)}",10k\n`);
  assert.throws(() => readBom(huge), CsvError);
  assert.equal((await checkFile("bom.csv", huge)).ok, false, "the check refuses a BOM that readBom cannot list");
});

test("a placement file", async () => {
  const cpl = await check("clock-cpl.csv");
  assert.equal(cpl.kind, "placement");
  assert.ok(cpl.ok, cpl.problems.join(" "));
  assert.equal(cpl.components, 3);
});

test("a PDF drawing", async () => {
  const pdf = await check("drawing.pdf");
  assert.equal(pdf.kind, "pdf");
  assert.ok(pdf.ok, pdf.problems.join(" "));
});

test("drill files and copper lines against the profile", () => {
  assert.equal(JSON.stringify(drillSizes("M48\nMETRIC\nT1C0.100\nT2C0.800\n%\nT1\nX1Y1\nM30\n")), "[0.1,0.8]");
  assert.equal(JSON.stringify(drillSizes("M48\nINCH,LZ\nT1C0.0118\n%\n")), "[0.2997]");
  const tiny = boardRules({
    copperLayers: 2,
    sizeMm: [700, 650],
    drills: [
      { name: "board-PTH.drl", text: "M48\nMETRIC\nT1C0.100\n%\n" },
      { name: "board-NPTH.drl", text: "M48\nMETRIC\nT1C0.400\n%\n" },
    ],
    layers: [],
  });
  for (const id of ["pcb.hole.size", "pcb.hole.npth", "pcb.size.max"]) assert.ok(tiny.problems.some((p) => p.startsWith(`Rule ${id} `)), `${id}: ${tiny.problems.join(" ")}`);
  const copper = "%FSLAX46Y46*%\n%MOMM*%\n%TA.AperFunction,Conductor*%\n%ADD10C,0.080000*%\n%TD*%\n%ADD11C,0.050000*%\nD10*\nX0Y0D02*\nX1000000Y0D01*\nG36*\nD11*\nX0Y0D02*\nX1000000Y0D01*\nG37*\nM02*\n";
  assert.equal(thinnestLine(copper), 0.08);
  const thin = boardRules({ copperLayers: 2, drills: [], layers: [{ layer: "copper", name: "board-F_Cu.gtl", text: copper }] });
  assert.ok(thin.warnings.some((w) => w.startsWith("Rule pcb.track.width ")) && !thin.problems.length, thin.warnings.join(" "));
});

test("the standard profile is valid and matches the file on disk", () => {
  assert.deepEqual(validateProfile(profile), []);
  assert.equal(profileLabel, `standard ${profile.version}`);
  const onDisk = JSON.parse(readFileSync(join(core, "profiles", "standard.json"), "utf8"));
  assert.equal(JSON.stringify(onDisk), JSON.stringify(profile));
});

test("rule lookups pick the expected variant", () => {
  const cases = JSON.parse(readFileSync(join(core, "profiles", "tests", "rule-cases.json"), "utf8")) as {
    rules: { rule: string; context: Context; expect: Record<string, unknown> }[];
    materials: { process: ProcessId; text: string; id: string | null; technology: string | null }[];
  };
  for (const c of cases.rules) {
    const found = rule(c.rule, c.context);
    assert.ok(found, `${c.rule} ${JSON.stringify(c.context)}`);
    for (const [key, value] of Object.entries(c.expect)) assert.deepEqual(found[key as keyof typeof found], value, `${c.rule} ${JSON.stringify(c.context)} ${key}`);
  }
  for (const c of cases.materials) {
    assert.equal(material(c.process, c.text)?.id ?? null, c.id, c.text);
    if (c.process === "3d-print") assert.equal(technology(c.text) ?? null, c.technology, c.text);
  }
});

test("validateProfile finds a missing source and forbidden words", () => {
  const broken = structuredClone(profile);
  broken.rules[0].source = "nowhere";
  broken.rules[1].title = "Largest Acme board";
  assert.equal(validateProfile(broken).length, 1);
  assert.equal(validateProfile(broken, { forbiddenWords: /acme/i }).length, 2);
});
