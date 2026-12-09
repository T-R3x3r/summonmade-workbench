/**
 * Manufacturing and exchange files of a board, made from Circuit JSON: Gerber and drill files, the
 * bill of materials, the pick-and-place list, KiCad files (board, schematic, project) and the Circuit
 * JSON itself. Works in the browser and in Node. The bill of materials has a writer of its own,
 * because the CSV of circuit-json-to-bom-csv names a supplier in a column title.
 */
import { convertCircuitJsonToGerberFiles } from "circuit-json-to-gerber";
import { CircuitJsonToKicadPcbConverter, CircuitJsonToKicadProConverter, CircuitJsonToKicadSchConverter } from "circuit-json-to-kicad";
import { DEFAULT_LIMITS } from "../checks/profile";
import { bomCsv, partsFromCircuitJson, withoutSupplierCodes } from "../model/parts";
import type { CircuitJson, PartInfo } from "../model/types";
import { pickAndPlaceCsv } from "./placement";
import { widenSilkscreen, widenSilkscreenApertures } from "./silkscreen";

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
 * materials and the parts of the pick-and-place list come from the parts of the board (values,
 * footprints, manufacturer part numbers); without parts, from the Circuit JSON. The files are for people, so supplier part codes stay out.
 * The Gerber files have no silkscreen stroke under `minSilkWidth` (by default the silkscreen line
 * width of the default limits), so that the factory prints every line.
 */
export async function exportFiles(board: CircuitJson, project = "board", parts?: PartInfo[], options: { minSilkWidth?: number } = {}): Promise<ExportResult> {
  const minSilk = options.minSilkWidth ?? DEFAULT_LIMITS.minSilkWidth;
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
  await step("Gerber and drill files", () =>
    Object.entries(widenSilkscreenApertures(convertCircuitJsonToGerberFiles(widenSilkscreen(cj, minSilk) as never) as Record<string, string>, minSilk)).map(([name, content]) => ({ name: `gerber/${name}`, content })),
  );
  const bomParts = parts ?? partsFromCircuitJson(cj);
  await step("Bill of materials", () => [{ name: "bom.csv", content: bomCsv(bomParts) }]);
  await step("Pick and place", () => [{ name: "pick-and-place.csv", content: pickAndPlaceCsv(cj, bomParts) }]);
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
