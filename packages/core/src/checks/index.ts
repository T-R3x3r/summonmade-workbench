import { archiveFailure, checkArchive, checkRar } from "./archive";
import { checkCsv } from "./csv";
import { checkDxf } from "./dxf";
import { checkFirmware } from "./firmware";
import { readGerberZip } from "./gerber";
import { checkImage, checkObj, textureZip } from "./obj";
import { checkPaste } from "./paste";
import { checkPdf } from "./pdf";
import { asBox, bigEnough, fits, formatSize, limitText, partContext, rule, sizeRules } from "./profile";
import { checkStep } from "./step";
import { checkStl } from "./stl";
import { check3mf } from "./threemf";
import type { FileCheck } from "./types";
import { ZipError, zipDirectory } from "./zip";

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

export function reviewMachining(check: FileCheck, process: "cnc" | "sheet-metal", material = "") {
  if (!check.ok || check.kind !== "step" || check.isAssembly || (check.parts ?? 0) > 1) return;
  const size = check.sizeMm;
  const context = partContext(process, material);
  const max = sizeRules(process, context).max!;
  const limit = asBox(max.max, 3);
  if (size?.some((v, i) => v > limit[i]))
    check.problems.push(`The model measures ${formatSize(size)}. Reduce the size to ${formatSize(max.max!)}${process === "cnc" ? " in X, Y and Z order" : " on the longest side"} (rule ${max.id}).`);
  else if (process === "cnc" && size && !fits(size, asBox(rule("cnc.milling.size", {})!.max, 3)))
    check.warnings.push("The part exceeds the size of selected three-axis setups. Ask for a quote to check the machining setup.");
  if (process === "cnc" && size) {
    const height = rule("cnc.height", context);
    if (height && (size[2] < Number(height.min) || size[2] > Number(height.max)))
      check.problems.push(`The model is ${size[2]} mm high. For ${material}, use ${limitText(height)} in Z (rule cnc.height).`);
  }
  if (process === "sheet-metal") {
    const thickness = check.bendThicknessMm;
    const chosen = /,\s*([\d.]+)\s*mm$/i.exec(material);
    if (thickness && (!rule("sheet.thickness", {})!.options!.includes(thickness) || (chosen && Number(chosen[1]) !== thickness)))
      check.problems.push(`The bend measures ${thickness} mm through the sheet. Choose a matching sheet thickness or change the model (rule sheet.thickness).`);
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
      case "rar":
        return checkRar(bytes);
      case "zip": {
        try {
          const { entries, count } = zipDirectory(bytes);
          return (await textureZip(bytes, entries)) ?? (await readGerberZip(bytes, entries)) ?? (await checkArchive(bytes, entries, count));
        } catch (error) {
          return archiveFailure("ZIP", error instanceof ZipError ? error.message : "The ZIP is damaged. Make a new ZIP from the original files.");
        }
      }
      case "xls":
      case "xlsx":
      case "tsv":
      case "csv":
        return await checkCsv(name, bytes);
      case "step":
      case "stp":
        return checkStep(bytes);
      case "dwg": {
        const signature = new TextDecoder().decode(bytes.subarray(0, 6));
        const problems = [];
        if (bytes.length > 20 * 1024 * 1024) problems.push("The DWG exceeds 20 MB. Export a smaller drawing.");
        else if (bytes.length < 64 || !/^AC10(09|12|14|15|18|21|24|27|32)$/.test(signature))
          problems.push("The file has no supported DWG header. Export the drawing again as DWG or DXF.");
        return { kind: "dwg", format: "DWG", ok: !problems.length, problems, warnings: [], summary: problems.length ? "The DWG failed the file check." : "DWG drawing. Only the header and file size were checked." };
      }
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
  if (extension === "zip" || extension === "rar") return "archive";
  if (["csv", "tsv", "xls", "xlsx"].includes(extension)) return "bom";
  if (extension === "step" || extension === "stp") return "step";
  if (extension === "dwg") return "dwg";
  if (extension === "dxf") return "dxf";
  return "pdf";
}
