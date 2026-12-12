import type { FileCheck } from "./types";

export function checkPaste(bytes: Uint8Array): FileCheck {
  const problems: string[] = [];
  if (bytes.length > 20 * 1024 * 1024) problems.push("Upload a paste layer of at most 20 MB.");
  else {
    const text = new TextDecoder().decode(bytes);
    if (
      /[\0\uFFFD]/.test(text) ||
      !/%FS[LT]?[AI]X\d\dY\d\d\*%/.test(text) ||
      !/%MO(MM|IN)\*%/.test(text) ||
      !/%ADD\d+[A-Za-z_.$]/.test(text) ||
      !/M0?2\*\s*$/.test(text) ||
      /%TF\.FileFunction,(?!Paste,)/i.test(text)
    )
      problems.push("Export the paste layer as a complete RS-274X Gerber file with units, coordinates and apertures.");
    else if (!/(?:^|[*%])\s*(?:G0?1)?(?:[XY][+-]?\d+){0,2}D0?3\*/.test(text))
      problems.push("The paste layer has no flashed pads. Export the stencil openings as Gerber flashes.");
  }
  return { kind: "paste", format: "RS-274X", ok: !problems.length, summary: "A Gerber paste layer for a stencil.", problems, warnings: [] };
}
