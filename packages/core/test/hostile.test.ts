/**
 * Small hostile files: each one costs the readers too much time or memory, or reads data twice, unless
 * the readers keep to their limits. Each file must be refused with a clear message, or read fast.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkFile } from "@summonmade/workbench-core/checks";
import { drillSizes, thinnestLine } from "@summonmade/workbench-core/checks/board-rules";
import { parseCsv } from "@summonmade/workbench-core/checks/csv";
import * as zip from "@summonmade/workbench-core/checks/zip";

const encode = (text: string) => new TextEncoder().encode(text);

/**
 * A zip of stored (not compressed) files. With `shared`, every entry after the first points to the local header
 * and the data of the first entry. `offsets` replaces the local-header offsets in the central directory.
 */
function zipOf(files: [string, string][], options: { shared?: boolean; offsets?: number[] } = {}) {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  const offsets: number[] = [];
  let at = 0;
  const header = (size: number, fill: (view: DataView) => void) => {
    const bytes = new Uint8Array(size);
    fill(new DataView(bytes.buffer));
    return bytes;
  };
  files.forEach(([name, text], i) => {
    if (options.shared && i > 0) {
      offsets.push(offsets[0]);
      return;
    }
    const nameBytes = encode(name);
    const data = encode(text);
    offsets.push(at);
    parts.push(
      header(30, (v) => {
        v.setUint32(0, 0x04034b50, true);
        v.setUint16(4, 20, true);
        v.setUint32(18, data.length, true);
        v.setUint32(22, data.length, true);
        v.setUint16(26, nameBytes.length, true);
      }),
      nameBytes,
      data,
    );
    at += 30 + nameBytes.length + data.length;
  });
  const directory = at;
  files.forEach(([name, text], i) => {
    const nameBytes = encode(name);
    const size = options.shared ? encode(files[0][1]).length : encode(text).length;
    central.push(
      header(46, (v) => {
        v.setUint32(0, 0x02014b50, true);
        v.setUint16(4, 20, true);
        v.setUint16(6, 20, true);
        v.setUint32(20, size, true);
        v.setUint32(24, size, true);
        v.setUint16(28, nameBytes.length, true);
        v.setUint32(42, options.offsets?.[i] ?? offsets[i], true);
      }),
      nameBytes,
    );
    at += 46 + nameBytes.length;
  });
  const end = header(22, (v) => {
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, files.length, true);
    v.setUint16(10, files.length, true);
    v.setUint32(12, at - directory, true);
    v.setUint32(16, directory, true);
  });
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of all) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Runs `run` and fails when it takes longer than `ms` milliseconds. */
async function fast<T>(ms: number, run: () => T | Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await run();
  const took = performance.now() - start;
  assert.ok(took < ms, `took ${Math.round(took)} ms`);
  return result;
}

const outline = "%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.1*%\nD10*\nX0Y0D02*\nX50000000Y0D01*\nX50000000Y30000000D01*\nX0Y30000000D01*\nX0Y0D01*\nM02*\n";
const problems = async (name: string, bytes: Uint8Array) => {
  const check = await checkFile(name, bytes);
  assert.equal(check.ok, false, check.summary);
  return check.problems.join(" ");
};

test("zip entries that share one local header are refused", async () => {
  const bytes = zipOf(
    [
      ["board.gko", outline],
      ["board.gtl", ""],
      ["board.gbl", ""],
    ],
    { shared: true },
  );
  assert.match(await problems("board.zip", bytes), /share their data/);
});

test("a zip entry that points past the end of the file is refused", async () => {
  const bytes = zipOf(
    [
      ["board.gko", outline],
      ["board.gtl", outline],
    ],
    { offsets: [0, 1_000_000] },
  );
  assert.match(await problems("board.zip", bytes), /board\.gtl is damaged: it points past the end of the file/);
});

test("a zip with more than 2,000 files is refused", async () => {
  const files = Array.from({ length: 2_001 }, (_, i): [string, string] => [`f${i}.gtl`, ""]);
  assert.match(await problems("board.zip", zipOf(files)), /holds 2,001 files.*at most 2,000 files/);
});

test("the reads of one zip share one unpack budget", async () => {
  const bytes = zipOf([
    ["a.gtl", "A".repeat(600)],
    ["b.gtl", "B".repeat(600)],
  ]);
  const [a, b] = zip.zipEntries(bytes);
  const budget = zip.unpackBudget(1_000);
  assert.equal((await zip.zipRead(bytes, a, 1_000, budget)).length, 600);
  await assert.rejects(zip.zipRead(bytes, b, 1_000, budget), /larger than .* together when unpacked/);
});

