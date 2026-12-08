/**
 * The contract of cloud designs: what the server keeps for a design, what the live connection
 * sends, and the modeling API that scripts use. The Summonmade server, the MCP tools and the
 * designer view all build on these types, so they cannot drift apart.
 *
 * A design is one product in the account, such as a stainless-steel mug or a desk lamp. It has
 * parts; each part is made by one process from one material, and its geometry comes from a short
 * script that the AI writes (see `modelingApi`). The server runs the script, keeps the mesh, checks
 * the part, renders a picture of it and tells every open view at once.
 */

/** The manufacturing processes; the same names as the orders API. */
export type Process = "pcb" | "pcb-assembly" | "3d-print" | "cnc" | "sheet-metal";

export type CheckStatus = "pass" | "warn" | "fail";

/** One check of a part or of the design, in the same spirit as the Workbench checks. */
export interface DesignCheck {
  /** For example "mesh.closed", "model.size", "fit.collision". */
  id: string;
  title: string;
  status: CheckStatus;
  /** One short sentence that says what was found. */
  summary: string;
  /** The part, or null for a check of the design. */
  part: string | null;
}

export interface PartMesh {
  /** Increases with each change of the part's geometry; viewers fetch the mesh by it. */
  version: number;
  triangles: number;
  /** Size of the bounding box in millimeters: x, y, z. */
  size: [number, number, number];
  /** The lowest corner of the bounding box in the part's own coordinates. */
  min: [number, number, number];
  /** Volume in cubic millimeters. */
  volume: number;
  /** Surface area in square millimeters. */
  area: number;
}

export interface Part {
  /** Short and stable: letters, digits and hyphens, such as "body" or "handle". */
  id: string;
  name: string;
  process: Process;
  material: string;
  /** Empty for the standard finish of the process. */
  finish: string;
  /** Pieces per product. */
  quantity: number;
  /** A display color such as "#c3c7cc"; empty to use the material's color. */
  color: string;
  /** Where the part sits in the assembled product, in millimeters, and its rotation in degrees. */
  position: [number, number, number];
  rotation: [number, number, number];
  /** The script that makes the geometry, with the modeling API; for a circuit board, its tscircuit code. */
  code: string;
  /** Null until the script has run without an error. For a circuit board, the board with its parts as a solid. */
  mesh: PartMesh | null;
  /** The script's error, or empty. */
  error: string;
  /** The circuit board of a part with the process pcb or pcb-assembly; absent for other parts. */
  board?: PartBoard;
}

/** Solder mask colors, silkscreen colors and surface finishes of the factory profile. */
export const maskColors = ["green", "purple", "red", "yellow", "blue", "white", "black"] as const;
export const silkscreenColors = ["white", "black"] as const;
export const surfaceFinishes = ["hasl-lead-free", "hasl", "enig", "osp"] as const;
export type MaskColor = (typeof maskColors)[number];
export type SilkscreenColor = (typeof silkscreenColors)[number];
export type SurfaceFinish = (typeof surfaceFinishes)[number];

/** How the factory makes a board. Each value must be an option of the factory profile for the board. */
export interface BoardOptions {
  maskColor: MaskColor;
  silkscreen: SilkscreenColor;
  finish: SurfaceFinish;
  /** Board thickness in millimeters. */
  thickness: number;
  /** Copper weight of the outer layers, in ounces per square foot. */
  copperOz: number;
}

export const defaultBoardOptions: BoardOptions = { maskColor: "green", silkscreen: "white", finish: "hasl-lead-free", thickness: 1.6, copperOz: 1 };

/** The display colors of the solder masks, for the 3D view and the pictures. */
export const maskDisplayColors: Record<MaskColor, string> = {
  green: "#1f6b40",
  purple: "#4b2a68",
  red: "#8e2121",
  yellow: "#d6b21c",
  blue: "#1d3f73",
  white: "#f1f0ea",
  black: "#1a1a1a",
};

