import type { CircuitJson, El, PartInfo } from "./types";

const SI: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, "µ": 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };

function formatSi(v: number, unit = ""): string {
  if (!Number.isFinite(v)) return "";
  const steps: [number, string][] = [[1e9, "G"], [1e6, "M"], [1e3, "k"], [1, ""], [1e-3, "m"], [1e-6, "u"], [1e-9, "n"], [1e-12, "p"]];
  for (const [f, p] of steps) {
    if (Math.abs(v) >= f * 0.999) return `${+(v / f).toPrecision(3)}${p}${unit}`;
  }
  return `${v}${unit}`;
}

function parseValue(text: string): number | undefined {
  const t = text.trim().replace(/\s+/g, "").replace(/(ohms?|Ω|F|H|V|A)$/i, "");
  const rkm = /^(\d+)([pnuµmkKMGR])(\d+)$/.exec(t);
  if (rkm) {
    const f = rkm[2] === "R" ? 1 : SI[rkm[2]];
    return Number(`${rkm[1]}.${rkm[3]}`) * f;
  }
  const m = /^(\d+(?:\.\d+)?|\.\d+)([pnuµmkKMG]?)$/.exec(t);
  if (!m) return undefined;
  return Number(m[1]) * (m[2] ? SI[m[2]] : 1);
}

const VOLTAGE = /(?:^|[^\w.])(\d+(?:\.\d+)?)\s?(k?)V(\d*)(?:DC)?(?![a-z])/i;

export function voltageIn(text: string): number | undefined {
  const m = VOLTAGE.exec(text);
  if (!m || (m[3] && m[1].includes("."))) return undefined;
  const volts = Number(m[3] ? `${m[1]}.${m[3]}` : m[1]) * (m[2] ? 1000 : 1);
  return volts > 0 ? volts : undefined;
}

export const formatVolts = (volts: number) => `${+volts.toPrecision(4)}V`;

export function ratedVoltageOf(sc: El): number | undefined {
  const given = sc.max_voltage_rating;
  const volts = typeof given === "number" ? given : typeof given === "string" ? (voltageIn(` ${given}`) ?? parseValue(given)) : undefined;
  if (volts !== undefined && volts > 0) return volts;
  return sc.ftype === "simple_capacitor" && typeof sc.display_value === "string" ? voltageIn(sc.display_value) : undefined;
}

const PACKAGE_SIZES = ["01005", "0201", "0402", "0603", "0805", "1206", "1210", "2010", "2512"];

function packageOf(footprint: string): string | undefined {
  return PACKAGE_SIZES.find((s) => new RegExp(`(^|[^0-9])${s}([^0-9]|$)`).test(footprint));
}

const valueOf = (sc: El): string => {
  if (sc.display_value) return String(sc.display_value);
  if (typeof sc.resistance === "number") return formatSi(sc.resistance, "Ω");
  if (typeof sc.capacitance === "number") return formatSi(sc.capacitance, "F");
  if (typeof sc.inductance === "number") return formatSi(sc.inductance, "H");
  if (sc.color) return `${sc.color} LED`;
  const number = sc.manufacturer_part_number;
  return typeof number === "string" && !SUPPLIER_CODE.test(number.trim()) ? number : "";
};

export function partsFromCircuitJson(cj: CircuitJson): PartInfo[] {
  const els = cj as El[];
  const pcbBySource = new Map(els.filter((e) => e.type === "pcb_component").map((e) => [e.source_component_id, e]));
  const cadBySource = new Map(els.filter((e) => e.type === "cad_component").map((e) => [e.source_component_id, e]));
  return els
    .filter((e) => e.type === "source_component" && pcbBySource.has(e.source_component_id))
    .map((sc) => {
      const pcb = pcbBySource.get(sc.source_component_id)!;
      const cad = cadBySource.get(sc.source_component_id);
      const footprint = cad?.footprinter_string ?? sc.footprint ?? (sc.standard ? `${sc.standard} connector` : sc.ftype?.replace("simple_", "") ?? "");
      const numbers = Object.values(sc.supplier_part_numbers ?? {}).flat() as string[];
      const mpn = typeof sc.manufacturer_part_number === "string" && sc.manufacturer_part_number ? sc.manufacturer_part_number : undefined;
      const rated = ratedVoltageOf(sc);
      return {
        ref: sc.name,
        value: valueOf(sc),
        footprint,
        partNumber: mpn,
        supplierPart: numbers[0],
        ...(rated !== undefined ? { ratedVoltage: rated } : {}),
        ...(sc.ftype === "simple_capacitor" ? { capacitor: true } : {}),
        side: pcb.layer === "bottom" ? "bottom" : "top",
        ...(pcb.do_not_place === true ? { dnp: true } : {}),
        ...(pcb.metadata?.kicad_footprint?.attributes?.exclude_from_bom === true ? { excludeFromBom: true } : {}),
      } satisfies PartInfo;
    });
}

