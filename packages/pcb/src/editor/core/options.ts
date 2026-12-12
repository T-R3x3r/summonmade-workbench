import { findRule, profileDefault } from "../../checks/profile";
import { MASK_COLORS, SILK_COLORS, type BoardDoc, type BoardLook, type BoardOptions, type FinishId } from "../../model/types";

const FINISHES: FinishId[] = ["hasl", "hasl-lead-free", "enig"];

function silkFor(maskColor: string, profile?: unknown): string {
  const rule = profile ? findRule(profile, "pcb.silk.color", { maskColor }) : undefined;
  const first = rule?.options?.[0];
  if (typeof first === "string") return first;
  return maskColor === "white" ? "black" : "white";
}

const layersOf = (doc: BoardDoc) => ((doc.circuitJson as { type: string; num_layers?: number }[]).find((e) => e.type === "pcb_board")?.num_layers ?? 2);

export function resolveOptions(doc: BoardDoc, profile?: unknown): BoardOptions {
  const o = doc.options ?? {};
  const maskDefault = profile ? profileDefault(profile, "maskColor") : undefined;
  const maskColor = o.maskColor ?? (typeof maskDefault === "string" ? maskDefault : "green");
  const fileFinish = doc.look?.finishName;
  const finish: FinishId = o.finish ?? (FINISHES.includes(fileFinish as FinishId) ? (fileFinish as FinishId) : doc.look?.finish === "gold" ? "enig" : "hasl-lead-free");
  return {
    maskColor,
    silkColor: o.silkColor ?? silkFor(maskColor, profile),
    finish,
    thicknessMm: o.thicknessMm ?? doc.look?.thickness ?? 1.6,
    copperOz: o.copperOz ?? doc.look?.copperOz ?? 1,
  };
}

export function lookFromOptions(o: BoardOptions): BoardLook {
  return {
    mask: MASK_COLORS[o.maskColor] ?? MASK_COLORS.green,
    silk: SILK_COLORS[o.silkColor] ?? SILK_COLORS.white,
    finish: o.finish === "enig" ? "gold" : "silver",
    thickness: o.thicknessMm,
    maskName: o.maskColor,
    finishName: o.finish,
    copperOz: o.copperOz,
  };
}

interface OptionChoices {
  maskColor: string[];
  silkColor: string[];
  finish: FinishId[];
  thicknessMm: number[];
  copperOz: number[];
  rules: Record<keyof BoardOptions, string>;
}

export function optionChoices(doc: BoardDoc, options: BoardOptions, profile?: unknown): OptionChoices {
  const layers = layersOf(doc);
  const ctx = { layers, thicknessMm: options.thicknessMm, maskColor: options.maskColor, copperOz: options.copperOz, finish: options.finish };
  const list = <T>(id: string, fallback: T[]): T[] => {
    const rule = profile ? findRule(profile, id, ctx) : undefined;
    return rule?.options?.length ? (rule.options as T[]) : fallback;
  };
  const finishes = list<string>("pcb.finish", FINISHES);
  return {
    maskColor: list<string>("pcb.mask.color", Object.keys(MASK_COLORS)).filter((c) => Object.hasOwn(MASK_COLORS, c)),
    silkColor: list<string>("pcb.silk.color", ["white", "black"]).filter((c) => Object.hasOwn(SILK_COLORS, c)),
    finish: FINISHES.filter((f) => finishes.includes(f)),
    thicknessMm: list<number>("pcb.thickness", [0.8, 1.0, 1.2, 1.6, 2.0]),
    copperOz: list<number>("pcb.copper.outer", [1, 2]),
    rules: { maskColor: "pcb.mask.color", silkColor: "pcb.silk.color", finish: "pcb.finish", thicknessMm: "pcb.thickness", copperOz: "pcb.copper.outer" },
  };
}

export function changeOptions(doc: BoardDoc, current: BoardOptions, change: Partial<BoardOptions>, profile?: unknown): { options: BoardOptions } | { error: string } {
  const next: BoardOptions = { ...current, ...change };
  if (change.maskColor && !change.silkColor) next.silkColor = silkFor(change.maskColor, profile);
  const choices = optionChoices(doc, next, profile);
  for (const key of Object.keys(change) as (keyof BoardOptions)[]) {
    const allowed = choices[key] as (string | number)[];
    const value = next[key];
    if (!allowed.some((a) => (typeof a === "number" ? Math.abs(a - Number(value)) < 1e-9 : a === value))) {
      return { error: `The factory does not offer ${key} ${value} for this board. Allowed: ${allowed.join(", ")} (rule ${choices.rules[key]}).` };
    }
  }
  return { options: next };
}