/**
 * The circuit board of a part. The board itself (Circuit JSON, options and check findings) is a file
 * on the server under a version that never repeats, like a mesh; the part holds what a list shows.
 */
export interface PartBoard {
  /** Increases with each change of the board; views fetch the board file by it. */
  version: number;
  /** Where the board came from: tscircuit code or a KiCad project. */
  source: "code" | "kicad";
  /** Edits since the code ran or the project was imported: moves, turns, traces, autorouting. */
  edits: number;
  options: BoardOptions;
  /** Width and height of the outline in millimeters. */
  size: [number, number];
  layers: number;
  components: number;
  nets: number;
  /** Connections that still need copper. */
  openConnections: number;
  /** The findings of the checks against the factory profile. */
  findings: { errors: number; warnings: number };
}

/** One finding of the board checks, with its number on the look image and in the editor. */
export interface BoardFinding {
  n: number;
  severity: "error" | "warning" | "note";
  /** The kind of check, such as "trace_width", "clearance" or "connectivity". */
  rule: string;
  /** The rule of the factory profile behind the check, such as "pcb.track.width", or null. */
  profileRule: string | null;
  message: string;
  /** Where the finding is on the board, in millimeters (y up), or null. */
  at: [number, number] | null;
  /** The Circuit JSON elements of the finding. */
  ids: string[];
}

/** The board file of a version: what the designer view and the editor load. */
export interface BoardFile {
  format: "summonmade.board/1";
  version: number;
  /** The Circuit JSON of the board. */
  circuitJson: unknown[];
  options: BoardOptions;
  findings: BoardFinding[];
  /** The name of the factory limits that the checks used. */
  limits: string;
}

/** One line of the design's activity, newest last. */
export interface DesignActivity {
  at: string;
  /** "person", an AI app's name, or "Summonmade". */
  by: string;
  text: string;
}

export interface Design {
  id: string;
  title: string;
  description: string;
  parts: Part[];
  checks: DesignCheck[];
  /** The assembly guide as Markdown, with one `## ` heading per step; empty until written. */
  guide: string;
  activity: DesignActivity[];
  /** Orders made from this design, newest first. */
  orders: { id: string; part: string | null; status: string }[];
  /** Increases with every change of the design. */
  version: number;
  /** The labels of the changes that undo can take back, newest last. */
  undo: string[];
  redo: string[];
  createdAt: string;
  updatedAt: string;
}

export interface DesignSummary {
  id: string;
  title: string;
  parts: number;
  updatedAt: string;
}

/**
 * The live connection: GET /api/v1/designs/{id}/live with a WebSocket upgrade, authorized by the
 * website's session cookie or by `?ticket=` from the open_designer tool. The server sends the design
 * when the connection opens and after every change; the view fetches a changed mesh from
 * GET /api/v1/designs/{id}/parts/{part}/mesh?v={version} (binary STL), with the same ticket.
 */
export type LiveMessage =
  | { type: "design"; design: Design }
  | { type: "activity"; activity: DesignActivity }
  | { type: "pong" };

export type ViewerMessage = { type: "ping" };

/** What the open_designer tool hands the view, out of the model's sight, in `_meta.open`. */
export interface DesignerPass {
  design: string;
  ticket: string;
  /** When the ticket stops working for new connections and downloads (ISO 8601). An open live connection stays open. */
  expiresAt?: string;
}

/**
 * The modeling API of part scripts. The script is the body of a function and returns one solid.
 * All sizes are millimeters, all angles degrees. Every call is checked; a mistake throws with a
 * message that names the call.
 */
