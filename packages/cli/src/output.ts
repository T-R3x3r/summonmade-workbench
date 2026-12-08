/**
 * Text output for people: short tables, colors on a terminal, money and dates in one format. With
 * --json, commands print the server's JSON unchanged instead (see main.ts).
 */

const useColor = () => !process.env.NO_COLOR && Boolean(process.stdout.isTTY) && process.env.TERM !== "dumb";

let colorOverride: boolean | undefined;
export const setColor = (value: boolean | undefined) => {
  colorOverride = value;
};

const paint = (code: string, text: string) => ((colorOverride ?? useColor()) ? `\x1b[${code}m${text}\x1b[0m` : text);
export const bold = (text: string) => paint("1", text);
export const dim = (text: string) => paint("2", text);
export const green = (text: string) => paint("32", text);
export const red = (text: string) => paint("31", text);
export const yellow = (text: string) => paint("33", text);

/** Characters that a terminal shows, without color codes. */
const visible = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");

export function money(cents: number | null | undefined, currency = "USD"): string {
  if (cents === null || cents === undefined) return "-";
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}

export function date(value: string | null | undefined): string {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface Column<T> {
  title: string;
  value: (row: T) => string;
}

/** A table with a header row; columns are as wide as their longest cell. */
export function table<T>(rows: T[], columns: Column<T>[], empty = "Nothing yet."): string {
  if (!rows.length) return dim(empty);
  const cells = rows.map((row) => columns.map((c) => c.value(row) ?? ""));
  const widths = columns.map((c, i) => Math.max(c.title.length, ...cells.map((r) => visible(r[i]).length)));
  const line = (values: string[]) => values.map((v, i) => (i === values.length - 1 ? v : v + " ".repeat(widths[i] - visible(v).length))).join("  ");
  return [bold(line(columns.map((c) => c.title))), ...cells.map(line)].join("\n");
}

/** Label and value pairs, one per line, with the labels in one column. */
export function fields(pairs: [string, string | undefined | null][]): string {
  const shown = pairs.filter(([, value]) => value !== undefined && value !== null && value !== "");
  const width = Math.max(0, ...shown.map(([label]) => label.length));
  return shown.map(([label, value]) => `${dim(label.padEnd(width))}  ${value}`).join("\n");
}

const STATUS_COLORS: Record<string, (text: string) => string> = {
  draft: dim,
  quoting: yellow,
  quoted: green,
  paid: green,
  in_production: green,
  shipped: green,
  delivered: green,
  cancelled: red,
  pass: green,
  warn: yellow,
  fail: red,
  error: red,
  warning: yellow,
};

export const status = (value: string | undefined | null) => (value ? (STATUS_COLORS[value] ?? ((t: string) => t))(value.replace(/_/g, " ")) : "-");

/** Any JSON value as indented text, for results without a special view. */
export function plain(value: unknown, indent = ""): string {
  if (value === null || value === undefined) return `${indent}-`;
  if (typeof value !== "object") return `${indent}${String(value)}`;
  if (Array.isArray(value)) {
    if (!value.length) return `${indent}${dim("(none)")}`;
    if (value.every((item) => item === null || typeof item !== "object")) return `${indent}${value.join(", ")}`;
    return value.map((item) => `${indent}-\n${plain(item, `${indent}  `)}`).join("\n");
  }
  return Object.entries(value as Record<string, unknown>)
    .map(([key, item]) =>
      item !== null && typeof item === "object" && !(Array.isArray(item) && item.every((x) => x === null || typeof x !== "object"))
        ? `${indent}${dim(key)}\n${plain(item, `${indent}  `)}`
        : `${indent}${dim(key)}  ${plain(item)}`,
    )
    .join("\n");
}
