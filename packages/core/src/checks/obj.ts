import { formatSize, measureMesh, meshFindings, round } from "./mesh";
import type { FileCheck } from "./types";
import { unpackBudget, zipEntries, zipRead } from "./zip";

export function checkImage(ext: string, b: Uint8Array): FileCheck {
  const png = ext === "png";
  const format = png ? "PNG" : "JPEG";
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const ok = png
    ? b.length >= 57 &&
      v.getUint32(0) === 0x89504e47 &&
      v.getUint32(4) === 0x0d0a1a0a &&
      v.getUint32(8) === 13 &&
      v.getUint32(12) === 0x49484452 &&
      v.getUint32(16) > 0 &&
      v.getUint32(20) > 0 &&
      v.getUint32(b.length - 8) === 0x49454e44
    : b.length > 20 && v.getUint16(0) === 0xffd8 && b[2] === 255 && v.getUint16(b.length - 2) === 0xffd9;
  return {
    kind: "image",
    format,
    ok,
    summary: format + " picture.",
    warnings: [],
    problems: ok ? [] : ["The picture is not a complete " + format + " file. Export the picture again."],
  };
}

const fail = (problem: string): FileCheck => ({
  ok: false,
  kind: "mesh",
  format: "OBJ",
  summary: "The OBJ could not be read.",
  warnings: [],
  problems: [problem],
});
const maxBytes = 24 * 1024 * 1024;
const maxCount = 500000;
interface Links {
  libraries: Set<string>;
  materials: Set<string>;
}

function* lines(bytes: Uint8Array) {
  const decoder = new TextDecoder();
  for (let start = 0; start < bytes.length; ) {
    let end = bytes.indexOf(10, start);
    if (end < 0) end = bytes.length;
    if (end - start > 65536) throw new Error("A line exceeds 65536 bytes. Split long faces into triangles.");
    const line = decoder.decode(bytes.subarray(start, end)).split("#", 1)[0].trim();
    if (line) yield line.split(/\s+/);
    start = end + 1;
  }
}

export function checkObj(bytes: Uint8Array, links?: Links): FileCheck {
  if (bytes.length > maxBytes) return fail("The OBJ exceeds 24 MB. Simplify the mesh and export the part again.");
  const positions = new Float64Array(Math.min(maxCount, Math.ceil(bytes.length / 7)) * 3);
  const indices = new Uint32Array(Math.min(maxCount, Math.ceil(bytes.length / 2)) * 3);
  let n = 0,
    t = 0,
    uv = 0,
    normal = 0,
    material = "";
  for (const [op, ...fields] of lines(bytes)) {
    if (op === "mtllib") links?.libraries.add(fields.join(" "));
    if (op === "usemtl") material = fields.join(" ");
    if (op === "v" || op === "vt" || op === "vn") {
      if (fields.length < (op === "vt" ? 2 : 3) || !fields.every((x) => Number.isFinite(Number(x))))
        return fail("An OBJ coordinate is missing or not finite. Export the mesh with finite coordinates.");
      if (op === "vt") uv++;
      else if (op === "vn") normal++;
      else {
        if (n >= maxCount) return fail("The OBJ exceeds 500,000 vertices. Simplify the mesh.");
        positions.set(fields.slice(0, 3).map(Number), 3 * n++);
      }
    }
    if (op !== "f") continue;
    if (fields.length < 3) return fail("An OBJ face needs at least three vertices. Export the mesh again.");
    if (links) links.materials.add(material);
    let first = 0,
      prev = 0;
    for (const [i, corner] of fields.entries()) {
      const refs = corner.split("/");
      if (links && !refs[1]) return fail("An OBJ face has no texture coordinates. Export the mesh with UV coordinates.");
      if (refs.length > 3) return fail("An OBJ face has an invalid corner. Export the mesh again.");
      let vertex = 0;
      for (const [j, ref] of refs.entries()) {
        if (j === 1 && !ref && refs.length === 3) continue;
        const count = [n, uv, normal][j],
          index = Number(ref);
        if (!/^-?\d+$/.test(ref) || !index || Math.abs(index) > count)
          return fail("An OBJ face refers to a missing vertex, texture coordinate or normal. Export the mesh again.");
        if (!j) vertex = index < 0 ? count + index : index - 1;
      }
      if (!i) first = vertex;
      if (i >= 2) {
        if (t >= maxCount) return fail("The OBJ exceeds 500,000 triangles. Simplify the mesh.");
        indices.set([first, prev, vertex], 3 * t++);
      }
      prev = vertex;
    }
  }
  const mesh = measureMesh(positions.subarray(0, n * 3), indices.subarray(0, t * 3));
  const { size, volumeCm3, problems, warnings } = meshFindings(mesh, 1);
  if (!mesh.finite || !Number.isFinite(volumeCm3) || !size.every(Number.isFinite)) return fail(problems[0]);
  return {
    ok: !problems.length,
    kind: "mesh",
    format: links ? "Textured OBJ" : "OBJ",
    color: !!links,
    summary: "OBJ with " + t + " triangles, " + formatSize(size) + ".",
    problems,
    warnings,
    triangles: t,
    closed: !mesh.openEdges && t > 0,
    sizeMm: size.map((x) => round(x, 2)),
    volumeCm3: round(volumeCm3, 3),
    units: "mm",
  };
}

export async function textureZip(bytes: Uint8Array) {
  let entries;
  try {
    entries = zipEntries(bytes);
  } catch {
    return;
  }
  const models = entries.filter((e) => /\.obj$/i.test(e.name));
  if (!models.length && !entries.some((e) => /\.mtl$/i.test(e.name))) return;
  if (models.length !== 1) return fail("Put one OBJ with the MTL and PNG textures in the ZIP.");
  const files = new Map(entries.map((e) => [e.name, e]));
  if (files.size !== entries.length || entries.some((e) => /(^\/|\\|(^|\/)\.\.?\/|:)/.test(e.name)))
    return fail("Use unique relative paths inside the texture ZIP.");
  const budget = unpackBudget();
  const links: Links = { libraries: new Set(), materials: new Set() };
  const model = models[0];
  const result = checkObj(await zipRead(bytes, model, maxBytes, budget), links);
  if (!result.ok) return result;
  const textures = new Map<string, string>();
  const relative = (file: string, name: string) => file.slice(0, file.lastIndexOf("/") + 1) + name.replace(/^\.\//, "");
  for (const name of links.libraries) {
    const lib = files.get(relative(model.name, name));
    if (!lib || !/\.mtl$/i.test(name)) return fail("Include the MTL named by the OBJ in the ZIP.");
    let key = "";
    for (const [op, ...values] of lines(await zipRead(bytes, lib, 1024 * 1024, budget))) {
      if (op === "newmtl") key = values.join(" ");
      if (op === "map_Kd" && key) textures.set(key, relative(lib.name, values.join(" ")));
    }
  }
  const seen = new Set<string>();
  for (const key of links.materials) {
    const path = textures.get(key);
    const entry = path && files.get(path);
    if (!entry || !path || !/\.png$/i.test(path)) return fail("Include a PNG texture linked by map_Kd for every OBJ material.");
    if (!seen.has(path) && !checkImage("png", await zipRead(bytes, entry, undefined, budget)).ok)
      return fail("A texture is not a complete PNG. Export the picture again.");
    seen.add(path);
  }
  return result;
}