export const modelingApi = `Scripts build one part and return it. Units are millimeters and degrees. Z points up.

Solids:
  box(x, y, z, {center})            a block; center: true centers it on the origin, else it starts at the origin
  roundedBox(x, y, z, radius)       a block with rounded edges, centered in x and y, standing on z = 0
  cylinder(height, radius, {top, segments, center})   top: the top radius for a cone
  sphere(radius, {segments})
  torus(majorRadius, minorRadius, {segments})   a ring around the z axis, centered on the origin
Profiles (2D, in x and y):
  rect(x, y, {center, radius})      radius rounds the corners
  circle(radius, {segments})
  polygon([[x, y], ...])
  profile.extrude(height, {twist, scaleTop, center})   along z; scaleTop: one number or [x, y]
  profile.revolve({degrees, segments})         around the y axis of the profile; x is the radius
  profile.offset(delta)             grows or shrinks the outline, with round corners
  profile.add(other), .subtract(other), .intersect(other)
  profile.translate(x, y), .rotate(degrees), .mirror("x" | "y"), .scale(s) or .scale(x, y)
  profile.area() -> mm², profile.bounds() -> {min: [x, y], max: [x, y]}
Sheet metal:
  sheet(points, thickness, {bendRadius, width})   a bent strip: the points are the bend line in x and z, the width runs along y
    The points run along the middle of the sheet, as [x, z]. bendRadius is the inside radius of each bend
    (default: the thickness). The strip is centered on y = 0. Make a sheet-metal part from one sheet() and
    cut its holes with subtract(): then it unfolds into its flat pattern for the order.
Operations on solids (each returns a new solid):
  a.add(b), a.subtract(b), a.intersect(b), union([a, b, ...]), hull([a, b, ...])
  a.translate(x, y, z), a.rotate(x, y, z), a.mirror("x" | "y" | "z"), a.scale(s) or a.scale(x, y, z)
  a.size() -> [x, y, z], a.volume() -> mm³, a.bounds() -> {min, max}
  rotate turns about x first, then y, then z. mirror reflects across the plane through the origin. hull also takes points [x, y, z].
Pattern helpers:
  linear(solid, count, [dx, dy, dz]), polar(solid, count, {degrees})
  linear places count copies, each moved by [dx, dy, dz] from the one before. polar turns copies about the
  z axis: evenly around a full turn, or from 0 to degrees when degrees is less than 360.
console.log(...) writes to the run's log.

Rules:
- Return one solid, for example return cup;. Do not return a profile.
- A part is one body. Shapes that do not touch become separate bodies, and the check fails: join them, or
  make each piece a part of its own.
- A cut goes all the way through only when the cutting solid sticks out on both sides: make it 1 mm longer
  at each end, else a thin skin stays.
- Each part has its own coordinates. Model it where it is easy, such as standing on z = 0, and place it in
  the product with the part's position and rotation.
- Limits: 200,000 triangles, 20,000 calls, and every point within 5 m of the origin.

Example, a mug:
  const wall = 3, height = 95, radius = 41;
  const cup = cylinder(height, radius).subtract(cylinder(height, radius - wall).translate(0, 0, 6));
  const grip = torus(24, 5).rotate(90, 0, 0).translate(radius + 14, 0, height / 2);
  return cup.add(grip.subtract(cylinder(height, radius - 1)));

Example, a phone stand of 1.5 mm sheet, 70 mm wide, with a notch in the front lip for the cable:
  const stand = sheet([[0, 14], [0, 0], [100, 0], [58, 92]], 1.5, {width: 70, bendRadius: 2});
  const notch = box(8, 18, 20, {center: true}).translate(0, 0, 14);
  return stand.subtract(notch);

Example, the base of an enclosure with screw bosses:
  const w = 80, d = 60, h = 30, wall = 2.4;
  let shell = roundedBox(w, d, h, 4).subtract(roundedBox(w - 2 * wall, d - 2 * wall, h, 2).translate(0, 0, wall));
  const boss = cylinder(h - wall - 2, 3.5).subtract(cylinder(h, 1.25).translate(0, 0, 3)).translate(0, 0, wall - 0.01);
  for (const [x, y] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) shell = shell.add(boss.translate(x * (w / 2 - 7), y * (d / 2 - 7), 0));
  return shell;`;

