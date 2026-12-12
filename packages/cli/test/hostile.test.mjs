import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { workspace } from "./helpers.mjs";

const encode = (text) => Buffer.from(text);

/** ZIP archives for malformed headers and compressed input. With `shared`, every entry points to the data of the first entry; `offsets` replaces the local-header offsets. */
function zipOf(files, options = {}) {
  const parts = [];
  const compressed = [];
  const central = [];
  const offsets = [];
  let at = 0;
  const header = (size, fill) => {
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
    const data = deflateRawSync(text);
    compressed.push(data.length);
    offsets.push(at);
    parts.push(
      header(30, (v) => {
        v.setUint32(0, 0x04034b50, true);
        v.setUint16(4, 20, true);
        v.setUint16(8, 8, true);
        v.setUint32(14, crc32(text), true);
        v.setUint32(18, data.length, true);
        v.setUint32(22, Buffer.byteLength(text), true);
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
    const source = options.shared ? files[0][1] : text;
    central.push(
      header(46, (v) => {
        v.setUint32(0, 0x02014b50, true);
        v.setUint16(4, 20, true);
        v.setUint16(6, 20, true);
        v.setUint16(10, 8, true);
        v.setUint32(16, crc32(source), true);
        v.setUint32(20, compressed[options.shared ? 0 : i], true);
        v.setUint32(24, Buffer.byteLength(source), true);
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
  return Buffer.concat([...parts, ...central, end]);
}

const outline = "%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.1*%\nD10*\nX0Y0D02*\nX50000000Y0D01*\nX50000000Y30000000D01*\nX0Y30000000D01*\nX0Y0D01*\nM02*\n";

async function checkFile(t, name, bytes, material) {
  const { home, run } = workspace(t);
  writeFileSync(join(home, name), bytes);
  const result = await run("check", name, ...(material ? ["--material", material] : []), "--json");
  const [{ check }] = result.json();
  assert.equal(result.code, check.ok ? 0 : 1, result.stderr);
  return check;
}

const tetrahedron = "v 0 0 0\nv 12 0 0\nv 0 12 0\nv 0 0 12\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf -2 -4 -1\n";

test("OBJ faces, coordinates and material limits", async t => {
  const check = await checkFile(t, "part.obj", tetrahedron, "Resin (SLA)");
  assert.deepEqual(check.problems, []);
  assert.equal(check.volumeCm3, 0.288);
  for (const bad of ["NaN", "Infinity", "1e500"])
    assert.deepEqual((await checkFile(t, "bad.obj", tetrahedron.replace("12", bad))).problems, ["An OBJ coordinate is missing or not finite. Export the mesh with finite coordinates."]);
  assert.deepEqual((await checkFile(t, "bad.obj", tetrahedron.replace("-4", "-5"))).problems, ["An OBJ face refers to a missing vertex, texture coordinate or normal. Export the mesh again."]);
  assert.deepEqual((await checkFile(t, "part.obj", tetrahedron, "PLA (FDM)")).problems, ["The part measures 12 × 12 × 12 mm. For PLA (FDM), use at least 30 × 30 × 10 mm (rule print.size.min)."]);
  assert.deepEqual((await checkFile(t, "part.obj", tetrahedron, "PAC")).problems, ["Nylon PAC needs a color 3MF. Assign colors to the model and export the part again."]);
});

test("The factory profile distinguishes build volumes and minimum sizes by material", async t => {
  const part = (material, length) => checkFile(t, "part.obj", tetrahedron.replace("12", String(length)), material);
  assert.deepEqual((await part("Nylon, white (SLS)", 550)).problems, []);
  assert.deepEqual((await part("Nylon, white B (SLS)", 550)).problems, ["The part measures 550 × 12 × 12 mm. For Nylon, white B (SLS), use at most 400 × 350 × 350 mm (rule print.size.max)."]);
  assert.deepEqual((await part("Stainless steel 316L (BJ)", 101)).problems, ["The part measures 101 × 12 × 12 mm. For Stainless steel 316L (BJ), use at most 100 × 100 × 100 mm (rule print.size.max)."]);
  assert.deepEqual((await part("TPU (FDM)", 30)).problems, []);
});

test("The texture ZIP resolves the material, UVs and PNG by relative path", async t => {
  const obj = "mtllib part.mtl\nusemtl Blue\nvt 0 0\n" + tetrahedron.replace(/^f .+$/gm, line => line.replace(/-?\d+/g, "$&/1"));
  const files = [["part.obj", obj], ["part.mtl", "newmtl Blue\nmap_Kd img/blue.png"]];
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const check = data => checkFile(t, "part.zip", zipOf(data), "Full-color resin (WJP)");
  assert.deepEqual((await check([...files, ["img/blue.png", png]])).problems, []);
  assert.deepEqual((await check(files)).problems, ["Include a PNG texture linked by map_Kd for every OBJ material."]);
  assert.deepEqual((await check([...files, ["img/blue.png", "broken"]])).problems, ["A texture is not a complete PNG. Export the picture again."]);
});

test("Nylon PAC needs an assigned 3MF color", async t => {
  const vertices = [[0,0,0],[12,0,0],[0,12,0],[0,0,12]].map(([x,y,z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join("");
  const faces = [[0,2,1],[0,1,3],[1,2,3],[2,0,3]].map(([a,b,c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join("");
  const model = `<model xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02"><resources><m:colorgroup id="2"><m:color color="#ff0000"/></m:colorgroup><object id="1" pid="2" pindex="0"><mesh><vertices>${vertices}</vertices><triangles>${faces}</triangles></mesh></object></resources><build><item objectid="1"/></build></model>`;
  const check = xml => checkFile(t, "part.3mf", zipOf([["3D/3dmodel.model", xml]]), "Nylon PAC (MJF)");
  assert.deepEqual((await check(model)).problems, []);
  const textured = model.replace(/<m:colorgroup.*<\/m:colorgroup>/, '<m:texture2d id="3" path="/3D/red.png" contenttype="image/png"/><m:texture2dgroup id="2" texid="3"><m:tex2coord u="0" v="0"/></m:texture2dgroup>');
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  assert.deepEqual((await checkFile(t, "part.3mf", zipOf([["3D/3dmodel.model", textured], ["3D/red.png", png]]), "PAC")).problems, []);
  assert.deepEqual((await check(textured)).problems, ["Nylon PAC needs a color 3MF. Assign colors to the model and export the part again."]);
  assert.deepEqual((await check(model.replace('pid="2"', 'pid="9"'))).problems, ["Nylon PAC needs a color 3MF. Assign colors to the model and export the part again."]);
});

async function problems(t, name, bytes) {
  const check = await checkFile(t, name, bytes);
  assert.equal(check.ok, false, check.summary);
  return check.problems.join(" ");
}

test("zip entries that share one local header are refused", async (t) => {
  const bytes = zipOf(
    [
      ["board.gko", outline],
      ["board.gtl", ""],
      ["board.gbl", ""],
    ],
    { shared: true },
  );
  assert.match(await problems(t, "board.zip", bytes), /share their data/);
});

test("a zip entry that points past the end of the file is refused", async (t) => {
  const bytes = zipOf(
    [
      ["board.gko", outline],
      ["board.gtl", outline],
    ],
    { offsets: [0, 1_000_000] },
  );
  assert.match(await problems(t, "board.zip", bytes), /board\.gtl is damaged: it points past the end of the file/);
});

test("a zip with more than 2,000 files is refused", async (t) => {
  const files = Array.from({ length: 2_001 }, (_, i) => [`f${i}.gtl`, ""]);
  assert.match(await problems(t, "board.zip", zipOf(files)), /holds 2,001 files.*at most 2,000 files/);
});

test("a Gerber outline with more than 200,000 commands is refused", async (t) => {
  const bytes = zipOf([
    ["board.gko", outline + "D*".repeat(200_001)],
    ["board.gtl", outline],
  ]);
  assert.match(await problems(t, "board.zip", bytes), /outline layer has more than 200,000 commands/);
});

test("a 3MF that places objects in 7 levels of 10 components is refused", async (t) => {
  let xml =
    '<model unit="millimeter"><resources><object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>';
  for (let level = 2; level <= 8; level++) xml += `<object id="${level}">${`<component objectid="${level - 1}"/>`.repeat(10)}</object>`;
  xml += '</resources><build><item objectid="8"/></build></model>';
  const message = await problems(t, "part.3mf", zipOf([["3D/3dmodel.model", xml]]));
  assert.match(message, /places more than 100,000 objects and components/);
});

test("a 3MF object that contains itself is refused", async (t) => {
  const xml = `<model unit="millimeter"><resources><object id="1">${'<component objectid="1"/>'.repeat(10)}</object></resources><build><item objectid="1"/></build></model>`;
  assert.match(await problems(t, "part.3mf", zipOf([["3D/3dmodel.model", xml]])), /contains itself through its components/);
});

test("a 3MF that places more than 2,000,000 triangles is refused", async (t) => {
  const mesh = `<mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles>${'<triangle v1="0" v2="1" v3="2"/>'.repeat(1_000)}</triangles></mesh>`;
  const xml = `<model unit="millimeter"><resources><object id="1">${mesh}</object><object id="2">${'<component objectid="1"/>'.repeat(2_001)}</object></resources><build><item objectid="2"/></build></model>`;
  const message = await problems(t, "part.3mf", zipOf([["3D/3dmodel.model", xml]]));
  assert.match(message, /places more than 2,000,000 triangles/);
});

test("a 3MF with many open object tags reads fast", async (t) => {
  const xml = `<model><build><item objectid="1"/></build>${'<object id="1">'.repeat(40_000)}`;
  await checkFile(t, "part.3mf", zipOf([["3D/3dmodel.model", xml]]));
});

test("a STEP file with many open points reads fast", async (t) => {
  const text = `ISO-10303-21;\nHEADER;\nDATA;\n#9=MANIFOLD_SOLID_BREP('',#1);\n${"#1=CARTESIAN_POINT(".repeat(20_000)}\nEND-ISO-10303-21;\n`;
  await checkFile(t, "part.step", encode(text));
});

test("a PDF with many page trees reads fast", async (t) => {
  await checkFile(t, "drawing.pdf", encode(`%PDF-1.4\n${"/Type/Pages".repeat(40_000)}\n%%EOF`));
  await checkFile(t, "drawing.pdf", encode(`%PDF-1.4\n${"/Count 1 ".repeat(50_000)}\n%%EOF`));
});

test("a DXF file with more than 4,000,000 lines is refused", async (t) => {
  const message = await problems(t, "panel.dxf", new Uint8Array(4_100_000).fill(10));
  assert.match(message, /more than 4,000,000 lines/);
});

test("CSV files beyond the size, row and field limits are refused", async (t) => {
  assert.match(await problems(t, "bom.csv", new Uint8Array(16 * 1024 * 1024 + 1).fill(0x2c)), /larger than 16 MB/);
  assert.match(await problems(t, "bom.csv", encode("a\n".repeat(100_001))), /more than 100,000 rows/);
  assert.match(await problems(t, "bom.csv", "a,".repeat(1_000_001)), /more than 1,000,000 fields/);
});

test("A BOM counts 19,980,000 components from ranges", async (t) => {
  const bom = await checkFile(t, "bom.csv", encode(`Designator,Value\n"${"R1-R999 ".repeat(20_000)}",10k\n`));
  assert.equal(bom.components, 19_980_000);
});

test("Gerber layers share an unpack limit and a command limit", async (t) => {
  const layer = "A".repeat(16 * 1024 * 1024);
  const archive = zipOf([["board.gko", outline], ...["gtl", "gbl", "gto", "gbo"].map((ext) => ["board." + ext, layer])]);
  assert.match(await problems(t, "board.zip", archive), /larger than 64 MB together when unpacked/);
  const commands = "D*".repeat(2_000_001);
  assert.match(await problems(t, "board.zip", zipOf([["board.gko", outline], ["board.gtl", commands], ["board.gbl", commands]])), /more than 4,000,000 commands together/);
});

test("The board profile checks drill sizes, the outline and copper lines", async (t) => {
  const archive = zipOf([
    ["board.gko", outline.replaceAll("50000000", "700000000").replaceAll("30000000", "650000000")],
    ["board.gtl", outline.replace("0.1", "0.08")], ["board.gbl", "A".repeat(200_000)],
    ["board-PTH.drl", "M48\nMETRIC\nT1C0.100\n%\n" + "FORMAT={".repeat(60_000)],
    ["board-NPTH.drl", "M48\nMETRIC\nT1C0.400\n%\n"],
  ]);
  const check = await checkFile(t, "board.zip", archive);
  for (const id of ["pcb.hole.size", "pcb.hole.npth", "pcb.size.max"]) assert.ok(check.problems.some((p) => p.startsWith("Rule " + id + " ")), check.problems.join(" "));
  assert.ok(check.warnings.some((w) => w.startsWith("Rule pcb.track.width ")), check.warnings.join(" "));
});

test("Gerber checks recognize drill file names and ignore text reports", async (t) => {
  const { home, run } = workspace(t);
  const drills = ["board-PTH.drl", "board-NPTH.drl", "Board-Plated.TXT", "Board-NonPlated.TXT", "Board-RoundHoles-Plated.TXT", "NC Drill/drill_1_16.xln"];
  const names = [...drills, "Board.TXT", "readme.txt", "Board-Report.TXT"];
  const files = names.map((name, i) => {
    const file = i + ".zip";
    writeFileSync(join(home, file), zipOf([["board.gko", outline], ["board.gtl", outline], ["board.gbl", outline], [name, "M48\nINCH,LZ\nT1C0.0118\n%\n"]]));
    return file;
  });
  const result = await run("check", ...files, "--json");
  assert.deepEqual(result.json().map(({ check }) => check.drill), names.map((name) => drills.includes(name)));
});

test("Gerber and STEP coordinates must be finite", async (t) => {
  const archive = zipOf([["board.gko", outline.replace("50000000", "9".repeat(400))], ["board.gtl", outline]]);
  assert.equal(await problems(t, "board.zip", archive), "The board outline has an invalid coordinate. Export the outline again.");
  const step = "ISO-10303-21;HEADER;ENDSEC;DATA;#1=MANIFOLD_SOLID_BREP('',#2);#3=CARTESIAN_POINT('',(1.,1E999,0.));#4=VERTEX_POINT('',#3);ENDSEC;END-ISO-10303-21;";
  assert.equal(await problems(t, "part.step", step), "A STEP coordinate or radius is outside the numeric range. Check the dimensions and export the part again.");
});
