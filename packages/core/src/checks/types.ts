/**
 * The result of the check of one design file. Every reader (STL, 3MF, STEP, DXF, Gerber zip, CSV, PDF)
 * returns this shape, and the summonmade.com API sends the same shape as `FileCheck` in the files of
 * an order.
 */
export interface FileCheck {
  /** False when the file cannot be made as it is. A failed check blocks an order. */
  ok: boolean;
  /**
   * mesh: STL or 3MF. gerber: a zip with the Gerber and drill files of a board. bom and placement:
   * CSV files for assembly. step: a 3D CAD model. dxf: a flat drawing. pdf: a drawing.
   */
  kind: "mesh" | "gerber" | "bom" | "placement" | "step" | "dxf" | "pdf";
  /** The format that the check found, for example "Binary STL". */
  format: string;
  /** What the check found, in one or two sentences. */
  summary: string;
  /** Why the file fails, and what to change. Empty when the file passes. */
  problems: string[];
  /** Things to look at that do not block the order. */
  warnings: string[];
  /** The size in millimetres: x, y and z for a part, width and height for a board or a flat drawing. */
  sizeMm?: number[];
  /** The volume of the material, in cubic centimetres. */
  volumeCm3?: number;
  triangles?: number;
  /** True when the mesh is closed: every edge joins exactly two faces. */
  closed?: boolean;
  /** The number of separate parts or bodies in the file. */
  parts?: number;
  /** The length unit that the file declares, for example "mm" or "inch". */
  units?: string;
  /** The board layers, from the file names, or the layers of a drawing. */
  layers?: string[];
  copperLayers?: number;
  /** True when the zip has a board outline layer. */
  outline?: boolean;
  /** True when the zip has a drill file. */
  drill?: boolean;
  /** The column names of a CSV file. */
  columns?: string[];
  /** The data rows of a CSV file. */
  rows?: number;
  /** The number of components to place on one board. */
  components?: number;
  /** The component cost of one board in US cents, when the BOM has a unit price on every line. */
  componentCostCents?: number;
  pages?: number;
  /** The factory profile that the check used, for example "standard 2026-12-03". */
  profile?: string;
  /** The rules of the factory profile that the check tested, with the measured value and the limit. */
  rules?: {
    /** The rule id in the factory profile, for example "pcb.hole.size". */
    id: string;
    title: string;
    status: "pass" | "warn" | "fail";
    /** The value that the check measured. */
    measured?: number | number[] | string;
    /** The limit of the rule. */
    limit?: number | number[] | string;
    unit?: string;
  }[];
}
