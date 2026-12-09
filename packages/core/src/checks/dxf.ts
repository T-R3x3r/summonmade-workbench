import type { FileCheck } from "./types";
import { formatSize, round } from "./mesh";

/**
 * ASCII DXF: pairs of lines, a group code and a value. The extents come from the geometry itself
 * (lines, polylines, circles, arcs, ellipses, splines, points and block inserts), because the
 * $EXTMIN and $EXTMAX of the header are often out of date. Text and dimensions are left out: they
 * are labels, not the part. $INSUNITS gives the unit.
 *
 * The lines are found one at a time with indexOf, and the pairs keep only the group code and the
 * position of the value in the text, so the memory grows with the count of lines and not more.
 */

/** The most lines that a DXF file can have. */
export const maxDxfLines = 4_000_000;

/** The most blocks that a DXF file can define. */
export const maxDxfBlocks = 50_000;

const insUnits: Record<number, [string, number]> = { 1: ["inch", 25.4], 2: ["ft", 304.8], 4: ["mm", 1], 5: ["cm", 10], 6: ["m", 1000], 13: ["µm", 0.001] };

interface Box {
  min: [number, number];
  max: [number, number];
}
const emptyBox = (): Box => ({ min: [Infinity, Infinity], max: [-Infinity, -Infinity] });
const grow = (box: Box, x: number, y: number) => {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  box.min[0] = Math.min(box.min[0], x);
  box.min[1] = Math.min(box.min[1], y);
  box.max[0] = Math.max(box.max[0], x);
  box.max[1] = Math.max(box.max[1], y);
};

/** The group code and value pairs of a DXF text: the code of each pair, and the start and end of its value in the text. */
class Pairs {
  readonly text: string;
  readonly codes: Int32Array;
  readonly starts: Int32Array;
  readonly ends: Int32Array;
  length = 0;
  constructor(text: string, capacity: number) {
    this.text = text;
    this.codes = new Int32Array(capacity);
    this.starts = new Int32Array(capacity);
    this.ends = new Int32Array(capacity);
  }
  value(i: number) {
    return this.text.slice(this.starts[i], this.ends[i]);
  }
}

/** The pairs of the text, or null when a code line does not hold an integer. */
function readPairs(text: string, lines: number): Pairs | null {
  const pairs = new Pairs(text, Math.floor(lines / 2));
  let at = 0;
  // The next line from `at`, without its line end; the text after the last line end is a line too.
  const line = (): [number, number] | null => {
    if (at > text.length) return null;
    let end = text.indexOf("\n", at);
    if (end < 0) end = text.length;
    const start = at;
    at = end + 1;
    return [start, end > start && text.charCodeAt(end - 1) === 13 ? end - 1 : end];
  };
  for (;;) {
    const code = line();
    const value = line();
    if (!code || !value) break;
    const number = Number(text.slice(code[0], code[1]).trim());
    if (!Number.isInteger(number) || Math.abs(number) > 0x7fffffff) return null;
    const i = pairs.length++;
    pairs.codes[i] = number;
    pairs.starts[i] = value[0];
    pairs.ends[i] = value[1];
  }
  return pairs;
}

/** Calls `each` with the first and the end pair of each entity from `from` to `to`; an entity starts at code 0. */
function eachEntity(pairs: Pairs, from: number, to: number, each: (start: number, end: number) => void) {
  let start = -1;
  for (let i = from; i < to; i++) {
    if (pairs.codes[i] !== 0) continue;
    if (start >= 0) each(start, i);
    start = i;
  }
  if (start >= 0) each(start, to);
}

/** The value of pair `i` without the spaces around it; a value longer than any name in a DXF gives "". */
const nameAt = (pairs: Pairs, i: number) => (pairs.ends[i] - pairs.starts[i] <= 64 ? pairs.value(i).trim() : "");

/** The type of the entity that starts at pair `i`, in capitals. */
const typeAt = (pairs: Pairs, i: number) => nameAt(pairs, i).toUpperCase();

