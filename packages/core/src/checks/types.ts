import type { RuleFinding } from "./profile";

/** The summonmade.com API sends this shape as `FileCheck` in the files of an order. */
export interface FileCheck {
  /** False blocks an order. */
  ok: boolean;
  kind: "mesh" | "gerber" | "bom" | "placement" | "step" | "dxf" | "pdf";
  format: string;
  summary: string;
  problems: string[];
  /** Things that do not block an order. */
  warnings: string[];
  /** x, y and z of a part, or width and height of a board or a flat drawing. */
  sizeMm?: number[];
  volumeCm3?: number;
  triangles?: number;
  closed?: boolean;
  parts?: number;
  units?: string;
  layers?: string[];
  copperLayers?: number;
  outline?: boolean;
  drill?: boolean;
  columns?: string[];
  rows?: number;
  /** Per board. */
  components?: number;
  /** Per board, when every BOM line has a unit price. */
  componentCostCents?: number;
  pages?: number;
  profile?: string;
  rules?: RuleFinding[];
}
