import type { AnyCircuitElement } from "circuit-json";

export type CircuitJson = AnyCircuitElement[];
export type El = AnyCircuitElement & Record<string, any>;

interface PartModel {
  file: string;
  offset: [number, number, number];
  scale: [number, number, number];
  rotate: [number, number, number];
}

export interface PartInfo {
  ref: string;
  value: string;
  footprint: string;
  partNumber?: string;
  /** The part code of the factory's parts catalog, for the order only; people and agents never see this code. */
  supplierPart?: string;
  /** Volts, from maxVoltageRating in the code or from the value of a capacitor, such as "100n, 16V". */
  ratedVoltage?: number;
  capacitor?: boolean;
  side: "top" | "bottom";
  dnp?: boolean;
  excludeFromBom?: boolean;
  models?: PartModel[];
}

export interface BoardLook {
  mask: string;
  silk: string;
  finish: "gold" | "silver" | "copper";
  thickness: number;
  maskName?: string;
  finishName?: string;
  copperOz?: number;
}

export type FinishId = "hasl" | "hasl-lead-free" | "enig";

export interface BoardOptions {
  maskColor: string;
  silkColor: string;
  finish: FinishId;
  thicknessMm: number;
  copperOz: number;
}

export type ZoneConnection = "thermal" | "solid" | "none";

/** A copper zone with the fill settings of KiCad, in board millimeters; the pours of the Circuit JSON are its fill. */
export interface Zone {
  id: string;
  net: string;
  layer: "top" | "bottom";
  outline: { x: number; y: number }[];
  clearance: number;
  minWidth: number;
  thermalGap: number;
  thermalSpoke: number;
  connect: ZoneConnection | "thermal-tht";
  islands: "remove" | "keep" | "area";
  minIslandArea?: number;
  /** Zones with a higher priority fill first. */
  priority: number;
  keepout?: boolean;
}

export interface NetClass {
  name: string;
  clearance: number;
  trackWidth: number;
  viaDiameter: number;
  viaDrill: number;
  nets: string[];
}

export interface BoardDoc {
  id: string;
  name: string;
  source: "kicad" | "code";
  circuitJson: CircuitJson;
  parts: PartInfo[];
  look: BoardLook;
  options?: Partial<BoardOptions>;
  zones?: Zone[];
  /** Pad connections that differ from the zone, keyed "R1.2": reference and pad number. */
  padConnections?: Record<string, ZoneConnection>;
  netClasses?: NetClass[];
  rules?: { copperEdgeClearance?: number; minClearance?: number; minTrackWidth?: number };
  code?: string;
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
