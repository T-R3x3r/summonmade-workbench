/**
 * The look image for agents: the PCB view of a board as one standalone SVG, with a numbered square
 * at the place of every finding and a list of the numbered findings next to the board. The look tool
 * renders it to PNG without a browser; the page renders the same SVG to PNG on a canvas.
 */
import type { CheckRun, Finding } from "../checks/run";
import type { CircuitJson } from "../model/types";
import { buildNetIndex, ratsnest } from "../model/nets";
import { buildScene, LAYER_GROUPS, type LayerGroup } from "./scene";
import { boardColors, boardCss, mixHex, PCB_COLORS, pcbCss } from "./theme";
import type { BoardLook } from "../model/types";

export type LayerState = "show" | "dim" | "hide";

export interface LookOptions {
  title: string;
  theme?: "light" | "dark";
  width?: number;
  layers?: Partial<Record<LayerGroup, LayerState>>;
  /** The number of findings that the list shows; the board shows every number. */
  listLimit?: number;
  /** The board options as colors: the header names them and the board takes the mask color. */
  board?: BoardLook;
  /** "layers" draws copper in layer colors; "board" draws the top side in the colors of the real board. */
  colors?: "layers" | "board";
}

const FINISH_WORDS: Record<string, string> = { hasl: "HASL with lead", "hasl-lead-free": "lead-free HASL", enig: "ENIG" };

/** The board options in words, for example "Green solder mask, white silkscreen, ENIG, 1.6 mm, 1 oz copper." */
export function optionsText(b: BoardLook): string {
  const mask = b.maskName ?? "green";
  return `${mask.charAt(0).toUpperCase()}${mask.slice(1)} solder mask, ${b.silk.toLowerCase() === "#161616" ? "black" : "white"} silkscreen, ${FINISH_WORDS[b.finishName ?? ""] ?? b.finish}, ${b.thickness} mm, ${b.copperOz ?? 1} oz copper.`;
}

export const DEFAULT_LAYERS: Record<LayerGroup, LayerState> = {
  board: "show",
  "pour-bottom": "dim",
  "copper-bottom": "show",
  "pour-top": "show",
  "copper-top": "show",
  vias: "show",
  drills: "show",
  "silk-bottom": "dim",
  "silk-top": "show",
  courtyard: "hide",
  fab: "hide",
  outline: "show",
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Breaks text into lines of at most `max` characters at spaces. */
function wrap(text: string, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if ((line + " " + word).trim().length > max && line) {
      lines.push(line);
      line = word;
    } else line = (line + " " + word).trim();
  }
  if (line) lines.push(line);
  return lines;
}

