import type { FileCheck } from "./types";

const maxCsvRows = 100_000;

/** In all rows together. */
const maxCsvFields = 1_000_000;

/** A file with 100,000 parts is less than 16 MB. */
const maxCsvBytes = 16 * 1024 * 1024;

export class CsvError extends Error {}

/** A field is cut out of the text in pieces at its quotes, never built one character at a time. */
export function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let fields = 0;
  let pieces: string[] = [];
  let run = 0;
  let blank = true;
  let quoted = false;
  const delimiterCode = delimiter.charCodeAt(0);
  const flush = (end: number) => {
    if (end <= run) return;
    const piece = text.slice(run, end);
    if (blank && /\S/.test(piece)) blank = false;
    pieces.push(piece);
  };
  const endField = () => {
    if (++fields > maxCsvFields)
      throw new CsvError(`The file has more than ${maxCsvFields.toLocaleString("en")} fields. A BOM or placement file has one row for each part; upload only that table.`);
    row.push((pieces.length === 1 ? pieces[0] : pieces.join("")).trim());
    pieces = [];
    blank = true;
  };
  const endRow = () => {
    if (row.some((f) => f !== "")) {
      if (rows.length >= maxCsvRows)
        throw new CsvError(`The file has more than ${maxCsvRows.toLocaleString("en")} rows. A BOM or placement file has one row for each part; upload only that table.`);
      rows.push(row);
    }
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (quoted) {
      if (c !== 34) continue;
      flush(i);
      if (text.charCodeAt(i + 1) === 34) {
        pieces.push('"');
        blank = false;
        i++;
      } else quoted = false;
      run = i + 1;
    } else if (c === 34) {
      flush(i);
      if (blank) {
        // A quote at the start of a field opens a quoted field; the spaces before it are dropped.
        pieces = [];
        quoted = true;
        run = i + 1;
      } else run = i;
    } else if (c === delimiterCode) {
      flush(i);
      endField();
      run = i + 1;
    } else if (c === 10 || c === 13) {
      flush(i);
      if (c === 13 && text.charCodeAt(i + 1) === 10) i++;
      endField();
      endRow();
      run = i + 1;
    }
  }
  flush(text.length);
  endField();
  endRow();
  return rows;
}

const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

const aliases = {
  designator: ["designator", "designators", "ref", "refs", "reference", "references", "refdes", "partreference"],
  x: ["midx", "posx", "centerx", "centrex", "x", "refx", "locationx", "xmm", "positionx"],
  y: ["midy", "posy", "centery", "centrey", "y", "refy", "locationy", "ymm", "positiony"],
  rotation: ["rotation", "rot", "angle", "orientation"],
  layer: ["layer", "side", "tb", "mountside"],
  value: ["comment", "value", "val", "description", "partvalue"],
  footprint: ["footprint", "package", "pattern", "case", "packagename"],
  partNumber: ["mpn", "manufacturerpartnumber", "partnumber", "mfrpartnumber", "supplierpart", "supplierpartnumber", "catalogpart", "catalogpartnumber"],
  ratedVoltage: ["ratedvoltage", "voltagerating", "voltage"],
  quantity: ["qty", "quantity", "count"],
  price: ["unitprice", "price", "unitpriceusd", "priceusd", "unitcost", "cost", "unitpricedollars"],
} as const;
type Column = keyof typeof aliases;

/** A part number column with a catalog name in front, such as "Mfr Part #" or "<Catalog> Part Number". */
const namedPartColumn = /^[a-z0-9]+(part|partnumber|partno)$/;

function columnsOf(header: string[]) {
  const found: Partial<Record<Column, number>> = {};
  // A long field is no column name and is not normalized.
  const normalized = header.map((h) => (h.length <= 256 ? normalize(h) : ""));
  for (const [column, names] of Object.entries(aliases) as [Column, readonly string[]][]) {
    // A known name wins over a part number column with a catalog name in front.
    let index = normalized.findIndex((h) => h !== "" && (names as readonly string[]).includes(h));
    if (index < 0 && column === "partNumber") index = normalized.findIndex((h) => namedPartColumn.test(h));
    if (index >= 0) found[column] = index;
  }
  return found;
}

type Columns = Partial<Record<Column, number>>;

const cellOf = (columns: Columns, row: string[], column: Column) => (columns[column] === undefined ? "" : (row[columns[column]!] ?? ""));

