import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { board, workspace } from "./helpers.mjs";

async function check(t, circuit) {
  const { home, run } = workspace(t);
  writeFileSync(join(home, "design.circuit.json"), JSON.stringify(circuit));
  const result = await run("board", "check", "design.circuit.json", "--json");
  const report = result.json();
  assert.ok(Array.isArray(report.findings), result.stdout);
  assert.equal(result.code, report.passed ? 0 : 1);
  return report;
}

test("The example has unrouted nets and exports fabrication files, assembly files and a KiCad project", async (t) => {
  const { run, home } = workspace(t);
  const result = await run("board", "check", board, "--json");
  assert.equal(result.code, 1);
  assert.ok(result.json().findings.some((f) => f.rule === "connectivity" && f.message.includes("VBUS")));
  const exported = await run("board", "export", board, "--out", "files", "--json");
  assert.equal(exported.code, 0, exported.stdout);
  for (const name of ["bom.csv", "pick-and-place.csv", "gerber/F_Cu.gbr", "gerber/drill-L1-L2.drl", "led-board-gerber.zip", "kicad/led-board.kicad_pcb", "led-board.circuit.json"]) {
    assert.ok(exported.json().files.includes(name), name);
    assert.ok(statSync(join(home, "files", name)).size > 0, name);
  }
  const silk = readFileSync(join(home, "files/gerber/F_SilkScreen.gbr"), "utf8");
  const widths = [...silk.matchAll(/%ADD\d+C,([\d.]+)\*%/g)].map((match) => Number(match[1]));
  assert.ok(widths.length && widths.every((n) => n === 0 || n >= 0.15), JSON.stringify(widths));
});

test("The BOM and placement file keep references on one line and escape formulas after spaces", async (t) => {
  const { run, home } = workspace(t);
  const { circuitJson } = JSON.parse(readFileSync(board));
  const names = { R1: "=HYPERLINK(1)", C1: "  =1+1", D1: "D1\r\nextra" };
  for (const part of circuitJson) if (part.type === "source_component" && names[part.name]) part.name = names[part.name];
  writeFileSync(join(home, "parts.circuit.json"), JSON.stringify(circuitJson));
  const result = await run("board", "export", "parts.circuit.json", "--json");
  assert.equal(result.code, 0, result.stdout);
  for (const name of ["bom.csv", "pick-and-place.csv"]) {
    const csv = readFileSync(join(home, "parts-files", name), "utf8");
    assert.match(csv, /^"?'=HYPERLINK\(1\)"?,/m);
    assert.match(csv, /^"?' {2}=1\+1"?,/m);
    assert.match(csv, /^"?D1 extra"?,/m);
  }
});

test("A chain of 100,000 ports fits on one net without a stack overflow", async (t) => {
  const traces = Array.from({ length: 99_999 }, (_, i) => ({
    type: "source_trace", source_trace_id: "t" + i, connected_source_port_ids: ["p" + i, "p" + (i + 1)],
  }));
  const report = await check(t, traces);
  assert.equal(report.passed, true);
  assert.doesNotMatch(JSON.stringify(report.findings), /call stack/i);
});

const hole = (x, i) => ({ type: "pcb_hole", pcb_hole_id: "h" + i, x, y: 0, hole_shape: "circle", hole_diameter: 5 });

test("Hole spacing across grid cells flags a 0.2 mm gap and accepts 0.6 mm", async (t) => {
  const close = await check(t, [2.9, 8.1].map(hole));
  assert.ok(close.findings.some((f) => f.rule === "hole_spacing" && /0\.2 mm apart/.test(f.message)), JSON.stringify(close.findings));
  const clear = await check(t, [2.9, 8.5].map(hole));
  assert.equal(clear.passed, true);
  assert.ok(clear.findings.every((f) => f.rule !== "hole_spacing"));
});

test("The board check refuses coordinates beyond integer precision", async (t) => {
  const { home, run } = workspace(t);
  writeFileSync(join(home, "huge.circuit.json"), JSON.stringify([hole(1e20, 1)]));
  const result = await run("board", "check", "huge.circuit.json");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /outside the numeric range/);
});

test("The board check measures a 6 m trace", async (t) => {
  const route = [-3000, 3000].map((x) => ({ route_type: "wire", x, y: 0, width: 0.05, layer: "top" }));
  const report = await check(t, [{ type: "pcb_trace", pcb_trace_id: "trace", route }]);
  assert.ok(report.findings.some((f) => f.message.includes("0.05 mm")), JSON.stringify(report.findings));
});

test("A diode polarity error names the catalog part once", async (t) => {
  const report = await check(t, [{
    type: "source_component_error", source_component_error_id: "polarity",
    message: "D1 has the opposite polarity to the supplier part of the catalog.",
  }]);
  assert.deepEqual(report.findings.map((f) => f.message), ["D1 has the opposite polarity to the catalog part."]);
});

