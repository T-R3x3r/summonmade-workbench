/**
 * A small reader for the S-expressions of KiCad files. A list becomes an array; an atom becomes a
 * string (quoted atoms lose their quotes). The reader keeps no positions and does not write files.
 *
 * The reader refuses texts that nest lists deeper than `maxSExprDepth` or that hold more than
 * `maxSExprNodes` lists and atoms, with an SExprError. Each list is made once, at its closing
 * parenthesis, with exactly its own items, and a quoted atom is cut out of the text in pieces, so the
 * memory grows with the length of the text and not faster.
 */
export type SExpr = string | SExpr[];

/** The deepest nesting of lists in a KiCad file; real boards nest less than 20 levels. */
export const maxSExprDepth = 200;

/** The most lists and atoms in a KiCad file. */
export const maxSExprNodes = 1_000_000;

export class SExprError extends Error {}

export function parseSExpr(text: string): SExpr {
  // The items of all open lists, one after the other, and where the items of each open list start.
  const items: SExpr[] = [];
  const starts: number[] = [];
  let nodes = 0;
  const count = () => {
    if (++nodes > maxSExprNodes)
      throw new SExprError(`The KiCad file has more than ${maxSExprNodes.toLocaleString("en")} lists and values. Upload a smaller board.`);
  };
  let i = 0;
  const n = text.length;
  // The next quote and the next backslash in the text, or n when there is none. Each is found again only after
  // the reader has passed it, so the searches read each character once in all.
  let quote = -1;
  let slash = -1;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 40) {
      // (
      if (starts.length >= maxSExprDepth)
        throw new SExprError(`The KiCad file nests lists deeper than ${maxSExprDepth} levels. Export the board from KiCad again.`);
      count();
      starts.push(items.length);
      i++;
    } else if (c === 41) {
      // )
      const start = starts.pop();
      if (start === undefined) throw new SExprError("The KiCad file has a closing parenthesis without an opening one. Export the board from KiCad again.");
      const list = items.slice(start);
      items.length = start;
      items.push(list);
      i++;
    } else if (c === 34) {
      // A quoted atom: the text up to the next quote that no backslash escapes. A backslash keeps the next character.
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
          pieces.push(text.slice(from, slash), text[slash + 1]);
          from = slash + 2;
          continue;
        }
        pieces.push(text.slice(from, quote));
        break;
      }
      items.push(pieces.length === 1 ? pieces[0] : pieces.join(""));
      i = quote + 1;
    } else if (c === 32 || c === 10 || c === 13 || c === 9) {
      i++;
    } else {
      count();
      let j = i;
      while (j < n) {
        const d = text.charCodeAt(j);
        if (d === 32 || d === 10 || d === 13 || d === 9 || d === 40 || d === 41) break;
        j++;
      }
      items.push(text.slice(i, j));
      i = j;
    }
  }
  // Lists that the text does not close end with the text.
  while (starts.length) {
    const start = starts.pop()!;
    const list = items.slice(start);
    items.length = start;
    items.push(list);
  }
  return items[0];
}

/** The head atom of a list, or "" for an atom. */
export const head = (e: SExpr): string => (Array.isArray(e) && typeof e[0] === "string" ? e[0] : "");

/** Every direct child list with the given head. */
export const children = (e: SExpr, name: string): SExpr[][] =>
  Array.isArray(e) ? (e.filter((c) => Array.isArray(c) && c[0] === name) as SExpr[][]) : [];

/** The first direct child list with the given head. */
export const child = (e: SExpr, name: string): SExpr[] | undefined => children(e, name)[0];

/** The numbers that follow the head of a list, for example (at 10 20 90) gives [10, 20, 90]. */
export const numbers = (e: SExpr[] | undefined): number[] =>
  e ? e.slice(1).filter((v): v is string => typeof v === "string").map(Number).filter((v) => Number.isFinite(v)) : [];
