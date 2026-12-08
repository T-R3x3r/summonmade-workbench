/**
 * A small reader for the S-expressions of KiCad files. A list becomes an array; an atom becomes a
 * string (quoted atoms lose their quotes). The reader keeps no positions and does not write files.
 */
export type SExpr = string | SExpr[];

export function parseSExpr(text: string): SExpr {
  const stack: SExpr[][] = [[]];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === "(") {
      const list: SExpr[] = [];
      stack[stack.length - 1].push(list);
      stack.push(list);
      i++;
    } else if (c === ")") {
      stack.pop();
      i++;
    } else if (c === '"') {
      let j = i + 1;
      let s = "";
      while (j < n && text[j] !== '"') {
        if (text[j] === "\\" && j + 1 < n) {
          s += text[j + 1];
          j += 2;
        } else {
          s += text[j++];
        }
      }
      stack[stack.length - 1].push(s);
      i = j + 1;
    } else if (c === " " || c === "\n" || c === "\r" || c === "\t") {
      i++;
    } else {
      let j = i;
      while (j < n && !" \n\r\t()".includes(text[j])) j++;
      stack[stack.length - 1].push(text.slice(i, j));
      i = j;
    }
  }
  return stack[0][0];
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
