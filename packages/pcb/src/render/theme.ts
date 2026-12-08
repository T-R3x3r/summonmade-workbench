/**
 * Colors of the PCB view for the light and the dark theme, and the CSS that applies them to the
 * classes of scene.ts. Copper of the top layer is copper-orange, copper of the bottom layer is blue,
 * silkscreen is the text color, and the selection uses the kraft accent of the brand.
 */
export interface PcbColors {
  bg: string;
  board: string;
  edge: string;
  cuTop: string;
  padTop: string;
  cuBottom: string;
  padBottom: string;
  pourOpacity: number;
  via: string;
  silkTop: string;
  silkBottom: string;
  courtyard: string;
  fab: string;
  rats: string;
  select: string;
  problem: string;
  warning: string;
  text: string;
  text2: string;
  line: string;
}

export const PCB_COLORS: Record<"light" | "dark", PcbColors> = {
  light: {
    bg: "#ffffff",
    board: "#f2f1ec",
    edge: "#0b0b0c",
    cuTop: "#d27a32",
    padTop: "#b45a17",
    cuBottom: "#4a82cc",
    padBottom: "#2c62ab",
    pourOpacity: 0.2,
    via: "#7c7c83",
    silkTop: "#0b0b0c",
    silkBottom: "#9b9ba2",
    courtyard: "#c2935c",
    fab: "#a7a7af",
    rats: "#57565c",
    select: "#805d37",
    problem: "#b42318",
    warning: "#805d37",
    text: "#0b0b0c",
    text2: "#57565c",
    line: "#e4e4e1",
  },
  dark: {
    bg: "#000000",
    board: "#111113",
    edge: "#f4f4f5",
    cuTop: "#e08b45",
    padTop: "#f2a25c",
    cuBottom: "#5b93e2",
    padBottom: "#7eaaf0",
    pourOpacity: 0.24,
    via: "#a7a7af",
    silkTop: "#f4f4f5",
    silkBottom: "#6a6a72",
    courtyard: "#d9b07a",
    fab: "#57565c",
    rats: "#a7a7af",
    select: "#d9b07a",
    problem: "#ff8a82",
    warning: "#d9b07a",
    text: "#f4f4f5",
    text2: "#a7a7af",
    line: "#232327",
  },
};

/** CSS for one theme, scoped to a selector. */
export function pcbCss(c: PcbColors, scope: string, font = '"Summonmade Sans", sans-serif'): string {
  const s = (sel: string) => sel.split(",").map((p) => `${scope} ${p.trim()}`).join(",");
  return [
    `${s(".board-fill")}{fill:${c.board}}`,
    `${s(".board-edge")}{fill:none;stroke:${c.edge};stroke-width:1px;vector-effect:non-scaling-stroke}`,
    `${s(".trace")}{fill:none;stroke-linecap:round;stroke-linejoin:round}`,
    `${s(".g-copper-top .trace")}{stroke:${c.cuTop}}`,
    `${s(".g-copper-top .pad")}{fill:${c.padTop}}`,
    `${s(".g-copper-bottom .trace")}{stroke:${c.cuBottom}}`,
    `${s(".g-copper-bottom .pad")}{fill:${c.padBottom}}`,
    `${s(".pour")}{fill-rule:evenodd;fill-opacity:${c.pourOpacity}}`,
    `${s(".g-pour-top .pour")}{fill:${c.cuTop}}`,
    `${s(".g-pour-bottom .pour")}{fill:${c.cuBottom}}`,
    `${s(".via")}{fill:${c.via}}`,
    `${s(".drill")}{fill:${c.bg}}`,
    `${s(".drill.npth")}{stroke:${c.edge};stroke-width:1px;vector-effect:non-scaling-stroke}`,
    `${s(".silk")}{fill:none;stroke-linecap:round;stroke-linejoin:round}`,
    `${s(".g-silk-top .silk")}{stroke:${c.silkTop}}`,
    `${s(".g-silk-bottom .silk")}{stroke:${c.silkBottom}}`,
    `${s(".g-silk-top .silk.filled")}{fill:${c.silkTop}}`,
    `${s(".g-silk-bottom .silk.filled")}{fill:${c.silkBottom}}`,
    `${s(".silk-text,.fab-text")}{font-family:${font};font-weight:400;stroke:none}`,
    `${s(".g-silk-top .silk-text")}{fill:${c.silkTop}}`,
    `${s(".g-silk-bottom .silk-text")}{fill:${c.silkBottom}}`,
    `${s(".courtyard")}{fill:none;stroke:${c.courtyard};stroke-width:1px;vector-effect:non-scaling-stroke}`,
    `${s(".fab")}{fill:none;stroke:${c.fab};stroke-width:1px;vector-effect:non-scaling-stroke}`,
    `${s(".fab-text")}{fill:${c.fab}}`,
    `${s(".rats")}{stroke:${c.rats};stroke-width:1.5px;vector-effect:non-scaling-stroke}`,
  ].join("\n");
}

/** Mixes two hex colors: t = 0 gives a, t = 1 gives b. */
export function mixHex(a: string, b: string, t: number): string {
  const p = (h: string) => {
    const s = h.replace("#", "");
    const f = s.length === 3 ? s.split("").map((c) => c + c).join("") : s;
    return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16));
  };
  const [x, y] = [p(a), p(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

/** Relative lightness of a hex color, 0 to 1. */
export function lightness(hex: string): number {
  const s = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
}

/** Colors of the real board: solder mask, copper under the mask, pad finish, silkscreen. */
export interface BoardColors {
  mask: string;
  overCopper: string;
  pad: string;
  silk: string;
  drill: string;
  edge: string;
}

export const FINISH_COLORS = { gold: "#d6ae55", silver: "#c8ccd1", copper: "#c77b45" };

export function boardColors(look: { mask: string; silk: string; finish: "gold" | "silver" | "copper" }): BoardColors {
  const light = lightness(look.mask) > 0.5;
  return {
    mask: look.mask,
    // Copper under the mask shows as a lighter shade of the mask color.
    overCopper: light ? mixHex(look.mask, "#b7a77a", 0.18) : mixHex(look.mask, "#ffffff", 0.13),
    pad: FINISH_COLORS[look.finish],
    silk: look.silk,
    drill: "#1b1b1b",
    edge: light ? "#8c8a80" : mixHex(look.mask, "#000000", 0.5),
  };
}

/**
 * CSS that draws the board in its real colors (solder mask, copper under the mask, pad finish,
 * silkscreen) for the side `side`, scoped to a selector.
 */
export function boardCss(c: BoardColors, scope: string, side: "top" | "bottom"): string {
  const s = (sel: string) => sel.split(",").map((p) => `${scope} ${p.trim()}`).join(",");
  return [
    `${s(".board-fill")}{fill:${c.mask}}`,
    `${s(".board-edge")}{stroke:${c.edge}}`,
    `${s(`.g-pour-${side} .pour`)}{fill:${c.overCopper};fill-opacity:1}`,
    `${s(`.g-copper-${side} .trace`)}{stroke:${c.overCopper}}`,
    `${s(`.g-copper-${side} .pad`)}{fill:${c.pad}}`,
    `${s(".via")}{fill:${c.overCopper}}`,
    `${s(".drill")}{fill:${c.drill}}`,
    `${s(`.g-silk-${side} .silk`)}{stroke:${c.silk}}`,
    `${s(`.g-silk-${side} .silk.filled`)}{fill:${c.silk}}`,
    `${s(`.g-silk-${side} .silk-text`)}{fill:${c.silk}}`,
  ].join("\n");
}
