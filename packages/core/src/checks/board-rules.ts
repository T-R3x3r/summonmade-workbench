import { asBox, bigEnough, context, fits, formatSize, limitText, rule, ruleLine, type Rule, type RuleFinding } from "./profile";

/**
 * The factory rules that a Gerber zip shows: the board size and the copper layers, the drill sizes in the drill
 * files, and the thinnest lines in the copper and silkscreen layers. The line widths come from the apertures
 * that draw lines; copper fills (regions) do not count. A Gerber file cannot tell a track from other copper with
 * certainty, so thin lines give warnings; the board size, the layers and the drills can block the order.
 */

/** A drill file: its text, or the tool diameters and the plating that `measureDrill` read from the text. */
export type DrillFile = { name: string; text: string } | { name: string; sizes: number[]; unplated: boolean };

/** A copper or silkscreen layer: its text, or the thinnest line that `measureLayer` read from the text. */
export type LayerFile = { layer: "copper" | "silk"; name: string; text: string } | { layer: "copper" | "silk"; name: string; thinnest: number | undefined };

/** The measures of a drill file, so that the text can go before the next file is read. */
export const measureDrill = (name: string, text: string): DrillFile => ({ name, sizes: drillSizes(text), unplated: unplated(name, text) });

/** The measures of a copper or silkscreen layer, so that the text can go before the next file is read. */
export const measureLayer = (layer: LayerFile["layer"], name: string, text: string, budget?: CommandBudget): LayerFile => ({
  layer,
  name,
  thinnest: thinnestLine(text, layer === "copper", budget),
});

/** A Gerber zip that Summonmade does not read, with the reason. */
export class GerberError extends Error {}

/** The most commands that the line check reads from the Gerber files of one zip together. */
export const maxGerberCommands = 4_000_000;

/** The commands that the line check can still read from the Gerber files of one zip. Give the same budget to each file. */
export interface CommandBudget {
  left: number;
}

/** A new budget for the line check of the Gerber files of one zip. */
export const commandBudget = (): CommandBudget => ({ left: maxGerberCommands });

/** The most apertures that one Gerber file can define for the line check; real files define a few hundred. */
const maxApertures = 100_000;

/** True when the characters from `from` to `to` hold one of the letters D, G, X or Y, which every operation needs. */
export function hasOperation(text: string, from: number, to: number) {
  for (let at = from; at < to; at++) {
    const c = text.charCodeAt(at);
    if (c === 68 || c === 71 || c === 88 || c === 89) return true;
  }
  return false;
}

/** True for the characters that \s matches in a pattern and that trim() removes. */
function isSpace(c: number) {
  if (c < 128) return c === 32 || (c >= 9 && c <= 13);
  return c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
}

/** True when the characters from `from` to `to` hold an X or a Y, then a digit, with a + or - between them or not. */
function hasCoordinate(text: string, from: number, to: number) {
  for (let at = from; at < to; at++) {
    const c = text.charCodeAt(at);
    if (c !== 88 && c !== 89) continue;
    let next = text.charCodeAt(at + 1);
    if (next === 43 || next === 45) next = text.charCodeAt(at + 2);
    if (next >= 48 && next <= 57) return true;
  }
  return false;
}

/** True when the characters from `from` to `to` are one or more digits. */
function digitsOnly(text: string, from: number, to: number) {
  if (from >= to) return false;
  for (let at = from; at < to; at++) {
    const c = text.charCodeAt(at);
    if (c < 48 || c > 57) return false;
  }
  return true;
}

/** The most tools that the drill check reads from one drill file; real files define a few dozen. */
const maxTools = 10_000;