export function buildLookSvg(cj: CircuitJson, run: CheckRun | undefined, opts: LookOptions): { svg: string; width: number; height: number } {
  const theme = opts.theme ?? "light";
  const c = PCB_COLORS[theme];
  const nets = buildNetIndex(cj);
  const scene = buildScene(cj, { nets });
  const layers = { ...DEFAULT_LAYERS, ...opts.layers };
  const W = opts.width ?? 2400;
  const listW = 620;
  const pad = 48;
  const headH = 112;
  const b = scene.bounds;
  const bw = b.maxX - b.minX;
  const bh = b.maxY - b.minY;
  const areaW = W - listW - pad * 3;
  const scale = areaW / bw;
  const boardH = bh * scale;
  const findings = run?.findings ?? [];
  const ranked = [...findings.filter((f) => f.severity !== "note"), ...findings.filter((f) => f.severity === "note")];
  const itemH = (f: Finding) => 30 * Math.min(3, wrap(f.message, 52).length) + 22;
  const shown: Finding[] = [];
  let used = 160;
  for (const f of ranked) {
    if (shown.length >= (opts.listLimit ?? 40) || (shown.length >= 8 && used + itemH(f) > boardH + pad)) break;
    shown.push(f);
    used += itemH(f);
  }
  const H = Math.round(Math.max(headH + boardH + pad * 2, headH + used + pad));
  const ox = pad - b.minX * scale;
  const oy = headH + pad - b.minY * scale;

  const order: LayerGroup[] = [...LAYER_GROUPS];
  const real = opts.colors === "board" && opts.board;
  if (real) Object.assign(layers, { "pour-bottom": "hide", "copper-bottom": "hide", "silk-bottom": "hide", courtyard: "hide", fab: "hide" });
  const groups = order
    .filter((g) => layers[g] !== "hide")
    .map((g) => `<g class="g-${g}"${layers[g] === "dim" ? ' opacity="0.3"' : ""}>${scene.groups[g]}</g>`)
    .join("");
  const rats = ratsnest(cj, nets)
    .map((l) => `<line class="rats" x1="${l.ax}" y1="${-l.ay}" x2="${l.bx}" y2="${-l.by}"/>`)
    .join("");

  const sx = (x: number) => ox + x * scale;
  const sy = (y: number) => oy - y * scale;
  // Findings that lie within 26 px of each other share one square: "12" for one, "12 +3" for four.
  const clusters: { x: number; y: number; items: Finding[] }[] = [];
  for (const f of findings) {
    if (f.x === undefined || f.severity === "note") continue;
    const x = sx(f.x);
    const y = sy(f.y!);
    const near = clusters.find((cl) => Math.hypot(cl.x - x, cl.y - y) < 26);
    if (near) near.items.push(f);
    else clusters.push({ x, y, items: [f] });
  }
  const markers = clusters
    .map(({ x, y, items }) => {
      const col = items.some((f) => f.severity === "error") ? c.problem : c.warning;
      const label = items.length > 1 ? `${items[0].n} +${items.length - 1}` : String(items[0].n);
      const w = 12 + label.length * 10;
      return `<g><line x1="${x}" y1="${y}" x2="${x + 8}" y2="${y - 8}" stroke="${col}" stroke-width="2"/><rect x="${x + 8}" y="${y - 30}" width="${w}" height="22" fill="${col}"/><text x="${x + 8 + w / 2}" y="${y - 14}" fill="${c.bg}" font-size="15" font-weight="700" text-anchor="middle">${label}</text><circle cx="${x}" cy="${y}" r="3.5" fill="none" stroke="${col}" stroke-width="2"/></g>`;
    })
    .join("");

  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.filter((f) => f.severity === "warning").length;
  let ly = headH + pad + 8;
  const listX = W - listW - pad + 24;
  const list = shown
    .map((f: Finding) => {
      const col = f.severity === "error" ? c.problem : c.warning;
      const lines = wrap(f.message, 52).slice(0, 3);
      const y = ly;
      ly += 30 * lines.length + 22;
      const label = String(f.n);
      const w = 14 + label.length * 13;
      return `<rect x="${listX}" y="${y - 21}" width="${w}" height="28" fill="${col}"/><text x="${listX + w / 2}" y="${y}" fill="${c.bg}" font-size="19" font-weight="700" text-anchor="middle">${label}</text>${lines.map((l, i) => `<text x="${listX + 64}" y="${y + i * 30}" fill="${c.text}" font-size="21">${esc(l)}</text>`).join("")}`;
    })
    .join("");
  const more = findings.length > shown.length ? `<text x="${listX}" y="${ly + 6}" fill="${c.text2}" font-size="20">${findings.length - shown.length} more in the JSON summary.</text>` : "";
  const summary = run ? `${errors} errors, ${warnings} warnings. Limits: ${run.limits.name}.` : "Checks did not run.";
  const optionLine = opts.board ? optionsText(opts.board) : "";
  // The board takes a tint of the solder mask color in layer colors, and the full colors in board colors.
  const tint = opts.board && !real ? `.pcb .board-fill{fill:${mixHex(c.board, opts.board.mask, theme === "dark" ? 0.22 : 0.14)}}` : "";
  const realCss = real && opts.board ? boardCss(boardColors(opts.board), ".pcb", "top") : "";
  const font = '"Summonmade Sans", sans-serif';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family='${font}'>
<style>${pcbCss(c, ".pcb", font)}${tint}${realCss}
.pcb .board-edge{stroke-width:${2 / scale}px}.pcb .drill.npth,.pcb .courtyard,.pcb .fab{stroke-width:${1 / scale}px}.pcb .rats{stroke-width:${1.2 / scale}px}</style>
<rect width="${W}" height="${H}" fill="${c.bg}"/>
<text x="${pad}" y="${pad + 20}" fill="${c.text}" font-size="34" font-weight="700">${esc(opts.title)}</text>
<text x="${pad}" y="${pad + 56}" fill="${c.text2}" font-size="21">${esc(`${bw.toFixed(1)} mm by ${bh.toFixed(1)} mm. ${optionLine} ${summary}`.replace(/\s+/g, " "))}</text>
<line x1="0" y1="${headH}" x2="${W}" y2="${headH}" stroke="${c.line}" stroke-width="1"/>
<line x1="${W - listW - pad}" y1="${headH}" x2="${W - listW - pad}" y2="${H}" stroke="${c.line}" stroke-width="1"/>
<g class="pcb" transform="translate(${ox} ${oy}) scale(${scale})">${groups}<g>${rats}</g></g>
${markers}
<text x="${listX}" y="${headH + 34}" fill="${c.text}" font-size="23" font-weight="700">Findings</text>
<g transform="translate(0 52)">${list}${more}</g>
</svg>`;
  return { svg, width: W, height: H };
}
