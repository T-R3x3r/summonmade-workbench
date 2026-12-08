import standard from "../../profiles/standard.json";

/**
 * The factory profile: the manufacturing rules that the file checks, the board checks and the quotes of
 * summonmade.com use. The JSON file is profiles/standard.json in this package, the standard factory
 * profile; profiles/schema.json describes the format, so a rule has one value everywhere.
 *
 * Rules with one id are variants: rule(id, context) gives the first variant whose conditions ("when") hold for
 * the context. A context holds what a check knows, for example { layers: 4, copperOz: 1 }; the defaults of the
 * process fill in the rest. Texts for people name the rule id and the profile, never the factory.
 */

export type Scalar = number | string | boolean;
export type Range = { min?: number; max?: number; above?: number; below?: number };
export type Condition = Scalar | Scalar[] | Range;
export type Size = number | number[] | number[][];
export type Context = Record<string, Scalar | undefined>;
export type ProcessId = "pcb" | "pcb-assembly" | "3d-print" | "cnc" | "sheet-metal";

export interface Rule {
  id: string;
  process: ProcessId;
  title: string;
  kind: "limit" | "advice" | "info";
  source: string;
  min?: Size;
  max?: Size;
  recommended?: number;
  options?: Scalar[];
  value?: Scalar;
  params?: Record<string, number>;
  table?: Record<string, number>[];
  unit?: string;
  when?: Record<string, Condition>;
  quote?: string;
  status?: "confirmed" | "conflict" | "assumed";
  note?: string;
}

export interface Material {
  id: string;
  name: string;
  technology?: string;
  class?: string;
  aliases: string[];
}

export interface Source {
  url: string | null;
  read: string;
  updated?: string;
  title?: string;
}

export interface Profile {
  format: string;
  id: string;
  title: string;
  version: string;
  description?: string;
  sources: Record<string, Source>;
  defaults: Partial<Record<ProcessId, Context>>;
  materials: Partial<Record<ProcessId, Material[]>>;
  rules: Rule[];
}

/** The result of one rule in a check: what was measured and the limit. */
export interface RuleFinding {
  id: string;
  title: string;
  status: "pass" | "warn" | "fail";
  measured?: number | number[] | string;
  limit?: number | number[] | string;
  unit?: string;
}

export const FORMAT = "summonmade.factory-profile/1";
export const PROCESSES: ProcessId[] = ["pcb", "pcb-assembly", "3d-print", "cnc", "sheet-metal"];
export const profile = standard as unknown as Profile;
/** The name of the profile for people: "standard 2026-12-03". */
export const profileLabel = `${profile.id} ${profile.version}`;

const TECHNOLOGIES = ["sla", "mjf", "sls", "slm", "fdm"];
/**
 * Words that a text for people must never hold, for example the names of a supplier. The checks name
 * rules and the profile, never a supplier. The standard profile has no such words; a program with a
 * list of supplier names gives the list to validateProfile.
 */
export interface ValidateOptions {
  forbiddenWords?: RegExp;
}

const same = (a: Scalar, b: Scalar) =>
  typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 : String(a).toLowerCase() === String(b).toLowerCase();

export function conditionHolds(condition: Condition, value: Scalar | undefined): boolean {
  if (value === undefined || value === null) return false;
  if (Array.isArray(condition)) return condition.some((item) => same(item, value));
  if (typeof condition === "object") {
    const n = Number(value);
    if (!Number.isFinite(n)) return false;
    return (
      (condition.min === undefined || n >= condition.min - 1e-9) &&
      (condition.max === undefined || n <= condition.max + 1e-9) &&
      (condition.above === undefined || n > condition.above + 1e-9) &&
      (condition.below === undefined || n < condition.below - 1e-9)
    );
  }
  return same(condition, value);
}

/** True when every condition holds for the context; a condition on a key that the context lacks does not hold. */
export function matches(when: Rule["when"], context: Context): boolean {
  return Object.entries(when ?? {}).every(([key, condition]) => conditionHolds(condition, context[key]));
}

/** The defaults of a process with the known values on top; undefined values do not count. */
export function context(process: ProcessId, known: Context = {}, source: Profile = profile): Context {
  const out: Context = { ...(source.defaults[process] ?? {}) };
  for (const [key, value] of Object.entries(known)) if (value !== undefined) out[key] = value;
  return out;
}

/** The first variant of a rule whose conditions hold for the context. */
export function rule(id: string, ctx: Context = {}, source: Profile = profile): Rule | undefined {
  return source.rules.find((r) => r.id === id && matches(r.when, ctx));
}

export const normalize = (text: string) => text.toLowerCase().replace(/aluminum/g, "aluminium").replace(/[^a-z0-9]/g, "");

/** The material of the profile that a free-text material names: by id, name or alias, or by one word of it. */
export function material(process: ProcessId, text: string, source: Profile = profile): Material | undefined {
  const key = normalize(text);
  if (!key) return undefined;
  const items = source.materials[process] ?? [];
  const direct = items.find((m) => [normalize(m.id), normalize(m.name), ...m.aliases].includes(key));
  if (direct) return direct;
  for (const word of text.split(/[\s,;/()]+/).map(normalize).filter(Boolean))
    for (const m of items) if (m.aliases.includes(word) || normalize(m.id) === word) return m;
  return undefined;
}

