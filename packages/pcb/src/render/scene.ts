/**
 * Draws the PCB view of a board as SVG markup, one string per layer group. The page puts the groups
 * into its live view; the look tool puts them into a standalone SVG and renders a PNG.
 *
 * Coordinates are millimeters with y pointing down (Circuit JSON y is flipped). Every element carries
 * data-id (its Circuit JSON id), data-cmp (its footprint) and data-net (its net), so the page can
 * select and highlight elements with CSS. Colors come from the classes in theme.ts.
 */
import type { CircuitJson, El } from "../model/types";
import type { NetIndex } from "../model/nets";

export const LAYER_GROUPS = [
  "board",
  "pour-bottom",
  "copper-bottom",
  "pour-top",
  "copper-top",
  "vias",
  "drills",
  "silk-bottom",
  "silk-top",
  "courtyard",
  "fab",
  "outline",
] as const;
export type LayerGroup = (typeof LAYER_GROUPS)[number];

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface Scene {
  groups: Record<LayerGroup, string>;
  /** Board bounds in view coordinates (y down). */
  bounds: Box;
  /** Bounds of every footprint in view coordinates (y down), from its pads, silkscreen and courtyard. */
  components: Map<string, Box>;
}

const f = (v: number) => (Math.round(v * 1000) / 1000).toString();
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
type P = { x: number; y: number };

const grow = (b: Box, x: number, y: number) => {
  if (x < b.minX) b.minX = x;
  if (x > b.maxX) b.maxX = x;
  if (y < b.minY) b.minY = y;
  if (y > b.maxY) b.maxY = y;
};
const emptyBox = (): Box => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });

const polyPath = (pts: P[], close = true) => (pts.length ? `M${pts.map((p) => `${f(p.x)} ${f(-p.y)}`).join("L")}${close ? "Z" : ""}` : "");

export interface SceneOptions {
  nets?: NetIndex;
  /** Draws the reference designators from the fabrication layer onto the silkscreen when true. */
  showRefs?: boolean;
}

