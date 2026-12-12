import assert from "node:assert/strict";
import { copyFileSync, readdirSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fixtures, workspace } from "./helpers.mjs";

const valid = {
  "boss.step": "STEP AP214 with 1 body, about 20 × 20 × 20 mm, in mm.",
  "box.stl": "Binary STL, 40 × 20 × 10 mm, 8 cm³ of material, 12 triangles.",
  "clock-board.zip": "A 2-layer board, 50 × 30 mm, with 7 Gerber and drill files.",
  "clock-bom.csv": "BOM with 2 lines and 3 components per board.",
  "clock-cpl.csv": "Placement for 3 components.",
  "drawing.pdf": "A PDF drawing with 1 page.",
  "panel.dxf": "A flat drawing, 120 × 80 mm, with 7 shapes.",
  "part.3mf": "3MF with 2 parts, 50 × 20 × 20 mm, 16 cm³ of material.",
};
const invalid = {
  "missing-object.3mf": "The 3MF refers to a missing object. Export all components together.",
  "no-outline.zip": "The zip has no board outline layer (Edge_Cuts, .GKO or .GM1). Export the outline with the other layers; it sets the shape and the size of the board.",
  "open-box.stl": "The mesh is not closed: 4 edges have only one face. Close the holes in your design program and export the part again.",
};

test("Every valid fixture passes with the expected measurements", async (t) => {
  const { run } = workspace(t);
  const files = Object.keys(valid);
  assert.deepEqual(readdirSync(fixtures).sort(), [...files, ...Object.keys(invalid)].sort());
  const result = await run("check", ...files.map((name) => join(fixtures, name)), "--json");
  assert.equal(result.code, 0, result.stderr);
  const checks = Object.fromEntries(result.json().map(({ path, check }) => [basename(path), check]));
  for (const name of files) {
    assert.equal(checks[name].ok, true, name);
    assert.deepEqual(checks[name].problems, []);
    assert.equal(checks[name].summary, valid[name]);
  }
  assert.equal(checks["clock-bom.csv"].componentCostCents, 68);
  const board = checks["clock-board.zip"];
  assert.equal(board.drill, true);
  assert.equal(board.outline, true);
  assert.equal(board.units, "mm");
  for (const id of ["pcb.size.max", "pcb.hole.size"]) assert.equal(board.rules.find((rule) => rule.id === id).status, "pass");
  const { rules } = (await run("profile", "track", "width", "--json")).json();
  assert.ok(rules.some((rule) => rule.id === "pcb.track.width"));
});

for (const [file, problem] of Object.entries(invalid)) {
  test("The file check explains how to fix " + file, async (t) => {
    const { run } = workspace(t);
    const result = await run("check", join(fixtures, file), "--json");
    assert.equal(result.code, 1);
    const [{ check }] = result.json();
    assert.equal(check.ok, false);
    assert.deepEqual(check.problems, [problem]);
  });
}

test("A folder scan skips linked folders and refuses files one byte above 50 MB", async (t) => {
  const { run, home } = workspace(t);
  symlinkSync(fixtures, join(home, "linked"), "junction");
  const file = join(home, "box.stl");
  copyFileSync(join(fixtures, "box.stl"), file);
  const list = (await run("files", "list", home, "--json")).json();
  assert.deepEqual(list.map(({ path }) => path), ["box.stl"]);
  truncateSync(file, 50 * 1024 * 1024 + 1);
  const result = await run("check", home);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /50 MB/);
});

test("The CLI ships every rule from the standard profile with a dated source", async (t) => {
  const { run } = workspace(t);
  const standard = JSON.parse(readFileSync(join(fixtures, "../../profiles/standard.json")));
  const { profile, rules } = (await run("profile", "--json")).json();
  assert.equal(profile.version, standard.version);
  assert.deepEqual(rules, standard.rules);
  for (const rule of rules) assert.match(standard.sources[rule.source].read, /^\d{4}-\d{2}-\d{2}$/, rule.id);
});

test("DWG recognition checks the header and the 20 MB drawing limit", async t => {
  const { home, run } = workspace(t);
  const file = join(home, "panel.dwg");
  writeFileSync(file, Buffer.alloc(128));
  assert.deepEqual((await run("check", file, "--json")).json()[0].check.problems, ["The file has no supported DWG header. Export the drawing again as DWG or DXF."]);
  writeFileSync(file, Buffer.concat([Buffer.from("AC1032"), Buffer.alloc(128)]));
  const result = await run("check", home, "--json");
  assert.equal(result.code, 0);
  assert.equal(result.json()[0].check.summary, "DWG drawing. Only the header and file size were checked.");
  truncateSync(file, 20 * 1024 * 1024 + 1);
  assert.deepEqual((await run("check", file, "--json")).json()[0].check.problems, ["The DWG exceeds 20 MB. Export a smaller drawing."]);
});

test("STEP checks keep the CNC axes in order and compare concentric bend radii with the sheet", async t => {
  const { home, run } = workspace(t);
  const file = join(home, "model.step");
  const model = readFileSync(join(fixtures, "boss.step"), "utf8");
  const check = async (...args) => (await run("check", file, ...args, "--json")).json()[0].check;
  writeFileSync(file, model.replaceAll("20.0", "501.0"));
  assert.deepEqual((await check("--process", "cnc")).problems, ["The model measures 20 × 20 × 501 mm. Reduce the size to 1100 × 600 × 500 mm in X, Y and Z order (rule cnc.size.max)."]);
  writeFileSync(file, model.replaceAll("20.0", "500.0"));
  assert.equal((await check("--process", "cnc")).ok, true);
  assert.deepEqual((await check("--process", "cnc", "--material", "Stainless steel 304")).problems, ["The model is 500 mm high. For Stainless steel 304, use at least 0.01 mm and at most 150 mm in Z (rule cnc.height)."]);
  assert.equal((await check("--process", "cnc", "--material", "Aluminium 6061")).ok, true);
  writeFileSync(file, model.replaceAll("20.0", "801.0"));
  assert.deepEqual((await check("--process", "sheet-metal")).problems, ["The model measures 20 × 20 × 801 mm. Reduce the size to 800 mm on the longest side (rule sheet.size.max)."]);
  writeFileSync(file, model.replace("#29=", "#100=CYLINDRICAL_SURFACE('',#6,8.0);\n#29="));
  assert.equal((await check("--process", "sheet-metal", "--material", "Aluminium 5052, 2 mm")).bendThicknessMm, 2);
  assert.deepEqual((await check("--process", "sheet-metal", "--material", "Aluminium 5052, 1 mm")).problems, ["The bend measures 2 mm through the sheet. Choose a matching sheet thickness or change the model (rule sheet.thickness)."]);
});
