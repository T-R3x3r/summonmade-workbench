/**
 * The board document of the PCB editor: the Circuit JSON of one board plus the facts that the editor
 * shows next to it (part values and footprints, 3D models, board options, copper zones, net classes).
 * Agents and people edit the Circuit JSON and the board options; every other field is derived from
 * them or read from the source files.
 */
import type { AnyCircuitElement } from "circuit-json";

export type CircuitJson = AnyCircuitElement[];
/** Any Circuit JSON element, read loosely: the editor reads optional fields of many element types. */
export type El = AnyCircuitElement & Record<string, any>;

export interface PartModel {
  /** File name of the VRML model; the host maps the name to an address with setEditorAssets. */
  file: string;
  offset: [number, number, number];
  scale: [number, number, number];
  rotate: [number, number, number];
}

export interface PartInfo {
  ref: string;
  value: string;
  footprint: string;
  /** The manufacturer part number. People and agents see this number. */
  partNumber?: string;
  /**
   * The part code of the factory's parts catalog, for the order only. The editor, the look image,
   * the agent tools and the files for people never show this code.
   */
  supplierPart?: string;
  /**
   * The rated voltage in volts: from the code of the part (maxVoltageRating of a tscircuit
   * capacitor), or from the value of a capacitor, such as "100n, 16V".
   */
  ratedVoltage?: number;
  /** True for a capacitor, so that the BOM can say when the rated voltage is not given. */
  capacitor?: boolean;
  side: "top" | "bottom";
  dnp?: boolean;
  excludeFromBom?: boolean;
  models?: PartModel[];
}

export interface BoardLook {
  /** Solder mask color as a CSS color. */
  mask: string;
  /** Silkscreen color as a CSS color. */
  silk: string;
  /** Pad finish: gold for ENIG, silver for tin (HASL), copper for bare copper. */
  finish: "gold" | "silver" | "copper";
  thickness: number;
  /** Mask color and finish as the factory profile names them, for example "white" and "hasl". */
  maskName?: string;
  finishName?: string;
  /** Outer copper weight in oz. */
  copperOz?: number;
}

/** Surface finishes that the editor offers. */
export type FinishId = "hasl" | "hasl-lead-free" | "enig";

/**
 * The options of the board that the order uses: solder mask and silkscreen color, surface finish,
 * board thickness and outer copper weight. Names and values follow the factory profile.
 */
export interface BoardOptions {
  maskColor: string;
  silkColor: string;
  finish: FinishId;
  thicknessMm: number;
  copperOz: number;
}

/** How a pad joins the copper zone of its net. */
export type ZoneConnection = "thermal" | "solid" | "none";

/**
 * A copper zone: the outline in board coordinates and the fill settings, as KiCad stores them. The
 * pour elements of the Circuit JSON are the filled areas of the zones; the editor fills them again
 * after edits.
 */
export interface Zone {
  id: string;
  /** Net name, for example "GND". */
  net: string;
  layer: "top" | "bottom";
  outline: { x: number; y: number }[];
  /** Gap between the fill and copper of other nets, in mm. */
  clearance: number;
  /** Thinnest part of the fill, in mm. */
  minWidth: number;
  /** Gap around a pad with a thermal relief, in mm. */
  thermalGap: number;
  /** Width of the spokes of a thermal relief, in mm. */
  thermalSpoke: number;
  /** How pads of the zone net join the fill, unless a pad says otherwise. */
  connect: ZoneConnection | "thermal-tht";
  /** Islands of the fill without a pad of the net: removed, kept, or removed below `minIslandArea`. */
  islands: "remove" | "keep" | "area";
  minIslandArea?: number;
  /** Zones with a higher priority fill first. */
  priority: number;
  /** A rule area that keeps copper fills out. */
  keepout?: boolean;
}

export interface NetClass {
  name: string;
  clearance: number;
  trackWidth: number;
  viaDiameter: number;
  viaDrill: number;
  /** Net names or patterns with * and ? that belong to the class. */
  nets: string[];
}

export interface BoardDoc {
  id: string;
  name: string;
  source: "kicad" | "code";
  circuitJson: CircuitJson;
  parts: PartInfo[];
  look: BoardLook;
  /**
   * The board options that the order uses. The editor fills in a missing value from the defaults of
   * the factory profile (green solder mask) and from the source file (finish, thickness).
   */
  options?: Partial<BoardOptions>;
  /** Copper zones with their fill settings. */
  zones?: Zone[];
  /** Per-pad zone connections that differ from the zone, keyed "R1.2" (reference and pad number). */
  padConnections?: Record<string, ZoneConnection>;
  /** Net classes with trace width, clearance and via size. */
  netClasses?: NetClass[];
  /** Design rules of the source file, in mm. */
  rules?: { copperEdgeClearance?: number; minClearance?: number; minTrackWidth?: number };
  /** tscircuit code of a board that comes from code. */
  code?: string;
  /** Milliseconds that the import or the compile took. */
  buildMs?: number;
}

export const MASK_COLORS: Record<string, string> = {
  green: "#1f5f3a",
  white: "#f1f0ea",
  black: "#141414",
  blue: "#1d3f73",
  red: "#8e2121",
  yellow: "#d6b21c",
  purple: "#4b2a68",
};

export const SILK_COLORS: Record<string, string> = {
  white: "#f4f4f0",
  black: "#161616",
};
