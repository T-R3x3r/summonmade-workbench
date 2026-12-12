import { formatSize, type MeshMeasures, measureMesh, meshFindings, round } from "./mesh";
import { checkImage } from "./obj";
import type { FileCheck } from "./types";
import { maxUnpackedBytes, unpackBudget, ZipError, zipEntries, zipRead } from "./zip";

// Components can point to objects in other model parts: the production extension that slicers use.

/** Vertices, and triangles, of all model parts together. */
const max3mfMeshSize = 2_000_000;

/** With each repeat of a shared object, so that a small file cannot expand to very many triangles. */
const maxPlacements = 100_000;
const maxPlacedTriangles = 2_000_000;

const maxDepth = 8;

class ModelError extends Error {}

const unitScale: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const unitNames: Record<string, string> = { micron: "µm", millimeter: "mm", centimeter: "cm", inch: "inch", foot: "ft", meter: "m" };

/** The 3MF 3 × 4 matrix: m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32. */
type Matrix = number[];
const identity: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function multiply(a: Matrix, b: Matrix): Matrix {
  // 3MF uses row vectors: a point p is placed as p·A, then ·B.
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
  if (text === undefined) return identity;
  const values = text.trim().split(/\s+/, 13).map(Number);
  if (values.length !== 12 || !values.every(Number.isFinite)) throw new ModelError("A 3MF transform needs 12 finite numbers. Export the part again.");
  return values;
};

const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13;

/** The values in the order of `names`. The text is read once; a value without its closing quote ends the read. */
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

