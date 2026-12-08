import type { Palette, Part, Process } from "./protocol";

/**
 * How a part really looks: from its material and finish (and an optional display color) to the
 * physically based values of a renderer, the fine structure of the surface, and the three tones of
 * the brand's isometric drawings. The 3D views, the Workbench viewer and the pictures of the
 * Summonmade server all read the look from here, so a material looks the same everywhere.
 *
 * The module has no dependencies: the surface structure comes as height fields made in code, which
 * a view turns into normal maps.
 */

/** The fine structure of a surface, as a tileable height field (see `surfaceHeights`). */
export type Surface =
  /** Smooth: polished metal, glossy plastic, paint. */
  | "smooth"
  /** Fine parallel tool marks of milling and turning. */
  | "machined"
  /** Long, random streaks of brushed or rolled sheet. */
  | "brushed"
  /** The fine, even dimples of bead blasting. */
  | "blasted"
  /** The coarse grain of metal printed from powder (SLM). */
  | "sintered"
  /** The rounded lines of FDM printing, 0.2 mm apart. */
  | "layers"
  /** The very fine lines of resin printing, 0.05 mm apart. */
  | "fine-layers"
  /** The powder grain of sintered nylon (MJF). */
  | "grain"
  /** The soft waves of powder coating ("orange peel"). */
  | "peel";

/** What kind of surface a look is; the pictures shade each kind in its own way. */
export type LookKind = "metal" | "anodized" | "coated" | "plastic" | "print" | "board";

export interface Look {
  kind: LookKind;
  /** The base color, sRGB "#rrggbb": the albedo of a non-metal, the reflection color of a metal. */
  color: string;
  /** 1 for bare and anodized metal, 0 for plastic and paint. */
  metalness: number;
  /** 0 is a mirror, 1 is fully matte. */
  roughness: number;
  /** A clear top layer, as the oxide of anodizing or the gloss of PETG: 0 to 1, and its roughness. */
  clearcoat: number;
  clearcoatRoughness: number;
  /** Brushed and machined metal stretch reflections across the lines: 0 to 1. */
  anisotropy: number;
  /** The soft, fabric-like shine of sintered nylon: 0 to 1, its roughness and its color. */
  sheen: number;
  sheenRoughness: number;
  sheenColor: string;
  /** The reflection strength of a non-metal, 0 to 1. */
  specular: number;
  /** The fine structure of the surface and how strongly it shows, 0 to 1. */
  surface: Surface;
  surfaceStrength: number;
  /** 1 for solid parts; less for parts drawn half see-through without refraction, 0 to 1. */
  opacity: number;
  /** How much light goes through the part, as through glass or acrylic: 0 for solid parts, up to 1. */
  transmission: number;
  /** The thickness of a see-through part in millimeters, for refraction and tint. */
  thickness: number;
  /** The tint of light inside a see-through part, and the distance in millimeters at which the light takes that tint; 0 is no tint. */
  attenuationColor: string;
  attenuationDistance: number;
  /** The index of refraction: 1.49 for acrylic, 1.58 for polycarbonate. */
  ior: number;
}

/** The size of one tile of each surface structure, in millimeters. */
export const surfaceTile: Record<Surface, number> = {
  smooth: 1,
  machined: 4,
  brushed: 12,
  blasted: 3,
  sintered: 5,
  layers: 3.2,
  "fine-layers": 1.6,
  grain: 3,
  peel: 10,
};

/** The distance between the printed layers of a surface, in millimeters, or 0 when it has none. */
export const layerPitch: Partial<Record<Surface, number>> = { layers: 0.2, "fine-layers": 0.05 };

type Base = Omit<Look, "clearcoat" | "clearcoatRoughness" | "anisotropy" | "sheen" | "sheenRoughness" | "sheenColor" | "specular" | "opacity" | Glass> &
  Partial<Pick<Look, "clearcoat" | "clearcoatRoughness" | "anisotropy" | "sheen" | "sheenRoughness" | "sheenColor" | "specular" | "opacity" | Glass>>;
type Glass = "transmission" | "thickness" | "attenuationColor" | "attenuationDistance" | "ior";

