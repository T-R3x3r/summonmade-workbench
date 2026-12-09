import type { FileCheck } from "./types";
import { formatSize, measureMesh, meshFindings, round, type MeshMeasures } from "./mesh";
import { maxUnpackedBytes, unpackBudget, ZipError, zipEntries, zipRead } from "./zip";

/**
 * 3MF: a zip with one or more XML model parts. The build lists the objects to make; an object is a
 * mesh or a set of components that point to other objects, also in other model parts (the
 * production extension that slicers use). Each instance is placed with its transform, and the unit
 * of the model scales every coordinate.
 *
 * The reader reads each tag of a model part once, in order, so the time grows with the length of the
 * part. Limits on the triangles and on the placed objects refuse files that are small but expand to
 * very many triangles.
 */

/** The most vertices and the most triangles that the model parts of one 3MF can have together. */
export const max3mfMeshSize = 2_000_000;

/** The most placed objects and components in the build of one 3MF, with each repeat of a shared object. */
export const maxPlacements = 100_000;

/** The most triangles that the build of one 3MF can place, with each repeat of a shared mesh. */
export const maxPlacedTriangles = 2_000_000;

/** The deepest chain of components that the build follows. */
const maxDepth = 8;

class ModelError extends Error {}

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

const parseMatrix = (text: string | undefined): Matrix => {
  const values = text?.trim().split(/\s+/).map(Number);
  return values?.length === 12 && values.every(Number.isFinite) ? values : identity;
};

const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13;

/**
 * The values of the named attributes in the attribute text of a tag, in the order of `names`. The
 * text is read once from start to end; a value without its closing quote ends the read.
 */
function attributes(text: string, names: readonly string[]): (string | undefined)[] {
  const values: (string | undefined)[] = new Array(names.length);
  const n = text.length;
  let at = 0;
  while (at < n) {
    while (at < n && isSpace(text.charCodeAt(at))) at++;
    const nameStart = at;
    while (at < n && text[at] !== "=" && !isSpace(text.charCodeAt(at))) at++;
    const name = text.slice(nameStart, at);
    while (at < n && isSpace(text.charCodeAt(at))) at++;
    if (text[at] !== "=") {
      at++;
      continue;
    }
    at++;
    while (at < n && isSpace(text.charCodeAt(at))) at++;
    const quote = text[at];
    if (quote !== '"' && quote !== "'") continue;
    const end = text.indexOf(quote, at + 1);
    if (end < 0) break;
    const index = names.indexOf(name);
    if (index >= 0 && values[index] === undefined) values[index] = text.slice(at + 1, end);
    at = end + 1;
  }
  return values;
}