/** Numbers in a typed array that doubles when it is full. */
class Growing<A extends Float64Array | Uint32Array> {
  length = 0;
  constructor(
    private data: A,
    private readonly make: (size: number) => A,
  ) {}
  push(value: number) {
    if (this.length === this.data.length) {
      const next = this.make(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = value;
  }
  values() {
    return this.data.subarray(0, this.length) as A;
  }
}

const coordinates = () => new Growing(new Float64Array(96), (size) => new Float64Array(size));
const corners = () => new Growing(new Uint32Array(96), (size) => new Uint32Array(size));

interface ModelObject {
  mesh?: { color: boolean; positions: Float64Array; indices: Uint32Array; measures: MeshMeasures };
  components: { path: string; id: string; transform: Matrix }[];
}

interface ModelRead {
  objects: Map<string, ModelObject>;
  vertices: number;
  triangles: number;
  records: number;
}

interface ModelPart {
  unit?: string;
  build: boolean;
  items: { key: string; transform: Matrix }[];
}

function parseModel(path: string, xml: string, read: ModelRead, images: Set<string>): ModelPart {
  const part: ModelPart = { build: false, items: [] };
  const palettes = new Map<string, number>();
  const textures = new Set<string>();
  let palette: string | undefined;
  const colored = (pid?: string, index?: string) => !!pid && index !== undefined && /^\d+$/.test(index) && Number(index) < (palettes.get(pid) ?? 0);
  let object: { id: string; pid?: string; index?: string; color: boolean; components: ModelObject["components"] } | null = null;
  // The first mesh of the open object.
  let mesh: "none" | "open" | "done" = "none";
  let positions = coordinates();
  let indices = corners();

  for (let at = xml.indexOf("<"); at >= 0; ) {
    const close = xml.indexOf(">", at + 1);
    if (close < 0) break;
    const next = xml.indexOf("<", close + 1);
    const closing = xml.charCodeAt(at + 1) === 47;
    const nameStart = closing ? at + 2 : at + 1;
    let nameEnd = nameStart;
    while (nameEnd < close && !isSpace(xml.charCodeAt(nameEnd)) && xml.charCodeAt(nameEnd) !== 47) nameEnd++;
    const name = nameEnd - nameStart <= 48 ? xml.slice(nameStart, nameEnd).split(":").pop() : "";
    const empty = !closing && xml.charCodeAt(close - 1) === 47;
    const attrs = () => xml.slice(nameEnd, empty ? close - 1 : close);

    if (!closing && (name === "object" || name === "component" || name === "item") && ++read.records > maxPlacements * 2)
      throw new ModelError("The 3MF contains too many objects and references. Simplify the model.");
    if (!closing && name === "texture2d") {
      const [id, file] = attributes(attrs(), ["id", "path"]);
      if (id && file && images.has(file.startsWith("/") ? file : path.slice(0, path.lastIndexOf("/") + 1) + file)) textures.add(id);
    } else if (name === "texture2dgroup") {
      const [id, texture] = attributes(attrs(), ["id", "texid"]);
      palette = !closing && texture && textures.has(texture) ? id : undefined;
    } else if (!closing && name === "tex2coord" && palette) {
      const [u, v] = attributes(attrs(), ["u", "v"]);
      if (Number.isFinite(Number(u)) && Number.isFinite(Number(v))) palettes.set(palette, (palettes.get(palette) ?? 0) + 1);
    } else if (name === "colorgroup" || name === "basematerials") {
      palette = closing ? undefined : attributes(attrs(), ["id"])[0];
    } else if (!closing && palette && (name === "color" || name === "base")) {
      const value = attributes(attrs(), [name === "base" ? "displaycolor" : "color"])[0];
      if (value && /^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(value)) palettes.set(palette, (palettes.get(palette) ?? 0) + 1);
    }
    if (closing) {
      if (name === "mesh" && mesh === "open") mesh = "done";
      else if (name === "object" && object) {
        const done: ModelObject = { components: object.components };
        if (mesh === "done") {
          const p = positions.values();
          const count = p.length / 3;
          const ix = indices.values();
          if (ix.some((i) => i >= count)) throw new ModelError("A 3MF triangle refers to a missing vertex. Export the part again.");
          done.mesh = { color: object.color, positions: p, indices: ix, measures: measureMesh(p, ix) };
        }
        read.objects.set(`${path}#${object.id}`, done);
        object = null;
      }
    } else if (name === "object") {
      // An object inside an object is not valid 3MF; its content counts for the outer object.
      if (!object) {
        const [id, pid, index] = attributes(attrs(), ["id", "pid", "pindex"]);
        if (id) {
          object = { id, pid, index, color: false, components: [] };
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
        positions = coordinates();
        indices = corners();
      }
    } else if (object && mesh === "open" && name === "vertex") {
      if (++read.vertices > max3mfMeshSize) throw new ModelError(`The 3MF has more than ${max3mfMeshSize.toLocaleString("en")} vertices. Simplify the model.`);
      const [x, y, z] = attributes(attrs(), ["x", "y", "z"]);
      positions.push(Number(x));
      positions.push(Number(y));
      positions.push(Number(z));
    } else if (object && mesh === "open" && name === "triangle") {
      const [a, b, c, pid, p1] = attributes(attrs(), ["v1", "v2", "v3", "pid", "p1"]);
      object.color ||= colored(pid ?? object.pid, p1 ?? object.index);
      const tri = [a, b, c].map(Number);
      if (!tri.every((i) => Number.isInteger(i) && i >= 0 && i < 2 ** 32))
        throw new ModelError("A 3MF triangle has an invalid vertex number. Export the part again.");
      if (++read.triangles > max3mfMeshSize)
        throw new ModelError(`The 3MF has more than ${max3mfMeshSize.toLocaleString("en")} triangles. Simplify the model.`);
      for (const i of tri) indices.push(i);
    } else if (object && name === "component") {
      const [target, componentPath, transform] = attributes(attrs(), ["objectid", "p:path", "transform"]);
      if (!target) throw new ModelError("A 3MF component has no object number. Export the part again.");
      object.components.push({ path: componentPath ?? path, id: target, transform: parseMatrix(transform) });
    } else if (name === "model") {
      part.unit ??= attributes(attrs(), ["unit"])[0];
    } else if (name === "build") {
      part.build = true;
    } else if (name === "item") {
      const [id, itemPath, transform] = attributes(attrs(), ["objectid", "p:path", "transform"]);
      if (!id) throw new ModelError("A 3MF build item has no object number. Export the part again.");
      part.items.push({ key: `${itemPath ?? path}#${id}`, transform: parseMatrix(transform) });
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
  const read: ModelRead = { objects: new Map(), vertices: 0, triangles: 0, records: 0 };
  const budget = unpackBudget();
  const images = new Set<string>();
  for (const entry of entries) {
    const ext = /\.(png|jpe?g)$/i.exec(entry.name)?.[1];
    if (ext && checkImage(ext.toLowerCase(), await zipRead(bytes, entry, maxUnpackedBytes, budget)).ok)
      images.add("/" + entry.name.replace(/^\//, ""));
  }
  let root: ModelPart | undefined;
  for (const entry of models) {
    const xml = decoder.decode(await zipRead(bytes, entry, maxUnpackedBytes, budget));
    const path = `/${entry.name.replace(/^\//, "")}`;
    const part = parseModel(path, xml, read, images);
    // The root model is the one with the build; slicers keep their objects in other parts.
    if (part.build && (!root || path.toLowerCase() === "/3d/3dmodel.model")) root = part;
  }
  if (!root) return fail("The 3MF file has no build: it does not say which objects to make.");
  const unit = (root.unit && /^\w+$/.test(root.unit) ? root.unit : "millimeter").toLowerCase();
  if (!Object.hasOwn(unitScale, unit)) return fail("The 3MF uses an unknown unit. Export the part in millimetres.");
  const scale = unitScale[unit];

  const instances: { mesh: NonNullable<ModelObject["mesh"]>; transform: Matrix }[] = [];
  let placements = 0;
  let placedTriangles = 0;
  let placedVertices = 0;
  const chain = new Set<string>();
  const place = (key: string, transform: Matrix, depth: number) => {
    const object = read.objects.get(key);
    if (!object) throw new ModelError("The 3MF refers to a missing object. Export all components together.");
    if (depth > maxDepth) throw new ModelError(`The 3MF nests components more than ${maxDepth} levels deep. Simplify the model.`);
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

  const min: MeshMeasures["min"] = [Infinity, Infinity, Infinity];
  const max: MeshMeasures["max"] = [-Infinity, -Infinity, -Infinity];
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
  const total: MeshMeasures = { triangles, min, max, volume, openEdges, sharedEdges, finite };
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
    color: instances.every(({ mesh }) => mesh.color),
    closed: openEdges === 0 && triangles > 0,
    parts,
    units: unitNames[unit] ?? unit,
  };
}

function fail(problem: string): FileCheck {
  return { ok: false, kind: "mesh", format: "3MF", summary: "The file could not be read as a 3MF model.", problems: [problem], warnings: [] };
}
