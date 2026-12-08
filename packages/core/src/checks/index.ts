import type { FileCheck } from "./types";
import { checkCsv } from "./csv";
import { checkDxf } from "./dxf";
import { checkGerberZip } from "./gerber";
import { checkPdf } from "./pdf";
import { checkStep } from "./step";
import { checkStl } from "./stl";
import { check3mf } from "./threemf";

/**
 * The check of every uploaded file. Each format has its own reader; the result says what the file
 * holds (sizes, layers, columns), what blocks the order, and what to look at. A reader that fails
 * unexpectedly gives a failed check with the reason, never an error for the upload.
 */
export async function checkFile(name: string, bytes: Uint8Array): Promise<FileCheck> {
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (!bytes.length)
    return { ok: false, kind: kindOf(extension), format: "Empty", summary: "The file is empty.", problems: ["The file is empty. Upload it again."], warnings: [] };
  try {
    switch (extension) {
      case "stl":
        return checkStl(bytes);
      case "3mf":
        return await check3mf(bytes);
      case "zip":
        return await checkGerberZip(bytes);
      case "csv":
        return checkCsv(name, bytes);
      case "step":
      case "stp":
        return checkStep(bytes);
      case "dxf":
        return checkDxf(bytes);
      default:
        return checkPdf(bytes);
    }
  } catch (error) {
    console.error(`The check of ${name} failed`, error);
    return {
      ok: false,
      kind: kindOf(extension),
      format: extension.toUpperCase(),
      summary: "The file could not be read.",
      problems: [`Summonmade could not read the file (${error instanceof Error ? error.message : String(error)}). Export it again, or write to support@summonmade.com.`],
      warnings: [],
    };
  }
}

function kindOf(extension: string): FileCheck["kind"] {
  if (extension === "stl" || extension === "3mf") return "mesh";
  if (extension === "zip") return "gerber";
  if (extension === "csv") return "bom";
  if (extension === "step" || extension === "stp") return "step";
  if (extension === "dxf") return "dxf";
  return "pdf";
}
