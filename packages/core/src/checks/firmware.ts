import type { FileCheck } from "./types";

function hexProblem(bytes: Uint8Array): string | undefined {
  let end = false;
  let data = false;
  let row = 0;
  const text = new TextDecoder().decode(bytes);
  for (let start = 0; start < text.length; ) {
    const newline = text.indexOf("\n", start);
    const line = text.slice(start, newline < 0 ? text.length : newline).trim();
    start = newline < 0 ? text.length : newline + 1;
    row++;
    if (!line) continue;
    if (end) return `Row ${row} follows the end record. Export the firmware again.`;
    const invalid = `Row ${row} is not a valid Intel HEX record. Export the firmware again.`;
    if (line.length > 521 || !/^:[\da-f]{10,}$/i.test(line)) return invalid;
    const count = Number.parseInt(line.slice(1, 3), 16);
    const type = Number.parseInt(line.slice(7, 9), 16);
    if (line.length !== 11 + 2 * count || type > 5) return invalid;
    if (type !== 0 && (line.slice(3, 7) !== "0000" || count !== [0, 0, 2, 4, 2, 4][type])) return invalid;
    let sum = 0;
    for (let i = 1; i < line.length; i += 2) sum += Number.parseInt(line.slice(i, i + 2), 16);
    if (sum % 256) return `Row ${row} has an invalid Intel HEX checksum. Export the firmware again.`;
    if (type === 0 && count) data = true;
    end = type === 1;
  }
  if (!end) return "The Intel HEX end record is missing. Upload the complete firmware.";
  if (!data) return "The Intel HEX file has no program data. Upload the compiled firmware.";
}

export function checkFirmware(name: string, bytes: Uint8Array): FileCheck {
  const hex = /\.hex$/i.test(name);
  const format = hex ? "Intel HEX" : "BIN";
  const problems: string[] = [];
  if (!bytes.length || bytes.length > 20 * 1024 * 1024) problems.push("Upload a nonempty firmware file of at most 20 MB.");
  else if (hex) {
    const problem = hexProblem(bytes);
    if (problem) problems.push(problem);
  }
  return { kind: "firmware", format, ok: !problems.length, summary: `${format} firmware, ${bytes.length} bytes.`, problems, warnings: [] };
}
