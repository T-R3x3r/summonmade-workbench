import type { FileCheck } from "./types";
import { formatSize, indexSoup, measureMesh, meshFindings, round } from "./mesh";

/**
 * STL in both forms. A binary STL has an 80-byte header, a triangle count and 50 bytes per
 * triangle; an ASCII STL starts with "solid" and lists "vertex x y z" lines. A file that starts
 * with "solid" but has exactly the binary length is binary: some exporters write "solid" into the
 * binary header. STL has no units, so the numbers are millimetres.
 */
export function checkStl(bytes: Uint8Array): FileCheck {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const binaryCount = bytes.length >= 84 ? view.getUint32(80, true) : -1;
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart().toLowerCase();
  let soup: Float32Array;
  let format: string;
  if (binaryCount >= 0 && 84 + binaryCount * 50 === bytes.length) {
    format = "Binary STL";
    soup = new Float32Array(binaryCount * 9);
    for (let t = 0; t < binaryCount; t++) {
      for (let k = 0; k < 9; k++) {
        const v = view.getFloat32(84 + t * 50 + 12 + k * 4, true);
        // Negative zero and zero must be one vertex.
        soup[t * 9 + k] = v === 0 ? 0 : v;
      }
    }
  } else if (head.startsWith("solid")) {
    format = "ASCII STL";
    const text = new TextDecoder().decode(bytes);
    // The coordinates go into a typed array that doubles when it is full: 4 bytes for each number.
    let values = new Float32Array(1024);
    let count = 0;
    for (const match of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)) {
      if (count + 3 > values.length) {
        const next = new Float32Array(values.length * 2);
        next.set(values);
        values = next;
      }
      for (let k = 1; k <= 3; k++) {
        const n = Math.fround(Number(match[k]));
        values[count++] = n === 0 ? 0 : n;
      }
    }
    if (count % 9)
      return fail(format, "The file has an incomplete triangle: every facet needs three vertex lines. Export the part again.");
    soup = values.subarray(0, count);
  } else {
    return fail(
      "Unknown",
      binaryCount >= 0
        ? `The file is not a valid STL: its length does not match the ${binaryCount} triangles in its header. Export the part again.`
        : "The file is not an STL file. Export the part as STL from your design program.",
    );
  }
  const { positions, indices } = indexSoup(soup);
  const measures = measureMesh(positions, indices);
  const { problems, warnings, size, volumeCm3 } = meshFindings(measures, 1);
  const summary = problems.length
    ? `${format} with ${measures.triangles.toLocaleString("en")} triangles.`
    : `${format}, ${formatSize(size)}, ${round(volumeCm3, 2)} cm³ of material, ${measures.triangles.toLocaleString("en")} triangles.`;
  return {
    ok: problems.length === 0,
    kind: "mesh",
    format,
    summary,
    problems,
    warnings,
    sizeMm: size.map((v) => round(v, 2)),
    volumeCm3: round(volumeCm3, 3),
    triangles: measures.triangles,
    closed: measures.openEdges === 0 && measures.triangles > 0,
    parts: 1,
    units: "mm",
  };
}

function fail(format: string, problem: string): FileCheck {
  return { ok: false, kind: "mesh", format, summary: "The file could not be read as a mesh.", problems: [problem], warnings: [] };
}