/** A part's colors in the isometric pictures: the top face lightest, the left face middle, the right face darkest. */
export interface Palette {
  top: string;
  left: string;
  right: string;
}

/** The colors of real materials, in the brand's drawings. */
const materialPalettes: [RegExp, Palette][] = [
  [/black.*anodi[sz]ed|anodi[sz]ed.*black/, { top: "#55575c", left: "#3b3d41", right: "#2a2c2f" }],
  [/powder ?coat.*black|black/, { top: "#4d4d50", left: "#363638", right: "#262628" }],
  [/powder ?coat.*white|white/, { top: "#f4f3ef", left: "#dad8d2", right: "#b8b5ae" }],
  [/fr-?4|pcb|solder/, { top: "#2b8a5c", left: "#1f6e48", right: "#175536" }],
  [/brass/, { top: "#e6cc87", left: "#c9a45c", right: "#9e7f42" }],
  [/copper/, { top: "#e0a27e", left: "#c27a52", right: "#94593a" }],
  [/stainless|316l|304/, { top: "#d3d6da", left: "#b2b6bc", right: "#8a8f96" }],
  [/steel/, { top: "#a3a7ad", left: "#868a90", right: "#6a6e74" }],
  [/alumin/, { top: "#d9dce0", left: "#b7bbc1", right: "#8f949b" }],
  [/nylon|pa12|mjf/, { top: "#cfcfca", left: "#b0b0ab", right: "#8d8d88" }],
  [/resin|sla|pla|petg|pom|delrin|acetal/, { top: "#eceae5", left: "#cfccc5", right: "#a9a69f" }],
];

const neutralPalette: Palette = { top: "#e4e4e1", left: "#c6c6c2", right: "#9f9f9a" };

const hex = (rgb: number[]) => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;

/** The palette of a part: from its display color when it has one, else from its material and finish. */
export function partPalette(part: Pick<Part, "material" | "finish" | "color">): Palette {
  const color = /^#?([0-9a-f]{6})$/i.exec(part.color.trim())?.[1];
  if (color) {
    const rgb = [0, 2, 4].map((i) => parseInt(color.slice(i, i + 2), 16));
    return { top: hex(rgb.map((v) => v + (255 - v) * 0.3)), left: hex(rgb), right: hex(rgb.map((v) => v * 0.76)) };
  }
  const names = `${part.finish} ${part.material}`.toLowerCase();
  return materialPalettes.find(([pattern]) => pattern.test(names))?.[1] ?? neutralPalette;
}

/**
 * The addresses of a design for a view, relative to the site. A view inside a chat has no cookies:
 * it adds the ticket from its DesignerPass. The mesh address takes the part's mesh version, so a
 * cached mesh never goes stale.
 */
export const designPaths = {
  live: (design: string, ticket?: string) => `/api/v1/designs/${design}/live${ticket ? `?ticket=${encodeURIComponent(ticket)}` : ""}`,
  mesh: (design: string, part: string, version: number, ticket?: string) =>
    `/api/v1/designs/${design}/parts/${part}/mesh?v=${version}${ticket ? `&ticket=${encodeURIComponent(ticket)}` : ""}`,
  partPicture: (design: string, part: string, ticket?: string) =>
    `/api/v1/designs/${design}/parts/${part}/picture${ticket ? `?ticket=${encodeURIComponent(ticket)}` : ""}`,
  designPicture: (design: string, ticket?: string) => `/api/v1/designs/${design}/picture${ticket ? `?ticket=${encodeURIComponent(ticket)}` : ""}`,
  board: (design: string, part: string, version: number, ticket?: string) =>
    `/api/v1/designs/${design}/parts/${part}/board?v=${version}${ticket ? `&ticket=${encodeURIComponent(ticket)}` : ""}`,
};
