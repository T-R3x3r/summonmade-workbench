import type { FileCheck } from "./types";
import { boardRules, commandBudget, GerberError, hasOperation, measureDrill, measureLayer } from "./board-rules";
import { formatSize, round } from "./mesh";
import { profileLabel } from "./profile";
import { baseName, unpackBudget, ZipError, zipEntries, zipRead, zipReadStart, type ZipEntry } from "./zip";

/**
 * A zip of Gerber and drill files for one circuit board. The layers come from the file names that
 * KiCad, Altium, Eagle and other design programs write, or from the Gerber X2 file function inside the file. The
 * board size comes from the outline layer: every move, line, flash and arc in it, in the unit that
 * the file declares.
 */

export type Layer =
  | "outline"
  | "top-copper"
  | "bottom-copper"
  | "inner-copper"
  | "top-mask"
  | "bottom-mask"
  | "top-silk"
  | "bottom-silk"
  | "top-paste"
  | "bottom-paste"
  | "drill";

const layerNames: Record<Exclude<Layer, "inner-copper">, string> = {
  outline: "Board outline",
  "top-copper": "Top copper",
  "bottom-copper": "Bottom copper",
  "top-mask": "Top solder mask",
  "bottom-mask": "Bottom solder mask",
  "top-silk": "Top silkscreen",
  "bottom-silk": "Bottom silkscreen",
  "top-paste": "Top paste",
  "bottom-paste": "Bottom paste",
  drill: "Drill",
};

/** File name rules, tried in order. The outline comes first because .gm1 would else read as an inner layer. */
const nameRules: [RegExp, Layer][] = [
  [/edge[._-]?cuts|\.(gko|gm1|gml|gm|dim|oln|gbrd)$|board[ _-]?outline|outline|profile|mechanical[ _-]?1\b/, "outline"],
  [/\b(npth|pth)\b.*\.(drl|txt|xln|exc|nc)$|[-_ ](non[-_ ]?)?plated\.txt$|\.(drl|xln|drd|exc)$|drill/, "drill"],
  [/f[._]cu|\.(gtl|cmp|top)$|top[ _-]?layer|copper[ _-]?top/, "top-copper"],
  [/b[._]cu|\.(gbl|sol|bot)$|bottom[ _-]?layer|copper[ _-]?bottom/, "bottom-copper"],
  [/in\d+[._]cu|\.(g\d+|gp\d+|in\d+|ly\d+)$|inner[ _-]?layer[ _-]?\d+/, "inner-copper"],
  [/f[._]mask|\.(gts|stc|smt)$|top[ _-]?solder[ _-]?mask|soldermask[ _-]?top/, "top-mask"],
  [/b[._]mask|\.(gbs|sts|smb)$|bottom[ _-]?solder[ _-]?mask|soldermask[ _-]?bottom/, "bottom-mask"],
  [/f[._]silk|\.(gto|plc|sst)$|top[ _-]?silk|silkscreen[ _-]?top/, "top-silk"],
  [/b[._]silk|\.(gbo|pls|ssb)$|bottom[ _-]?silk|silkscreen[ _-]?bottom/, "bottom-silk"],
  [/f[._]paste|\.(gtp|crc|spt)$|top[ _-]?paste|paste[ _-]?top/, "top-paste"],
  [/b[._]paste|\.(gbp|crs|spb)$|bottom[ _-]?paste|paste[ _-]?bottom/, "bottom-paste"],
];

/** Files in a Gerber zip that are not layers and need no rule. */
const ignored = /(^|\/)(__macosx|\.ds_store)|\.(gbrjob|pdf|png|jpe?g|txt|md|html?|ipc|csv|pos|xlsx?|rpt|zip|step|stp|kicad_\w+|json)$/;

