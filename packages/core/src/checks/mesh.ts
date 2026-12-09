/**
 * Measures of a triangle mesh: the bounding box, the enclosed volume and whether the mesh is closed.
 * A closed mesh has every edge in exactly two triangles; then the volume is the sum of the signed
 * volumes of the tetrahedra that each triangle forms with the origin.
 */

export interface MeshMeasures {
  triangles: number;
  min: [number, number, number];
  max: [number, number, number];
  /** Cubic millimetres, signed: negative when the faces point inward. */
  volume: number;
  /** Edges in only one triangle: holes in the surface. */
  openEdges: number;
  /** Edges in more than two triangles. */
  sharedEdges: number;
  finite: boolean;
}

/**
 * Measures an indexed mesh. `positions` holds x, y, z of each vertex; `indices` holds three vertex
 * numbers per triangle. Without `edges`, the open and shared edges are not counted and are 0.
 */
export function measureMesh(positions: ArrayLike<number>, indices: ArrayLike<number>, edges = true): MeshMeasures {
  const vertexCount = positions.length / 3;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let finite = true;
  for (let i = 0; i < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a];
      if (!Number.isFinite(v)) {
        finite = false;
        continue;
      }
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
  }
  let volume = 0;
  const triangles = indices.length / 3;
  // Each edge is a number made of its two vertex numbers, the smaller first. Sorted, equal edges sit together.
  const keys = edges ? new Float64Array(indices.length) : undefined;
  let keyCount = 0;
  const addEdge = (p: number, q: number) => {
    if (keys && p !== q) keys[keyCount++] = p < q ? p * vertexCount + q : q * vertexCount + p;
  };
  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t], i1 = indices[t + 1], i2 = indices[t + 2];
    const ax = positions[i0 * 3], ay = positions[i0 * 3 + 1], az = positions[i0 * 3 + 2];
    const bx = positions[i1 * 3], by = positions[i1 * 3 + 1], bz = positions[i1 * 3 + 2];
    const cx = positions[i2 * 3], cy = positions[i2 * 3 + 1], cz = positions[i2 * 3 + 2];
    volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    addEdge(i0, i1);
    addEdge(i1, i2);
    addEdge(i2, i0);
  }
  let openEdges = 0;
  let sharedEdges = 0;
  if (keys) {
    const sorted = keys.subarray(0, keyCount).sort();
    for (let at = 0; at < sorted.length; ) {
      let end = at + 1;
      while (end < sorted.length && sorted[end] === sorted[at]) end++;
      if (end - at === 1) openEdges++;
      else if (end - at > 2) sharedEdges++;
      at = end;
    }
  }
  return { triangles, min, max, volume, openEdges, sharedEdges, finite };
}

/**
 * Joins equal vertices of a triangle soup (three vertices per triangle, as in STL) into an indexed mesh.
 * Vertices are equal when their three coordinates have the same bits. A hash table in a typed array
 * finds equal vertices; its hash has a random seed, so a file cannot be made to fill one slot.
 */
export function indexSoup(soup: Float32Array) {
  const bits = new Uint32Array(soup.buffer, soup.byteOffset, soup.length);
  const count = soup.length / 3;
  const indices = new Uint32Array(count);
  // For each joined vertex, the soup vertex that it came from.
  const first = new Uint32Array(count);
  const seed = (Math.random() * 0x100000000) >>> 0;
  const hash = (v: number) => {
    let h = Math.imul(bits[v * 3] ^ seed, 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13) ^ bits[v * 3 + 1], 0xc2b2ae35);
    h = Math.imul(h ^ (h >>> 16) ^ bits[v * 3 + 2], 0x27d4eb2f);
    return (h ^ (h >>> 15)) >>> 0;
  };
  const same = (a: number, b: number) => bits[a * 3] === bits[b * 3] && bits[a * 3 + 1] === bits[b * 3 + 1] && bits[a * 3 + 2] === bits[b * 3 + 2];
  // Each slot holds 1 + the number of a joined vertex, or 0 when it is free. The table doubles when it is half full.
  let size = 1024;
  let table = new Uint32Array(size);
  let unique = 0;
  for (let v = 0; v < count; v++) {
    if (unique * 2 >= size) {
      size *= 2;
      table = new Uint32Array(size);
      for (let u = 0; u < unique; u++) {
        let slot = hash(first[u]) & (size - 1);
        while (table[slot]) slot = (slot + 1) & (size - 1);
        table[slot] = u + 1;
      }
    }
    let slot = hash(v) & (size - 1);
    for (;;) {
      const id = table[slot];
      if (!id) {
        table[slot] = unique + 1;
        first[unique] = v;
        indices[v] = unique++;
        break;
      }
      if (same(first[id - 1], v)) {
        indices[v] = id - 1;
        break;
      }
      slot = (slot + 1) & (size - 1);
    }
  }
  const positions = new Float64Array(unique * 3);
  for (let u = 0; u < unique; u++) {
    const v = first[u];
    positions[u * 3] = soup[v * 3];
    positions[u * 3 + 1] = soup[v * 3 + 1];
    positions[u * 3 + 2] = soup[v * 3 + 2];
  }
  return { positions, indices };
}

export const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;

/** "52 × 30 × 12 mm" */
export const formatSize = (size: number[]) => `${size.map((v) => round(v, v < 10 ? 2 : 1)).join(" × ")} mm`;

/** The findings about a measured mesh that every mesh format shares. */
export function meshFindings(m: MeshMeasures, scale: number) {
  const problems: string[] = [];
  const warnings: string[] = [];
  const size = [0, 1, 2].map((a) => (m.max[a] - m.min[a]) * scale);
  const volumeCm3 = (Math.abs(m.volume) * scale ** 3) / 1000;
  if (!m.triangles) problems.push("The file has no triangles. Export the part again.");
  else if (!m.finite) problems.push("Some coordinates are not numbers. Export the part again.");
  else {
    if (m.openEdges)
      problems.push(
        `The mesh is not closed: ${m.openEdges} ${m.openEdges === 1 ? "edge has" : "edges have"} only one face. Close the holes in your design program and export the part again.`,
      );
    if (m.sharedEdges)
      warnings.push(`${m.sharedEdges} ${m.sharedEdges === 1 ? "edge joins" : "edges join"} more than two faces. Bodies that touch can print as one part.`);
    if (!m.openEdges && volumeCm3 === 0) problems.push("The part has no volume. Export the solid body, not a surface.");
    if (!m.openEdges && m.volume < 0) warnings.push("The faces point inward. Most programs repair this, but check the export.");
    const longest = Math.max(...size);
    if (longest > 0 && longest < 1)
      warnings.push(`The part is only ${formatSize(size)}. If the design is in metres or inches, export it in millimetres.`);
    if (longest > 2000) warnings.push(`The part is ${formatSize(size)}. If the design is in micrometres, export it in millimetres.`);
  }
  return { problems, warnings, size, volumeCm3 };
}
