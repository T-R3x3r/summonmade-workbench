import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { profile } from "@summonmade/workbench-core/profile";
import { DEFAULT_POWER_TRACE_WIDTH, netTraceWidths, toSimpleRouteJson } from "@summonmade/pcb/autoroute/srj";
import { boardContext, limitsFromProfile } from "@summonmade/pcb/checks/profile";
import { runChecks, sanitize } from "@summonmade/pcb/checks/run";
import { exportFiles } from "@summonmade/pcb/export/files";
import { widenSilkscreen, widenSilkscreenApertures } from "@summonmade/pcb/export/silkscreen";
import { boardFromText, isBoardFile } from "@summonmade/pcb/io/board-file";
import { readKicadBoardFacts } from "@summonmade/pcb/kicad/footprints";
import { bomCsv, partsFromCircuitJson, voltageIn } from "@summonmade/pcb/model/parts";
import type { CircuitJson } from "@summonmade/pcb/model/types";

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
  const silk = result.files.filter((f) => /silkscreen/i.test(f.name));
  assert.ok(silk.length > 0, `silkscreen files in ${names.join(", ")}`);
  const sizes = silk.flatMap((f) => [...f.content.matchAll(/^%ADD\d+C,([0-9.]+)/gm)].map((m) => Number(m[1])));
  assert.ok(sizes.length > 0 && sizes.every((s) => s >= 0.15 - 1e-9), `silkscreen apertures of at least 0.15 mm: ${sizes.join(", ")}`);
});

