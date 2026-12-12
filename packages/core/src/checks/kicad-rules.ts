import { type Context, context, type Profile, profile, rule } from "./profile";

/** In the first comment of every rules file that the Workbench writes. */
export const KICAD_RULES_MARK = "Summonmade factory profile";

interface KicadRule {
  id: string;
  /** The KiCad constraint that takes the minimum of the rule. */
  constraint: string;
  condition?: string;
  layer?: string;
  /** Values that choose the variant of the rule, on top of the board context. */
  extra?: Context;
  /** For a rule that appears twice. */
  suffix?: string;
}

const RULES: KicadRule[] = [
  { id: "pcb.track.spacing", constraint: "clearance" },
  { id: "pcb.track.width", constraint: "track_width" },
  { id: "pcb.hole.size", constraint: "hole_size" },
  { id: "pcb.hole.npth", constraint: "hole_size", condition: "A.Type == 'Pad' && !A.isPlated()" },
  { id: "pcb.via.drill", constraint: "hole_size", condition: "A.Type == 'Via'" },
  { id: "pcb.via.diameter", constraint: "via_diameter", condition: "A.Type == 'Via'" },
  { id: "pcb.annular.pth", constraint: "annular_width", condition: "A.Type == 'Pad'" },
  { id: "pcb.via.ring", constraint: "annular_width", condition: "A.Type == 'Via'" },
  { id: "pcb.hole.spacing.via", constraint: "hole_to_hole" },
  { id: "pcb.hole.spacing.pad", constraint: "hole_to_hole", condition: "A.Type == 'Pad' && B.Type == 'Pad'" },
  { id: "pcb.hole.clearance.via", constraint: "hole_clearance" },
  { id: "pcb.hole.clearance.pth", constraint: "hole_clearance", condition: "A.Type == 'Pad' && A.isPlated() && B.Type == 'Track'" },
  { id: "pcb.hole.clearance.inner", constraint: "hole_clearance", layer: "inner", condition: "A.Type == 'Pad'", extra: { hole: "pth" }, suffix: "pad" },
  { id: "pcb.hole.clearance.inner", constraint: "hole_clearance", layer: "inner", condition: "A.Type == 'Via'", extra: { hole: "via" }, suffix: "via" },
  { id: "pcb.edge.copper", constraint: "edge_clearance" },
  { id: "pcb.silk.pad", constraint: "silk_clearance", condition: "A.Type == 'Pad' || B.Type == 'Pad'" },
  { id: "pcb.silk.height", constraint: "text_height", layer: '"?.Silkscreen"' },
  { id: "pcb.silk.width", constraint: "text_thickness", layer: '"?.Silkscreen"' },
];

/** The copper finishes of the KiCad stackup, lower case. */
const KICAD_FINISHES: Record<string, string> = {
  "hal lead-free": "hasl-lead-free",
  "hal snpb": "hasl",
  enig: "enig",
  "immersion gold": "enig",
  osp: "osp",
  ht_osp: "osp",
  enepig: "enepig",
  "immersion silver": "silver",
  "immersion tin": "tin",
  "hard gold": "hard-gold",
};

export const finishOfKicad = (name: string | undefined) => (name ? KICAD_FINISHES[name.toLowerCase()] : undefined);

const mm = (value: number) => `${Number(value.toFixed(4))}mm`;

/** `known` holds the facts of the board; the defaults of the pcb process fill in the rest. */
export function kicadRules(known: Context = {}, source: Profile = profile): string {
  const ctx = context("pcb", known, source);
  const blocks: string[] = [];
  for (const r of RULES) {
    const min = rule(r.id, { ...ctx, ...r.extra }, source)?.min;
    if (typeof min !== "number") continue;
    const lines = [`(rule "summonmade ${r.id}${r.suffix ? ` ${r.suffix}` : ""}"`];
    if (r.layer) lines.push(`  (layer ${r.layer})`);
    if (r.condition) lines.push(`  (condition "${r.condition}")`);
    lines.push(`  (constraint ${r.constraint} (min ${mm(min)})))`);
    blocks.push(lines.join("\n"));
  }
  return [
    "(version 1)",
    `# ${KICAD_RULES_MARK} ${source.id} ${source.version}: the limits for ${ctx.layers} copper layers, ${ctx.copperOz} oz copper, ${ctx.thicknessMm} mm board.`,
    "# Made by `summonmade kicad rules`. Make the file again when the profile or the board stackup changes.",
    "",
    `${blocks.join("\n\n")}\n`,
  ].join("\n");
}
