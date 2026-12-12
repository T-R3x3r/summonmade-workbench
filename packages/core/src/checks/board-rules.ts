import { round } from "./mesh";
import { asBox, bigEnough, context, fits, formatSize, limitText, rule, ruleLine, type Rule, type RuleFinding } from "./profile";

// A Gerber file cannot tell a track from other copper with certainty, so thin lines give warnings only.

type DrillFile = ReturnType<typeof measureDrill>;
type LayerFile = ReturnType<typeof measureLayer>;

export const measureDrill = (name: string, text: string) => ({ minimum: smallest(drillSizes(text)), unplated: unplated(name, text) });

export const measureLayer = (layer: "copper" | "silk", text: string, budget: CommandBudget) => ({
  layer,
  thinnest: thinnestLine(text, layer === "copper", budget),
});

export class GerberError extends Error {}

const maxGerberCommands = 4_000_000;

interface CommandBudget {
  left: number;
}

export const commandBudget = (): CommandBudget => ({ left: maxGerberCommands });

const maxApertures = 100_000;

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

function digitsOnly(text: string, from: number, to: number) {
  if (from >= to) return false;
  for (let at = from; at < to; at++) {
    const c = text.charCodeAt(at);
    if (c < 48 || c > 57) return false;
  }
  return true;
}

const maxTools = 10_000;

const smallest = (values: number[]) => values.reduce((a, b) => Math.min(a, b), Infinity);
const largest = (values: number[]) => values.reduce((a, b) => Math.max(a, b), -Infinity);

interface BoardRuleResult {
  problems: string[];
  warnings: string[];
  rules: RuleFinding[];
}

function finding(r: Rule, status: RuleFinding["status"], measured?: RuleFinding["measured"], limit?: RuleFinding["limit"]): RuleFinding {
  const fallback = r.min ?? r.max ?? r.options?.map(String).join(", ") ?? r.value;
  const value = limit ?? (Array.isArray(fallback) && Array.isArray(fallback[0]) ? (fallback[0] as number[]) : (fallback as RuleFinding["limit"]));
  return { id: r.id, title: r.title, status, ...(measured !== undefined && { measured }), ...(value !== undefined && { limit: value }), ...(r.unit && { unit: r.unit }) };
}

/** The tool diameters of an Excellon file, in millimetres. */
function drillSizes(text: string): number[] {
  const headerEnd = /^%\s*$/m.exec(text)?.index;
  const header = headerEnd === undefined ? text : text.slice(0, headerEnd);
  // The FORMAT comment of KiCad: ; FORMAT={-:-/ absolute / metric / decimal}.
  const formatAt = header.search(/FORMAT=\{/i);
  const format = formatAt < 0 ? "" : (/^FORMAT=\{[^}]*/i.exec(header.slice(formatAt, formatAt + 256))?.[0] ?? "");
  const inch = /\bINCH\b/i.test(header) || /inch/i.test(format);
  const metric = /\bMETRIC\b/i.test(header) || /metric/i.test(format);
  const sizes: number[] = [];
  for (const match of text.matchAll(/^T(\d+)(?:[A-Z]\S*?)?C(\d*\.?\d+)/gm)) {
    const diameter = Number(match[2]);
    if (!Number.isFinite(diameter)) throw new GerberError("A drill diameter is outside the numeric range. Export the drill file again.");
    sizes.push(diameter);
    if (sizes.length >= maxTools) break;
  }
  // Without a declared unit, sizes below 0.1 can only be inches.
  const scale = inch || (!metric && sizes.length && largest(sizes) < 0.1) ? 25.4 : 1;
  return sizes.filter((s) => s > 0).map((s) => round(s * scale, 4));
}

function unplated(name: string, text: string): boolean {
  return /npth|non[-_ ]?plated|unplated/i.test(name) || /FileFunction,NonPlated/i.test(text.slice(0, 4096));
}

/**
 * Calls `each` with the start and the end of every extended command (between percent signs) and data command (up to
 * and with its asterisk). The time grows linearly with the length of the file.
 */
function gerberCommands(text: string, each: (start: number, end: number) => void) {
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

/** In millimetres; copper fills (regions) do not count. An empty budget gives a GerberError. */
function thinnestLine(text: string, conductorsOnly: boolean, budget: CommandBudget): number | undefined {
  const units = /%MOIN\*%/.test(text) ? 25.4 : 1;
  const apertures = new Map<number, { diameter: number; conductor: boolean }>();
  let pendingFunction = "";
  let anyFunction = false;
  let region = false;
  let current = -1;
  let lastOp = 2;
  const used = new Set<number>();
  gerberCommands(text, (start, end) => {
    if (--budget.left < 0)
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
  let plated = Infinity, holes = Infinity;
  for (const drill of measures.drills) {
    if (drill.unplated) holes = Math.min(holes, drill.minimum);
    else plated = Math.min(plated, drill.minimum);
  }
  for (const [low, id, what] of [
    [plated, "pcb.hole.size", "the smallest drill"],
    [holes, "pcb.hole.npth", "the smallest hole without plating"],
  ] as const) {
    const r = rule(id, ctx);
    if (!Number.isFinite(low) || typeof r?.min !== "number") continue;
    const ok = low >= r.min - 1e-6;
    out.rules.push(finding(r, ok ? "pass" : "fail", low));
    if (!ok) out.problems.push(ruleLine(r, `${what} is ${formatSize(low)}`));
  }
  const lines = (layer: LayerFile["layer"]) =>
    measures.layers
      .filter((f) => f.layer === layer)
      .map((f) => f.thinnest)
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