test("a Gerber outline with more than 200,000 commands is refused", async () => {
  const bytes = zipOf([
    ["board.gko", outline + "D*".repeat(200_001)],
    ["board.gtl", outline],
  ]);
  assert.match(await problems("board.zip", bytes), /outline layer has more than 200,000 commands/);
});

test("the Gerber command budget stops the line check", () => {
  const copper = "%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.1*%\nD10*\nX0Y0D02*\nX1Y0D01*\nX2Y0D01*\nX3Y0D01*\nM02*\n";
  assert.throws(() => thinnestLine(copper, true, { left: 3 }), /Gerber files have more than [\d,]+ commands together/);
});

test("a Gerber layer of letters without asterisks reads fast", async () => {
  await fast(500, () => thinnestLine("A".repeat(200_000)));
});

test("a drill file with many open FORMAT braces reads fast", async () => {
  await fast(500, () => drillSizes("FORMAT={".repeat(60_000)));
});

test("a 3MF that places objects in 7 levels of 10 components is refused", async () => {
  let xml =
    '<model unit="millimeter"><resources><object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>';
  for (let level = 2; level <= 8; level++) xml += `<object id="${level}">${`<component objectid="${level - 1}"/>`.repeat(10)}</object>`;
  xml += '</resources><build><item objectid="8"/></build></model>';
  const message = await fast(2_000, () => problems("part.3mf", zipOf([["3D/3dmodel.model", xml]])));
  assert.match(message, /places more than 100,000 objects and components/);
});

test("a 3MF object that contains itself is refused", async () => {
  const xml = `<model unit="millimeter"><resources><object id="1">${'<component objectid="1"/>'.repeat(10)}</object></resources><build><item objectid="1"/></build></model>`;
  assert.match(await problems("part.3mf", zipOf([["3D/3dmodel.model", xml]])), /contains itself through its components/);
});

test("a 3MF that places more than 2,000,000 triangles is refused", async () => {
  const mesh = `<mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles>${'<triangle v1="0" v2="1" v3="2"/>'.repeat(1_000)}</triangles></mesh>`;
  const xml = `<model unit="millimeter"><resources><object id="1">${mesh}</object><object id="2">${'<component objectid="1"/>'.repeat(2_001)}</object></resources><build><item objectid="2"/></build></model>`;
  const message = await fast(2_000, () => problems("part.3mf", zipOf([["3D/3dmodel.model", xml]])));
  assert.match(message, /places more than 2,000,000 triangles/);
});

test("a 3MF with many open object tags reads fast", async () => {
  const xml = `<model><build><item objectid="1"/></build>${'<object id="1">'.repeat(40_000)}`;
  await fast(500, () => checkFile("part.3mf", zipOf([["3D/3dmodel.model", xml]])));
});

test("a STEP file with many open points reads fast", async () => {
  const text = `ISO-10303-21;\nHEADER;\nDATA;\n#9=MANIFOLD_SOLID_BREP('',#1);\n${"#1=CARTESIAN_POINT(".repeat(20_000)}\nEND-ISO-10303-21;\n`;
  await fast(500, () => checkFile("part.step", encode(text)));
});

test("a PDF with many page trees reads fast", async () => {
  await fast(500, () => checkFile("drawing.pdf", encode(`%PDF-1.4\n${"/Type/Pages".repeat(40_000)}\n%%EOF`)));
  await fast(500, () => checkFile("drawing.pdf", encode(`%PDF-1.4\n${"/Count 1 ".repeat(50_000)}\n%%EOF`)));
});

test("a DXF file with more than 4,000,000 lines is refused", async () => {
  const message = await fast(2_000, () => problems("panel.dxf", new Uint8Array(4_100_000).fill(10)));
  assert.match(message, /more than 4,000,000 lines/);
});

test("CSV files beyond the size, row and field limits are refused", async () => {
  assert.match(await problems("bom.csv", new Uint8Array(16 * 1024 * 1024 + 1).fill(0x2c)), /larger than 16 MB/);
  assert.match(await problems("bom.csv", encode("a\n".repeat(100_001))), /more than 100,000 rows/);
  assert.throws(() => parseCsv("a,".repeat(1_000_001), ","), /more than 1,000,000 fields/);
});

test("BOM ranges are counted, not listed", async () => {
  const bom = await fast(500, () => checkFile("bom.csv", encode(`Designator,Value\n"${"R1-R999 ".repeat(20_000)}",10k\n`)));
  assert.equal(bom.components, 19_980_000);
});
