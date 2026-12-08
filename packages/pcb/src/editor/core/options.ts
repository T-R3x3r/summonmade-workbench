/**
 * Board options: solder mask and silkscreen color, surface finish, board thickness and outer copper
 * weight. The values that the editor offers come from the factory profile; a missing option takes
 * the default of the profile (green solder mask, the silkscreen color that the factory prints on
 * that mask) or the value of the source file (finish, thickness).
 */
import { findRule, profileDefault } from "../../checks/profile";
import { MASK_COLORS, SILK_COLORS, type BoardDoc, type BoardLook, type BoardOptions, type FinishId } from "../../model/types";

export const FINISH_LABELS: Record<FinishId, string> = {
  hasl: "HASL with lead",
  "hasl-lead-free": "Lead-free HASL",
  enig: "ENIG (gold)",
};

const FINISHES: FinishId[] = ["hasl", "hasl-lead-free", "enig"];

/** The silkscreen color that the factory prints on a solder mask color. */
export function silkFor(maskColor: string, profile?: unknown): string {
  const rule = profile ? findRule(profile, "pcb.silk.color", { maskColor }) : undefined;
  const first = rule?.options?.[0];
  if (typeof first === "string") return first;
  return maskColor === "white" ? "black" : "white";
}

const layersOf = (doc: BoardDoc) => ((doc.circuitJson as { type: string; num_layers?: number }[]).find((e) => e.type === "pcb_board")?.num_layers ?? 2);

/**
 * The options of a board with every value filled in. The solder mask color of a source file counts
 * only when the document sets the color on purpose (`doc.options.maskColor`); else the mask is the
 * default of the profile, green.
 */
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

/** The colors of the board for the views, from the options. */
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

/** The document with the look of its resolved options, as the views and the checks read it. */
export function withResolvedLook(doc: BoardDoc, profile?: unknown): BoardDoc {
  return { ...doc, look: lookFromOptions(resolveOptions(doc, profile)) };
}

export interface OptionChoices {
  maskColor: string[];
  silkColor: string[];
  finish: FinishId[];
  thicknessMm: number[];
  copperOz: number[];
  /** The profile rule ids that gave each list. */
  rules: Record<keyof BoardOptions, string>;
}

/**
 * The values that the factory allows for each option of this board, read from the profile rules
 * pcb.mask.color, pcb.silk.color, pcb.finish, pcb.thickness and pcb.copper.outer. The variant of a
 * rule follows the board (layers, thickness, mask color).
 */
export function optionChoices(doc: BoardDoc, options: BoardOptions, profile?: unknown): OptionChoices {
  const layers = layersOf(doc);
  const ctx = { layers, thicknessMm: options.thicknessMm, maskColor: options.maskColor, copperOz: options.copperOz, finish: options.finish };
  const list = <T>(id: string, fallback: T[], c: Record<string, string | number | boolean | undefined> = ctx): T[] => {
    const rule = profile ? findRule(profile, id, c) : undefined;
    return rule?.options?.length ? (rule.options as T[]) : fallback;
  };
  const finishes = list<string>("pcb.finish", FINISHES).filter((f): f is FinishId => FINISHES.includes(f as FinishId));
  return {
    maskColor: list<string>("pcb.mask.color", Object.keys(MASK_COLORS)).filter((c) => c in MASK_COLORS),
    silkColor: list<string>("pcb.silk.color", ["white", "black"]).filter((c) => c in SILK_COLORS),
    finish: FINISHES.filter((f) => finishes.includes(f)),
    thicknessMm: list<number>("pcb.thickness", [0.8, 1.0, 1.2, 1.6, 2.0]),
    copperOz: list<number>("pcb.copper.outer", [1, 2]),
    rules: { maskColor: "pcb.mask.color", silkColor: "pcb.silk.color", finish: "pcb.finish", thicknessMm: "pcb.thickness", copperOz: "pcb.copper.outer" },
  };
}

/**
 * Checks a change of the options against the profile. Returns the options with the change, with
 * the silkscreen color moved to the color that the factory prints on a new mask color, or an error
 * text for a value that the factory does not offer.
 */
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