const metal = (color: string, roughness: number, surface: Surface, surfaceStrength: number, anisotropy = 0): Base => ({
  kind: "metal",
  color,
  metalness: 1,
  roughness,
  surface,
  surfaceStrength,
  anisotropy,
});

const plastic = (color: string, roughness: number, surface: Surface, surfaceStrength: number, more: Partial<Look> = {}): Base => ({
  kind: "plastic",
  color,
  metalness: 0,
  roughness,
  surface,
  surfaceStrength,
  ...more,
});

const print = (color: string, roughness: number, surface: Surface, surfaceStrength: number, more: Partial<Look> = {}): Base => ({
  ...plastic(color, roughness, surface, surfaceStrength, more),
  kind: "print",
});

/**
 * The materials, tried in this order on the material's words. The colors are the measured
 * reflectance of the metals and the usual natural color of each plastic, in sRGB.
 */
const materials: { test: RegExp; process?: Process[]; look: (process: Process | null) => Base }[] = [
  { test: /fr-?4|aluminium core|alumin.*core|mcpcb|metal ?core|cem|rogers|polyimide|board|solder/, process: ["pcb", "pcb-assembly"], look: () => ({ ...plastic("#1f6b47", 0.34, "smooth", 0, { clearcoat: 0.6, clearcoatRoughness: 0.22 }), kind: "board" }) },
  { test: /fr-?4|pcb|solder ?mask/, look: () => ({ ...plastic("#1f6b47", 0.34, "smooth", 0, { clearcoat: 0.6, clearcoatRoughness: 0.22 }), kind: "board" }) },
  { test: /alsi10mg|alumin\w*.*(slm|dmls|print)|(slm|dmls).*alumin/, look: () => metal("#b8babd", 0.66, "sintered", 0.9) },
  { test: /(316l|stainless|steel|inconel|titan\w*).*(slm|dmls|print)|(slm|dmls).*(steel|316l|titan)/, look: () => metal("#a6a7a9", 0.62, "sintered", 0.9) },
  { test: /brass|c360|cuzn/, look: () => metal("#e3c27a", 0.26, "machined", 0.5, 0.3) },
  { test: /bronze/, look: () => metal("#cf9e64", 0.3, "machined", 0.5, 0.3) },
  { test: /copper|c110|c101/, look: () => metal("#eba47c", 0.28, "machined", 0.5, 0.3) },
  { test: /titan/, look: () => metal("#c4bfb6", 0.32, "machined", 0.5, 0.3) },
  { test: /inconel|nickel/, look: () => metal("#cdc8bd", 0.3, "machined", 0.5, 0.3) },
  {
    test: /stainless|\b30[34]\b|\b316l?\b|\b17-?4\b|inox/,
    look: (process) => (process === "sheet-metal" ? metal("#c9cacb", 0.24, "brushed", 0.55, 0.6) : metal("#c9cacb", 0.24, "machined", 0.55, 0.35)),
  },
  {
    test: /alumin|\b(5052|5083|6061|6063|6082|7075|2024)\b|\bal\b/,
    look: (process) => (process === "sheet-metal" ? metal("#e6e8ea", 0.28, "brushed", 0.5, 0.55) : metal("#e9ebed", 0.3, "machined", 0.55, 0.35)),
  },
  { test: /magnes/, look: () => metal("#d4d6d6", 0.36, "machined", 0.5, 0.3) },
  { test: /steel|spcc|\bcrs\b|iron|\b1018\b|\b1045\b|\bdc01\b|s235|mild/, look: () => metal("#9c9fa3", 0.4, "brushed", 0.3, 0.25) },
  { test: /pom|delrin|acetal/, look: () => plastic("#f2f0ea", 0.42, "machined", 0.2, { specular: 0.7 }) },
  { test: /peek/, look: () => plastic("#d9c7a3", 0.38, "machined", 0.2) },
  { test: /nylon|\bpa ?1[12]\b|\bpa ?6\b|mjf|\bsls\b|polyamide/, look: () => ({ ...print("#b3b3af", 0.86, "grain", 0.9, { sheen: 0.55, sheenRoughness: 0.7, sheenColor: "#d9d9d4", specular: 0.4 }) }) },
  { test: /resin|\bsla\b|\bdlp\b|\blcd\b|photopolymer/, look: () => print("#ecebe6", 0.4, "fine-layers", 0.55, { specular: 0.7 }) },
  { test: /petg|\bpet\b/, look: () => print("#efefeb", 0.3, "layers", 0.9, { clearcoat: 0.25, clearcoatRoughness: 0.18 }) },
  { test: /\bpla\b/, look: () => print("#f0eee9", 0.48, "layers", 1, { specular: 0.6 }) },
  { test: /\babs\b|\basa\b/, look: () => print("#efede8", 0.55, "layers", 0.9, { specular: 0.55 }) },
  { test: /tpu|tpe|rubber|silicone|flex/, look: (process) => (process === "3d-print" ? print("#ecebe6", 0.74, "layers", 0.7) : plastic("#2c2c2e", 0.8, "smooth", 0)) },
  // Acrylic and polycarbonate let light through: smoked sheet is a dark glass, opal sheet a milky white, clear sheet almost invisible.
  { test: /(acrylic|pmma|perspex|plexi|polycarbonate|\bpc\b).*(smoked|tinted|grey|gray|dark)|(smoked|tinted)/, look: () => plastic("#ffffff", 0.03, "smooth", 0, { transmission: 1, thickness: 2, attenuationColor: "#2f3033", attenuationDistance: 4.5, ior: 1.49, specular: 1 }) },
  { test: /(acrylic|pmma|perspex|plexi|polycarbonate|\bpc\b).*(opal|frosted|diffus|white|milk)|(opal|frosted|milky)/, look: () => plastic("#f3f2ee", 0.7, "smooth", 0, { sheen: 0.4, sheenRoughness: 0.8, sheenColor: "#ffffff", specular: 0.45 }) },
  { test: /polycarbonate|\bpc\b|acrylic|pmma|perspex|plexi/, look: () => plastic("#ffffff", 0.02, "smooth", 0, { transmission: 1, thickness: 2, ior: 1.49, specular: 1 }) },
  { test: /carbon/, look: () => plastic("#2a2b2d", 0.34, "smooth", 0, { clearcoat: 0.8, clearcoatRoughness: 0.1 }) },
  { test: /wood|oak|walnut|beech|maple|bamboo|birch|plywood|\bply\b/, look: () => plastic("#c9a273", 0.72, "grain", 0.3, { specular: 0.4 }) },
];

