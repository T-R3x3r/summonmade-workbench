/**
 * Manufacturing limits for the rule checks of a board.
 *
 * The limits come from the factory profile (profiles/standard.json of @summonmade/workbench-core,
 * format summonmade.factory-profile/1, described by profiles/schema.json). A rule id can have several
 * variants; the first variant whose conditions ("when") hold for the board is the one that counts,
 * as in the profile module of @summonmade/workbench-core. The board gives the context (copper layers, thickness,
 * finish, mask color); the defaults of the "pcb" process fill in the rest. A "limit" rule gives an
 * error when the board breaks the rule, an "advice" rule a warning.
 *
 * Without a profile, the checks use DEFAULT_LIMITS, typical values of a standard two-layer process.
 */
export type LimitKey =
  | "minTraceWidth"
  | "minClearance"
  | "minPadToTrack"
  | "minPadToPad"
  | "minViaDrill"
  | "minViaDiameter"
  | "minAnnularRing"
  | "minPthRing"
  | "minDrill"
  | "minNpthDrill"
  | "maxDrill"
  | "minHoleToHole"
  | "minViaHoleToHole"
  | "minHoleToTrack"
  | "minCopperToEdge"
  | "minSilkWidth"
  | "minSilkTextHeight"
  | "minSilkToPad"
  | "minBoardWidth"
  | "minBoardHeight"
  | "maxBoardWidth"
  | "maxBoardHeight";

export interface FactoryLimits extends Record<LimitKey, number> {
  name: string;
  /** Where the limits come from: the profile path, or "default". */
  source: string;
  /** The profile rule that gave each limit. */
  fields: Partial<Record<LimitKey, string>>;
  /** Error for a limit of the factory, warning for an advice. */
  severity: Partial<Record<LimitKey, "error" | "warning">>;
  /** The board facts that chose the rule variants. */
  context: Record<string, string | number | boolean>;
  /**
   * Words that check messages must not show, for example the names of a parts catalog; the messages
   * say "catalog" instead. From `hiddenWords` of the profile; the standard profile has none.
   */
  hiddenWords?: string[];
}

export const DEFAULT_LIMITS: FactoryLimits = {
  name: "Default limits",
  source: "default",
  minTraceWidth: 0.127,
  minClearance: 0.127,
  minPadToTrack: 0.127,
  minPadToPad: 0.127,
  minViaDrill: 0.3,
  minViaDiameter: 0.5,
  minAnnularRing: 0.1,
  minPthRing: 0.15,
  minDrill: 0.2,
  minNpthDrill: 0.5,
  maxDrill: 6.3,
  minHoleToHole: 0.5,
  minViaHoleToHole: 0.25,
  minHoleToTrack: 0.2,
  minCopperToEdge: 0.3,
  minSilkWidth: 0.15,
  minSilkTextHeight: 0.8,
  minSilkToPad: 0.15,
  minBoardWidth: 10,
  minBoardHeight: 10,
  maxBoardWidth: 400,
  maxBoardHeight: 500,
  fields: {},
  severity: { minSilkWidth: "warning", minSilkTextHeight: "warning", minSilkToPad: "warning", minPadToPad: "warning" },
  context: {},
};

export const LIMIT_LABELS: Record<LimitKey, string> = {
  minTraceWidth: "Trace width",
  minClearance: "Copper of different nets",
  minPadToTrack: "Pad to trace",
  minPadToPad: "Pad to pad",
  minViaDrill: "Via drill",
  minViaDiameter: "Via diameter",
  minAnnularRing: "Via ring",
  minPthRing: "Plated hole ring",
  minDrill: "Smallest drill",
  minNpthDrill: "Smallest unplated hole",
  maxDrill: "Largest drill",
  minHoleToHole: "Pad hole to pad hole",
  minViaHoleToHole: "Via hole to via hole",
  minHoleToTrack: "Unplated hole to trace",
  minCopperToEdge: "Copper to board edge",
  minSilkWidth: "Silkscreen line width",
  minSilkTextHeight: "Silkscreen text height",
  minSilkToPad: "Silkscreen to pad",
  minBoardWidth: "Smallest board, first side",
  minBoardHeight: "Smallest board, second side",
  maxBoardWidth: "Largest board, first side",
  maxBoardHeight: "Largest board, second side",
};

type Scalar = number | string | boolean;
type Condition = Scalar | Scalar[] | { min?: number; max?: number; above?: number; below?: number };
interface Rule {
  id: string;
  process: string;
  title: string;
  kind: "limit" | "advice" | "info";
  min?: number | number[];
  max?: number | number[];
  when?: Record<string, Condition>;
}
interface Profile {
  format?: string;
  id: string;
  version: string;
  defaults?: Record<string, Record<string, Scalar>>;
  rules: Rule[];
}

const same = (a: Scalar, b: Scalar) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 : String(a).toLowerCase() === String(b).toLowerCase());

function holds(c: Condition, v: Scalar | undefined): boolean {
  if (v === undefined) return false;
  if (Array.isArray(c)) return c.some((x) => same(x, v));
  if (typeof c === "object") {
    const n = Number(v);
    return Number.isFinite(n) && (c.min === undefined || n >= c.min - 1e-9) && (c.max === undefined || n <= c.max + 1e-9) && (c.above === undefined || n > c.above + 1e-9) && (c.below === undefined || n < c.below - 1e-9);
  }
  return same(c, v);
}

