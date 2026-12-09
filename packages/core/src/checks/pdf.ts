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
  const pages = pageTreeCount(text) ?? (count(text, /\/Type\s*\/Page\b(?!s)/g) || undefined);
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

/**
 * The largest /Count of a page tree node: a /Type /Pages with the first /Count after it, or a /Count with the first
 * /Type /Pages after it, in the same stretch of text without a ">". Each stretch is read once, so the time grows
 * with the length of the text and not faster.
 */
function pageTreeCount(text: string): number | undefined {
  let largest: number | undefined;
  let readTo = -1;
  const pagesType = /\/Type\s*\/Pages\b/g;
  for (let m = pagesType.exec(text); m; m = pagesType.exec(text)) {
    if (m.index < readTo) continue;
    const from = text.lastIndexOf(">", m.index) + 1;
    let to = text.indexOf(">", m.index);
    if (to < 0) to = text.length;
    readTo = to;
    // The marks of the stretch in order: -1 for a /Type /Pages, the count for a /Count.
    const marks: number[] = [];
    for (const c of text.slice(from, to).matchAll(/\/Type\s*\/Pages\b|\/Count\s+(\d+)/g)) marks.push(c[1] === undefined ? -1 : Number(c[1]));
    // From the end: the index of the next count and of the next /Type /Pages after each mark, or -1.
    const nextCount = new Int32Array(marks.length);
    const nextType = new Int32Array(marks.length);
    for (let i = marks.length - 1, count = -1, type = -1; i >= 0; i--) {
      nextCount[i] = count;
      nextType[i] = type;
      if (marks[i] < 0) type = i;
      else count = i;
    }
    for (let i = 0; i < marks.length; ) {
      const pair = marks[i] < 0 ? nextCount[i] : nextType[i];
      if (pair < 0) {
        i++;
        continue;
      }
      largest = Math.max(largest ?? 0, marks[i] < 0 ? marks[pair] : marks[i]);
      i = pair + 1;
    }
  }
  return largest;
}

/** The count of the matches of a global pattern, without a list of the matches. */
function count(text: string, pattern: RegExp) {
  let found = 0;
  pattern.lastIndex = 0;
  while (pattern.exec(text)) found++;
  return found;
}

/** Bytes as characters of the same code, in chunks small enough for the argument limit. */
function latin1(bytes: Uint8Array) {
  let out = "";
  for (let at = 0; at < bytes.length; at += 32768) out += String.fromCharCode(...bytes.subarray(at, at + 32768));
  return out;
}
