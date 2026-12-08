import type { FileCheck } from "./types";
import { formatSize, measureMesh, meshFindings, round, type MeshMeasures } from "./mesh";
import { ZipError, zipEntries, zipRead } from "./zip";

/**
 * 3MF: a zip with one or more XML model parts. The build lists the objects to make; an object is a
 * mesh or a set of components that point to other objects, also in other model parts (the
 * production extension that slicers use). Each instance is placed with its transform, and the unit
 * of the model scales every coordinate.
 */

const unitScale: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const unitNames: Record<string, string> = { micron: "µm", millimeter: "mm", centimeter: "cm", inch: "inch", foot: "ft", meter: "m" };

type Matrix = number[]; // 12 numbers: the 3MF 3 × 4 matrix m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32.
const identity: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function multiply(a: Matrix, b: Matrix): Matrix {
  // A point p is placed as p·A, then ·B: the 3MF convention of row vectors.
  const r: Matrix = new Array(12).fill(0);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      let sum = row === 3 ? b[9 + col] : 0;
      for (let k = 0; k < 3; k++) sum += a[row * 3 + k] * b[k * 3 + col];
      r[row * 3 + col] = sum;
    }
  }
  return r;
}

const attr = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`).exec(attrs)?.[1];
const parseMatrix = (text: string | undefined): Matrix => {
  const values = text?.trim().split(/\s+/).map(Number);
  return values?.length === 12 && values.every(Number.isFinite) ? values : identity;
};

interface ModelObject {
  mesh?: { positions: Float64Array; indices: Uint32Array; measures: MeshMeasures };
  components: { path: string; id: string; transform: Matrix }[];
}

function parseModel(path: string, xml: string, objects: Map<string, ModelObject>) {
  for (const match of xml.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)) {
    const id = attr(match[1], "id");
    if (!id) continue;
    const body = match[2];
    const object: ModelObject = { components: [] };
    const meshXml = /<mesh\b[\s\S]*?<\/mesh>/.exec(body)?.[0];
    if (meshXml) {
      const positions: number[] = [];
      for (const v of meshXml.matchAll(/<vertex\b([^>]*?)\/?>/g))
        positions.push(Number(attr(v[1], "x")), Number(attr(v[1], "y")), Number(attr(v[1], "z")));
      const indices: number[] = [];
      const count = positions.length / 3;
      for (const t of meshXml.matchAll(/<triangle\b([^>]*?)\/?>/g)) {
        const tri = [attr(t[1], "v1"), attr(t[1], "v2"), attr(t[1], "v3")].map(Number);
        if (tri.every((i) => Number.isInteger(i) && i >= 0 && i < count)) indices.push(...tri);
      }
      const p = Float64Array.from(positions);
      const ix = Uint32Array.from(indices);
      object.mesh = { positions: p, indices: ix, measures: measureMesh(p, ix) };
    }
    for (const c of body.matchAll(/<component\b([^>]*?)\/?>/g)) {
      const target = attr(c[1], "objectid");
      if (target) object.components.push({ path: attr(c[1], "p:path") ?? path, id: target, transform: parseMatrix(attr(c[1], "transform")) });
    }
    objects.set(`${path}#${id}`, object);
  }
}

export async function check3mf(bytes: Uint8Array): Promise<FileCheck> {
  let entries;
  try {
    entries = zipEntries(bytes);
  } catch (error) {
    return fail(error instanceof ZipError ? error.message : "The file is not a 3MF file.");
  }
  const models = entries.filter((e) => e.name.toLowerCase().endsWith(".model"));
  if (!models.length) return fail("The 3MF file has no 3D model part. Export the part as 3MF again.");
  const decoder = new TextDecoder();
  const objects = new Map<string, ModelObject>();
  let rootPath = "";
  let rootXml = "";
  for (const entry of models) {
    const xml = decoder.decode(await zipRead(bytes, entry));
    const path = `/${entry.name.replace(/^\//, "")}`;
    parseModel(path, xml, objects);
    // The root model is the one with the build; slicers keep their objects in other parts.
    if (/<build\b/.test(xml) && (!rootXml || path.toLowerCase() === "/3d/3dmodel.model")) {
      rootPath = path;
      rootXml = xml;
    }
  }
  if (!rootXml) return fail("The 3MF file has no build: it does not say which objects to make.");
  const unit = (/<model\b[^>]*\bunit\s*=\s*"(\w+)"/.exec(rootXml)?.[1] ?? "millimeter").toLowerCase();
  const scale = unitScale[unit] ?? 1;

  const instances: { mesh: NonNullable<ModelObject["mesh"]>; transform: Matrix }[] = [];
  const place = (key: string, transform: Matrix, depth: number) => {
    const object = objects.get(key);
    if (!object || depth > 8) return;
    if (object.mesh) instances.push({ mesh: object.mesh, transform });
    for (const c of object.components) place(`${c.path}#${c.id}`, multiply(c.transform, transform), depth + 1);
  };
  for (const item of rootXml.matchAll(/<item\b([^>]*?)\/?>/g)) {
    const id = attr(item[1], "objectid");
    if (id) place(`${attr(item[1], "p:path") ?? rootPath}#${id}`, parseMatrix(attr(item[1], "transform")), 0);
  }
  if (!instances.length) return fail("The build of the 3MF file has no mesh. Export the part as 3MF again.");

  // Each placed mesh is measured with its transform; holes and bad faces come from the mesh itself.
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let volume = 0;
  let triangles = 0;
  let openEdges = 0;
  let sharedEdges = 0;
  let finite = true;
  for (const { mesh, transform: m } of instances) {
    const p = mesh.positions;
    const placed = new Float64Array(p.length);
    for (let i = 0; i < p.length; i += 3) {
      for (let a = 0; a < 3; a++) placed[i + a] = p[i] * m[a] + p[i + 1] * m[3 + a] + p[i + 2] * m[6 + a] + m[9 + a];
    }
    const measured = measureMesh(placed, mesh.indices);
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], measured.min[a]);
      max[a] = Math.max(max[a], measured.max[a]);
    }
    volume += Math.abs(measured.volume);
    triangles += measured.triangles;
    openEdges += mesh.measures.openEdges;
    sharedEdges += mesh.measures.sharedEdges;
    finite &&= measured.finite;
  }
  const total: MeshMeasures = { triangles, min: min as never, max: max as never, volume, openEdges, sharedEdges, finite };
  const { problems, warnings, size, volumeCm3 } = meshFindings(total, scale);
  const parts = instances.length;
  return {
    ok: problems.length === 0,
    kind: "mesh",
    format: "3MF",
    summary: problems.length
      ? `3MF with ${parts} ${parts === 1 ? "part" : "parts"} and ${triangles.toLocaleString("en")} triangles.`
      : `3MF with ${parts} ${parts === 1 ? "part" : "parts"}, ${formatSize(size)}, ${round(volumeCm3, 2)} cm³ of material.`,
    problems,
    warnings,
    sizeMm: size.map((v) => round(v, 2)),
    volumeCm3: round(volumeCm3, 3),
    triangles,
    closed: openEdges === 0 && triangles > 0,
    parts,
    units: unitNames[unit] ?? unit,
  };
}

function fail(problem: string): FileCheck {
  return { ok: false, kind: "mesh", format: "3MF", summary: "The file could not be read as a 3MF model.", problems: [problem], warnings: [] };
}
