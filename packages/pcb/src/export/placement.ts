import { convertCircuitJsonToPickAndPlaceCsv } from "circuit-json-to-pnp-csv";
import { csvText } from "../model/parts";
import type { CircuitJson, El, PartInfo } from "../model/types";

/** The factory refuses a list with a designator that the BOM does not have, so parts out of the BOM stay out. */
export function pickAndPlaceCsv(cj: CircuitJson, parts: PartInfo[]): string {
  const placed = new Set(parts.filter((p) => !p.dnp && !p.excludeFromBom).map((p) => p.ref));
  const names = new Map((cj as El[]).filter((e) => e.type === "source_component").map((e) => [e.source_component_id, e.name]));
  const kept = (cj as El[])
    .filter((e) => e.type !== "pcb_component" || placed.has(names.get(e.source_component_id)))
    .map((e) => (e.type === "source_component" ? { ...e, name: csvText(String(e.name)) } : e));
  for (const component of kept) {
    if (component.type !== "pcb_component" || component.do_not_place) continue;
    const point = component.footprint_origin ?? component.center;
    if (!["top", "bottom"].includes(component.layer) || ![point?.x, point?.y, component.rotation].every(Number.isFinite)) {
      throw new Error("A part has an invalid side, position or rotation. Check the placement and export again.");
    }
  }
  return convertCircuitJsonToPickAndPlaceCsv(kept as never);
}