/** The look of a part whose material names nothing known: the usual material of its process. */
function processDefault(process: Process | null): Base {
  switch (process) {
    case "3d-print":
      return print("#f0eee9", 0.48, "layers", 1, { specular: 0.6 });
    case "cnc":
      return metal("#e9ebed", 0.3, "machined", 0.55, 0.35);
    case "sheet-metal":
      return metal("#9c9fa3", 0.4, "brushed", 0.3, 0.25);
    case "pcb":
    case "pcb-assembly":
      return { ...plastic("#1f6b47", 0.34, "smooth", 0, { clearcoat: 0.6, clearcoatRoughness: 0.22 }), kind: "board" };
    default:
      return plastic("#e6e5e0", 0.5, "smooth", 0);
  }
}

/** The colors that a finish or a material can name, as the factories make them. */
const colorWords: [RegExp, string][] = [
  [/\bblack\b/, "#1e1e20"],
  [/\bwhite\b/, "#f3f2ee"],
  [/\b(gr[ae]y|graphite|anthracite)\b/, "#76787c"],
  [/\bsilver\b/, "#c9ccd0"],
  [/\bred\b/, "#b3262e"],
  [/\bblue\b/, "#2b4f9e"],
  [/\bgreen\b/, "#2f6e45"],
  [/\bgold\b/, "#c9a24a"],
  [/\borange\b/, "#d9661f"],
  [/\b(purple|violet)\b/, "#5d3a8c"],
  [/\byellow\b/, "#e2b72a"],
  [/\bbronze\b/, "#8c6a3f"],
  [/\bchampagne\b/, "#d9c6a0"],
];

const colorOf = (words: string) => colorWords.find(([pattern]) => pattern.test(words))?.[1] ?? null;

const hexPattern = /^#?([0-9a-f]{6})$/i;