const smallest = (values: number[]) => values.reduce((a, b) => Math.min(a, b), Infinity);
const largest = (values: number[]) => values.reduce((a, b) => Math.max(a, b), -Infinity);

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
  const headerEnd = /^%\s*$/m.exec(text)?.index;
  const header = headerEnd === undefined ? text : text.slice(0, headerEnd);
  // The FORMAT comment of KiCad, as in ; FORMAT={-:-/ absolute / metric / decimal}: only the first one, and only its first characters.
  const formatAt = header.search(/FORMAT=\{/i);
  const format = formatAt < 0 ? "" : (/^FORMAT=\{[^}]*/i.exec(header.slice(formatAt, formatAt + 256))?.[0] ?? "");
  const inch = /\bINCH\b/i.test(header) || /inch/i.test(format);
  const metric = /\bMETRIC\b/i.test(header) || /metric/i.test(format);
  const sizes: number[] = [];
  for (const match of text.matchAll(/^T(\d+)(?:[A-Z]\S*?)?C(\d*\.?\d+)/gm)) {
    sizes.push(Number(match[2]));
    if (sizes.length >= maxTools) break;
  }
  // Without a declared unit, sizes below 0.1 can only be inches.
  const scale = inch || (!metric && sizes.length && largest(sizes) < 0.1) ? 25.4 : 1;
  return sizes.filter((s) => s > 0).map((s) => round(s * scale, 4));
}

/** True for a drill file of holes without plating, by its name or its Gerber X2 file function. */
export function unplated(name: string, text: string): boolean {
  return /npth|non[-_ ]?plated|unplated/i.test(name) || /FileFunction,NonPlated/i.test(text.slice(0, 4096));
}

/**
 * Calls `each` with the start and the end of every command of a Gerber file in order: the extended commands between
 * percent signs, and the data commands up to and with their asterisk. Text that is neither is skipped. Each character
 * is read a fixed number of times, so the time grows with the length of the file and not faster.
 */
export function gerberCommands(text: string, each: (start: number, end: number) => void) {
  const n = text.length;
  let star = -1;
  let percent = -1;
  for (let at = 0; at < n; ) {
    if (percent < at) {
      percent = text.indexOf("%", at);
      if (percent < 0) percent = n;
    }
    if (star < at) {
      star = text.indexOf("*", at);
      if (star < 0) star = n;
    }
    if (at === percent) {
      const close = text.indexOf("%", at + 1);
      if (close < 0) {
        at++;
        continue;
      }
      each(at, close + 1);
      at = close + 1;
      continue;
    }
    // A data command is at least one character other than * and %, then an asterisk.
    const stop = Math.min(star, percent);
    if (stop === star && stop < n && stop > at) {
      each(at, stop + 1);
      at = stop + 1;
    } else at = stop === at ? at + 1 : stop;
  }
}

/**
 * The width of the thinnest line that a Gerber file draws, in millimetres; copper fills do not count. With a budget,
 * each command that the check reads takes one from the budget, and an empty budget gives a GerberError.
 */