/** The 3D printing technology of a material text: its material's, else a technology word such as "(SLA)". */
export function technology(text: string, source: Profile = profile): string | undefined {
  const found = material("3d-print", text, source);
  if (found?.technology) return found.technology;
  return TECHNOLOGIES.find((t) => new RegExp(`\\b${t}\\b`, "i").test(text));
}

/** The rule context of a part of a process with a material: the material id, technology or class. */
export function partContext(process: ProcessId, materialText = "", known: Context = {}): Context {
  const found = materialText ? material(process, materialText) : undefined;
  const extra: Context = {};
  if (found) {
    extra.material = found.id;
    if (found.technology) extra.technology = found.technology;
    if (found.class) extra.materialClass = found.class;
  } else if (process === "3d-print" && materialText) {
    extra.technology = technology(materialText);
  }
  return context(process, { ...extra, ...known });
}

const fmt = (n: number) => {
  const text = n.toFixed(3).replace(/\.?0+$/, "");
  return text === "-0" || text === "" ? "0" : text;
};

/** 0.1 -> "0.1 mm"; [670, 600] -> "670 × 600 mm"; [[5, 5, 5], [10, 2, 2]] -> "5 × 5 × 5 mm or 10 × 2 × 2 mm". */
export function formatSize(value: Size | Scalar, unit = "mm"): string {
  if (["layers", "sides", "boards"].includes(unit) && value === 1) unit = unit.slice(0, -1);
  const suffix = unit && unit !== "ratio" ? ` ${unit}` : "";
  if (Array.isArray(value) && Array.isArray(value[0])) return (value as number[][]).map((v) => formatSize(v, unit)).join(" or ");
  if (Array.isArray(value)) return (value as number[]).map(fmt).join(" × ") + suffix;
  if (typeof value === "number") return fmt(value) + suffix;
  return `${value}${suffix}`;
}

/** The limit in words: "at least 0.1 mm", "at most 670 × 600 mm", "one of 1, 2, 4 layers". */
export function limitText(r: Rule): string {
  const parts: string[] = [];
  if (r.min !== undefined) parts.push(`at least ${formatSize(r.min, r.unit)}`);
  if (r.max !== undefined) parts.push(`at most ${formatSize(r.max, r.unit)}`);
  if (r.options) parts.push(`one of ${r.options.join(", ")}${r.unit && r.unit !== "ratio" ? ` ${r.unit}` : ""}`);
  if (!parts.length && r.value !== undefined) parts.push(formatSize(r.value, r.unit));
  return parts.join(" and ");
}

/** "Rule pcb.size.max (Largest board): the board is 700 × 600 mm; the limit is at most 670 × 600 mm." */
export function ruleLine(r: Rule, text: string, limit = limitText(r)): string {
  return `Rule ${r.id} (${r.title}): ${text}${limit ? `; the limit is ${limit}` : ""}.`;
}

/** True when a part of this size fits a box limit in some orientation; a shorter limit limits the largest sides. */
export function fits(size: readonly number[], limit: readonly number[]): boolean {
  const a = [...size].sort((x, y) => y - x);
  const b = [...limit].sort((x, y) => y - x);
  return a.every((v, i) => v <= (b[i] ?? Infinity) + 1e-9);
}

/** True when a part is at least the limit: a box, or a list of boxes of which one is enough. */
export function bigEnough(size: readonly number[], limit: Size): boolean {
  const boxes = (Array.isArray(limit) && Array.isArray(limit[0]) ? limit : [Array.isArray(limit) ? limit : [limit]]) as number[][];
  const a = [...size].sort((x, y) => y - x);
  return boxes.some((box) => [...box].sort((x, y) => y - x).every((v, i) => (a[i] ?? 0) >= v - 1e-9));
}

/** A size limit as a box with at least `sides` sides: a limit on the longest side only repeats that side. */
export function asBox(limit: Size | undefined, sides: number): number[] {
  const box = Array.isArray(limit) ? (Array.isArray(limit[0]) ? (limit[0] as number[]) : (limit as number[])) : limit === undefined ? [] : [limit];
  const out = [...box];
  while (out.length < sides && out.length) out.push(out[out.length - 1]);
  return out;
}

/** The size rules (largest and smallest part) of a process in a context. */
export function sizeRules(process: ProcessId, ctx: Context): { max?: Rule; min?: Rule } {
  const ids: Record<ProcessId, [string, string]> = {
    pcb: ["pcb.size.max", "pcb.size.min"],
    "pcb-assembly": ["pcba.size.max", "pcba.size.min"],
    "3d-print": ["print.size.max", "print.size.min"],
    cnc: ["cnc.size.max", "cnc.size.min"],
    "sheet-metal": ["sheet.size.max", ""],
  };
  const [big, small] = ids[process];
  return { max: rule(big, ctx), min: small ? rule(small, ctx) : undefined };
}