/** A display color as "#rrggbb", or null when it is empty or not a color. */
export function displayColor(color: string | undefined | null): string | null {
  const match = hexPattern.exec((color ?? "").trim());
  return match ? `#${match[1].toLowerCase()}` : null;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (values: number[]) => `#${values.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
/** Multiplies a color by a factor, in sRGB. */
export const scaleColor = (hex: string, factor: number) => toHex(rgb(hex).map((v) => v * factor));
/** Mixes two colors, in sRGB: 0 gives a, 1 gives b. */
export const mixColor = (a: string, b: string, amount: number) => {
  const [x, y] = [rgb(a), rgb(b)];
  return toHex(x.map((v, i) => v + (y[i] - v) * amount));
};
/** The relative luminance of an sRGB color, 0 to 1. */
export function luminance(hex: string) {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const plainFinish = /^(|standard|none|raw|as machined|as printed|as formed|as[- ]is|natural|mill finish|untreated)$/;

/** What a part says about its look. */
export interface LookInput {
  material: string;
  finish?: string;
  /** A display color "#rrggbb", or empty for the color of the material and finish. */
  color?: string;
  process?: Process | string | null;
  /** Other words about the part, such as its name; they choose the material when the material is empty. */
  hint?: string;
}

const processes: Process[] = ["pcb", "pcb-assembly", "3d-print", "cnc", "sheet-metal"];

/**
 * The look of a part. The finish comes first where it covers the material: a black or white finish,
 * paint and powder coat set the color, and anodizing turns bare aluminium into a satin, colored
 * oxide. A display color tints the material where the finish names no color.
 */
export function partLook(part: LookInput | Pick<Part, "material" | "finish" | "color" | "process">): Look {
  // The Workbench writes processes with an underscore, such as "3d_print".
  const processName = String(part.process ?? "").toLowerCase().replace(/_/g, "-");
  const process = processes.includes(processName as Process) ? (processName as Process) : null;
  const material = part.material.toLowerCase().replace(/aluminum/g, "aluminium");
  const finish = (part.finish ?? "").toLowerCase().replace(/anodised/g, "anodized").replace(/aluminum/g, "aluminium").trim();
  const hint = "hint" in part && !material.trim() ? (part.hint ?? "").toLowerCase() : "";
  const words = `${material} ${hint}`;
  const found = materials.find((m) => m.test.test(words) && (!m.process || (process !== null && m.process.includes(process))));
  const base: Base = found ? found.look(process) : processDefault(process);
  const look: Look = {
    clearcoat: 0,
    clearcoatRoughness: 0.3,
    anisotropy: 0,
    sheen: 0,
    sheenRoughness: 0.6,
    sheenColor: "#ffffff",
    specular: base.metalness ? 1 : 0.5,
    opacity: 1,
    transmission: 0,
    thickness: 0,
    attenuationColor: "#ffffff",
    attenuationDistance: 0,
    ior: 1.5,
    ...base,
  };
  const display = displayColor(part.color);
  const finishColor = colorOf(finish);
  const isMetal = look.kind === "metal";
  const isBoard = look.kind === "board";

  if (isBoard) {
    // Boards keep the solder mask; a display color or a color word changes the mask color.
    const mask = colorOf(finish) ?? colorOf(material) ?? display;
    if (mask) look.color = mask;
    return look;
  }

  if (plainFinish.test(finish)) {
    // The standard finish: the material as it comes from the machine.
  } else if (/anodi[sz]ed|anodi[sz]ing|\banodi/.test(finish) && (isMetal || /alumin|titan/.test(material))) {
    const blasted = /blast|matte?\b/.test(finish);
    const hard = /hard|type ?iii/.test(finish);
    const dye = finishColor ?? display;
    look.kind = "anodized";
    look.metalness = 1;
    look.clearcoat = blasted ? 0.12 : 0.3;
    look.clearcoatRoughness = blasted ? 0.5 : 0.32;
    look.roughness = blasted ? 0.6 : 0.4;
    look.anisotropy = blasted ? 0 : look.anisotropy * 0.6;
    look.surface = blasted ? "blasted" : look.surface;
    look.surfaceStrength = blasted ? 0.75 : look.surfaceStrength * 0.6;
    if (dye && luminance(dye) < 0.03) {
      // Black anodizing: a dark oxide over the metal, with a soft metallic sheen.
      look.color = "#38393d";
      look.metalness = 0.75;
      look.roughness = blasted ? 0.62 : 0.44;
    } else if (dye) {
      look.color = mixColor(dye, "#ffffff", 0.08);
      look.roughness = blasted ? 0.58 : 0.36;
    } else if (hard) {
      look.color = "#5a574f";
      look.metalness = 0.8;
      look.roughness = 0.5;
    } else {
      // Clear anodizing: a little darker and softer than bare aluminium.
      look.color = mixColor(look.color, "#a9adb3", 0.32);
    }
  } else if (/powder|paint|lacquer|e-?coat|enamel|\bcoated\b|cerakote/.test(finish)) {
    const powder = /powder/.test(finish);
    look.kind = "coated";
    look.metalness = 0;
    look.color = finishColor ?? display ?? (powder ? "#1e1e20" : "#e9e8e4");
    look.roughness = /gloss/.test(finish) ? 0.18 : /matte?\b/.test(finish) ? 0.72 : 0.48;
    look.clearcoat = /gloss/.test(finish) ? 0.6 : 0.12;
    look.clearcoatRoughness = 0.35;
    look.anisotropy = 0;
    look.specular = 0.6;
    look.sheen = 0;
    look.surface = powder ? "peel" : "smooth";
    look.surfaceStrength = powder ? 0.6 : 0;
  } else if (/black oxide|blacken|gun ?blue|parkeri|phosphat/.test(finish) && isMetal) {
    look.kind = "anodized";
    look.color = "#2f3033";
    look.metalness = 0.8;
    look.roughness = 0.5;
    look.anisotropy *= 0.5;
  } else if (/chrome/.test(finish)) {
    Object.assign(look, { kind: "metal", color: "#eef0f3", metalness: 1, roughness: 0.05, anisotropy: 0, surface: "smooth", surfaceStrength: 0 });
  } else if (/nickel/.test(finish)) {
    Object.assign(look, { kind: "metal", color: "#d8d3c8", metalness: 1, roughness: 0.14, anisotropy: 0, surface: "smooth", surfaceStrength: 0 });
  } else if (/zinc|galvani/.test(finish)) {
    Object.assign(look, { kind: "metal", color: "#c5cbd3", metalness: 1, roughness: 0.32, anisotropy: 0, surface: "blasted", surfaceStrength: 0.3 });
  } else if (/gold plat/.test(finish)) {
    Object.assign(look, { kind: "metal", color: "#e8c46c", metalness: 1, roughness: 0.16, anisotropy: 0, surface: "smooth", surfaceStrength: 0 });
  } else if (isMetal && /blast|bead|shot|sand(ed)?\b|matte?\b|vapou?r/.test(finish)) {
    look.roughness = Math.max(look.roughness, 0.56);
    look.anisotropy = 0;
    look.color = mixColor(look.color, "#c8cacc", 0.12);
    look.surface = "blasted";
    look.surfaceStrength = 0.8;
  } else if (isMetal && /polish|mirror|electropol|buff/.test(finish)) {
    look.roughness = /electro/.test(finish) ? 0.12 : 0.06;
    look.anisotropy = 0;
    look.surface = "smooth";
    look.surfaceStrength = 0;
  } else if (isMetal && /brush|satin|grain|scotch/.test(finish)) {
    look.roughness = 0.3;
    look.anisotropy = 0.65;
    look.surface = "brushed";
    look.surfaceStrength = 0.6;
  } else if (!isMetal && /sand|smooth|polish|vapou?r|tumbl|bead|blast/.test(finish)) {
    // Sanded or smoothed plastic: the print lines almost gone, a little more matte.
    const polished = /polish|vapou?r/.test(finish);
    look.roughness = polished ? Math.max(0.18, look.roughness - 0.25) : Math.min(0.9, look.roughness + 0.1);
    look.surfaceStrength *= polished ? 0.1 : 0.25;
    if (look.surface === "grain") look.sheen *= 0.6;
  } else if (!isMetal && /gloss/.test(finish)) {
    look.roughness = 0.2;
    look.clearcoat = 0.5;
    look.clearcoatRoughness = 0.15;
  }

  // A color word of the finish dyes or colors the part, as "Dyed black" on nylon; else the display color.
  if (look.kind === "print" || look.kind === "plastic") {
    const color = finishColor ?? display ?? colorOf(material);
    if (color) {
      look.color = color;
      if (look.sheen) look.sheenColor = mixColor(color, "#ffffff", 0.35);
    }
  } else if (look.kind === "metal" && display && !finishColor) {
    look.color = display;
  } else if (look.kind === "coated" && display && !finishColor) {
    look.color = display;
  }
  return look;
}

/** A short, stable key of a look, for caches. */
export const lookKey = (look: Look) =>
  [look.kind, look.color, look.metalness, look.roughness, look.clearcoat, look.clearcoatRoughness, look.anisotropy, look.sheen, look.sheenRoughness, look.sheenColor, look.specular, look.surface, look.surfaceStrength, look.opacity, look.transmission, look.thickness, look.attenuationColor, look.attenuationDistance, look.ior].join("|");

/**
 * The three tones of a look in the brand's isometric drawings: the top face lightest, the left face
 * the middle tone, the right face the darkest. Metal reads a little darker than its reflectance, and
 * very dark surfaces keep a lighter top, so their shape stays clear.
 */
export function lookPalette(look: Look): Palette {
  const apparent = look.metalness > 0.5 ? scaleColor(look.color, 0.9) : look.color;
  const dark = luminance(apparent) < 0.05;
  const top = dark ? mixColor(apparent, "#ffffff", 0.16) : apparent;
  return { top, left: scaleColor(apparent, dark ? 0.98 : 0.85), right: scaleColor(apparent, dark ? 0.74 : 0.67) };
}

// The surface structure: tileable height fields, made from a seeded random generator so every view
// gets the same pattern.

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Value noise that repeats every `cellsX` by `cellsY` cells across the field, values 0 to 1. */
function noise(size: number, cellsX: number, cellsY: number, next: () => number): Float32Array {
  const grid = new Float32Array(cellsX * cellsY).map(() => next());
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const gy = (y / size) * cellsY;
    const y0 = Math.floor(gy);
    const ty = smooth(gy - y0);
    const r0 = (y0 % cellsY) * cellsX;
    const r1 = ((y0 + 1) % cellsY) * cellsX;
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cellsX;
      const x0 = Math.floor(gx);
      const tx = smooth(gx - x0);
      const c0 = x0 % cellsX;
      const c1 = (x0 + 1) % cellsX;
      const top = grid[r0 + c0] + (grid[r0 + c1] - grid[r0 + c0]) * tx;
      const bottom = grid[r1 + c0] + (grid[r1 + c1] - grid[r1 + c0]) * tx;
      out[y * size + x] = top + (bottom - top) * ty;
    }
  }
  return out;
}

function add(target: Float32Array, source: Float32Array, weight: number) {
  for (let i = 0; i < target.length; i++) target[i] += source[i] * weight;
}

/**
 * A tileable height field of a surface structure, `size` by `size` values from about 0 to 1, rows
 * along y. Lines (tool marks, brushing, print layers) run along x, so they follow the first
 * texture coordinate. One tile covers `surfaceTile[surface]` millimeters.
 */
export function surfaceHeights(surface: Surface, size = 256): Float32Array {
  const next = random(0x5eed + surface.length * 7919);
  const out = new Float32Array(size * size);
  switch (surface) {
    case "smooth":
      break;
    case "blasted":
      add(out, noise(size, 48, 48, next), 0.3);
      add(out, noise(size, 96, 96, next), 0.35);
      add(out, noise(size, 192, 192, next), 0.35);
      break;
    case "sintered":
      add(out, noise(size, 16, 16, next), 0.25);
      add(out, noise(size, 40, 40, next), 0.35);
      add(out, noise(size, 128, 128, next), 0.4);
      break;
    case "grain":
      add(out, noise(size, 32, 32, next), 0.25);
      add(out, noise(size, 128, 128, next), 0.4);
      add(out, noise(size, 256, 256, next), 0.35);
      break;
    case "peel":
      add(out, noise(size, 6, 6, next), 0.55);
      add(out, noise(size, 14, 14, next), 0.45);
      break;
    case "brushed": {
      // Long streaks: noise that changes fast across the lines and slowly along them.
      add(out, noise(size, 3, 256, next), 0.45);
      add(out, noise(size, 8, 128, next), 0.35);
      add(out, noise(size, 2, 64, next), 0.2);
      break;
    }
    case "machined": {
      // Regular tool marks with a little wander, over fine streaks.
      const marks = 40;
      const wander = noise(size, 4, 4, next);
      const streaks = noise(size, 4, 256, next);
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const at = y * size + x;
          const phase = (y / size) * marks + wander[at] * 0.6;
          out[at] = 0.6 * (0.5 + 0.5 * Math.cos(phase * Math.PI * 2)) + 0.4 * streaks[at];
        }
      break;
    }
    case "layers":
    case "fine-layers": {
      // Rounded lines with narrow valleys between them; each line wanders a little.
      const lines = Math.round(surfaceTile[surface] / layerPitch[surface]!);
      const wander = noise(size, 6, lines, next);
      const fine = noise(size, 32, 64, next);
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const at = y * size + x;
          const f = ((y / size) * lines + (wander[at] - 0.5) * 0.12) % 1;
          const bead = Math.sqrt(Math.max(0, 1 - (2 * f - 1) * (2 * f - 1)));
          out[at] = 0.85 * bead + 0.15 * fine[at];
        }
      break;
    }
  }
  return out;
}

/** How steep the normal map of each surface is, before the look's strength. */
export const surfaceRelief: Record<Surface, number> = {
  smooth: 0,
  machined: 1.2,
  brushed: 1.6,
  blasted: 2.2,
  sintered: 3,
  layers: 3.2,
  "fine-layers": 1.6,
  grain: 2.6,
  peel: 0.9,
};

// The choices of the catalog, for the designer's material and finish pickers. The names are the
// material and finish names of the Summonmade quotes.

export interface CatalogFinish {
  name: string;
  /** The materials that take this finish; every material when absent. */
  only?: string[];
}

const anodizable = ["Aluminium 6061", "Aluminium 7075"];
const sheetAluminium = ["Aluminium 5052, 1 mm", "Aluminium 5052, 2 mm", "Aluminium 5052, 3 mm"];

export const finishCatalog: Partial<Record<Process, { materials: string[]; finishes: CatalogFinish[] }>> = {
  "3d-print": {
    materials: ["Resin (SLA)", "PLA (FDM)", "ABS (FDM)", "Nylon PA12 (MJF)", "Aluminium 6061 (SLM)", "Stainless steel 316L (SLM)"],
    finishes: [{ name: "Standard" }, { name: "Sanded" }, { name: "Dyed black", only: ["Nylon PA12 (MJF)"] }],
  },
  cnc: {
    materials: ["Aluminium 6061", "Aluminium 7075", "Stainless steel 304", "Brass H59", "POM (Delrin)"],
    finishes: [
      { name: "As machined" },
      { name: "Bead blasted" },
      { name: "Anodized", only: anodizable },
      { name: "Black anodized", only: anodizable },
      { name: "Bead blasted, black anodized", only: anodizable },
    ],
  },
  "sheet-metal": {
    materials: [...sheetAluminium, "Stainless steel 304, 1 mm", "Stainless steel 304, 1.5 mm", "Cold-rolled steel, 1.5 mm", "Cold-rolled steel, 2 mm"],
    finishes: [{ name: "None" }, { name: "Powder coat black" }, { name: "Powder coat white" }, { name: "Anodized", only: sheetAluminium }],
  },
};

const key = (value: string) => value.toLowerCase().replace(/aluminum/g, "aluminium").replace(/[^a-z0-9]/g, "");

/** The catalog name of a material or finish in a list, matched without case and punctuation. */
export function catalogName(list: string[], value: string): string | null {
  const wanted = key(value);
  return list.find((name) => key(name) === wanted) ?? null;
}

/** The finishes of the catalog that a material takes; the first is the standard finish. */
export function finishesFor(process: Process, material: string): CatalogFinish[] {
  const entry = finishCatalog[process];
  if (!entry) return [];
  const name = catalogName(entry.materials, material);
  return entry.finishes.filter((f) => !f.only || (name !== null && f.only.includes(name)));
}