const SUPPLIER_CODE = /^C\d{3,}$/;

export function normalizeParts(parts: PartInfo[]): PartInfo[] {
  return parts.map((p) => {
    if (!p.partNumber || !SUPPLIER_CODE.test(p.partNumber.trim())) return p;
    const { partNumber, ...rest } = p;
    return { ...rest, supplierPart: p.supplierPart ?? partNumber.trim() };
  });
}

export function withoutSupplierCodes<T extends { type: string }>(cj: T[]): T[] {
  return cj.map((e) => {
    const x = e as Record<string, unknown>;
    if (x.type !== "source_component") return e;
    const { supplier_part_numbers: _hidden, ...rest } = x;
    const mpn = rest.manufacturer_part_number;
    if (typeof mpn === "string" && SUPPLIER_CODE.test(mpn.trim())) delete rest.manufacturer_part_number;
    return rest as T;
  });
}

interface BomRow {
  refs: string[];
  value: string;
  footprint: string;
  partNumber?: string;
  ratedVoltage?: number;
  capacitor?: boolean;
  qty: number;
  side: string;
}

const refKey = (r: string) => r.replace(/\d+/g, (d) => d.padStart(5, "0"));

export function groupBom(parts: PartInfo[]): BomRow[] {
  const rows = new Map<string, BomRow>();
  for (const p of normalizeParts(parts)) {
    if (p.excludeFromBom) continue;
    const key = JSON.stringify([p.value, p.footprint, p.partNumber ?? "", p.ratedVoltage]);
    const row: BomRow = rows.get(key) ?? {
      refs: [],
      value: p.value,
      footprint: p.footprint,
      partNumber: p.partNumber,
      ...(p.ratedVoltage !== undefined ? { ratedVoltage: p.ratedVoltage } : {}),
      ...(p.capacitor ? { capacitor: true } : {}),
      qty: 0,
      side: p.side,
    };
    row.refs.push(p.ref);
    row.qty++;
    if (row.side !== p.side) row.side = "both";
    rows.set(key, row);
  }
  for (const r of rows.values()) r.refs.sort((a, b) => refKey(a).localeCompare(refKey(b)));
  return [...rows.values()].sort((a, b) => refKey(a.refs[0]).localeCompare(refKey(b.refs[0])));
}

export function matchesQuery(row: BomRow, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const rowValue = parseValue(row.value.split(/[ /,]/)[0] ?? "");
  const text = `${row.refs.join(" ")} ${row.value} ${row.footprint} ${row.partNumber ?? ""}`.toLowerCase();
  return words.every((w) => {
    const v = parseValue(w);
    if (v !== undefined && rowValue !== undefined && !PACKAGE_SIZES.includes(w)) {
      return Math.abs(v - rowValue) <= Math.abs(rowValue) * 1e-6;
    }
    if (PACKAGE_SIZES.includes(w)) return packageOf(row.footprint) === w || text.includes(w);
    if (/^[a-z]+\d+$/.test(w)) return row.refs.some((r) => r.toLowerCase() === w) || text.includes(w);
    return text.includes(w);
  });
}

const rowVoltage = (r: BomRow) => (r.ratedVoltage !== undefined ? formatVolts(r.ratedVoltage) : r.capacitor && !r.partNumber ? "not given" : "");

export const csvText = (v: string) => {
  const text = v.replace(/[\r\n]+/g, " ");
  return /^\s*[=+\-@\t]/.test(text) ? `'${text}` : text;
};

export function bomCsv(parts: PartInfo[]): string {
  const q = (v: string | number) => `"${csvText(String(v)).replace(/"/g, '""')}"`;
  const lines = [["References", "Quantity", "Value", "Rated voltage", "Footprint", "Part number", "Side"].map(q).join(",")];
  for (const r of groupBom(parts.filter((p) => !p.dnp))) lines.push([r.refs.join(" "), r.qty, r.value, rowVoltage(r), r.footprint, r.partNumber ?? "", r.side].map(q).join(","));
  return `${lines.join("\n")}\n`;
}

export function standardPartNumber(footprint: string): string {
  const pins = Number(footprint.match(/^pinrow(\d+)$/)?.[1] ?? 0);
  return pins >= 2 && pins <= 40 ? `PZ254V-11-${String(pins).padStart(2, "0")}P` : "";
}
