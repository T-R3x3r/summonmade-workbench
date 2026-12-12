export type SExpr = string | SExpr[];

const maxDepth = 200;
const maxNodes = 1_000_000;

const OPEN = 40;
const CLOSE = 41;
const QUOTE = 34;
const isSpace = (c: number) => c === 32 || c === 10 || c === 13 || c === 9;

export function parseSExpr(text: string): SExpr {
  if (text.length > 64 * 1024 * 1024) throw new Error("The KiCad file exceeds 67,108,864 characters. Open a smaller file.");
  const items: SExpr[] = [];
  const starts: number[] = [];
  let nodes = 0;
  const count = () => {
    if (++nodes > maxNodes) throw new Error(`The KiCad file has more than ${maxNodes.toLocaleString("en")} lists and values. Upload a smaller board.`);
  };
  let i = 0;
  const n = text.length;
  // The next quote and the next backslash, or n; each search starts after the last find, so it reads each character once.
  let quote = -1;
  let slash = -1;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === OPEN) {
      if (starts.length >= maxDepth) throw new Error(`The KiCad file nests lists deeper than ${maxDepth} levels. Export the board from KiCad again.`);
      count();
      starts.push(items.length);
      i++;
    } else if (c === CLOSE) {
      const start = starts.pop();
      if (start === undefined) throw new Error("The KiCad file has a closing parenthesis without an opening one. Export the board from KiCad again.");
      const list = items.slice(start);
      items.length = start;
      items.push(list);
      i++;
    } else if (c === QUOTE) {
      count();
      const pieces: string[] = [];
      let from = i + 1;
      for (;;) {
        if (quote < from) {
          quote = text.indexOf('"', from);
          if (quote < 0) quote = n;
        }
        if (slash < from) {
          slash = text.indexOf("\\", from);
          if (slash < 0) slash = n;
        }
        if (slash < quote && slash + 1 < n) {
          if (pieces.length >= 2_097_152) throw new Error("A quoted value has too many escapes. Shorten the value and export the file again.");
          pieces.push(text.slice(from, slash), text[slash + 1]);
          from = slash + 2;
          continue;
        }
        if (quote === n) throw new Error("A quoted value has no closing quote. Export the file from KiCad again.");
        pieces.push(text.slice(from, quote));
        break;
      }
      items.push(pieces.length === 1 ? pieces[0] : pieces.join(""));
      i = quote + 1;
    } else if (isSpace(c)) {
      i++;
    } else {
      count();
      let j = i;
      while (j < n) {
        const d = text.charCodeAt(j);
        if (isSpace(d) || d === OPEN || d === CLOSE) break;
        j++;
      }
      items.push(text.slice(i, j));
      i = j;
    }
  }
  if (starts.length || items.length !== 1 || !Array.isArray(items[0])) throw new Error("The KiCad file needs one complete list. Export the file from KiCad again.");
  return items[0];
}

export const head = (e: SExpr): string => (Array.isArray(e) && typeof e[0] === "string" ? e[0] : "");

export const children = (e: SExpr, name: string): SExpr[][] =>
  Array.isArray(e) ? (e.filter((c) => Array.isArray(c) && c[0] === name) as SExpr[][]) : [];

export const child = (e: SExpr, name: string): SExpr[] | undefined => Array.isArray(e) ? e.find((c): c is SExpr[] => Array.isArray(c) && c[0] === name) : undefined;

export function numbers(e: SExpr[] | undefined): number[] {
  const values: number[] = [];
  for (const atom of e?.slice(1) ?? []) {
    if (typeof atom !== "string") continue;
    const n = Number(atom);
    if (!atom.trim() || !Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) throw new Error("A KiCad measurement is invalid. Check the dimensions and export the file again.");
    values.push(n);
  }
  return values;
}
