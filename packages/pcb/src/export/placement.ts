/**
 * The pick-and-place list of a board: the position, side and rotation of each part that the bill of
 * materials places. The factory refuses a list with a designator that the BOM does not have, so a
 * part out of the BOM, such as a pad for a spring contact, stays out of the list too.
 */
import { convertCircuitJsonToPickAndPlaceCsv } from "circuit-json-to-pnp-csv";
import type { CircuitJson, El, PartInfo } from "../model/types";

export function pickAndPlaceCsv(cj: CircuitJson, parts: PartInfo[]): string {
  const placed = new Set(parts.filter((p) => !p.dnp && !p.excludeFromBom).map((p) => p.ref));
  const names = new Map((cj as El[]).filter((e) => e.type === "source_component").map((e) => [e.source_component_id, e.name]));
  const kept = (cj as El[]).filter((e) => e.type !== "pcb_component" || placed.has(names.get(e.source_component_id)));
  return convertCircuitJsonToPickAndPlaceCsv(kept as never);
}