interface CsvTable {
  rows: string[][];
  /** The first row with a designator column and one more known column, in the first 15 rows. */
  header?: string[];
  columns: Columns;
  data: string[][];
}

/** The delimiter is the one that the first lines use most. */
function readTable(bytes: Uint8Array): CsvTable {
  if (bytes.length > maxCsvBytes)
    throw new CsvError(`The file is larger than ${maxCsvBytes / 1024 / 1024} MB. A BOM or placement file has one row for each part; upload only that table.`);
  const text = new TextDecoder().decode(bytes).replace(/^﻿/, "");
  const firstLines = text.slice(0, 64 * 1024).split(/\r?\n/, 12).join("\n");
  const uses = (delimiter: string) => {
    let found = 0;
    for (let at = firstLines.indexOf(delimiter); at >= 0; at = firstLines.indexOf(delimiter, at + 1)) found++;
    return found;
  };
  const delimiter = [",", ";", "\t"].sort((a, b) => uses(b) - uses(a))[0];
  const rows = parseCsv(text, delimiter);
  // Some exports start with lines about the project.
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const columns = columnsOf(rows[i]);
    if (Object.keys(columns).length >= 2 && columns.designator !== undefined)
      return { rows, header: rows[i], columns, data: rows.slice(i + 1).filter((r) => r.length > 1 || r[0] !== "") };
  }
  return { rows, columns: {}, data: [] };
}

interface BomLine {
  designators: string[];
  value: string;
  footprint: string;
  partNumber: string;
  ratedVoltage: string;
  /** By the title of the column. */
  cells: Record<string, string>;
}

const tooManyComponents = `The BOM names more than ${maxCsvRows.toLocaleString("en")} components. A BOM has one designator for each part on one board.`;

/** None when the file has no header row. */
export function readBom(bytes: Uint8Array): BomLine[] {
  const { header, columns, data } = readTable(bytes);
  if (!header) return [];
  let designators = 0;
  return data.map((row) => {
    designators += designatorCount(cellOf(columns, row, "designator"));
    if (designators > maxCsvRows) throw new CsvError(tooManyComponents);
    return {
      designators: designatorsOf(cellOf(columns, row, "designator")),
      value: cellOf(columns, row, "value"),
      footprint: cellOf(columns, row, "footprint"),
      partNumber: cellOf(columns, row, "partNumber"),
      ratedVoltage: cellOf(columns, row, "ratedVoltage"),
      cells: Object.fromEntries(header.map((title, i) => [title, row[i] ?? ""])),
    };
  });
}

/** "12.5", "12.5mm" or "500mil" in millimetres; NaN when it is not a number. */
function millimetres(value: string) {
  const match = /^\s*([+-]?\d+(?:[.,]\d+)?)\s*(mm|mil|in)?\s*$/i.exec(value);
  if (!match) return NaN;
  const n = Number(match[1].replace(",", "."));
  const unit = (match[2] ?? "mm").toLowerCase();
  return unit === "mil" ? n * 0.0254 : unit === "in" ? n * 25.4 : n;
}

/** The pieces of a BOM cell such as "R1, R2, R5-R7". */
function* designatorPieces(cell: string): Generator<{ name: string } | { prefix: string; first: number; last: number }> {
  for (const part of cell.matchAll(/[^\s,;]+/g)) {
    const range = /^([A-Za-z_]+)(\d+)-\1?(\d+)$/.exec(part[0]);
    const first = Number(range?.[2]);
    const last = Number(range?.[3]);
    yield range && last >= first && last - first < 1000 ? { prefix: range[1], first, last } : { name: part[0] };
  }
}

/** Counts without a list, so a range cannot make a long list. */
function designatorCount(cell: string) {
  let count = 0;
  for (const piece of designatorPieces(cell)) count += "name" in piece ? 1 : piece.last - piece.first + 1;
  return count;
}

function designatorsOf(cell: string): string[] {
  const found: string[] = [];
  for (const piece of designatorPieces(cell)) {
    if ("name" in piece) found.push(piece.name);
    else for (let n = piece.first; n <= piece.last; n++) found.push(`${piece.prefix}${n}`);
  }
  return found;
}