export function thinnestLine(text: string, conductorsOnly = true, budget?: CommandBudget): number | undefined {
  const units = /%MOIN\*%/.test(text) ? 25.4 : 1;
  const apertures = new Map<number, { diameter: number; conductor: boolean }>();
  let pendingFunction = "";
  let anyFunction = false;
  let region = false;
  let current = -1;
  let lastOp = 2;
  const used = new Set<number>();
  gerberCommands(text, (start, end) => {
    if (budget && --budget.left < 0)
      throw new GerberError(`The Gerber files have more than ${maxGerberCommands.toLocaleString("en")} commands together. Export the board again, or ask Summonmade for a quote.`);
    if (text.charCodeAt(start) === 37) {
      const command = text.slice(start, end).replace(/\s+/g, "");
      if (command.startsWith("%TA.AperFunction,")) {
        const fn = /^%TA\.AperFunction,([^,*]+)/.exec(command);
        if (fn) {
          pendingFunction = fn[1];
          anyFunction = true;
        }
      }
      if (command.startsWith("%TD")) pendingFunction = "";
      if (command.startsWith("%ADD")) {
        const add = /^%ADD(\d+)C,([\d.]+)/.exec(command);
        if (add && (apertures.size < maxApertures || apertures.has(Number(add[1]))))
          apertures.set(Number(add[1]), { diameter: Number(add[2]) * units, conductor: pendingFunction === "Conductor" });
      }
      return;
    }
    // One pass over a data command: whether it has D, G, X or Y (without them it changes nothing that the check
    // reads), where its first and last characters other than spaces are, and whether spaces sit between them.
    let operation = false;
    let first = -1;
    let final = -1;
    let spaces = 0;
    for (let at = start; at < end; at++) {
      const c = text.charCodeAt(at);
      if (isSpace(c)) {
        spaces++;
        continue;
      }
      if (first < 0) first = at;
      final = at;
      if (c === 68 || c === 71 || c === 88 || c === 89) operation = true;
    }
    if (!operation) return;
    // The command without spaces is the text from `from` to the asterisk at `last` of `source`. Only a command with
    // spaces inside is copied.
    let source = text;
    let from = first;
    let last = final;
    if (spaces > first - start + (end - 1 - final)) {
      source = text.slice(first, final + 1).replace(/\s+/g, "");
      from = 0;
      last = source.length - 1;
    }
    if (source.startsWith("G04", from)) return;
    if (source.startsWith("G36", from)) region = true;
    if (source.startsWith("G37", from)) region = false;
    // The command ends in D and digits, then the asterisk: a D code of 10 or more after nothing or after G54
    // selects an aperture; D1, D2 and D3 (also D01, D02, D03) are the operations.
    let op = 0;
    const d = source.lastIndexOf("D", last);
    if (d >= from && digitsOnly(source, d + 1, last)) {
      const digits = last - d - 1;
      const code = Number(source.slice(d + 1, last));
      if (digits >= 2 && code >= 10 && (d === from || (d - 3 >= from && source.startsWith("G54", d - 3)))) {
        current = code;
        return;
      }
      if ((digits === 1 || (digits === 2 && source.charCodeAt(d + 1) === 48)) && code >= 1 && code <= 3) op = code;
    }
    if (op) lastOp = op;
    if (region || current < 10 || !(op === 1 || (!op && lastOp === 1))) return;
    if ((used.size < maxApertures || used.has(current)) && hasCoordinate(source, from, last)) used.add(current);
  });
  const widths = [...used]
    .map((d) => apertures.get(d))
    .filter((a): a is { diameter: number; conductor: boolean } => !!a && a.diameter > 0.001 && (!conductorsOnly || !anyFunction || a.conductor))
    .map((a) => a.diameter);
  return widths.length ? round(smallest(widths), 4) : undefined;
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
    const sizes = "text" in file ? drillSizes(file.text) : file.sizes;
    const list = ("text" in file ? unplated(file.name, file.text) : file.unplated) ? holes : plated;
    for (const size of sizes) list.push(size);
  }
  if (plated.length || holes.length) out.smallestDrillMm = Math.min(smallest(plated), smallest(holes));
  const drillRule = rule("pcb.hole.size", ctx);
  if (plated.length && drillRule && typeof drillRule.min === "number") {
    const low = smallest(plated);
    const ok = low >= drillRule.min - 1e-6;
    out.rules.push(finding(drillRule, ok ? "pass" : "fail", low));
    if (!ok) out.problems.push(ruleLine(drillRule, `the smallest drill is ${formatSize(low)}`));
  }
  const npthRule = rule("pcb.hole.npth", ctx);
  if (holes.length && npthRule && typeof npthRule.min === "number") {
    const low = smallest(holes);
    const ok = low >= npthRule.min - 1e-6;
    out.rules.push(finding(npthRule, ok ? "pass" : "fail", low));
    if (!ok) out.problems.push(ruleLine(npthRule, `the smallest hole without plating is ${formatSize(low)}`));
  }
  const lines = (layer: LayerFile["layer"]) =>
    measures.layers
      .filter((f) => f.layer === layer)
      .map((f) => ("text" in f ? thinnestLine(f.text, layer === "copper") : f.thinnest))
      .filter((w): w is number => w !== undefined);
  for (const [layer, id, what] of [
    ["copper", "pcb.track.width", "the thinnest copper line"],
    ["silk", "pcb.silk.width", "the thinnest silkscreen line"],
  ] as const) {
    const widths = lines(layer);
    const r = rule(id, ctx);
    if (!widths.length || !r || typeof r.min !== "number") continue;
    const low = smallest(widths);
    const ok = low >= r.min - 1e-6;
    out.rules.push(finding(r, ok ? "pass" : "warn", low));
    const qualifier = layer === "copper" ? ` for ${ctx.copperOz} oz copper and ${measures.copperLayers} layers` : "";
    if (!ok) out.warnings.push(`${ruleLine(r, `${what} is ${formatSize(low)}`, `${limitText(r)}${qualifier}`)} Check the design.`);
  }
  return out;
}