function arc(box: Box, cx: number, cy: number, r: number, start: number, end: number) {
  const s = ((start % 360) + 360) % 360;
  const sweep = ((((end - start) % 360) + 360) % 360) || 360;
  grow(box, cx + r * Math.cos((s * Math.PI) / 180), cy + r * Math.sin((s * Math.PI) / 180));
  grow(box, cx + r * Math.cos(((s + sweep) * Math.PI) / 180), cy + r * Math.sin(((s + sweep) * Math.PI) / 180));
  for (let q = 0; q < 360; q += 90) if (((q - s + 360) % 360) <= sweep) grow(box, cx + r * Math.cos((q * Math.PI) / 180), cy + r * Math.sin((q * Math.PI) / 180));
}

/** Adds one entity, the pairs from `start` to `end`, to the box. Inserts use the boxes of their blocks. Returns false for labels. */
function addEntity(box: Box, pairs: Pairs, start: number, end: number, blocks: Map<string, Box>): boolean {
  const type = typeAt(pairs, start);
  const values = (code: number) => {
    const out: number[] = [];
    for (let i = start; i < end; i++) if (pairs.codes[i] === code) out.push(Number(pairs.value(i)));
    return out;
  };
  const one = (code: number, fallback = 0) => {
    for (let i = start; i < end; i++) if (pairs.codes[i] === code) return Number(pairs.value(i));
    return fallback;
  };
  const text = (code: number) => {
    for (let i = start; i < end; i++) if (pairs.codes[i] === code) return pairs.value(i).trim();
    return "";
  };
  if (["TEXT", "MTEXT", "DIMENSION", "ATTDEF", "ATTRIB", "HATCH", "LEADER", "MLEADER", "VIEWPORT", "SEQEND"].includes(type)) return false;
  switch (type) {
    case "LINE":
      grow(box, one(10), one(20));
      grow(box, one(11), one(21));
      break;
    case "LWPOLYLINE":
    case "SPLINE":
    case "POINT":
    case "VERTEX":
    case "SOLID":
    case "3DFACE": {
      const xs = values(10), ys = values(20);
      for (let i = 0; i < Math.min(xs.length, ys.length); i++) grow(box, xs[i], ys[i]);
      const fx = values(11), fy = values(21);
      for (let i = 0; i < Math.min(fx.length, fy.length); i++) grow(box, fx[i], fy[i]);
      break;
    }
    case "CIRCLE":
      arc(box, one(10), one(20), one(40), 0, 360);
      break;
    case "ARC":
      arc(box, one(10), one(20), one(40), one(50), one(51));
      break;
    case "ELLIPSE": {
      const r = Math.hypot(one(11), one(21));
      grow(box, one(10) - r, one(20) - r);
      grow(box, one(10) + r, one(20) + r);
      break;
    }
    case "INSERT": {
      const block = blocks.get(text(2));
      if (!block || !Number.isFinite(block.min[0])) break;
      const sx = one(41, 1), sy = one(42, 1), angle = (one(50) * Math.PI) / 180;
      const x0 = one(10), y0 = one(20);
      const corners = [
        [block.min[0], block.min[1]],
        [block.max[0], block.min[1]],
        [block.min[0], block.max[1]],
        [block.max[0], block.max[1]],
      ];
      for (const [x, y] of corners) {
        const px = x * sx, py = y * sy;
        grow(box, x0 + px * Math.cos(angle) - py * Math.sin(angle), y0 + px * Math.sin(angle) + py * Math.cos(angle));
      }
      break;
    }
  }
  return true;
}

