import { asBox, bigEnough, context, fits, formatSize, limitText, rule, ruleLine, type Rule, type RuleFinding } from "./profile";

/**
 * The factory rules that a Gerber zip shows: the board size and the copper layers, the drill sizes in the drill
 * files, and the thinnest lines in the copper and silkscreen layers. The line widths come from the apertures
 * that draw lines; copper fills (regions) do not count. A Gerber file cannot tell a track from other copper with
 * certainty, so thin lines give warnings; the board size, the layers and the drills can block the order.
 */

export interface DrillFile {
  name: string;
  text: string;
}

export interface LayerFile {
  layer: "copper" | "silk";
  name: string;
  text: string;
}

export interface BoardRuleResult {
  problems: string[];
  warnings: string[];
  rules: RuleFinding[];
  smallestDrillMm?: number;
}

const round = (value: number, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;

function finding(r: Rule, status: RuleFinding["status"], measured?: RuleFinding["measured"], limit?: RuleFinding["limit"]): RuleFinding {
  const fallback = r.min ?? r.max ?? r.options?.map(String).join(", ") ?? r.value;
  const value = limit ?? (Array.isArray(fallback) && Array.isArray(fallback[0]) ? (fallback[0] as number[]) : (fallback as RuleFinding["limit"]));
  return { id: r.id, title: r.title, status, ...(measured !== undefined && { measured }), ...(value !== undefined && { limit: value }), ...(r.unit && { unit: r.unit }) };
}

/** The tool diameters of an Excellon drill file, in millimetres. */
export function drillSizes(text: string): number[] {
  const header = text.split(/^%\s*$/m)[0] ?? text;
  const inch = /\bINCH\b/i.test(header) || /FORMAT=\{[^}]*inch/i.test(header);
  const metric = /\bMETRIC\b/i.test(header) || /FORMAT=\{[^}]*metric/i.test(header);
  const sizes: number[] = [];
  for (const match of text.matchAll(/^T(\d+)(?:[A-Z]\S*?)?C(\d*\.?\d+)/gm)) sizes.push(Number(match[2]));
  // Without a declared unit, sizes below 0.1 can only be inches.
  const scale = inch || (!metric && sizes.length && Math.max(...sizes) < 0.1) ? 25.4 : 1;
  return sizes.filter((s) => s > 0).map((s) => round(s * scale, 4));
}

/** True for a drill file of holes without plating, by its name or its Gerber X2 file function. */
export function unplated(name: string, text: string): boolean {
  return /npth|non[-_ ]?plated|unplated/i.test(name) || /FileFunction,NonPlated/i.test(text.slice(0, 4096));
}

/** The width of the thinnest line that a Gerber file draws, in millimetres; copper fills do not count. */
export function thinnestLine(text: string, conductorsOnly = true): number | undefined {
  const units = /%MOIN\*%/.test(text) ? 25.4 : 1;
  const apertures = new Map<number, { diameter: number; conductor: boolean }>();
  let pendingFunction = "";
  let anyFunction = false;
  let region = false;
  let current = -1;
  let lastOp = 2;
  const used = new Set<number>();
  for (const match of text.matchAll(/%[^%]*%|[^*%]+\*/g)) {
    const command = match[0].replace(/\s+/g, "");
    if (command.startsWith("%")) {
      const fn = /^%TA\.AperFunction,([^,*]+)/.exec(command);
      if (fn) {
        pendingFunction = fn[1];
        anyFunction = true;
      }
      if (/^%TD/.test(command)) pendingFunction = "";
      const add = /^%ADD(\d+)C,([\d.]+)/.exec(command);
      if (add) apertures.set(Number(add[1]), { diameter: Number(add[2]) * units, conductor: pendingFunction === "Conductor" });
      continue;
    }
    if (command.startsWith("G04")) continue;
    if (/^G36/.test(command)) region = true;
    if (/^G37/.test(command)) region = false;
    const select = /(?:^|G54)D(\d{2,})\*$/.exec(command);
    if (select && Number(select[1]) >= 10) {
      current = Number(select[1]);
      continue;
    }
    const op = /D0?([123])\*$/.exec(command)?.[1];
    if (op) lastOp = Number(op);
    const coordinate = /[XY][+-]?\d/.test(command);
    if (!region && coordinate && (op === "1" || (!op && lastOp === 1)) && current >= 10) used.add(current);
  }
  const widths = [...used]
    .map((d) => apertures.get(d))
    .filter((a): a is { diameter: number; conductor: boolean } => !!a && a.diameter > 0.001 && (!conductorsOnly || !anyFunction || a.conductor))
    .map((a) => a.diameter);
  return widths.length ? round(Math.min(...widths), 4) : undefined;
}

/** Tests the measures of a Gerber zip against the factory profile. */
export function boardRules(measures: { copperLayers: number; sizeMm?: number[]; drills: DrillFile[]; layers: LayerFile[] }): BoardRuleResult {
  const out: BoardRuleResult = { problems: [], warnings: [], rules: [] };
  const ctx = context("pcb", { layers: measures.copperLayers || undefined });
  const layersRule = rule("pcb.layers", ctx);
  if (layersRule?.options && measures.copperLayers) {
    const ok = layersRule.options.includes(measures.copperLayers);
    out.rules.push(finding(layersRule, ok ? "pass" : "fail", measures.copperLayers));
    // An odd number of layers has its own problem in the Gerber check.
    const odd = measures.copperLayers > 1 && measures.copperLayers % 2 === 1;
    if (!ok && !odd) out.problems.push(ruleLine(layersRule, `the zip has ${measures.copperLayers} copper layers`));
  }
  const size = measures.sizeMm;
  if (size) {
    const big = rule("pcb.size.max", ctx);
    const small = rule("pcb.size.min", ctx);
    if (big?.max !== undefined) {
      const ok = fits(size, asBox(big.max, 2));
      out.rules.push(finding(big, ok ? "pass" : "fail", size));
      if (!ok) out.problems.push(`${ruleLine(big, `the board is ${formatSize(size)}`)} Split the board, or ask Summonmade for a quote.`);
    }
    if (small?.min !== undefined) {
      const ok = bigEnough(size, small.min);
      out.rules.push(finding(small, ok ? "pass" : "fail", size));
      if (!ok) out.problems.push(`${ruleLine(small, `the board outline is only ${formatSize(size)}`)} Check the outline and its unit.`);
    }
  }
  const plated: number[] = [];
  const holes: number[] = [];
  for (const file of measures.drills) {
    const sizes = drillSizes(file.text);
    (unplated(file.name, file.text) ? holes : plated).push(...sizes);
  }
  const all = [...plated, ...holes];
  if (all.length) out.smallestDrillMm = Math.min(...all);
  const drillRule = rule("pcb.hole.size", ctx);
  if (plated.length && drillRule && typeof drillRule.min === "number") {
    const low = Math.min(...plated);
    const ok = low >= drillRule.min - 1e-6;
    out.rules.push(finding(drillRule, ok ? "pass" : "fail", low));
    if (!ok) out.problems.push(ruleLine(drillRule, `the smallest drill is ${formatSize(low)}`));
  }
  const npthRule = rule("pcb.hole.npth", ctx);
  if (holes.length && npthRule && typeof npthRule.min === "number") {
    const low = Math.min(...holes);
    const ok = low >= npthRule.min - 1e-6;
    out.rules.push(finding(npthRule, ok ? "pass" : "fail", low));
    if (!ok) out.problems.push(ruleLine(npthRule, `the smallest hole without plating is ${formatSize(low)}`));
  }
  const lines = (layer: LayerFile["layer"]) =>
    measures.layers
      .filter((f) => f.layer === layer)
      .map((f) => thinnestLine(f.text, layer === "copper"))
      .filter((w): w is number => w !== undefined);
  for (const [layer, id, what] of [
    ["copper", "pcb.track.width", "the thinnest copper line"],
    ["silk", "pcb.silk.width", "the thinnest silkscreen line"],
  ] as const) {
    const widths = lines(layer);
    const r = rule(id, ctx);
    if (!widths.length || !r || typeof r.min !== "number") continue;
    const low = Math.min(...widths);
    const ok = low >= r.min - 1e-6;
    out.rules.push(finding(r, ok ? "pass" : "warn", low));
    const qualifier = layer === "copper" ? ` for ${ctx.copperOz} oz copper and ${measures.copperLayers} layers` : "";
    if (!ok) out.warnings.push(`${ruleLine(r, `${what} is ${formatSize(low)}`, `${limitText(r)}${qualifier}`)} Check the design.`);
  }
  return out;
}
