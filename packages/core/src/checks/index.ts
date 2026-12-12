import { checkCsv } from "./csv";
import { checkDxf } from "./dxf";
import { checkFirmware } from "./firmware";
import { checkGerberZip } from "./gerber";
import { checkImage, checkObj, textureZip } from "./obj";
import { checkPaste } from "./paste";
import { checkPdf } from "./pdf";
import { asBox, bigEnough, fits, formatSize, limitText, partContext, rule, sizeRules } from "./profile";
import { checkStep } from "./step";
import { checkStl } from "./stl";
import { check3mf } from "./threemf";
import type { FileCheck } from "./types";

export function printFormats(material: string) {
  return rule("print.formats", partContext("3d-print", material))!.options!.map(String);
}

export function reviewPrint(check: FileCheck, material: string) {
  if (!check.ok || (check.kind !== "mesh" && check.kind !== "step")) return;
  const ctx = partContext("3d-print", material);
  const formats = printFormats(material);
  const acceptsZip = formats.includes("Textured OBJ");
  if (formats.includes("color 3MF") && !acceptsZip && !(check.format === "3MF" && check.color))
    check.problems.push("Nylon PAC needs a color 3MF. Assign colors to the model and export the part again.");
  else if (acceptsZip && !check.color)
    check.problems.push("Full-color resin needs a color 3MF or a ZIP with an OBJ, an MTL and PNG textures. Export the part with colors.");
  else if (!acceptsZip && check.format === "Textured OBJ") check.problems.push("Choose full-color resin for a textured ZIP, or upload the model without textures.");
  const size = check.sizeMm;
  if (size?.length === 3) {
    const { min, max } = sizeRules("3d-print", ctx);
    for (const rule of [min?.min && !bigEnough(size, min.min) && min, max?.max && !fits(size, asBox(max.max, 3)) && max])
      if (rule) check.problems.push(`The part measures ${formatSize(size)}. For ${material}, use ${limitText(rule)} (rule ${rule.id}).`);
  }
  check.ok = !check.problems.length;
}

export async function checkFile(name: string, bytes: Uint8Array): Promise<FileCheck> {
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (!bytes.length)
    return {
      ok: false,
      kind: kindOf(extension),
      format: "Empty",
      summary: "The file is empty.",
      problems: ["The file is empty. Upload it again."],
      warnings: [],
    };
  try {
    switch (extension) {
      case "gtp":
      case "gbp":
        return checkPaste(bytes);
      case "bin":
      case "hex":
        return checkFirmware(name, bytes);
      case "obj":
        return checkObj(bytes);
      case "png":
      case "jpg":
      case "jpeg":
        return checkImage(extension, bytes);
      case "stl":
        return checkStl(bytes);
      case "3mf":
        return await check3mf(bytes);
      case "zip":
        return (await textureZip(bytes)) ?? (await checkGerberZip(bytes));
      case "xls":
      case "xlsx":
      case "tsv":
      case "csv":
        return await checkCsv(name, bytes);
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
      problems: [
        `Summonmade could not read the file (${error instanceof Error ? error.message : String(error)}). Export it again, or write to support@summonmade.com.`,
      ],
      warnings: [],
    };
  }
}

function kindOf(extension: string): FileCheck["kind"] {
  if (extension === "gtp" || extension === "gbp") return "paste";
  if (extension === "hex" || extension === "bin") return "firmware";
  if (["png", "jpg", "jpeg"].includes(extension)) return "image";
  if (extension === "obj" || extension === "stl" || extension === "3mf") return "mesh";
  if (extension === "zip") return "gerber";
  if (["csv", "tsv", "xls", "xlsx"].includes(extension)) return "bom";
  if (extension === "step" || extension === "stp") return "step";
  if (extension === "dxf") return "dxf";
  return "pdf";
}