export function checkDxf(bytes: Uint8Array): FileCheck {
  const head = new TextDecoder().decode(bytes.subarray(0, 32));
  if (head.startsWith("AutoCAD Binary DXF"))
    return fail("The drawing is a binary DXF. Save it as an ASCII DXF and upload it again.");
  // The lines are counted in the bytes first, so that a file with too many lines is refused before it is read.
  let lines = 1;
  for (let at = bytes.indexOf(10); at >= 0; at = bytes.indexOf(10, at + 1)) {
    if (++lines > maxDxfLines)
      return fail(`The DXF file has more than ${maxDxfLines.toLocaleString("en")} lines. Simplify the drawing, or export only the flat pattern of the part.`);
  }
  const pairs = readPairs(new TextDecoder().decode(bytes), lines);
  if (!pairs) return fail("The file is not a DXF drawing. Export the flat pattern as DXF.");
  const sections = new Map<string, [number, number]>();
  for (let i = 0; i < pairs.length; i++) {
    if (pairs.codes[i] === 0 && nameAt(pairs, i) === "SECTION" && i + 1 < pairs.length && pairs.codes[i + 1] === 2) {
      const name = pairs.value(i + 1).trim();
      let end = i + 2;
      while (end < pairs.length && !(pairs.codes[end] === 0 && nameAt(pairs, end) === "ENDSEC")) end++;
      if (name === "HEADER" || name === "BLOCKS" || name === "ENTITIES") sections.set(name, [i + 2, end]);
      i = end;
    }
  }
  if (!sections.has("ENTITIES")) return fail("The DXF file has no ENTITIES section, so it holds no drawing.");

  let unit: [string, number] | undefined;
  const header = sections.get("HEADER");
  if (header) {
    for (let i = header[0]; i < header[1]; i++) {
      if (pairs.codes[i] === 9 && pairs.value(i).trim() === "$INSUNITS" && i + 1 < pairs.length && pairs.codes[i + 1] === 70) unit = insUnits[Number(pairs.value(i + 1))];
    }
  }

  // Blocks first, so that inserts can use their boxes.
  const blocks = new Map<string, Box>();
  const blockRange = sections.get("BLOCKS");
  if (blockRange) {
    let name = "";
    let box = emptyBox();
    let tooMany = false;
    eachEntity(pairs, blockRange[0], blockRange[1], (start, end) => {
      if (tooMany) return;
      const type = typeAt(pairs, start);
      if (type === "BLOCK") {
        name = "";
        for (let i = start; i < end; i++) {
          if (pairs.codes[i] !== 2) continue;
          name = pairs.value(i).trim();
          break;
        }
        box = emptyBox();
      } else if (type === "ENDBLK") {
        if (name && !name.startsWith("*D")) blocks.set(name, box);
        tooMany = blocks.size > maxDxfBlocks;
      } else addEntity(box, pairs, start, end, blocks);
    });
    if (tooMany) return fail(`The DXF file defines more than ${maxDxfBlocks.toLocaleString("en")} blocks. Explode the blocks, or export only the flat pattern of the part.`);
  }
  const box = emptyBox();
  const range = sections.get("ENTITIES")!;
  let total = 0;
  eachEntity(pairs, range[0], range[1], (start, end) => {
    if (addEntity(box, pairs, start, end, blocks)) total++;
  });
  if (!total || !Number.isFinite(box.min[0])) return fail("The drawing has no lines, arcs or curves. Export the flat pattern of the part.");
  const scale = unit?.[1] ?? 1;
  const sizeMm = [(box.max[0] - box.min[0]) * scale, (box.max[1] - box.min[1]) * scale].map((v) => round(v, 2));
  const problems: string[] = [];
  const warnings: string[] = [];
  if (!unit) warnings.push("The drawing has no unit. Summonmade reads it in millimetres.");
  if (Math.max(...sizeMm) === 0) problems.push("The drawing has no size: all its points are in one place.");
  else if (Math.max(...sizeMm) < 1) warnings.push(`The drawing is only ${formatSize(sizeMm)}. Check the unit of the export.`);
  return {
    ok: problems.length === 0,
    kind: "dxf",
    format: "DXF",
    summary: `A flat drawing, ${formatSize(sizeMm)}, with ${total} ${total === 1 ? "shape" : "shapes"}.`,
    problems,
    warnings,
    sizeMm,
    units: unit?.[0] ?? "mm",
  };
}

function fail(problem: string): FileCheck {
  return { ok: false, kind: "dxf", format: "DXF", summary: "The file could not be read as a DXF drawing.", problems: [problem], warnings: [] };
}