export function buildScene(cj: CircuitJson, opts: SceneOptions = {}): Scene {
  const els = cj as El[];
  const out: Record<LayerGroup, string[]> = Object.fromEntries(LAYER_GROUPS.map((g) => [g, [] as string[]])) as unknown as Record<LayerGroup, string[]>;
  // Traces go below the pads of their layer, so a click on a pad reaches the pad and its footprint.
  const traces: Record<"copper-top" | "copper-bottom", string[]> = { "copper-top": [], "copper-bottom": [] };
  const components = new Map<string, Box>();
  const bounds = emptyBox();
  const netOf = (id: string) => opts.nets?.netOfElement.get(id);
  const attrs = (e: El, extra = "") => {
    const id = e[`${e.type}_id`] ?? "";
    const net = netOf(id);
    return `data-id="${esc(id)}"${e.pcb_component_id ? ` data-cmp="${esc(e.pcb_component_id)}"` : ""}${net ? ` data-net="${esc(net)}"` : ""}${extra}`;
  };
  const track = (e: El, x: number, y: number) => {
    if (!e.pcb_component_id) return;
    let b = components.get(e.pcb_component_id);
    if (!b) components.set(e.pcb_component_id, (b = emptyBox()));
    grow(b, x, -y);
  };

  for (const e of els) {
    switch (e.type) {
      case "pcb_board": {
        const pts: P[] = e.outline?.length
          ? e.outline
          : [
              { x: e.center.x - e.width / 2, y: e.center.y - e.height / 2 },
              { x: e.center.x + e.width / 2, y: e.center.y - e.height / 2 },
              { x: e.center.x + e.width / 2, y: e.center.y + e.height / 2 },
              { x: e.center.x - e.width / 2, y: e.center.y + e.height / 2 },
            ];
        for (const p of pts) grow(bounds, p.x, -p.y);
        const d = polyPath(pts);
        out.board.push(`<path class="board-fill" d="${d}"/>`);
        out.outline.push(`<path class="board-edge" d="${d}"/>`);
        break;
      }
      case "pcb_smtpad": {
        const layer = e.layer === "bottom" ? "bottom" : "top";
        const g = layer === "top" ? out["copper-top"] : out["copper-bottom"];
        const a = attrs(e, e.pcb_port_id ? ` data-port="${esc(e.pcb_port_id)}"` : "");
        if (e.shape === "circle") {
          g.push(`<circle class="pad" ${a} cx="${f(e.x)}" cy="${f(-e.y)}" r="${f(e.radius)}"/>`);
          track(e, e.x - e.radius, e.y - e.radius);
          track(e, e.x + e.radius, e.y + e.radius);
        } else if (e.shape === "polygon") {
          g.push(`<path class="pad" ${a} d="${polyPath(e.points)}"/>`);
          for (const p of e.points) track(e, p.x, p.y);
        } else {
          const w = e.width ?? 0;
          const h = e.height ?? 0;
          const r = e.shape === "pill" || e.shape === "rotated_pill" ? Math.min(w, h) / 2 : e.rect_border_radius ?? (e.corner_radius ?? 0);
          const rot = e.ccw_rotation ?? 0;
          const tr = rot ? ` transform="rotate(${f(-rot)} ${f(e.x)} ${f(-e.y)})"` : "";
          g.push(`<rect class="pad" ${a} x="${f(e.x - w / 2)}" y="${f(-e.y - h / 2)}" width="${f(w)}" height="${f(h)}"${r ? ` rx="${f(r)}"` : ""}${tr}/>`);
          const ext = rot ? Math.hypot(w, h) / 2 : 0;
          track(e, e.x - (ext || w / 2), e.y - (ext || h / 2));
          track(e, e.x + (ext || w / 2), e.y + (ext || h / 2));
        }
        break;
      }
      case "pcb_plated_hole": {
        const a = attrs(e, e.pcb_port_id ? ` data-port="${esc(e.pcb_port_id)}"` : "");
        let pad = "";
        let drill = "";
        if (e.shape === "circle") {
          pad = `<circle class="pad" ${a} cx="${f(e.x)}" cy="${f(-e.y)}" r="${f(e.outer_diameter / 2)}"/>`;
          drill = `<circle class="drill" cx="${f(e.x)}" cy="${f(-e.y)}" r="${f(e.hole_diameter / 2)}"/>`;
          track(e, e.x - e.outer_diameter / 2, e.y - e.outer_diameter / 2);
          track(e, e.x + e.outer_diameter / 2, e.y + e.outer_diameter / 2);
        } else {
          const w = e.outer_width ?? e.rect_pad_width ?? e.hole_diameter ?? 1;
          const h = e.outer_height ?? e.rect_pad_height ?? e.hole_diameter ?? 1;
          const rot = e.ccw_rotation ?? e.rotation ?? 0;
          const tr = rot ? ` transform="rotate(${f(-rot)} ${f(e.x)} ${f(-e.y)})"` : "";
          const rx = e.shape === "pill" || e.shape === "oval" ? Math.min(w, h) / 2 : 0;
          pad = `<rect class="pad" ${a} x="${f(e.x - w / 2)}" y="${f(-e.y - h / 2)}" width="${f(w)}" height="${f(h)}"${rx ? ` rx="${f(rx)}"` : ""}${tr}/>`;
          const hw = e.hole_width ?? e.hole_diameter ?? Math.min(w, h) / 2;
          const hh = e.hole_height ?? e.hole_diameter ?? Math.min(w, h) / 2;
          drill = `<rect class="drill" x="${f(e.x - hw / 2)}" y="${f(-e.y - hh / 2)}" width="${f(hw)}" height="${f(hh)}" rx="${f(Math.min(hw, hh) / 2)}"${tr}/>`;
          track(e, e.x - w / 2, e.y - h / 2);
          track(e, e.x + w / 2, e.y + h / 2);
        }
        out["copper-top"].push(pad);
        out["copper-bottom"].push(pad);
        out.drills.push(drill);
        break;
      }
      case "pcb_hole": {
        const a = attrs(e);
        if (e.hole_shape === "circle" || e.hole_diameter) {
          const d = e.hole_diameter ?? 1;
          out.drills.push(`<circle class="drill npth" ${a} cx="${f(e.x)}" cy="${f(-e.y)}" r="${f(d / 2)}"/>`);
        } else {
          const w = e.hole_width ?? 1;
          const h = e.hole_height ?? 1;
          out.drills.push(`<rect class="drill npth" ${a} x="${f(e.x - w / 2)}" y="${f(-e.y - h / 2)}" width="${f(w)}" height="${f(h)}" rx="${f(e.hole_shape === "rect" ? 0 : Math.min(w, h) / 2)}"/>`);
        }
        break;
      }
      case "pcb_via": {
        out.vias.push(`<circle class="via" ${attrs(e)} cx="${f(e.x)}" cy="${f(-e.y)}" r="${f((e.outer_diameter ?? 0.6) / 2)}"/>`);
        out.drills.push(`<circle class="drill" cx="${f(e.x)}" cy="${f(-e.y)}" r="${f((e.hole_diameter ?? 0.3) / 2)}"/>`);
        break;
      }
      case "pcb_trace": {
        const route = (e.route ?? []) as El[];
        let run: El[] = [];
        const flush = () => {
          if (run.length > 1) {
            const layer = run[0].layer === "bottom" ? "copper-bottom" : "copper-top";
            const w = run[0].width ?? 0.15;
            traces[layer].push(`<path class="trace" ${attrs(e)} d="${polyPath(run, false)}" stroke-width="${f(w)}"/>`);
          }
          run = [];
        };
        for (const p of route) {
          if (p.route_type === "via") {
            flush();
            out.vias.push(`<circle class="via" ${attrs(e)} cx="${f(p.x)}" cy="${f(-p.y)}" r="0.3"/>`);
            out.drills.push(`<circle class="drill" cx="${f(p.x)}" cy="${f(-p.y)}" r="0.15"/>`);
            continue;
          }
          if (run.length && run[run.length - 1].layer !== p.layer) {
            const last = run[run.length - 1];
            flush();
            run = [{ ...last, layer: p.layer }];
          }
          run.push(p);
        }
        flush();
        break;
      }
      case "pcb_copper_pour": {
        const g = e.layer === "bottom" ? out["pour-bottom"] : out["pour-top"];
        let d = "";
        if (e.points?.length) d = polyPath(e.points);
        else if (e.brep_shape?.outer_ring) {
          d = polyPath(e.brep_shape.outer_ring.vertices);
          for (const ring of e.brep_shape.inner_rings ?? []) d += polyPath(ring.vertices);
        } else if (e.shape === "rect" && e.center) {
          d = polyPath([
            { x: e.center.x - e.width / 2, y: e.center.y - e.height / 2 },
            { x: e.center.x + e.width / 2, y: e.center.y - e.height / 2 },
            { x: e.center.x + e.width / 2, y: e.center.y + e.height / 2 },
            { x: e.center.x - e.width / 2, y: e.center.y + e.height / 2 },
          ]);
        }
        if (d) g.push(`<path class="pour" ${attrs(e)} d="${d}"/>`);
        break;
      }
      case "pcb_silkscreen_path":
      case "pcb_silkscreen_line":
      case "pcb_silkscreen_rect":
      case "pcb_silkscreen_circle":
      case "pcb_silkscreen_text":
      case "pcb_courtyard_outline":
      case "pcb_courtyard_rect":
      case "pcb_courtyard_circle":
      case "pcb_fabrication_note_path":
      case "pcb_fabrication_note_rect":
      case "pcb_fabrication_note_text": {
        const group: LayerGroup = e.type.startsWith("pcb_silkscreen")
          ? e.layer === "bottom"
            ? "silk-bottom"
            : "silk-top"
          : e.type.startsWith("pcb_courtyard")
            ? "courtyard"
            : "fab";
        const cls = group.startsWith("silk") ? "silk" : group;
        const sw = f(e.stroke_width ?? (group === "courtyard" ? 0.05 : 0.12));
        const a = attrs(e);
        if (e.route || e.outline || (e.type === "pcb_fabrication_note_path" && e.route)) {
          const pts = (e.route ?? e.outline) as P[];
          out[group].push(`<path class="${cls}" ${a} d="${polyPath(pts, !!e.outline)}" stroke-width="${sw}"/>`);
          for (const p of pts) track(e, p.x, p.y);
        } else if (e.type.endsWith("_line")) {
          out[group].push(`<path class="${cls}" ${a} d="M${f(e.x1)} ${f(-e.y1)}L${f(e.x2)} ${f(-e.y2)}" stroke-width="${sw}"/>`);
        } else if (e.type.endsWith("_rect") && e.center) {
          const filled = e.is_filled ? " filled" : "";
          out[group].push(`<rect class="${cls}${filled}" ${a} x="${f(e.center.x - e.width / 2)}" y="${f(-e.center.y - e.height / 2)}" width="${f(e.width)}" height="${f(e.height)}" stroke-width="${sw}"/>`);
          track(e, e.center.x - e.width / 2, e.center.y - e.height / 2);
          track(e, e.center.x + e.width / 2, e.center.y + e.height / 2);
        } else if (e.type.endsWith("_circle") && e.center) {
          out[group].push(`<circle class="${cls}" ${a} cx="${f(e.center.x)}" cy="${f(-e.center.y)}" r="${f(e.radius)}" stroke-width="${sw}"/>`);
        } else if (e.type.endsWith("_text") && e.anchor_position && e.text) {
          if (group === "fab" && !opts.showRefs) {
            out.fab.push(text(e, "fab-text", a));
          } else out[group].push(text(e, group === "fab" ? "fab-text" : "silk-text", a));
        }
        break;
      }
    }
  }
  if (!Number.isFinite(bounds.minX)) {
    for (const b of components.values()) {
      grow(bounds, b.minX, b.minY);
      grow(bounds, b.maxX, b.maxY);
    }
  }
  if (!Number.isFinite(bounds.minX)) Object.assign(bounds, { minX: -10, minY: -10, maxX: 10, maxY: 10 });
  const groups = Object.fromEntries(LAYER_GROUPS.map((g) => [g, (g === "copper-top" || g === "copper-bottom" ? traces[g].join("") : "") + out[g].join("")])) as Record<LayerGroup, string>;
  return { groups, bounds, components };
}

