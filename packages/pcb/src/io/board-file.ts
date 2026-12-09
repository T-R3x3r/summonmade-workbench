/**
 * Opens a board from the text of a file: a board document (.board.json), Circuit JSON (.json), or a
 * KiCad board (.kicad_pcb, with the schematic and the project when the caller has them). Works in
 * Node and in the browser; the caller reads the files.
 */
import { KicadToCircuitJsonConverter } from "kicad-to-circuit-json";
import { readKicadBoardFacts, readKicadSymbolPartNumbers, type KicadPartNumbers, type KicadReadOptions } from "../kicad/footprints";
import { partsFromCircuitJson } from "../model/parts";
import type { BoardDoc, CircuitJson } from "../model/types";

export interface KicadCompanions {
  /** The text of the .kicad_sch file next to the board. */
  sch?: string;
  /** The text of the .kicad_pro file next to the board. */
  pro?: string;
}

const DEFAULT_LOOK: BoardDoc["look"] = { mask: "#1f5f3a", silk: "#f4f4f0", finish: "gold", thickness: 1.6, finishName: "enig" };

/** True for the file names that boardFromText opens. */
export const isBoardFile = (name: string) => /\.(board\.json|circuit\.json|kicad_pcb)$/i.test(name) || /\.json$/i.test(name);

const baseName = (name: string) => name.replace(/\\/g, "/").split("/").pop() ?? name;

export function boardFromText(name: string, text: string, companions: KicadCompanions = {}, options: KicadReadOptions = {}): BoardDoc {
  const title = baseName(name).replace(/\.(board\.json|circuit\.json|kicad_pcb|json)$/i, "");
  if (/\.kicad_pcb$/i.test(name)) {
    const converter = new KicadToCircuitJsonConverter();
    converter.addFile(`${title}.kicad_pcb`, text);
    if (companions.sch) converter.addFile(`${title}.kicad_sch`, companions.sch);
    if (companions.pro) converter.addFile(`${title}.kicad_pro`, companions.pro);
    converter.runUntilFinished();
    const circuitJson = converter.getOutput() as CircuitJson;
    const facts = readKicadBoardFacts(text, options);
    const symbols = companions.sch ? readKicadSymbolPartNumbers(companions.sch, options) : new Map<string, KicadPartNumbers>();
    // The footprint name without its library ("C_0402_1005Metric") keeps the package size for the BOM.
    const parts = partsFromCircuitJson(circuitJson).map((part) => {
      const fp = facts.footprints.find((f) => f.reference === part.ref);
      const symbol = symbols.get(part.ref);
      return {
        ...part,
        footprint: fp?.footprint.replace(/^[^:]*:/, "") || part.footprint,
        partNumber: part.partNumber ?? fp?.partNumber ?? symbol?.partNumber,
        supplierPart: part.supplierPart ?? fp?.supplierPart ?? symbol?.supplierPart,
      };
    });
    return { id: title, name: title, source: "kicad", circuitJson, parts, look: { ...DEFAULT_LOOK, thickness: facts.thickness } };
  }
  const data = JSON.parse(text) as unknown;
  if (Array.isArray(data)) {
    const circuitJson = data as CircuitJson;
    return { id: title, name: title, source: "code", circuitJson, parts: partsFromCircuitJson(circuitJson), look: DEFAULT_LOOK };
  }
  const doc = data as Partial<BoardDoc> & { circuitJson?: CircuitJson };
  if (!doc || !Array.isArray(doc.circuitJson)) throw new Error(`${baseName(name)} is not a board: a board document needs circuitJson.`);
  return {
    ...(doc as BoardDoc),
    id: doc.id ?? title,
    name: doc.name ?? title,
    parts: doc.parts ?? partsFromCircuitJson(doc.circuitJson),
    look: doc.look ?? DEFAULT_LOOK,
  };
}
