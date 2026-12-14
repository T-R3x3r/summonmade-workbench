import type { RuleFinding } from "./profile";

export interface AssemblyRow {
  row: number;
  designator: string;
  skipped: boolean;
  value?: string;
  footprint?: string;
  manufacturer?: string;
  mpn?: string;
  matched?: boolean;
  side?: "top" | "bottom";
  xMm?: number;
  yMm?: number;
  rotation?: number;
  polarity?: string;
}

/** The summonmade.com API sends this shape as `FileCheck` in the files of an order. */
export interface FileCheck {
  /** False blocks an order. */
  ok: boolean;
  kind: "mesh" | "archive" | "gerber" | "bom" | "placement" | "step" | "dwg" | "dxf" | "pdf" | "image" | "paste" | "firmware";
  format: string;
  summary: string;
  problems: string[];
  /** Things that do not block an order. */
  warnings: string[];
  /** x, y and z of a part, or width and height of a board or a flat drawing. */
  sizeMm?: number[];
  volumeCm3?: number;
  triangles?: number;
  color?: boolean;
  closed?: boolean;
  parts?: number;
  bendThicknessMm?: number;
  isAssembly?: boolean;
  units?: string;
  entries?: { name: string; size: number }[];
  layers?: string[];
  copperLayers?: number;
  outline?: boolean;
  drill?: boolean;
  columns?: string[];
  rows?: number;
  assembly?: AssemblyRow[];
  /** Per board. */
  components?: number;
  /** Per board, when every BOM line has a unit price. */
  componentCostCents?: number;
  pages?: number;
  profile?: string;
  rules?: RuleFinding[];
}
