import type { FileCheck } from "./types";
import { formatSize, round } from "./mesh";

/**
 * STEP (ISO 10303-21): the header, the schema, the length unit and the solid bodies. For a single
 * part, the size comes from the vertices and the circles of its edges (the full extent of each
 * circle in its own plane). An assembly places its parts with transforms, so its size is not read.
 * A single part in an assembly with one component counts as a single part.
 */

const schemas: [RegExp, string][] = [
  [/AP242|MANAGED_MODEL_BASED_3D_ENGINEERING/i, "STEP AP242"],
  [/AUTOMOTIVE_DESIGN|AP214/i, "STEP AP214"],
  [/CONFIG_CONTROL_DESIGN|AP203/i, "STEP AP203"],
];

const siPrefix: Record<string, number> = { ".MILLI.": 1, ".CENTI.": 10, ".DECI.": 100, $: 1000, ".KILO.": 1_000_000, ".MICRO.": 0.001 };
const prefixName: Record<string, string> = { ".MILLI.": "mm", ".CENTI.": "cm", ".DECI.": "dm", $: "m", ".KILO.": "km", ".MICRO.": "µm" };

const numbers = (text: string) => (text.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?/gi) ?? []).map(Number);
const refs = (text: string) => [...text.matchAll(/#(\d+)/g)].map((m) => m[1]);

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

  const solids = (text.match(/=\s*(MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS)\s*\(/gi) ?? []).length;
  const surfaces = (text.match(/=\s*SHELL_BASED_SURFACE_MODEL\s*\(/gi) ?? []).length;
  // Some CAD programs (build123d, CadQuery) put a single part into an assembly with one component. A file with one
  // body and at most one component is one part; more bodies or more components make an assembly.
  const occurrences = (text.match(/=\s*NEXT_ASSEMBLY_USAGE_OCCURRENCE\s*\(/gi) ?? []).length;
  const assembly = occurrences > 1 || (occurrences === 1 && solids + surfaces > 1);
  const problems: string[] = [];
  if (!solids && !surfaces) problems.push("The STEP file has no solid body. Export the part as a solid.");
  else if (!solids) warnings.push("The file has surfaces but no solid body. A closed solid quotes and makes more reliably.");

  let sizeMm: number[] | undefined;
  if (solids && !assembly) {
    const entities = new Map<string, { type: string; args: string }>();
    for (const m of text.matchAll(/#(\d+)\s*=\s*(CARTESIAN_POINT|VERTEX_POINT|DIRECTION|AXIS2_PLACEMENT_3D|CIRCLE)\s*\(([^;]*)\)\s*;/gi))
      entities.set(m[1], { type: m[2].toUpperCase(), args: m[3] });
    const point = (id: string) => {
      const e = entities.get(id);
      if (e?.type !== "CARTESIAN_POINT" && e?.type !== "DIRECTION") return null;
      const v = numbers(e.args.slice(e.args.lastIndexOf("(")));
      return v.length >= 3 ? v.slice(0, 3) : null;
    };
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    const include = (p: number[], extent = [0, 0, 0]) => {
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a], p[a] - extent[a]);
        max[a] = Math.max(max[a], p[a] + extent[a]);
      }
    };
    for (const e of entities.values()) {
      if (e.type === "VERTEX_POINT") {
        const p = point(refs(e.args)[0] ?? "");
        if (p) include(p);
      } else if (e.type === "CIRCLE") {
        const [placementId] = refs(e.args);
        const radius = numbers(e.args.replace(/#\d+/g, "")).at(-1) ?? 0;
        const placement = entities.get(placementId ?? "");
        if (placement?.type !== "AXIS2_PLACEMENT_3D" || !radius) continue;
        const [locationId, axisId] = refs(placement.args);
        const center = point(locationId ?? "");
        const axis = (axisId && point(axisId)) || [0, 0, 1];
        const length = Math.hypot(...axis) || 1;
        if (center) include(center, axis.map((n) => radius * Math.sqrt(Math.max(0, 1 - (n / length) ** 2))));
      }
    }
    if (Number.isFinite(min[0])) sizeMm = [0, 1, 2].map((a) => round((max[a] - min[a]) * scale, 2));
  }
  if (assembly) warnings.push("The file is an assembly. Summonmade reads the size of single parts only, so a person checks the quote.");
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

function fail(problem: string): FileCheck {
  return { ok: false, kind: "step", format: "STEP", summary: "The file could not be read as STEP.", problems: [problem], warnings: [] };
}
