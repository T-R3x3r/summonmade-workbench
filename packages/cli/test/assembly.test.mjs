import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { utils, write } from "xlsx";
import { workspace } from "./helpers.mjs";

function fixture(home, name, rows) {
  const format = name.split(".").at(-1);
  const book = utils.book_new();
  const sheet = utils.aoa_to_sheet(rows);
  utils.book_append_sheet(book, sheet, "Parts");
  const content = ["xls", "xlsx"].includes(format)
    ? write(book, { type: "buffer", bookType: format })
    : utils.sheet_to_csv(sheet, { FS: format === "tsv" ? "\t" : "," });
  writeFileSync(join(home, name), content);
  return name;
}

for (const [format, bom, placement] of [
  ["csv", ["References", "Qty", "Value", "Footprint", "MPN"], ["Ref", "PosX", "PosY", "Rot", "Side"]],
  ["tsv", ["Parts", "Quantity", "Value", "Package", "Part number"], ["Part", "X", "Y", "Angle", "Layer"]],
  ["xls", ["Designator", "Quantity", "Comment", "Footprint", "Manufacturer Part Number"], ["Designator", "Center-X(mil)", "Center-Y(mil)", "Rotation", "Layer"]],
  ["xlsx", ["Designator", "Quantity", "Name", "Package", "Manufacturer Part"], ["Designator", "Mid X", "Mid Y", "Rotation", "Layer"]],
]) {
  test("Check assembly exports in " + format, async t => {
    const { home, run } = workspace(t);
    const parts = fixture(home, "bom." + format, [
      [...bom, "Manufacturer", "DNP"], ["R01,R02", 2, "10k", "0603", "RC0603FR-0710KL", "Yageo"], ["D3", 1, "LED", "", "", "", "yes"],
    ]);
    const places = rows => fixture(home, "placement." + format, [["Project"], [], [...placement, "Polarity"], ...rows]);
    const good = places([["R01", 100, -50, 90, "F.Cu"], ["R02", 200, 300, 270, "BottomLayer", "left"]]);
    const result = await run("check", parts, good, "--json");
    assert.equal(result.code, 0, result.stdout);
    const [a, b] = result.json().map(f => f.check);
    assert.equal(a.assembly[2].skipped, true);
    assert.equal(a.components, 2);
    assert.equal(b.assembly[0].xMm, format === "xls" ? 2.54 : 100);
    assert.equal(b.assembly[0].yMm, format === "xls" ? -1.27 : -50);
    assert.equal(b.assembly[0].side, "top");
    assert.equal(b.assembly[1].polarity, "left");
    assert.equal(b.assembly[1].side, "bottom");
    assert.equal(b.assembly[1].rotation, 270);
    assert.equal(b.assembly[1].manufacturer, "Yageo");
    assert.equal(b.assembly[1].mpn, "RC0603FR-0710KL");
    const broken = places([["R01", "", 4, 361, "Top"], ["R01", "5mil", "7mm", 0, "Top"], ["R03", 1, 2, 0, "Bottom"]]);
    const failed = await run("check", parts, broken, "--json");
    assert.equal(failed.code, 1);
    const [missing, bad] = failed.json().map(f => f.check.problems);
    assert.deepEqual(missing, ["Row 2 lists R02 without a placement. Add a position or mark the part do not place."]);
    assert.deepEqual(bad, [
      "Row 4 needs a rotation from 0 to 360 degrees. Check the angle and export again.",
      "Row 4 has no X position. Export the placement file again with positions in mm.",
      "Row 5 repeats R01 from row 4. Give each part a unique designator.",
      "The placement file mixes units or has an unknown unit. Export every position in mm.",
      "Row 6 places R03 without a BOM line. Check both files and export again.",
    ]);
    const invalid = fixture(home, "bom." + format, [bom, ["", 1, "10k"], ["R1", 1, "10k"], ["R1", 1, "10k"]]);
    const errors = await run("check", invalid, "--json");
    assert.equal(errors.code, 1);
    assert.deepEqual(errors.json()[0].check.problems, [
      "Row 2 has no designator. Give each part a reference.",
      "Row 2 has 0 designators. Make the quantity match the designators.",
      "Row 4 repeats R1 from row 3. Give each part a unique designator.",
    ]);
  });
}

test("Ambiguous columns and do-not-place conflicts stop the check", async t => {
  const { home, run } = workspace(t);
  const bom = fixture(home, "bom.csv", [["Reference", "Value", "DNP"], ["D01", "red"], ["D02", "green", "yes"]]);
  const cpl = fixture(home, "cpl.tsv", [["Ref", "Mid X", "Mid X", "Mid Y", "Rot", "Layer"], ["D01", 1, 2, 3, 90, "Top"]]);
  const ambiguous = await run("check", cpl, "--json");
  assert.equal(ambiguous.code, 1);
  assert.deepEqual(ambiguous.json()[0].check.problems, ["Row 1 has more than one column for Mid X. Keep one column for each field."]);
  fixture(home, cpl, [["Part", "X", "Y", "Rot", "Mirror"], ["D01", 1, 2, 90, "no"], ["D02", 2, 3, 180, "yes"]]);
  const conflict = await run("check", bom, cpl, "--json");
  assert.equal(conflict.code, 1);
  assert.deepEqual(conflict.json()[1].check.problems, ["Row 3 places D02 marked do not place. Check both files and export again."]);
  assert.equal(conflict.json()[1].check.assembly[1].side, "bottom");
});