/** Coordinates that grow in a typed array. */
class Coordinates {
  length = 0;
  private data = new Float64Array(96);
  push(value: number) {
    if (this.length === this.data.length) {
      const next = new Float64Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = value;
  }
  values() {
    return this.data.subarray(0, this.length);
  }
}

/** Vertex numbers that grow in a typed array. */
class Corners {
  length = 0;
  private data = new Uint32Array(96);
  push(value: number) {
    if (this.length === this.data.length) {
      const next = new Uint32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = value;
  }
  values() {
    return this.data.subarray(0, this.length);
  }
}

interface ModelObject {
  mesh?: { positions: Float64Array; indices: Uint32Array; measures: MeshMeasures };
  components: { path: string; id: string; transform: Matrix }[];
}

/** What the reading of the model parts of one 3MF found so far. */
interface ModelRead {
  objects: Map<string, ModelObject>;
  vertices: number;
  triangles: number;
}

/** What one model part holds besides its objects: the unit, the build and its items, each keyed by path and id. */
interface ModelPart {
  unit?: string;
  build: boolean;
  items: { key: string; transform: Matrix }[];
}

/**
 * Reads the objects of one model part into `read.objects`, keyed by path and id. Each tag is found
 * from the end of the tag before, so no part of the text is read twice.
 */
function parseModel(path: string, xml: string, read: ModelRead): ModelPart {
  const part: ModelPart = { build: false, items: [] };
  let object: { id: string; components: ModelObject["components"] } | null = null;
  // The first mesh of the open object: its state, its vertices and the vertex numbers of its triangles.
  let mesh: "none" | "open" | "done" = "none";
  let positions = new Coordinates();
  let corners = new Corners();

  for (let at = xml.indexOf("<"); at >= 0; ) {
    const close = xml.indexOf(">", at + 1);
    if (close < 0) break;
    const next = xml.indexOf("<", close + 1);
    const closing = xml.charCodeAt(at + 1) === 47;
    const nameStart = closing ? at + 2 : at + 1;
    let nameEnd = nameStart;
    while (nameEnd < close && !isSpace(xml.charCodeAt(nameEnd)) && xml.charCodeAt(nameEnd) !== 47) nameEnd++;
    const name = nameEnd - nameStart <= 16 ? xml.slice(nameStart, nameEnd) : "";
    const empty = !closing && xml.charCodeAt(close - 1) === 47;
    const attrs = () => xml.slice(nameEnd, empty ? close - 1 : close);

    if (closing) {
      if (name === "mesh" && mesh === "open") mesh = "done";
      else if (name === "object" && object) {
        const done: ModelObject = { components: object.components };
        if (mesh === "done") {
          const p = positions.values();
          const count = p.length / 3;
          let ix = corners.values();
          // Triangles that name a vertex that the mesh does not have are left out.
          if (ix.some((i) => i >= count)) {
            const kept = new Corners();
            for (let t = 0; t + 2 < ix.length; t += 3) {
              if (ix[t] >= count || ix[t + 1] >= count || ix[t + 2] >= count) continue;
              kept.push(ix[t]);
              kept.push(ix[t + 1]);
              kept.push(ix[t + 2]);
            }
            ix = kept.values();
          }
          done.mesh = { positions: p, indices: ix, measures: measureMesh(p, ix) };
        }
        read.objects.set(`${path}#${object.id}`, done);
        object = null;
      }
    } else if (name === "object") {
      // An object inside an object is not valid 3MF; its content counts for the outer object.
      if (!object) {
        const [id] = attributes(attrs(), ["id"]);
        if (id) {
          object = { id, components: [] };
          mesh = "none";
          if (empty) {
            read.objects.set(`${path}#${id}`, { components: [] });
            object = null;
          }
        }
      }
    } else if (object && name === "mesh") {
      if (mesh === "none" && !empty) {
        mesh = "open";
        positions = new Coordinates();
        corners = new Corners();
      }
    } else if (object && mesh === "open" && name === "vertex") {
      if (++read.vertices > max3mfMeshSize)
        throw new ModelError(`The 3MF has more than ${max3mfMeshSize.toLocaleString("en")} vertices. Simplify the model.`);
      const [x, y, z] = attributes(attrs(), ["x", "y", "z"]);
      positions.push(Number(x));
      positions.push(Number(y));
      positions.push(Number(z));
    } else if (object && mesh === "open" && name === "triangle") {
      const tri = attributes(attrs(), ["v1", "v2", "v3"]).map(Number);
      if (tri.every((i) => Number.isInteger(i) && i >= 0 && i < 2 ** 32)) {
        if (++read.triangles > max3mfMeshSize)
          throw new ModelError(`The 3MF has more than ${max3mfMeshSize.toLocaleString("en")} triangles. Simplify the model.`);
        for (const i of tri) corners.push(i);
      }
    } else if (object && name === "component") {
      const [target, componentPath, transform] = attributes(attrs(), ["objectid", "p:path", "transform"]);
      if (target) object.components.push({ path: componentPath ?? path, id: target, transform: parseMatrix(transform) });
    } else if (name === "model") {
      part.unit ??= attributes(attrs(), ["unit"])[0];
    } else if (name === "build") {
      part.build = true;
    } else if (name === "item") {
      const [id, itemPath, transform] = attributes(attrs(), ["objectid", "p:path", "transform"]);
      if (id) part.items.push({ key: `${itemPath ?? path}#${id}`, transform: parseMatrix(transform) });
    }
    at = next;
  }
  return part;
}

export async function check3mf(bytes: Uint8Array): Promise<FileCheck> {
  try {
    return await read3mf(bytes);
  } catch (error) {
    if (error instanceof ZipError || error instanceof ModelError) return fail(error.message);
    throw error;
  }
}

async function read3mf(bytes: Uint8Array): Promise<FileCheck> {
  let entries;
  try {
    entries = zipEntries(bytes);
  } catch (error) {
    return fail(error instanceof ZipError ? error.message : "The file is not a 3MF file.");
  }
  const models = entries.filter((e) => e.name.toLowerCase().endsWith(".model"));
  if (!models.length) return fail("The 3MF file has no 3D model part. Export the part as 3MF again.");
  const decoder = new TextDecoder();
  const read: ModelRead = { objects: new Map(), vertices: 0, triangles: 0 };
  // All model parts share one budget of unpacked bytes, and each part is read on its own.
  const budget = unpackBudget();
  let root: ModelPart | undefined;
  for (const entry of models) {
    const xml = decoder.decode(await zipRead(bytes, entry, maxUnpackedBytes, budget));
    const path = `/${entry.name.replace(/^\//, "")}`;
    const part = parseModel(path, xml, read);
    // The root model is the one with the build; slicers keep their objects in other parts.
    if (part.build && (!root || path.toLowerCase() === "/3d/3dmodel.model")) root = part;
  }
  if (!root) return fail("The 3MF file has no build: it does not say which objects to make.");
  const unit = (root.unit && /^\w+$/.test(root.unit) ? root.unit : "millimeter").toLowerCase();
  const scale = unitScale[unit] ?? 1;

  // The build is expanded before any measuring: each placed object counts, and the placed triangles too.
  const instances: { mesh: NonNullable<ModelObject["mesh"]>; transform: Matrix }[] = [];
  let placements = 0;
  let placedTriangles = 0;
  let placedVertices = 0;
  // The objects on the current chain of components; an object on its own chain is a cycle.
  const chain = new Set<string>();
  const place = (key: string, transform: Matrix, depth: number) => {
    const object = read.objects.get(key);
    if (!object || depth > maxDepth) return;
    if (chain.has(key)) throw new ModelError("An object of the 3MF contains itself through its components. Export the part as 3MF again.");
    if (++placements > maxPlacements)
      throw new ModelError(`The 3MF places more than ${maxPlacements.toLocaleString("en")} objects and components. Simplify the model, or place fewer copies.`);
    if (object.mesh) {
      placedTriangles += object.mesh.indices.length / 3;
      placedVertices += object.mesh.positions.length / 3;
      if (placedTriangles > maxPlacedTriangles)
        throw new ModelError(`The 3MF places more than ${maxPlacedTriangles.toLocaleString("en")} triangles. Simplify the model.`);
      if (placedVertices > maxPlacedTriangles)
        throw new ModelError(`The 3MF places more than ${maxPlacedTriangles.toLocaleString("en")} vertices. Simplify the model.`);
      instances.push({ mesh: object.mesh, transform });
    }
    chain.add(key);
    for (const c of object.components) place(`${c.path}#${c.id}`, multiply(c.transform, transform), depth + 1);
    chain.delete(key);
  };
  for (const item of root.items) place(item.key, item.transform, 0);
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
    const measured = measureMesh(placed, mesh.indices, false);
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
