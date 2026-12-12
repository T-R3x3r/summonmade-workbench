import { context as processContext, rule, type Context, type Profile, type Rule, type Scalar } from "@summonmade/workbench-core/profile";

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
  source: string;
  fields: Partial<Record<LimitKey, string>>;
  severity: Partial<Record<LimitKey, "error" | "warning">>;
  context: Context;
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

function pcbContext(p: Profile, known: Context): Context {
  return processContext("pcb", known, p.defaults ? p : { ...p, defaults: {} });
}

export function limitsFromProfile(profile: unknown, source: string, known: Context = {}): FactoryLimits {
  const p = profile as Profile;
  if (!p || !Array.isArray(p.rules)) return { ...DEFAULT_LIMITS, name: "Default limits (the profile has an unknown format)" };
  const context = pcbContext(p, known);
  const limits: FactoryLimits = { ...DEFAULT_LIMITS, name: `Profile ${p.id} ${p.version}`, source, fields: {}, severity: {}, context };
  const hidden = (profile as { hiddenWords?: unknown }).hiddenWords;
  if (Array.isArray(hidden)) limits.hiddenWords = hidden.filter((w): w is string => typeof w === "string" && w.length > 0);
  for (const [key, id, side, index] of MAP) {
    const matched = rule(id, context, p);
    const raw = matched?.[side];
    const value = Array.isArray(raw) ? raw[index ?? 0] : raw;
    if (matched && typeof value === "number" && Number.isFinite(value)) {
      limits[key] = value;
      limits.fields[key] = matched.id;
      limits.severity[key] = matched.kind === "limit" ? "error" : "warning";
    }
  }
  return limits;
}

export function boardContext(cj: { type: string }[], look?: { thickness?: number; maskName?: string; finishName?: string; copperOz?: number }): Context {
  const board = cj.find((e) => e.type === "pcb_board") as { num_layers?: number; thickness?: number } | undefined;
  return { layers: board?.num_layers ?? 2, thicknessMm: look?.thickness ?? board?.thickness, maskColor: look?.maskName, finish: look?.finishName, copperOz: look?.copperOz };
}

export function findRule(profile: unknown, id: string, known: Context = {}): Rule | undefined {
  const p = profile as Profile;
  return Array.isArray(p?.rules) ? rule(id, pcbContext(p, known), p) : undefined;
}

export function profileDefault(profile: unknown, key: string): Scalar | undefined {
  return (profile as Profile | undefined)?.defaults?.pcb?.[key];
}
