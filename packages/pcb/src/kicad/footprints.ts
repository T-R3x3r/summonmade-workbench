/**
 * Reads the facts of a .kicad_pcb file that Circuit JSON does not carry: the value, footprint name
 * and part numbers of every footprint, the 3D model of every footprint with its offset, scale and
 * rotation, the colors of the board from the stackup, the copper zones with their fill settings, and
 * the pads whose zone connection differs from the zone. Coordinates stay in KiCad millimeters
 * (y down); the caller maps them to board coordinates. Also reads the part numbers of the symbols
 * of a .kicad_sch file.
 */
import { child, children, head, numbers, parseSExpr, type SExpr } from "./sexpr";

export interface KicadModel {
  /** The model path as written in the file, for example ${KIPRJMOD}/lib/x.3dshapes/y.wrl. */
  path: string;
  offset: [number, number, number];
  scale: [number, number, number];
  rotate: [number, number, number];
}

/** The part numbers in the properties of a footprint or symbol; an empty property counts as missing. */
export interface KicadPartNumbers {
  /** The manufacturer part number. */
  partNumber?: string;
  /** The part code of the factory's parts catalog. */
  supplierPart?: string;
}

export interface KicadFootprint extends KicadPartNumbers {
  reference: string;
  value: string;
  footprint: string;
  side: "top" | "bottom";
  x: number;
  y: number;
  rotation: number;
  /** Pad numbers with a zone connection of their own: 0 none, 1 thermal, 2 solid, 3 thermal for plated holes. */
  padZoneConnect: Record<string, number>;
  /** The zone connection of the footprint, for pads without their own. */
  zoneConnect?: number;
  excludeFromBom: boolean;
  dnp: boolean;
  smd: boolean;
  models: KicadModel[];
}

export interface KicadZone {
  net: string;
  layers: string[];
  priority: number;
  /** Outline points in KiCad coordinates (y down). */
  outline: [number, number][];
  /** connect_pads: "thermal" (no keyword), "yes" (solid), "no" (none), "thru_hole_only". */
  connect: string;
  clearance: number;
  minThickness: number;
  thermalGap: number;
  thermalBridge: number;
  islandMode: number;
  islandAreaMin?: number;
  keepout: boolean;
}

export interface KicadBoardFacts {
  thickness: number;
  /** The copper layers in the layer list of the board. */
  copperLayers: number;
  /** The outer copper of the stackup in oz, to the nearest half ounce. */
  copperOz?: number;
  maskColor?: string;
  silkColor?: string;
  finish?: string;
  footprints: KicadFootprint[];
  zones: KicadZone[];
}

/** Properties that hold a manufacturer part number. */
const MPN_KEYS = ["MPN", "Manufacturer Part Number", "Manufacturer_Part_Number", "MFR Part", "MFR.Part #", "Mfr. Part #", "Part Number", "PartNumber"];
/** Properties that hold a part code of a supplier catalog, after the fields of `KicadReadOptions`. */
const SUPPLIER_KEYS = ["Supplier Part", "Supplier Part Number", "Supplier Part #"];

export interface KicadReadOptions {
  /** More footprint properties that hold the part code of a supplier catalog; they come first. */
  supplierFields?: string[];
}

const xyz = (e: SExpr[] | undefined, fallback: [number, number, number]): [number, number, number] => {
  const v = numbers(child(e ?? [], "xyz"));
  return v.length === 3 ? [v[0], v[1], v[2]] : fallback;
};

/** The (property "Name" "text") items of a footprint or symbol, by name. */
function propertiesOf(e: SExpr[]): Record<string, string> {
  const props: Record<string, string> = {};
  for (const p of children(e, "property")) if (typeof p[1] === "string" && typeof p[2] === "string") props[p[1]] = p[2];
  return props;
}

function partNumbersOf(props: Record<string, string>, options: KicadReadOptions): KicadPartNumbers {
  const mpnKey = MPN_KEYS.find((k) => props[k]?.trim());
  const supplierKey = [...(options.supplierFields ?? []), ...SUPPLIER_KEYS].find((k) => props[k]?.trim());
  return { partNumber: mpnKey ? props[mpnKey].trim() : undefined, supplierPart: supplierKey ? props[supplierKey].trim() : undefined };
}

/**
 * The part numbers of the symbols of a .kicad_sch file, by reference. A field of the placed symbol
 * comes first; a field that only the library symbol of the schematic has counts too.
 */
export function readKicadSymbolPartNumbers(text: string, options: KicadReadOptions = {}): Map<string, KicadPartNumbers> {
  const root = parseSExpr(text);
  const library = new Map<string, Record<string, string>>();
  for (const s of children(child(root, "lib_symbols") ?? [], "symbol")) if (typeof s[1] === "string") library.set(s[1], propertiesOf(s));
  const found = new Map<string, KicadPartNumbers>();
  for (const s of children(root, "symbol")) {
    const own = propertiesOf(s);
    const libId = child(s, "lib_id")?.[1];
    const inherited = typeof libId === "string" ? (library.get(libId) ?? {}) : {};
    const props = { ...inherited, ...Object.fromEntries(Object.entries(own).filter(([, v]) => v.trim())) };
    const reference = own.Reference;
    if (reference && !reference.endsWith("?")) found.set(reference, partNumbersOf(props, options));
  }
  return found;
}

