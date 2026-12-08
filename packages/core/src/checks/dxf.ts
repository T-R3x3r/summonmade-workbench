import type { FileCheck } from "./types";
import { formatSize, round } from "./mesh";

/**
 * ASCII DXF: pairs of lines, a group code and a value. The extents come from the geometry itself
 * (lines, polylines, circles, arcs, ellipses, splines, points and block inserts), because the
 * $EXTMIN and $EXTMAX of the header are often out of date. Text and dimensions are left out: they
 * are labels, not the part. $INSUNITS gives the unit.
 */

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

type Pair = [number, string];

/** The group code and value pairs of each entity, split at code 0. */
function entities(pairs: Pair[], from: number, to: number) {
  const list: Pair[][] = [];
  for (let i = from; i < to; i++) {
    if (pairs[i][0] === 0) list.push([pairs[i]]);
    else list.at(-1)?.push(pairs[i]);
  }
  return list;
}

function arc(box: Box, cx: number, cy: number, r: number, start: number, end: number) {
  const s = ((start % 360) + 360) % 360;
  const sweep = ((((end - start) % 360) + 360) % 360) || 360;
  grow(box, cx + r * Math.cos((s * Math.PI) / 180), cy + r * Math.sin((s * Math.PI) / 180));
  grow(box, cx + r * Math.cos(((s + sweep) * Math.PI) / 180), cy + r * Math.sin(((s + sweep) * Math.PI) / 180));
  for (let q = 0; q < 360; q += 90) if (((q - s + 360) % 360) <= sweep) grow(box, cx + r * Math.cos((q * Math.PI) / 180), cy + r * Math.sin((q * Math.PI) / 180));
}

/** Adds one entity to the box. Inserts use the boxes of their blocks. */
function addEntity(box: Box, entity: Pair[], blocks: Map<string, Box>, counts: Map<string, number>) {
  const type = entity[0][1].trim().toUpperCase();
  const values = (code: number) => entity.filter(([c]) => c === code).map(([, v]) => Number(v));
  const one = (code: number, fallback = 0) => values(code)[0] ?? fallback;
  const text = (code: number) => entity.find(([c]) => c === code)?.[1].trim() ?? "";
  if (["TEXT", "MTEXT", "DIMENSION", "ATTDEF", "ATTRIB", "HATCH", "LEADER", "MLEADER", "VIEWPORT", "SEQEND"].includes(type)) return;
  counts.set(type, (counts.get(type) ?? 0) + 1);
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
      const corners = [
        [block.min[0], block.min[1]],
        [block.max[0], block.min[1]],
        [block.min[0], block.max[1]],
        [block.max[0], block.max[1]],
      ];
      for (const [x, y] of corners) {
        const px = x * sx, py = y * sy;
        grow(box, one(10) + px * Math.cos(angle) - py * Math.sin(angle), one(20) + px * Math.sin(angle) + py * Math.cos(angle));
      }
      break;
    }
  }
}

export function checkDxf(bytes: Uint8Array): FileCheck {
  const head = new TextDecoder().decode(bytes.subarray(0, 32));
  if (head.startsWith("AutoCAD Binary DXF"))
    return fail("The drawing is a binary DXF. Save it as an ASCII DXF and upload it again.");
  const lines = new TextDecoder().decode(bytes).split(/\r?\n/);
  const pairs: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isInteger(code)) return fail("The file is not a DXF drawing. Export the flat pattern as DXF.");
    pairs.push([code, lines[i + 1]]);
  }
  const sections = new Map<string, [number, number]>();
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][0] === 0 && pairs[i][1].trim() === "SECTION" && pairs[i + 1]?.[0] === 2) {
      const name = pairs[i + 1][1].trim();
      let end = i + 2;
      while (end < pairs.length && !(pairs[end][0] === 0 && pairs[end][1].trim() === "ENDSEC")) end++;
      sections.set(name, [i + 2, end]);
      i = end;
    }
  }
  if (!sections.has("ENTITIES")) return fail("The DXF file has no ENTITIES section, so it holds no drawing.");

  let unit: [string, number] | undefined;
  const header = sections.get("HEADER");
  if (header) {
    for (let i = header[0]; i < header[1]; i++) {
      if (pairs[i][0] === 9 && pairs[i][1].trim() === "$INSUNITS" && pairs[i + 1]?.[0] === 70) unit = insUnits[Number(pairs[i + 1][1])];
    }
  }

  // Blocks first, so that inserts can use their boxes.
  const blocks = new Map<string, Box>();
  const counts = new Map<string, number>();
  const blockRange = sections.get("BLOCKS");
  if (blockRange) {
    let name = "";
    let box = emptyBox();
    for (const entity of entities(pairs, blockRange[0], blockRange[1])) {
      const type = entity[0][1].trim().toUpperCase();
      if (type === "BLOCK") {
        name = entity.find(([c]) => c === 2)?.[1].trim() ?? "";
        box = emptyBox();
      } else if (type === "ENDBLK") {
        if (name && !name.startsWith("*D")) blocks.set(name, box);
      } else addEntity(box, entity, blocks, new Map());
    }
  }
  const box = emptyBox();
  const range = sections.get("ENTITIES")!;
  for (const entity of entities(pairs, range[0], range[1])) addEntity(box, entity, blocks, counts);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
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
