import standard from "../../profiles/standard.json";

// Rules with one id are variants: rule(id, context) gives the first variant whose conditions hold for the context.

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

export interface RuleFinding {
  id: string;
  title: string;
  status: "pass" | "warn" | "fail";
  measured?: number | number[] | string;
  limit?: number | number[] | string;
  unit?: string;
}

export const PROCESSES: ProcessId[] = ["pcb", "pcb-assembly", "3d-print", "cnc", "sheet-metal"];
export const profile = standard as unknown as Profile;
export const profileLabel = `${profile.id} ${profile.version}`;

const TECHNOLOGIES = ["sla", "mjf", "sls", "slm", "fdm", "wjp", "bj"];

const same = (a: Scalar, b: Scalar) =>
  typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 : String(a).toLowerCase() === String(b).toLowerCase();

function conditionHolds(condition: Condition, value: Scalar | undefined): boolean {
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

/** A condition on a key that the context lacks does not hold. */
export function matches(when: Rule["when"], context: Context): boolean {
  return Object.entries(when ?? {}).every(([key, condition]) => conditionHolds(condition, context[key]));
}

export function context(process: ProcessId, known: Context = {}, source: Profile = profile): Context {
  const out: Context = { ...(source.defaults[process] ?? {}) };
  for (const [key, value] of Object.entries(known)) if (value !== undefined) out[key] = value;
  return out;
}

export function rule(id: string, ctx: Context = {}, source: Profile = profile): Rule | undefined {
  return source.rules.find((r) => r.id === id && matches(r.when, ctx));
}

export const normalize = (text: string) => text.toLowerCase().replace(/aluminum/g, "aluminium").replace(/[^a-z0-9]/g, "");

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

export function technology(text: string, source: Profile = profile): string | undefined {
  const found = material("3d-print", text, source);
  if (found?.technology) return found.technology;
  return TECHNOLOGIES.find((t) => new RegExp(`\\b${t}\\b`, "i").test(text));
}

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

export function formatSize(value: Size | Scalar, unit = "mm"): string {
  if (["layers", "sides", "boards"].includes(unit) && value === 1) unit = unit.slice(0, -1);
  const suffix = unit && unit !== "ratio" ? ` ${unit}` : "";
  if (Array.isArray(value) && Array.isArray(value[0])) return (value as number[][]).map((v) => formatSize(v, unit)).join(" or ");
  if (Array.isArray(value)) return (value as number[]).map(fmt).join(" × ") + suffix;
  if (typeof value === "number") return fmt(value) + suffix;
  return `${value}${suffix}`;
}

export function limitText(r: Rule): string {
  const parts: string[] = [];
  if (r.min !== undefined) parts.push(`at least ${formatSize(r.min, r.unit)}`);
  if (r.max !== undefined) parts.push(`at most ${formatSize(r.max, r.unit)}`);
  if (r.options) parts.push(`one of ${r.options.join(", ")}${r.unit && r.unit !== "ratio" ? ` ${r.unit}` : ""}`);
  if (!parts.length && r.value !== undefined) parts.push(formatSize(r.value, r.unit));
  return parts.join(" and ");
}

export function ruleLine(r: Rule, text: string, limit = limitText(r)): string {
  return `Rule ${r.id} (${r.title}): ${text}${limit ? `; the limit is ${limit}` : ""}.`;
}

/** In some orientation; a limit with fewer sides limits the largest sides. */
export function fits(size: readonly number[], limit: readonly number[]): boolean {
  const a = [...size].sort((x, y) => y - x);
  const b = [...limit].sort((x, y) => y - x);
  return a.every((v, i) => v <= (b[i] ?? Infinity) + 1e-9);
}

/** The limit is a box, or a list of boxes of which one is enough. */
export function bigEnough(size: readonly number[], limit: Size): boolean {
  const boxes = (Array.isArray(limit) && Array.isArray(limit[0]) ? limit : [Array.isArray(limit) ? limit : [limit]]) as number[][];
  const a = [...size].sort((x, y) => y - x);
  return boxes.some((box) => [...box].sort((x, y) => y - x).every((v, i) => (a[i] ?? 0) >= v - 1e-9));
}

/** A limit on the longest side only repeats that side. */
export function asBox(limit: Size | undefined, sides: number): number[] {
  const box = Array.isArray(limit) ? (Array.isArray(limit[0]) ? (limit[0] as number[]) : (limit as number[])) : limit === undefined ? [] : [limit];
  const out = [...box];
  while (out.length < sides && out.length) out.push(out[out.length - 1]);
  return out;
}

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

export function maxSize(process: ProcessId, materialText = "", sides = 3, known: Context = {}): number[] {
  return asBox(sizeRules(process, partContext(process, materialText, known)).max?.max, sides);
}