export function readKicadBoardFacts(text: string, options: KicadReadOptions = {}): KicadBoardFacts {
  const root = parseSExpr(text);
  const general = child(root, "general");
  const setup = child(root, "setup");
  const stackup = child(setup ?? [], "stackup");
  const layerList = (child(root, "layers") ?? []).slice(1);
  const copperLayers = layerList.filter((l) => Array.isArray(l) && typeof l[1] === "string" && l[1].endsWith(".Cu")).length;
  const facts: KicadBoardFacts = { thickness: numbers(child(general ?? [], "thickness"))[0] ?? 1.6, copperLayers: copperLayers || 2, footprints: [], zones: [] };
  const outerCopper: number[] = [];
  for (const layer of children(stackup ?? [], "layer")) {
    const name = layer[1];
    const color = child(layer, "color")?.[1];
    if (name === "F.Mask" && typeof color === "string") facts.maskColor = color;
    if (name === "F.SilkS" && typeof color === "string") facts.silkColor = color;
    const copperMm = numbers(child(layer, "thickness"))[0];
    if ((name === "F.Cu" || name === "B.Cu") && copperMm) outerCopper.push(copperMm);
  }
  // 1 oz of copper is 0.035 mm thick.
  if (outerCopper.length) facts.copperOz = Math.round((Math.max(...outerCopper) / 0.035) * 2) / 2;
  const finish = child(stackup ?? [], "copper_finish")?.[1];
  if (typeof finish === "string") facts.finish = finish;

  for (const fp of children(root, "footprint")) {
    const props = propertiesOf(fp);
    // KiCad 6 and older keep the reference and value in fp_text items.
    for (const t of children(fp, "fp_text")) {
      if (t[1] === "reference" && typeof t[2] === "string") props.Reference ??= t[2];
      if (t[1] === "value" && typeof t[2] === "string") props.Value ??= t[2];
    }
    const at = numbers(child(fp, "at"));
    const attr = (child(fp, "attr") ?? []).slice(1);
    const models: KicadModel[] = children(fp, "model")
      .filter((m) => typeof m[1] === "string" && !children(m, "hide").length && !m.includes("hide"))
      .map((m) => ({
        path: m[1] as string,
        offset: xyz(child(m, "offset") ?? child(m, "at"), [0, 0, 0]),
        scale: xyz(child(m, "scale"), [1, 1, 1]),
        rotate: xyz(child(m, "rotate"), [0, 0, 0]),
      }));
    const padZoneConnect: Record<string, number> = {};
    for (const pad of children(fp, "pad")) {
      const zc = numbers(child(pad, "zone_connect"))[0];
      if (zc !== undefined && typeof pad[1] === "string") padZoneConnect[pad[1]] = zc;
    }
    facts.footprints.push({
      reference: props.Reference ?? "",
      value: props.Value ?? "",
      footprint: typeof fp[1] === "string" ? fp[1] : "",
      side: child(fp, "layer")?.[1] === "B.Cu" ? "bottom" : "top",
      x: at[0] ?? 0,
      y: at[1] ?? 0,
      rotation: at[2] ?? 0,
      ...partNumbersOf(props, options),
      padZoneConnect,
      zoneConnect: numbers(child(fp, "zone_connect"))[0],
      excludeFromBom: attr.includes("exclude_from_bom"),
      dnp: attr.includes("dnp") || head(child(fp, "dnp") ?? []) === "dnp",
      smd: attr.includes("smd"),
      models,
    });
  }
  for (const z of children(root, "zone")) facts.zones.push(readZone(z));
  return facts;
}

/** The points of a (pts ...) list; an arc adds its start, middle and end points. */
function points(pts: SExpr[] | undefined): [number, number][] {
  const out: [number, number][] = [];
  for (const item of (pts ?? []).slice(1)) {
    if (!Array.isArray(item)) continue;
    if (item[0] === "xy") {
      const [x, y] = numbers(item);
      out.push([x, y]);
    } else if (item[0] === "arc") {
      for (const k of ["start", "mid", "end"]) {
        const [x, y] = numbers(child(item, k));
        if (Number.isFinite(x)) out.push([x, y]);
      }
    }
  }
  return out;
}

function readZone(z: SExpr[]): KicadZone {
  const netEl = child(z, "net");
  const netName = child(z, "net_name")?.[1];
  const net = typeof netName === "string" ? netName : typeof netEl?.[1] === "string" && !/^\d+$/.test(netEl[1]) ? netEl[1] : "";
  const layers = [...(child(z, "layers") ?? []).slice(1), ...(child(z, "layer") ?? []).slice(1)].filter((v): v is string => typeof v === "string");
  const cp = child(z, "connect_pads");
  const mode = cp?.find((v) => typeof v === "string" && v !== "connect_pads") as string | undefined;
  const fill = child(z, "fill");
  const n = (e: SExpr[] | undefined, name: string, fallback: number) => numbers(child(e ?? [], name))[0] ?? fallback;
  return {
    net,
    layers,
    priority: numbers(child(z, "priority"))[0] ?? 0,
    outline: points(child(child(z, "polygon") ?? [], "pts")),
    connect: mode ?? "thermal",
    clearance: n(cp, "clearance", 0.5),
    minThickness: numbers(child(z, "min_thickness"))[0] ?? 0.25,
    thermalGap: n(fill, "thermal_gap", 0.5),
    thermalBridge: n(fill, "thermal_bridge_width", 0.5),
    islandMode: n(fill, "island_removal_mode", 0),
    islandAreaMin: numbers(child(fill ?? [], "island_area_min"))[0],
    keepout: !!child(z, "keepout"),
  };
}