/** The layer that a Gerber X2 file function names, as in %TF.FileFunction,Copper,L1,Top*%. */
export function fileFunction(head: string): Layer | null {
  const match = /%TF\.FileFunction,([^*%]*)\*%/.exec(head);
  if (!match) return null;
  const [kind, a = "", b = ""] = match[1].split(",").map((s) => s.trim().toLowerCase());
  const side = [a, b].includes("top") ? "top" : [a, b].includes("bot") ? "bottom" : "";
  if (kind === "profile") return "outline";
  if (kind === "copper") return side === "top" ? "top-copper" : side === "bottom" ? "bottom-copper" : "inner-copper";
  if (kind === "soldermask") return side === "bottom" ? "bottom-mask" : "top-mask";
  if (kind === "legend") return side === "bottom" ? "bottom-silk" : "top-silk";
  if (kind === "paste") return side === "bottom" ? "bottom-paste" : "top-paste";
  if (kind === "plated" || kind === "nonplated") return "drill";
  return null;
}

interface Extents {
  units: "mm" | "inch" | null;
  min: [number, number];
  max: [number, number];
  draws: number;
}

/** The most data blocks with an operation that the board outline layer can have; real outlines have a few thousand. */
export const maxOutlineBlocks = 200_000;

/** The most bytes that one Gerber or drill file can have when unpacked. */
const maxLayerBytes = 16 * 1024 * 1024;

/** The extents of every feature in a Gerber file, in the file's unit. */
export function gerberExtents(text: string): Extents {
  const format = /%FS([LTD]?)([AI])X(\d)(\d)Y(\d)(\d)\*%/.exec(text);
  const trailing = format?.[1] === "T";
  const intX = Number(format?.[3] ?? 2), decX = Number(format?.[4] ?? 4);
  const intY = Number(format?.[5] ?? 2), decY = Number(format?.[6] ?? 4);
  const incremental = format?.[2] === "I";
  let units: Extents["units"] = /%MOMM\*%/.test(text) ? "mm" : /%MOIN\*%/.test(text) ? "inch" : null;
  const number = (raw: string, int: number, dec: number) => {
    if (raw.includes(".")) return Number(raw);
    const negative = raw.startsWith("-");
    let digits = raw.replace(/^[+-]/, "");
    if (trailing) digits = digits.padEnd(int + dec, "0");
    const value = Number(digits) / 10 ** dec;
    return negative ? -value : value;
  };
  const min: [number, number] = [Infinity, Infinity];
  const max: [number, number] = [-Infinity, -Infinity];
  const include = (x: number, y: number) => {
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
  };
  let x = 0, y = 0;
  let mode: "line" | "cw" | "ccw" = "line";
  let multiQuadrant = false;
  let draws = 0;
  // Extended commands sit between percent signs; the rest are data blocks that end in an asterisk.
  const data = text.replace(/%[^%]*%/g, "");
  let blocks = 0;
  for (let from = 0; from <= data.length; ) {
    let end = data.indexOf("*", from);
    if (end < 0) end = data.length;
    const start = from;
    from = end + 1;
    if (!hasOperation(data, start, end)) continue;
    if (++blocks > maxOutlineBlocks)
      throw new GerberError(`The board outline layer has more than ${maxOutlineBlocks.toLocaleString("en")} commands. Export the board edge alone on the outline layer.`);
    const block = data.slice(start, end).replace(/\s+/g, "");
    // Comments (G04) can hold any letters and digits; they are no geometry.
    if (!block || block.startsWith("G04")) continue;
    if (/G0?1(?!\d)/.test(block)) mode = "line";
    if (/G0?2(?!\d)/.test(block)) mode = "cw";
    if (/G0?3(?!\d)/.test(block)) mode = "ccw";
    if (/G74/.test(block)) multiQuadrant = false;
    if (/G75/.test(block)) multiQuadrant = true;
    if (/G70/.test(block)) units ??= "inch";
    if (/G71/.test(block)) units ??= "mm";
    const op = /D0?([123])(?!\d)/.exec(block)?.[1];
    const xs = /X([+-]?[\d.]+)/.exec(block)?.[1];
    const ys = /Y([+-]?[\d.]+)/.exec(block)?.[1];
    if (!op && xs === undefined && ys === undefined) continue;
    const startX = x, startY = y;
    if (xs !== undefined) x = number(xs, intX, decX) + (incremental ? startX : 0);
    if (ys !== undefined) y = number(ys, intY, decY) + (incremental ? startY : 0);
    // A coordinate block without an operation repeats the last one; in practice it is a draw.
    if ((op ?? "1") === "2") {
      continue;
    }
    draws++;
    include(x, y);
    if (op === "3") continue;
    include(startX, startY);
    const is = /I([+-]?[\d.]+)/.exec(block)?.[1];
    const js = /J([+-]?[\d.]+)/.exec(block)?.[1];
    if (mode !== "line" && (is !== undefined || js !== undefined)) {
      const i = is === undefined ? 0 : number(is, intX, decX);
      const j = js === undefined ? 0 : number(js, intY, decY);
      if (multiQuadrant) arcExtents(startX, startY, x, y, startX + i, startY + j, mode === "ccw", include);
    }
  }
  return { units, min, max, draws };
}

