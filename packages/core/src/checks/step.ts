import type { FileCheck } from "./types";
import { formatSize, round } from "./mesh";

// An assembly places its parts with transforms, so only the size of a single part is read.

const schemas: [RegExp, string][] = [
  [/AP242|MANAGED_MODEL_BASED_3D_ENGINEERING/i, "STEP AP242"],
  [/AUTOMOTIVE_DESIGN|AP214/i, "STEP AP214"],
  [/CONFIG_CONTROL_DESIGN|AP203/i, "STEP AP203"],
];

const siPrefix: Record<string, number> = { ".MILLI.": 1, ".CENTI.": 10, ".DECI.": 100, $: 1000, ".KILO.": 1_000_000, ".MICRO.": 0.001 };
const prefixName: Record<string, string> = { ".MILLI.": "mm", ".CENTI.": "cm", ".DECI.": "dm", $: "m", ".KILO.": "km", ".MICRO.": "µm" };

const maxStepEntities = 1_000_000;

/** Real argument lists of points, vertices, placements and circles have less than 200 characters. */
const maxArguments = 4096;

const numbers = (text: string) => (text.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?/gi) ?? []).map(Number);
/** Numbers with more than 15 digits are no real entities. */
const refs = (text: string) => [...text.matchAll(/#(\d+)/g)].map((m) => (m[1].length <= 15 ? Number(m[1]) : -1));

export function count(text: string, pattern: RegExp) {
  let found = 0;
  pattern.lastIndex = 0;
  while (pattern.exec(text)) found++;
  return found;
}

export function checkStep(bytes: Uint8Array): FileCheck {
  const text = new TextDecoder().decode(bytes);
  const start = text.trimStart().slice(0, 64).toUpperCase();
  if (!start.startsWith("ISO-10303-21"))
    return fail("The file is not a STEP file: it does not start with ISO-10303-21. Export the part as STEP (.step or .stp).");
  if (!/\bHEADER\s*;/i.test(text) || !/\bDATA\s*;/i.test(text))
    return fail("The STEP file has no HEADER or DATA section. Export the part again.");
  if (!/END-ISO-10303-21\s*;\s*$/i.test(text.trimEnd()))
    return fail("The STEP file ends early: the last line END-ISO-10303-21; is missing. Upload the complete file.");
  const schemaText = /FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/i.exec(text)?.[1] ?? "";
  const format = schemas.find(([rule]) => rule.test(schemaText))?.[1] ?? "STEP";
  const warnings: string[] = [];

  let scale = 1;
  let units: string | undefined;
  if (/CONVERSION_BASED_UNIT\s*\(\s*'INCH'/i.test(text)) {
    scale = 25.4;
    units = "inch";
  } else {
    const si = /LENGTH_UNIT\s*\(\s*\)\s*NAMED_UNIT\s*\(\s*\*\s*\)\s*SI_UNIT\s*\(\s*(\.\w+\.|\$)\s*,\s*\.METRE\.\s*\)/i.exec(text)?.[1]?.toUpperCase();
    if (si && si in siPrefix) {
      scale = siPrefix[si];
      units = prefixName[si];
    } else warnings.push("The file does not declare a length unit that Summonmade can read. Sizes are read in millimetres.");
  }

  const solids = count(text, /=\s*(MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS)\s*\(/gi);
  const surfaces = count(text, /=\s*SHELL_BASED_SURFACE_MODEL\s*\(/gi);
  // build123d and CadQuery put a single part into an assembly with one component.
  const occurrences = count(text, /=\s*NEXT_ASSEMBLY_USAGE_OCCURRENCE\s*\(/gi);
  const assembly = occurrences > 1 || (occurrences === 1 && solids + surfaces > 1);
  const problems: string[] = [];
  if (!solids && !surfaces) problems.push("The STEP file has no solid body. Export the part as a solid.");
  else if (!solids) warnings.push("The file has surfaces but no solid body. A closed solid quotes and makes more reliably.");

  let sizeMm: number[] | undefined;
  if (solids && !assembly) {
    const read = readGeometry(text);
    if (read === "invalid") return fail("A STEP coordinate or radius is outside the numeric range. Check the dimensions and export the part again.");
    if (!read) warnings.push(`The file has more than ${maxStepEntities.toLocaleString("en")} points and circles. Summonmade does not read the size of so large a file, so a person checks the quote.`);
    else if (Number.isFinite(read.min[0])) sizeMm = [0, 1, 2].map((a) => round((read.max[a] - read.min[a]) * scale, 2));
  }
  if (assembly) warnings.push("The file is an assembly. Summonmade reads the size of single parts only, so a person checks the quote.");
  if (sizeMm && !sizeMm.every(Number.isFinite)) return fail("The STEP dimensions are outside the numeric range. Check the units and export the part again.");
  if (sizeMm && Math.max(...sizeMm) > 5000)
    warnings.push(`The part is ${formatSize(sizeMm)}. Check the unit of the export.`);
  const bodies = solids || surfaces;
  return {
    ok: problems.length === 0,
    kind: "step",
    format,
    summary: problems.length
      ? `${format} file.`
      : `${format} with ${bodies} ${bodies === 1 ? "body" : "bodies"}${sizeMm ? `, about ${formatSize(sizeMm)}` : ""}${units ? `, in ${units}` : ""}.`,
    problems,
    warnings,
    ...(sizeMm && { sizeMm }),
    parts: bodies,
    ...(units && { units }),
  };
}

/** In the unit of the file; null when the file has more than `maxStepEntities` entities. Each statement is read once. */
function readGeometry(text: string): { min: number[]; max: number[] } | null | "invalid" {
  // Three numbers per point or direction; the entity numbers of the location and the axis per placement.
  const coordinates: number[] = [];
  const placements: number[] = [];
  // Entity number → slot. An even slot 2i is point i; an odd slot 2j + 1 is the placement at placements[2j].
  const slots = new Map<number, number>();
  const vertices: number[] = [];
  const circles: number[] = [];
  let entities = 0;
  const head = /#(\d{1,15})\s*=\s*(CARTESIAN_POINT|VERTEX_POINT|DIRECTION|AXIS2_PLACEMENT_3D|CIRCLE)\s*\(/gi;
  for (let m = head.exec(text); m; m = head.exec(text)) {
    const start = head.lastIndex;
    const end = text.indexOf(";", start);
    if (end < 0) break;
    head.lastIndex = end + 1;
    if (end - start > maxArguments) continue;
    const statement = text.slice(start, end).trimEnd();
    if (!statement.endsWith(")")) continue;
    if (++entities > maxStepEntities) return null;
    const args = statement.slice(0, -1);
    const id = Number(m[1]);
    const type = m[2].toUpperCase();
    if (type === "CARTESIAN_POINT" || type === "DIRECTION") {
      const v = numbers(args.slice(args.lastIndexOf("(")));
      if (!v.every(Number.isFinite)) return "invalid";
      if (v.length >= 3) {
        slots.set(id, (coordinates.length / 3) * 2);
        coordinates.push(v[0], v[1], v[2]);
      } else slots.delete(id);
    } else if (type === "AXIS2_PLACEMENT_3D") {
      const [location = -1, axis = -1] = refs(args);
      slots.set(id, placements.length + 1);
      placements.push(location, axis);
    } else {
      slots.delete(id);
      if (type === "VERTEX_POINT") vertices.push(refs(args)[0] ?? -1);
      else circles.push(refs(args)[0] ?? -1, numbers(args.replace(/#\d+/g, "")).at(-1) ?? 0);
    }
  }
  const point = (id: number) => {
    const slot = slots.get(id);
    if (slot === undefined || slot % 2) return null;
    const at = (slot / 2) * 3;
    return [coordinates[at], coordinates[at + 1], coordinates[at + 2]];
  };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const include = (p: number[], extent = [0, 0, 0]) => {
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], p[a] - extent[a]);
      max[a] = Math.max(max[a], p[a] + extent[a]);
    }
  };
  for (const id of vertices) {
    const p = point(id);
    if (p) include(p);
  }
  for (let c = 0; c < circles.length; c += 2) {
    const radius = circles[c + 1];
    if (!Number.isFinite(radius)) return "invalid";
    const slot = slots.get(circles[c]);
    if (slot === undefined || slot % 2 === 0 || !radius) continue;
    const at = slot - 1;
    const center = point(placements[at]);
    const axis = point(placements[at + 1]) || [0, 0, 1];
    const length = Math.hypot(...axis) || 1;
    if (center) include(center, axis.map((n) => radius * Math.sqrt(Math.max(0, 1 - (n / length) ** 2))));
  }
  return { min, max };
}

function fail(problem: string): FileCheck {
  return { ok: false, kind: "step", format: "STEP", summary: "The file could not be read as STEP.", problems: [problem], warnings: [] };
}
