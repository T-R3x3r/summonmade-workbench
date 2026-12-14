import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fixtures, workspace, zipOf } from "./helpers.mjs";

test("A folder check identifies drawings, RAR signatures and Gerber layers", async (t) => {
  const { home, run } = workspace(t);
  const pdf = readFileSync(join(fixtures, "drawing.pdf"));
  const dxf = readFileSync(join(fixtures, "panel.dxf"));
  writeFileSync(join(home, "a.zip"), zipOf([["plan/outline.pdf", pdf], ["plan/drill.dxf", dxf]]));
  writeFileSync(join(home, "b.rar"), Buffer.from("526172211a0700cf907300000d00000000000000", "hex"));
  writeFileSync(join(home, "c.RAR"), Buffer.from("526172211a0701003392b5e50a01050600050101808000", "hex"));
  writeFileSync(join(home, "d.zip"), readFileSync(join(fixtures, "clock-board.zip")));
  const result = await run("check", ".", "--json");
  assert.equal(result.code, 0, result.stdout);
  const [drawing, rar4, rar5, board] = result.json().map(({ check }) => check);
  assert.equal(drawing.kind, "archive");
  assert.equal(drawing.summary, "A ZIP archive with 2 files.");
  assert.deepEqual(drawing.entries, [{ name: "plan/outline.pdf", size: pdf.length }, { name: "plan/drill.dxf", size: dxf.length }]);
  for (const rar of [rar4, rar5]) {
    assert.equal(rar.kind, "archive");
    assert.equal(rar.summary, "The RAR archive is readable; its contents are checked by the factory.");
    assert.equal(rar.entries, undefined);
  }
  assert.equal(board.kind, "gerber");
  assert.equal(board.summary, "A 2-layer board, 50 × 30 mm, with 7 Gerber and drill files.");
});

test("Archive checks reject unsafe names, encryption, broken files and oversized contents", async (t) => {
  const { home, run } = workspace(t);
  const encrypted = zipOf([["drawing.pdf", "data"]]);
  encrypted[6] |= 1;
  encrypted[encrypted.indexOf("PK\x01\x02") + 8] |= 1;
  const wrongSize = zipOf([["drawing.pdf", "data".repeat(10000)]]);
  wrongSize.writeUInt32LE(1, wrongSize.indexOf("PK\x01\x02") + 24);
  const excessive = zipOf([["drawing.pdf", "data"]]);
  excessive.writeUInt32LE(65 * 1024 * 1024, excessive.indexOf("PK\x01\x02") + 24);
  const unsafe = "The ZIP contains an unsafe path. Use relative paths without backslashes or parent folders.";
  const cases = [
    ["broken.zip", "broken", "The file is not a zip archive, or it is damaged."],
    ["bad.rar", Buffer.from("526172211a0701", "hex"), "The file has no RAR 4 or RAR 5 signature. Make a new RAR or ZIP."],
    ["escape.zip", zipOf([["plan/../../drawing.pdf", "data"]]), unsafe],
    ["windows.zip", zipOf([["..\\drawing.pdf", "data"]]), unsafe],
    ["encrypted.zip", encrypted, "drawing.pdf is encrypted. Make the zip without a password."],
    ["size.zip", wrongSize, "A ZIP entry has the wrong size. Make a new ZIP from the original files."],
    ["large.zip", excessive, "The ZIP exceeds 64 MB when unpacked. Include fewer or smaller files."],
    ["many.zip", zipOf(Array.from({ length: 301 }, (_, i) => [i + ".pdf", "data"])), "The ZIP has more than 300 entries. Include at most 300 files and folders."],
  ];
  for (const [name, bytes] of cases) writeFileSync(join(home, name), bytes);
  const result = await run("check", ...cases.map(([name]) => name), "--json");
  assert.equal(result.code, 1, result.stdout);
  assert.deepEqual(result.json().map(({ check }) => [check.kind, check.ok, check.problems]), cases.map(([, , message]) => ["archive", false, [message]]));
});