const ANCHORS: Record<string, [string, string]> = {
  center: ["middle", "central"],
  center_left: ["start", "central"],
  center_right: ["end", "central"],
  top_left: ["start", "hanging"],
  top_center: ["middle", "hanging"],
  top_right: ["end", "hanging"],
  bottom_left: ["start", "alphabetic"],
  bottom_center: ["middle", "alphabetic"],
  bottom_right: ["end", "alphabetic"],
};

function text(e: El, cls: string, a: string) {
  const x = e.anchor_position.x;
  const y = -e.anchor_position.y;
  // Circuit JSON gives the height of the letters; the font size is larger by the cap height ratio.
  const size = (e.font_size ?? 1) / 0.72;
  const [anchor, baseline] = ANCHORS[e.anchor_alignment ?? "center"] ?? ANCHORS.center;
  const rot = e.ccw_rotation ?? 0;
  const mirror = e.layer === "bottom" || e.is_mirrored;
  const tr = [`translate(${f(x)} ${f(y)})`, rot ? `rotate(${f(-rot)})` : "", mirror ? "scale(-1 1)" : ""].filter(Boolean).join(" ");
  return `<text class="${cls}" ${a} transform="${tr}" font-size="${f(size)}" text-anchor="${anchor}" dominant-baseline="${baseline}">${esc(displayText(String(e.text)))}</text>`;
}

/**
 * The text that the views show. Text that repeats one group of three letters is a placeholder for the
 * order number of the factory; the views show "order number" there. The board data and the
 * manufacturing files keep the placeholder, so the factory still finds the place.
 */
export function displayText(text: string): string {
  return /^([A-Za-z]{3})\1+$/.test(text.trim()) ? "order number" : text;
}