/** Adds the points where an arc crosses the axes of its center, so the extents hold every point of the arc. */
function arcExtents(
  sx: number,
  sy: number,
  ex: number,
  ey: number,
  cx: number,
  cy: number,
  ccw: boolean,
  include: (x: number, y: number) => void,
) {
  const r = Math.hypot(sx - cx, sy - cy);
  if (!r) return;
  const full = Math.abs(sx - ex) < 1e-9 && Math.abs(sy - ey) < 1e-9;
  const tau = 2 * Math.PI;
  const norm = (a: number) => ((a % tau) + tau) % tau;
  const start = norm(Math.atan2(sy - cy, sx - cx));
  const end = norm(Math.atan2(ey - cy, ex - cx));
  const sweep = full ? tau : ccw ? norm(end - start) : norm(start - end);
  for (let q = 0; q < 4; q++) {
    const angle = (q * Math.PI) / 2;
    const offset = ccw ? norm(angle - start) : norm(start - angle);
    if (offset <= sweep) include(cx + r * Math.cos(angle), cy + r * Math.sin(angle));
  }
}

/** The layer that the name of a file in a Gerber zip tells, or null when the name does not tell. */
export function classify(name: string): Layer | null {
  const lower = baseName(name).toLowerCase();
  // Design programs write short names; a longer name is no layer name, and the rules stay fast.
  if (lower.length > 255) return null;
  for (const [rule, layer] of nameRules) if (rule.test(lower)) return layer;
  return null;
}

export async function checkGerberZip(bytes: Uint8Array): Promise<FileCheck> {
  try {
    return await readGerberZip(bytes);
  } catch (error) {
    if (error instanceof ZipError || error instanceof GerberError) return fail(error.message);
    throw error;
  }
}

