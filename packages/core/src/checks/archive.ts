import type { FileCheck } from "./types";
import { maxUnpackedBytes, unpackBudget, verifyEntry, type ZipEntry } from "./zip";

export function archiveFailure(format: "RAR" | "ZIP", problem: string): FileCheck {
  return { kind: "archive", format, ok: false, summary: `The ${format} failed the file check.`, problems: [problem], warnings: [] };
}

export function checkRar(bytes: Uint8Array): FileCheck {
  if (bytes.length > 50 * 1024 * 1024) return archiveFailure("RAR", "The RAR exceeds 50 MB. Make a smaller archive.");
  const marker = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07];
  if (!marker.every((byte, i) => bytes[i] === byte) || !(bytes[6] === 0 || (bytes[6] === 1 && bytes[7] === 0)))
    return archiveFailure("RAR", "The file has no RAR 4 or RAR 5 signature. Make a new RAR or ZIP.");
  return {
    kind: "archive", format: "RAR", ok: true, problems: [], warnings: [],
    summary: "The RAR archive is readable; its contents are checked by the factory.",
  };
}

export async function checkArchive(bytes: Uint8Array, entries: ZipEntry[], count: number): Promise<FileCheck> {
  if (!entries.length) return archiveFailure("ZIP", "The ZIP has no files. Add the files and make a new ZIP.");
  if (count > 300) return archiveFailure("ZIP", "The ZIP has more than 300 entries. Include at most 300 files and folders.");
  if (entries.reduce((sum, entry) => sum + entry.size, 0) > maxUnpackedBytes)
    return archiveFailure("ZIP", `The ZIP exceeds ${maxUnpackedBytes / 1024 / 1024} MB when unpacked. Include fewer or smaller files.`);
  const budget = unpackBudget();
  for (const entry of entries) await verifyEntry(bytes, entry, budget);
  return {
    kind: "archive", format: "ZIP", ok: true, problems: [], warnings: [],
    summary: `A ZIP archive with ${entries.length} ${entries.length === 1 ? "file" : "files"}.`,
    entries: entries.map(({ name, size }) => ({ name, size })),
  };
}
