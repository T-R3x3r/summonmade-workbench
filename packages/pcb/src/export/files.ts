import { convertCircuitJsonToGerberFiles } from "circuit-json-to-gerber";
import { CircuitJsonToKicadPcbConverter, CircuitJsonToKicadProConverter, CircuitJsonToKicadSchConverter } from "circuit-json-to-kicad";
import { DEFAULT_LIMITS } from "../checks/profile";
import { bomCsv, partsFromCircuitJson, withoutSupplierCodes } from "../model/parts";
import type { CircuitJson, PartInfo } from "../model/types";
import { pickAndPlaceCsv } from "./placement";
import { widenSilkscreen, widenSilkscreenApertures } from "./silkscreen";

interface ExportFile {
  name: string;
  content: string;
}

export interface ExportResult {
  files: ExportFile[];
  steps: { name: string; ms: number; files: number; error?: string }[];
}

export async function exportFiles(board: CircuitJson, project = "board", parts?: PartInfo[], options: { minSilkWidth?: number } = {}): Promise<ExportResult> {
  if (!project || /[\\/:\x00-\x1f]/.test(project)) throw new Error("Choose a board name without slashes, colons or control characters and export again.");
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