async function readGerberZip(bytes: Uint8Array): Promise<FileCheck> {
  let entries: ZipEntry[];
  try {
    entries = zipEntries(bytes);
  } catch (error) {
    return fail(error instanceof ZipError ? error.message : "The file is not a zip archive.");
  }
  // All reads of the zip share one budget of unpacked bytes, and each file is read on its own.
  const budget = unpackBudget();
  const decoder = new TextDecoder();
  const found = new Map<ZipEntry, Layer>();
  const unknown: string[] = [];
  for (const entry of entries) {
    if (/(^|\/)(__macosx|\.ds_store)/i.test(entry.name)) continue;
    let layer = classify(entry.name);
    // Gerber X2 files say what they are; read the start of the files that the name does not explain.
    if (!layer && /\.(gbr|ger|gbx|art|pho)$/i.test(entry.name)) {
      const head = decoder.decode(await zipReadStart(bytes, entry, 4096, budget));
      layer = fileFunction(head);
    }
    if (layer) found.set(entry, layer);
    else if (!ignored.test(entry.name.toLowerCase())) unknown.push(baseName(entry.name));
  }
  const layers = [...found.values()];
  const inner = [...found.entries()].filter(([, l]) => l === "inner-copper").length;
  const copperLayers = (layers.includes("top-copper") ? 1 : 0) + (layers.includes("bottom-copper") ? 1 : 0) + inner;
  const layerList = [
    ...(["top-copper", "bottom-copper"] as const).filter((l) => layers.includes(l)).map((l) => layerNames[l]),
    ...Array.from({ length: inner }, (_, i) => `Inner copper ${i + 1}`),
    ...(["top-mask", "bottom-mask", "top-silk", "bottom-silk", "top-paste", "bottom-paste", "outline", "drill"] as const)
      .filter((l) => layers.includes(l))
      .map((l) => layerNames[l]),
  ];
  const problems: string[] = [];
  const warnings: string[] = [];
  if (!found.size)
    return fail("The zip has no Gerber layers. Put the Gerber and drill files of one board in the zip, as your design program exports them.");
  if (!copperLayers) problems.push("The zip has no copper layer. Export the copper layers with the other Gerber files.");
  else if (copperLayers > 1 && copperLayers % 2)
    problems.push(`The zip has ${copperLayers} copper layers. A board has 1, 2, 4, 6 or more copper layers in pairs; check the export.`);
  const drill = layers.includes("drill");
  if (!drill) warnings.push("The zip has no drill file. If the board has holes, export the drill files (.drl) too.");
  if (unknown.length) warnings.push(`These files are not known Gerber layers and are not used: ${unknown.slice(0, 8).join(", ")}${unknown.length > 8 ? " and more" : ""}.`);

  let sizeMm: number[] | undefined;
  let units: string | undefined;
  const outline = [...found.entries()].find(([, l]) => l === "outline")?.[0];
  if (!outline)
    problems.push("The zip has no board outline layer (Edge_Cuts, .GKO or .GM1). Export the outline with the other layers; it sets the shape and the size of the board.");
  else {
    const extents = gerberExtents(decoder.decode(await zipRead(bytes, outline, maxLayerBytes, budget)));
    if (!extents.draws) problems.push(`The board outline layer (${baseName(outline.name)}) is empty. Draw the board edge, then export it again.`);
    else {
      if (!extents.units) warnings.push("The outline does not declare its unit. Summonmade reads it in millimetres.");
      const scale = extents.units === "inch" ? 25.4 : 1;
      units = extents.units ?? "mm";
      sizeMm = [(extents.max[0] - extents.min[0]) * scale, (extents.max[1] - extents.min[1]) * scale].map((v) => round(v, 2));
    }
  }
  // The factory rules: board size and layers, drill sizes, and the thinnest copper and silkscreen lines.
  // Each file is unpacked, measured and let go before the next one, so only one file is in memory at a time.
  const entriesOf = (wanted: Layer[]) => [...found.entries()].filter(([, l]) => wanted.includes(l)).map(([entry]) => entry);
  const measured = async <T>(wanted: Layer[], measure: (name: string, text: string) => T) => {
    const out: T[] = [];
    for (const entry of entriesOf(wanted)) out.push(measure(baseName(entry.name), decoder.decode(await zipRead(bytes, entry, maxLayerBytes, budget))));
    return out;
  };
  const commands = commandBudget();
  const ruled = boardRules({
    copperLayers,
    sizeMm,
    drills: await measured(["drill"], measureDrill),
    layers: [
      ...(await measured(["top-copper", "bottom-copper", "inner-copper"], (name, text) => measureLayer("copper", name, text, commands))),
      ...(await measured(["top-silk", "bottom-silk"], (name, text) => measureLayer("silk", name, text, commands))),
    ],
  });
  problems.push(...ruled.problems);
  warnings.push(...ruled.warnings);
  const summary = sizeMm && !problems.length
    ? `A ${copperLayers}-layer board, ${formatSize(sizeMm)}, with ${found.size} Gerber and drill files.`
    : `${found.size} Gerber and drill files${copperLayers ? ` with ${copperLayers} copper ${copperLayers === 1 ? "layer" : "layers"}` : ""}.`;
  return {
    ok: problems.length === 0,
    kind: "gerber",
    format: "Gerber zip",
    summary,
    problems,
    warnings,
    ...(sizeMm && { sizeMm }),
    ...(units && { units }),
    layers: layerList,
    copperLayers,
    outline: !!outline,
    drill,
    profile: profileLabel,
    rules: ruled.rules,
  };
}

function fail(problem: string): FileCheck {
  return { ok: false, kind: "gerber", format: "Zip", summary: "The zip could not be read as Gerber files.", problems: [problem], warnings: [] };
}