/** Profile rule, value and limit key: "min" takes the minimum, "max" the maximum; [i] takes one side. */
const MAP: [LimitKey, string, "min" | "max", number?][] = [
  ["minTraceWidth", "pcb.track.width", "min"],
  ["minClearance", "pcb.track.spacing", "min"],
  ["minPadToTrack", "pcb.pad.track", "min"],
  ["minPadToPad", "pcb.pad.spacing", "min"],
  ["minViaDrill", "pcb.via.drill", "min"],
  ["minViaDiameter", "pcb.via.diameter", "min"],
  ["minAnnularRing", "pcb.via.ring", "min"],
  ["minPthRing", "pcb.annular.pth", "min"],
  ["minDrill", "pcb.hole.size", "min"],
  ["minNpthDrill", "pcb.hole.npth", "min"],
  ["maxDrill", "pcb.hole.size.max", "max"],
  ["minHoleToHole", "pcb.hole.spacing.pad", "min"],
  ["minViaHoleToHole", "pcb.hole.spacing.via", "min"],
  ["minHoleToTrack", "pcb.hole.clearance.npth", "min"],
  ["minCopperToEdge", "pcb.edge.copper", "min"],
  ["minSilkWidth", "pcb.silk.width", "min"],
  ["minSilkTextHeight", "pcb.silk.height", "min"],
  ["minSilkToPad", "pcb.silk.pad", "min"],
  ["minBoardWidth", "pcb.size.min", "min", 0],
  ["minBoardHeight", "pcb.size.min", "min", 1],
  ["maxBoardWidth", "pcb.size.max", "max", 0],
  ["maxBoardHeight", "pcb.size.max", "max", 1],
];

/**
 * The limits of a factory profile for one board. `known` holds what the board says, for example
 * { layers: 2, thicknessMm: 1.6, maskColor: "white", finish: "hasl" }.
 */
export function limitsFromProfile(profile: unknown, source: string, known: Record<string, Scalar | undefined> = {}): FactoryLimits {
  const p = profile as Profile;
  if (!p || !Array.isArray(p.rules)) return { ...DEFAULT_LIMITS, name: "Default limits (the profile has an unknown format)" };
  const context: Record<string, Scalar> = { ...(p.defaults?.pcb ?? {}) };
  for (const [k, v] of Object.entries(known)) if (v !== undefined) context[k] = v;
  const limits: FactoryLimits = { ...DEFAULT_LIMITS, name: `Profile ${p.id} ${p.version}`, source, fields: {}, severity: {}, context };
  const hidden = (profile as { hiddenWords?: unknown }).hiddenWords;
  if (Array.isArray(hidden)) limits.hiddenWords = hidden.filter((w): w is string => typeof w === "string" && w.length > 0);
  for (const [key, id, side, index] of MAP) {
    const rule = p.rules.find((r) => r.id === id && Object.entries(r.when ?? {}).every(([k, c]) => holds(c, context[k])));
    const raw = rule?.[side];
    const value = Array.isArray(raw) ? raw[index ?? 0] : raw;
    if (rule && typeof value === "number") {
      limits[key] = value;
      limits.fields[key] = rule.id;
      limits.severity[key] = rule.kind === "limit" ? "error" : "warning";
    }
  }
  return limits;
}

/** The facts of a board that choose the variants of the profile rules. */
export function boardContext(cj: { type: string }[], look?: { thickness?: number; maskName?: string; finishName?: string; copperOz?: number }): Record<string, Scalar | undefined> {
  const board = cj.find((e) => e.type === "pcb_board") as { num_layers?: number; thickness?: number } | undefined;
  return { layers: board?.num_layers ?? 2, thicknessMm: look?.thickness ?? board?.thickness, maskColor: look?.maskName, finish: look?.finishName, copperOz: look?.copperOz };
}

/** A rule of the profile as the editor reads it: the values that a board option can take. */
export interface ProfileRule {
  id: string;
  title: string;
  kind: "limit" | "advice" | "info";
  options?: Scalar[];
  min?: number | number[];
  max?: number | number[];
  unit?: string;
  source?: string;
}

/**
 * The first variant of a rule whose conditions hold for the board, as the checks pick it. `context`
 * holds the board facts; the defaults of the "pcb" process fill in the rest.
 */
export function findRule(profile: unknown, id: string, context: Record<string, Scalar | undefined> = {}): ProfileRule | undefined {
  const p = profile as Profile;
  if (!p || !Array.isArray(p.rules)) return undefined;
  const ctx: Record<string, Scalar> = { ...(p.defaults?.pcb ?? {}) };
  for (const [k, v] of Object.entries(context)) if (v !== undefined) ctx[k] = v;
  return p.rules.find((r) => r.id === id && Object.entries(r.when ?? {}).every(([k, c]) => holds(c, ctx[k]))) as ProfileRule | undefined;
}

/** The default value of a board fact in the "pcb" process of the profile, for example maskColor. */
export function profileDefault(profile: unknown, key: string): Scalar | undefined {
  return (profile as Profile | undefined)?.defaults?.pcb?.[key];
}
