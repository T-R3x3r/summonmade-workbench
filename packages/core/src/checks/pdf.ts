import type { FileCheck } from "./types";

/**
 * PDF drawings: the %PDF- signature, the end marker, and the page count from the page tree when it
 * is readable without decompression.
 */
export function checkPdf(bytes: Uint8Array): FileCheck {
  const latin = { decode: latin1 };
  const head = latin.decode(bytes.subarray(0, 1024));
  if (!head.includes("%PDF-"))
    return {
      ok: false,
      kind: "pdf",
      format: "PDF",
      summary: "The file could not be read as a PDF.",
      problems: ["The file is not a PDF: it does not start with %PDF-. Save the drawing as PDF again."],
      warnings: [],
    };
  const version = /%PDF-(\d\.\d)/.exec(head)?.[1];
  const tail = latin.decode(bytes.subarray(Math.max(0, bytes.length - 4096)));
  const problems: string[] = [];
  const warnings: string[] = [];
  if (!tail.includes("%%EOF")) problems.push("The PDF ends early. Upload the complete file.");
  const text = latin.decode(bytes.length > 8 * 1024 * 1024 ? bytes.subarray(0, 8 * 1024 * 1024) : bytes);
  if (/\/Encrypt\b/.test(text)) warnings.push("The PDF is protected. If it asks for a password, nobody can read the drawing; upload it without a password.");
  const counts = [...text.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)].map((m) => Number(m[1] ?? m[2]));
  const pages = counts.length ? Math.max(...counts) : (text.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length || undefined;
  return {
    ok: problems.length === 0,
    kind: "pdf",
    format: version ? `PDF ${version}` : "PDF",
    summary: pages ? `A PDF drawing with ${pages} ${pages === 1 ? "page" : "pages"}.` : "A PDF drawing.",
    problems,
    warnings,
    ...(pages && { pages }),
  };
}

/** Bytes as characters of the same code, in chunks small enough for the argument limit. */
function latin1(bytes: Uint8Array) {
  let out = "";
  for (let at = 0; at < bytes.length; at += 32768) out += String.fromCharCode(...bytes.subarray(at, at + 32768));
  return out;
}
