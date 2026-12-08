/**
 * Manufacturing and exchange files of a board, made from Circuit JSON: Gerber and drill files, the
 * bill of materials, the pick-and-place list, KiCad files (board, schematic, project) and the Circuit
 * JSON itself. Works in the browser and in Node. The bill of materials has a writer of its own,
 * because the CSV of circuit-json-to-bom-csv names a supplier in a column title.
 */
import { convertCircuitJsonToGerberFiles } from "circuit-json-to-gerber";
import { CircuitJsonToKicadPcbConverter, CircuitJsonToKicadProConverter, CircuitJsonToKicadSchConverter } from "circuit-json-to-kicad";
import { convertCircuitJsonToPickAndPlaceCsv } from "circuit-json-to-pnp-csv";
import { bomCsv, partsFromCircuitJson, withoutSupplierCodes } from "../model/parts";
import type { CircuitJson, PartInfo } from "../model/types";

export interface ExportFile {
  name: string;
  content: string;
}

export interface ExportResult {
  files: ExportFile[];
  steps: { name: string; ms: number; files: number; error?: string }[];
}

/**
 * Writes every file; a step that fails is reported and the other steps still run. The bill of
 * materials comes from the parts of the board (values, footprints, manufacturer part numbers);
 * without parts, from the Circuit JSON. The files are for people, so supplier part codes stay out.
 */
export async function exportFiles(board: CircuitJson, project = "board", parts?: PartInfo[]): Promise<ExportResult> {
  const cj = withoutSupplierCodes(board) as CircuitJson;
  const files: ExportFile[] = [];
  const steps: ExportResult["steps"] = [];
  const step = async (name: string, fn: () => ExportFile[] | Promise<ExportFile[]>) => {
    const t = performance.now();
    try {
      const out = await fn();
      files.push(...out);
      steps.push({ name, ms: Math.round(performance.now() - t), files: out.length });
    } catch (e) {
      steps.push({ name, ms: Math.round(performance.now() - t), files: 0, error: (e as Error).message });
    }
  };
  await step("Gerber and drill files", () => Object.entries(convertCircuitJsonToGerberFiles(cj as never)).map(([name, content]) => ({ name: `gerber/${name}`, content })));
  await step("Bill of materials", () => [{ name: "bom.csv", content: bomCsv(parts ?? partsFromCircuitJson(cj)) }]);
  await step("Pick and place", () => [{ name: "pick-and-place.csv", content: convertCircuitJsonToPickAndPlaceCsv(cj as never) }]);
  await step("KiCad board", () => {
    const c = new CircuitJsonToKicadPcbConverter(cj as never, { projectName: project });
    c.runUntilFinished();
    return [{ name: `kicad/${project}.kicad_pcb`, content: c.getOutputString() }];
  });
  await step("KiCad schematic", () => {
    const c = new CircuitJsonToKicadSchConverter(cj as never);
    c.runUntilFinished();
    return [{ name: `kicad/${project}.kicad_sch`, content: c.getOutputString() }];
  });
  await step("KiCad project", () => {
    const c = new CircuitJsonToKicadProConverter(cj as never, { projectName: project, schematicFilename: `${project}.kicad_sch`, pcbFilename: `${project}.kicad_pcb` });
    c.runUntilFinished();
    return [{ name: `kicad/${project}.kicad_pro`, content: c.getOutputString() }];
  });
  await step("Circuit JSON", () => [{ name: `${project}.circuit.json`, content: JSON.stringify(cj) }]);
  return { files, steps };
}