const kicadPad = (n, x) => `(pad "${n}" smd rect (at ${x} 0) (size 0.5 0.5) (layers "F.Cu" "F.Paste" "F.Mask"))`;
const kicadBoard = `(kicad_pcb (version 20240108) (generator "pcbnew")
  (general (thickness 1.6))
  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (footprint "Capacitor_SMD:C_0402_1005Metric" (layer "B.Cu") (uuid "c1") (at 10 10)
    (property "Reference" "C1") (property "Value" "100nF") (attr smd) ${kicadPad(1, -0.5)} ${kicadPad(2, 0.5)})
  (footprint "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm" (layer "F.Cu") (uuid "u1") (at 20 10)
    (property "Reference" "U1") (property "Value" "EEPROM") (property "MPN" "") (attr smd) ${kicadPad(1, -1)} ${kicadPad(2, 1)})
  (footprint "lib:ContactPad" (layer "B.Cu") (uuid "p1") (at 30 10)
    (property "Reference" "P1") (property "Value" "contact pad") (attr smd exclude_from_pos_files exclude_from_bom) ${kicadPad(1, 0)})
  (gr_rect (start 0 0) (end 40 20) (layer "Edge.Cuts") (stroke (width 0.1) (type default)))
)`;
const kicadSchematic = `(kicad_sch (version 20231120) (generator "eeschema")
  (lib_symbols (symbol "lib:EEPROM" (property "Reference" "U") (property "MPN" "MemoryChip")))
  (symbol (lib_id "lib:EEPROM") (at 50 50 0) (property "Reference" "U1") (property "Value" "EEPROM") (property "MPN" ""))
)`;

test("KiCad export keeps footprints and schematic part numbers and excludes parts outside the BOM", async (t) => {
  const { home, run } = workspace(t);
  writeFileSync(join(home, "clock.kicad_pcb"), kicadBoard);
  writeFileSync(join(home, "clock.kicad_sch"), kicadSchematic);
  const result = await run("board", "export", "clock.kicad_pcb", "--json");
  assert.equal(result.code, 0, result.stdout);
  const bom = readFileSync(join(home, "clock-files/bom.csv"), "utf8");
  assert.match(bom, /\n"C1","1","100nF","not given","C_0402_1005Metric","","bottom"\n/);
  assert.match(bom, /\n"U1","1","EEPROM","","SOIC-8_3.9x4.9mm_P1.27mm","MemoryChip","top"\n/);
  assert.doesNotMatch(bom, /"P1"/);
  const placement = readFileSync(join(home, "clock-files/pick-and-place.csv"), "utf8");
  assert.deepEqual(
    placement.split(/\r?\n/).map((line) => line.split(",")[0]),
    ["Designator", "C1", "U1"],
    "the factory refuses a pick-and-place list with a designator that the BOM does not have",
  );
});

const capacitors = [
  { type: "source_component", source_component_id: "s1", ftype: "simple_capacitor", name: "C1", capacitance: 1e-7, max_voltage_rating: 25 },
  { type: "source_component", source_component_id: "s2", ftype: "simple_capacitor", name: "C2", capacitance: 1e-5, display_value: "10u, 6V3" },
  { type: "source_component", source_component_id: "s3", ftype: "simple_capacitor", name: "C3", capacitance: 1e-7 },
  { type: "source_component", source_component_id: "s4", ftype: "simple_resistor", name: "R1", resistance: 1000 },
  ...["s1", "s2", "s3", "s4"].map((id, i) => ({ type: "pcb_component", pcb_component_id: `p${i}`, source_component_id: id, center: { x: i * 3, y: 0 }, layer: "top" })),
];

test("The BOM gives the rated voltage or marks the value as missing", async (t) => {
  const { home, run } = workspace(t);
  writeFileSync(join(home, "parts.circuit.json"), JSON.stringify(capacitors));
  const result = await run("board", "export", "parts.circuit.json", "--json");
  assert.ok(result.json().files.includes("bom.csv"), result.stdout);
  const csv = readFileSync(join(home, "parts-files/bom.csv"), "utf8");
  assert.match(csv, /^"References","Quantity","Value","Rated voltage","Footprint","Part number","Side"\n/);
  assert.match(csv, /\n"C1","1","100nF","25V",/);
  assert.match(csv, /\n"C2","1","10u, 6V3","6.3V",/);
  assert.match(csv, /\n"C3","1","100nF","not given",/);
  assert.match(csv, /\n"R1","1","1kΩ","",/);
});

test("The board check names the capacitor without a rated voltage", async (t) => {
  const { findings } = await check(t, capacitors);
  const notes = findings.filter((f) => f.message.includes("rated voltage"));
  assert.equal(notes.length, 1);
  assert.equal(notes[0].severity, "note");
  assert.match(notes[0].message, /^C3: the rated voltage is not given/);
});