export function checkCsv(name: string, bytes: Uint8Array): FileCheck {
  const lower = name.toLowerCase();
  const hint = /bom|bill/.test(lower) ? "bom" : /cpl|pos|place|centroid|pick|xy/.test(lower) ? "placement" : null;
  const refuse = (problem: string): FileCheck => ({
    ok: false,
    kind: hint ?? "bom",
    format: "CSV",
    summary: "The file could not be read as a BOM or placement file.",
    problems: [problem],
    warnings: [],
  });
  let table: CsvTable;
  try {
    table = readTable(bytes);
  } catch (error) {
    if (!(error instanceof CsvError)) throw error;
    return refuse(error.message);
  }
  const { rows, header, columns, data } = table;
  const expected =
    "A BOM has the columns Designator, Comment (or Value) and Footprint, and a part number when you have one. A placement file has Designator, Mid X, Mid Y, Layer and Rotation.";
  if (!header)
    return {
      ok: false,
      kind: hint ?? "bom",
      format: "CSV",
      summary: "The file has no header row with a Designator column.",
      problems: [`Summonmade cannot find the columns. ${expected}`],
      warnings: [],
      rows: rows.length,
    };
  const isPlacement = columns.x !== undefined && columns.y !== undefined;
  const problems: string[] = [];
  const warnings: string[] = [];
  const cell = (row: string[], column: Column) => cellOf(columns, row, column);
  if (!data.length) problems.push("The file has a header but no rows.");

  if (isPlacement) {
    if (hint === "bom") warnings.push("The file name says BOM, but the columns are those of a placement file.");
    if (columns.rotation === undefined) problems.push("The placement file has no Rotation column.");
    if (columns.layer === undefined) warnings.push("The placement file has no Layer column. Summonmade places every component on the top side.");
    const bad = data.filter((r) => !Number.isFinite(millimetres(cell(r, "x"))) || !Number.isFinite(millimetres(cell(r, "y"))));
    if (bad.length)
      problems.push(`${bad.length} ${bad.length === 1 ? "row has" : "rows have"} no number in Mid X or Mid Y, for example ${cell(bad[0], "designator") || "row " + (data.indexOf(bad[0]) + 1)}.`);
    const missing = data.filter((r) => !cell(r, "designator")).length;
    if (missing) problems.push(`${missing} ${missing === 1 ? "row has" : "rows have"} no designator.`);
    const bottom = data.filter((r) => /^(b|bot|bottom|back|b\.cu)$/i.test(cell(r, "layer"))).length;
    return {
      ok: problems.length === 0,
      kind: "placement",
      format: "Placement CSV",
      summary: `Placement for ${data.length} ${data.length === 1 ? "component" : "components"}${bottom ? `, ${bottom} on the bottom side` : ""}.`,
      problems,
      warnings,
      columns: header,
      rows: data.length,
      components: data.length,
    };
  }

  if (hint === "placement")
    problems.push(`The file name says placement, but the file has no X and Y columns. ${expected}`);
  if (columns.value === undefined && columns.footprint === undefined && columns.partNumber === undefined)
    problems.push(`The BOM has designators, but no value, footprint or part number. ${expected}`);
  let components = 0;
  let cost = 0;
  let priced = columns.price !== undefined;
  let withoutNumber = 0;
  let empty = 0;
  for (const row of data) {
    const refs = designatorCount(cell(row, "designator"));
    const count = refs || Number(cell(row, "quantity")) || 0;
    if (!refs) empty++;
    components += count;
    if (columns.partNumber !== undefined && !cell(row, "partNumber")) withoutNumber++;
    const price = Number(cell(row, "price").replace(/[$\s]/g, "").replace(",", "."));
    if (!cell(row, "price") || !Number.isFinite(price) || price < 0) priced = false;
    else cost += price * count;
  }
  if (empty) problems.push(`${empty} ${empty === 1 ? "line has" : "lines have"} no designator.`);
  if (components > maxCsvRows) problems.push(tooManyComponents);
  if (columns.partNumber === undefined)
    warnings.push("The BOM has no part number column. Summonmade chooses parts by value and footprint, and asks you when a part is not clear.");
  else if (withoutNumber) warnings.push(`${withoutNumber} ${withoutNumber === 1 ? "line has" : "lines have"} no part number.`);
  return {
    ok: problems.length === 0,
    kind: "bom",
    format: "BOM CSV",
    summary: `BOM with ${data.length} ${data.length === 1 ? "line" : "lines"} and ${components} ${components === 1 ? "component" : "components"} per board.`,
    problems,
    warnings,
    columns: header,
    rows: data.length,
    components,
    ...(priced && data.length && { componentCostCents: Math.round(cost * 100) }),
  };
}