/** The largest part of a process and material, as a box with at least `sides` sides. */
export function maxSize(process: ProcessId, materialText = "", sides = 3, known: Context = {}): number[] {
  return asBox(sizeRules(process, partContext(process, materialText, known)).max?.max, sides);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const sizeOk = (v: unknown) =>
  isNumber(v) || (Array.isArray(v) && v.length > 0 && (v.every(isNumber) || v.every((b) => Array.isArray(b) && b.length > 0 && b.every(isNumber))));

/** The problems of a profile; empty for a valid profile. */
export function validateProfile(data: unknown, options: ValidateOptions = {}): string[] {
  const errors: string[] = [];
  const named = (text: string) => options.forbiddenWords?.test(text) ?? false;
  if (!data || typeof data !== "object" || Array.isArray(data)) return ["The profile is not a JSON object."];
  const p = data as Record<string, unknown>;
  for (const key of ["format", "id", "title", "version", "sources", "defaults", "materials", "rules"])
    if (!(key in p)) errors.push(`The key "${key}" is missing.`);
  if (errors.length) return errors;
  if (p.format !== FORMAT) errors.push(`format must be "${FORMAT}".`);
  if (typeof p.id !== "string" || !SLUG.test(p.id)) errors.push("id must be lower case letters, digits and hyphens.");
  if (typeof p.version !== "string" || !DAY.test(p.version)) errors.push("version must be a day: YYYY-MM-DD.");
  if (named(String(p.title)) || named(String(p.description ?? ""))) errors.push("The title or the description names a supplier.");
  const sources = (p.sources ?? {}) as Record<string, Source>;
  for (const [key, source] of Object.entries(sources)) {
    if (!(source.url === null || (typeof source.url === "string" && source.url.startsWith("https://"))))
      errors.push(`Source ${key} needs an https address, or null.`);
    if (!DAY.test(String(source.read))) errors.push(`Source ${key} needs the day it was read.`);
  }
  const materialIds: Record<string, Set<string>> = {};
  for (const [process, items] of Object.entries((p.materials ?? {}) as Record<string, Material[]>)) {
    if (!PROCESSES.includes(process as ProcessId)) errors.push(`materials: unknown process "${process}".`);
    const ids = (materialIds[process] = new Set());
    for (const m of items) {
      if (!SLUG.test(m.id)) errors.push(`materials.${process}: a material needs an id of lower case letters, digits and hyphens.`);
      if (ids.has(m.id)) errors.push(`materials.${process}: the id ${m.id} is used twice.`);
      ids.add(m.id);
      if (named(m.name)) errors.push(`Material ${m.id} names a supplier.`);
      if (!m.aliases.every((a) => /^[a-z0-9]+$/.test(a))) errors.push(`Material ${m.id}: aliases must be lower case letters and digits.`);
    }
  }
  const rules = p.rules as Rule[];
  if (!Array.isArray(rules) || !rules.length) return [...errors, "rules must be a list with at least one rule."];
  const seen = new Map<string, string[]>();
  rules.forEach((r, index) => {
    const where = `rules[${index}] (${r.id})`;
    if (!ID.test(r.id)) errors.push(`${where}: the id must be dotted words, such as pcb.track.width.`);
    if (!PROCESSES.includes(r.process)) errors.push(`${where}: unknown process "${r.process}".`);
    if (!["limit", "advice", "info"].includes(r.kind)) errors.push(`${where}: kind must be limit, advice or info.`);
    if (!(r.source in sources)) errors.push(`${where}: the source "${r.source}" is not in sources.`);
    if (!r.title?.trim()) errors.push(`${where}: the title is empty.`);
    else if (named(r.title)) errors.push(`${where}: the title names a supplier.`);
    for (const key of ["min", "max"] as const) if (key in r && !sizeOk(r[key])) errors.push(`${where}: ${key} must be a number, a box or a list of boxes.`);
    if (r.kind !== "info" && !["min", "max", "options", "value", "params", "table"].some((k) => k in r))
      errors.push(`${where}: a ${r.kind} needs a value: min, max, options, value, params or table.`);
    if (r.status && !["confirmed", "conflict", "assumed"].includes(r.status)) errors.push(`${where}: unknown status "${r.status}".`);
    const key = JSON.stringify(r.when ?? {});
    const variants = seen.get(r.id) ?? [];
    if (variants.includes(key)) errors.push(`${where}: an earlier variant of ${r.id} has the same conditions.`);
    if (variants.includes("{}")) errors.push(`${where}: an earlier variant of ${r.id} has no conditions, so this variant never applies.`);
    variants.push(key);
    seen.set(r.id, variants);
    const materialCondition = r.when?.material;
    if (materialCondition !== undefined)
      for (const m of Array.isArray(materialCondition) ? materialCondition : [materialCondition])
        if (!materialIds[r.process]?.has(String(m))) errors.push(`${where}: the material ${String(m)} is not in materials.${r.process}.`);
  });
  return errors;
}
