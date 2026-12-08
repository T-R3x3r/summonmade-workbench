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
 * numbers per triangle.
 */
export function measureMesh(positions: ArrayLike<number>, indices: ArrayLike<number>): MeshMeasures {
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
  const edges = new Map<number, number>();
  const triangles = indices.length / 3;
  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t], i1 = indices[t + 1], i2 = indices[t + 2];
    const ax = positions[i0 * 3], ay = positions[i0 * 3 + 1], az = positions[i0 * 3 + 2];
    const bx = positions[i1 * 3], by = positions[i1 * 3 + 1], bz = positions[i1 * 3 + 2];
    const cx = positions[i2 * 3], cy = positions[i2 * 3 + 1], cz = positions[i2 * 3 + 2];
    volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    for (const [p, q] of [[i0, i1], [i1, i2], [i2, i0]]) {
      if (p === q) continue;
      const key = p < q ? p * vertexCount + q : q * vertexCount + p;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  let openEdges = 0;
  let sharedEdges = 0;
  for (const count of edges.values()) {
    if (count === 1) openEdges++;
    else if (count > 2) sharedEdges++;
  }
  return { triangles, min, max, volume, openEdges, sharedEdges, finite };
}

/** Joins equal vertices of a triangle soup (three vertices per triangle, as in STL) into an indexed mesh. */
export function indexSoup(soup: Float32Array) {
  const bits = new Uint32Array(soup.buffer, soup.byteOffset, soup.length);
  const ids = new Map<string, number>();
  const positions: number[] = [];
  const indices = new Uint32Array(soup.length / 3);
  for (let v = 0; v < soup.length / 3; v++) {
    const key = `${bits[v * 3]},${bits[v * 3 + 1]},${bits[v * 3 + 2]}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = positions.length / 3;
      ids.set(key, id);
      positions.push(soup[v * 3], soup[v * 3 + 1], soup[v * 3 + 2]);
    }
    indices[v] = id;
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