test("widenSilkscreen gives thin strokes the minimum width and keeps lines of width 0", () => {
  const cj = [
    { type: "pcb_silkscreen_line", stroke_width: 0.1 },
    { type: "pcb_silkscreen_path", stroke_width: 0.2 },
    { type: "pcb_silkscreen_path", stroke_width: 0 },
    { type: "pcb_silkscreen_rect", has_stroke: false, stroke_width: 0.05 },
    { type: "pcb_trace", stroke_width: 0.1 },
  ] as unknown as CircuitJson;
  const widths = (widenSilkscreen(cj, 0.15) as unknown as { stroke_width: number }[]).map((e) => e.stroke_width);
  assert.deepEqual(widths, [0.15, 0.2, 0, 0.05, 0.1]);
  const gerber = { "F_SilkScreen.gbr": "%ADD10C,0.090000*%\n%ADD11C,0.200000*%\n", "F_Cu.gbr": "%ADD10C,0.100000*%\n" };
  const wide = widenSilkscreenApertures(gerber, 0.15);
  assert.equal(wide["F_SilkScreen.gbr"], "%ADD10C,0.150000*%\n%ADD11C,0.200000*%\n");
  assert.equal(wide["F_Cu.gbr"], gerber["F_Cu.gbr"]);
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

/** A KiCad board with a capacitor, a chip and a pad out of the BOM, and the schematic of the chip. */
const kicadPad = (n: number, x: number) => `(pad "${n}" smd rect (at ${x} 0) (size 0.5 0.5) (layers "F.Cu" "F.Paste" "F.Mask"))`;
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
  (lib_symbols (symbol "lib:EEPROM" (property "Reference" "U") (property "MPN" "AT24C02D-SSHM-T")))
  (symbol (lib_id "lib:EEPROM") (at 50 50 0) (property "Reference" "U1") (property "Value" "EEPROM") (property "MPN" ""))
)`;

test("a KiCad board keeps the footprint names and the part numbers of the schematic, and the files hold only the parts of the BOM", async () => {
  const doc = boardFromText("clock.kicad_pcb", kicadBoard, { sch: kicadSchematic });
  const byRef = new Map(doc.parts.map((p) => [p.ref, p]));
  assert.equal(byRef.get("C1")?.footprint, "C_0402_1005Metric");
  assert.equal(byRef.get("U1")?.footprint, "SOIC-8_3.9x4.9mm_P1.27mm");
  assert.equal(byRef.get("U1")?.partNumber, "AT24C02D-SSHM-T");
  assert.equal(byRef.get("P1")?.excludeFromBom, true);
  const files = (await exportFiles(doc.circuitJson, "clock", doc.parts)).files;
  const bom = files.find((f) => f.name === "bom.csv")?.content ?? "";
  assert.match(bom, /\n"C1","1","100nF","not given","C_0402_1005Metric","","bottom"\n/);
  assert.match(bom, /\n"U1","1","EEPROM","","SOIC-8_3.9x4.9mm_P1.27mm","AT24C02D-SSHM-T","top"\n/);
  assert.doesNotMatch(bom, /"P1"/);
  const placement = files.find((f) => f.name === "pick-and-place.csv")?.content ?? "";
  assert.deepEqual(
    placement.split(/\r?\n/).map((line) => line.split(",")[0]),
    ["Designator", "C1", "U1"],
    "the factory refuses a pick-and-place list with a designator that the BOM does not have",
  );
});

test("voltages in part values", () => {
  assert.deepEqual(
    ["100nF 16V", "100n, 16V", "10uF/6.3V", "4.7u 6V3", "1nF 1kV", "22uF 50VDC", "100nF", "VCC", "X7R 0402"].map(voltageIn),
    [16, 16, 6.3, 6.3, 1000, 50, undefined, undefined, undefined],
  );
});

/** A board with three capacitors: one with a rated voltage from the code, one with the voltage in its value, one without. */
const capacitors = (): CircuitJson =>
  [
    { type: "source_component", source_component_id: "s1", ftype: "simple_capacitor", name: "C1", capacitance: 1e-7, max_voltage_rating: 25 },
    { type: "source_component", source_component_id: "s2", ftype: "simple_capacitor", name: "C2", capacitance: 1e-5, display_value: "10u, 6V3" },
    { type: "source_component", source_component_id: "s3", ftype: "simple_capacitor", name: "C3", capacitance: 1e-7 },
    { type: "source_component", source_component_id: "s4", ftype: "simple_resistor", name: "R1", resistance: 1000 },
    ...["s1", "s2", "s3", "s4"].map((id, i) => ({ type: "pcb_component", pcb_component_id: `p${i}`, source_component_id: id, center: { x: i * 3, y: 0 }, layer: "top" })),
  ] as CircuitJson;

test("the BOM gives the rated voltage of each capacitor, or says that the voltage is not given", () => {
  const parts = partsFromCircuitJson(capacitors());
  assert.deepEqual(
    parts.map((p) => [p.ref, p.ratedVoltage, p.capacitor ?? false]),
    [["C1", 25, true], ["C2", 6.3, true], ["C3", undefined, true], ["R1", undefined, false]],
  );
  const csv = bomCsv(parts);
  assert.match(csv, /^"References","Quantity","Value","Rated voltage","Footprint","Part number","Side"\n/);
  assert.match(csv, /\n"C1","1","100nF","25V",/);
  assert.match(csv, /\n"C2","1","10u, 6V3","6.3V",/);
  assert.match(csv, /\n"C3","1","100nF","not given",/);
  assert.match(csv, /\n"R1","1","1kΩ","",/);
});

test("a capacitor without a rated voltage gets a note of the checks", async () => {
  const run = await runChecks(capacitors());
  const notes = run.findings.filter((f) => f.key === "cap-voltage");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].severity, "note");
  assert.match(notes[0].message, /^C3: the rated voltage is not given/);
  assert.deepEqual(notes[0].ids, ["p2"]);
});

test("the autorouter gives power and ground nets a wider track than signal nets", () => {
  const doc = board();
  const settings = { traceWidth: 0.2, clearance: 0.15, viaDiameter: 0.6, viaDrill: 0.3 };
  const srj = toSimpleRouteJson(doc.circuitJson, settings);
  const widths = netTraceWidths(doc.circuitJson, settings);
  assert.deepEqual([...widths.values()], [DEFAULT_POWER_TRACE_WIDTH, DEFAULT_POWER_TRACE_WIDTH], "only VBUS and GND have a width of their own");
  const byWidth = new Map<number, number>();
  for (const c of srj.connections) byWidth.set(c.nominalTraceWidth, (byWidth.get(c.nominalTraceWidth) ?? 0) + 1);
  assert.equal(byWidth.get(DEFAULT_POWER_TRACE_WIDTH), 2, "VBUS and GND");
  assert.ok((byWidth.get(0.2) ?? 0) > 0, "the signal nets keep the track width of the settings");
  const wide = toSimpleRouteJson(doc.circuitJson, { ...settings, powerTraceWidth: 0.6 });
  assert.equal(wide.connections.filter((c) => c.nominalTraceWidth === 0.6).length, 2);
  const narrow = toSimpleRouteJson(doc.circuitJson, { ...settings, traceWidth: 0.5 });
  assert.ok(narrow.connections.every((c) => c.nominalTraceWidth === 0.5), "no net gets less than the track width of the settings");
});
