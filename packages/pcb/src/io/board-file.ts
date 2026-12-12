import { KicadToCircuitJsonConverter } from "kicad-to-circuit-json";
import { readKicadBoardFacts, readKicadSymbolPartNumbers, type KicadPartNumbers, type KicadReadOptions } from "../kicad/footprints";
import { partsFromCircuitJson } from "../model/parts";
import { type BoardDoc, type CircuitJson, MASK_COLORS, SILK_COLORS } from "../model/types";

interface KicadCompanions {
  sch?: string;
  pro?: string;
}

const DEFAULT_LOOK: BoardDoc["look"] = { mask: MASK_COLORS.green, silk: SILK_COLORS.white, finish: "gold", thickness: 1.6, finishName: "enig" };

const baseName = (name: string) => name.replace(/\\/g, "/").split("/").pop() ?? name;

export function boardFromText(name: string, text: string, companions: KicadCompanions = {}, options: KicadReadOptions = {}): BoardDoc {
  const title = baseName(name).replace(/\.(board\.json|circuit\.json|kicad_pcb|json)$/i, "");
  if (/\.kicad_pcb$/i.test(name)) {
    const facts = readKicadBoardFacts(text, options);
    const symbols = companions.sch ? readKicadSymbolPartNumbers(companions.sch, options) : new Map<string, KicadPartNumbers>();
    const converter = new KicadToCircuitJsonConverter();
    converter.addFile(`${title}.kicad_pcb`, text);
    if (companions.sch) converter.addFile(`${title}.kicad_sch`, companions.sch);
    if (companions.pro) converter.addFile(`${title}.kicad_pro`, companions.pro);
    converter.runUntilFinished();
    const circuitJson = converter.getOutput() as CircuitJson;
    const footprints = new Map<string, (typeof facts.footprints)[number]>();
    for (const fp of facts.footprints) if (!footprints.has(fp.reference)) footprints.set(fp.reference, fp);
    const parts = partsFromCircuitJson(circuitJson).map((part) => {
      const fp = footprints.get(part.ref);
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
