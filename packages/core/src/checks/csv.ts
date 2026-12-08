import type { FileCheck } from "./types";

/**
 * BOM and placement files for circuit board assembly. The delimiter (comma, semicolon or tab) and
 * the header row are found in the file; the column names of KiCad, Altium, Eagle and the common
 * assembly formats are known under several spellings. A placement file has designators and
 * X and Y positions; a BOM has designators and a value, footprint or part number.
 */

/** Splits CSV text into rows of fields, with quoted fields and doubled quotes. */
export function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (c === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field.trim());
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field.trim());
  if (row.some((f) => f !== "")) rows.push(row);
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
  quantity: ["qty", "quantity", "count"],
  price: ["unitprice", "price", "unitpriceusd", "priceusd", "unitcost", "cost", "unitpricedollars"],
} as const;
type Column = keyof typeof aliases;

/**
 * A part number column with a catalog name in front, such as "Mfr Part #" or "<Catalog> Part Number":
 * a header that ends with "part", "partnumber" or "partno" after at least one other letter.
 */
const namedPartColumn = /^[a-z0-9]+(part|partnumber|partno)$/;

function columnsOf(header: string[]) {
  const found: Partial<Record<Column, number>> = {};
  for (const [column, names] of Object.entries(aliases) as [Column, readonly string[]][]) {
    const matches = (h: string) => (names as readonly string[]).includes(normalize(h)) || (column === "partNumber" && namedPartColumn.test(normalize(h)));
    const index = header.findIndex(matches);
    if (index >= 0) found[column] = index;
  }
  return found;
}

/** A position such as "12.5", "12.5mm" or "500mil", in millimetres; NaN when it is not a number. */
function millimetres(value: string) {
  const match = /^\s*([+-]?\d+(?:[.,]\d+)?)\s*(mm|mil|in)?\s*$/i.exec(value);
  if (!match) return NaN;
  const n = Number(match[1].replace(",", "."));
  const unit = (match[2] ?? "mm").toLowerCase();
  return unit === "mil" ? n * 0.0254 : unit === "in" ? n * 25.4 : n;
}

/** The designators in one BOM cell, such as "R1, R2, R5-R7". */
function designators(cell: string) {
  const out: string[] = [];
  for (const part of cell.split(/[\s,;]+/).filter(Boolean)) {
    const range = /^([A-Za-z_]+)(\d+)-\1?(\d+)$/.exec(part);
    if (range && Number(range[3]) >= Number(range[2]) && Number(range[3]) - Number(range[2]) < 1000) {
      for (let i = Number(range[2]); i <= Number(range[3]); i++) out.push(`${range[1]}${i}`);
    } else out.push(part);
  }
  return out;
}

export function checkCsv(name: string, bytes: Uint8Array): FileCheck {
  const text = new TextDecoder().decode(bytes).replace(/^﻿/, "");
  const firstLines = text.split(/\r?\n/, 12).join("\n");
  const delimiter = [",", ";", "\t"].sort((a, b) => firstLines.split(b).length - firstLines.split(a).length)[0];
  const rows = parseCsv(text, delimiter);
  const lower = name.toLowerCase();
  const hint = /bom|bill/.test(lower) ? "bom" : /cpl|pos|place|centroid|pick|xy/.test(lower) ? "placement" : null;
  // Some exports start with lines about the project; the header is the first row with known columns.
  let headerAt = -1;
  let columns: Partial<Record<Column, number>> = {};
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const found = columnsOf(rows[i]);
    if (Object.keys(found).length >= 2 && found.designator !== undefined) {
      headerAt = i;
      columns = found;
      break;
    }
  }
  const expected =
    "A BOM has the columns Designator, Comment (or Value) and Footprint, and a part number when you have one. A placement file has Designator, Mid X, Mid Y, Layer and Rotation.";
  if (headerAt < 0)
    return {
      ok: false,
      kind: hint ?? "bom",
      format: "CSV",
      summary: "The file has no header row with a Designator column.",
      problems: [`Summonmade cannot find the columns. ${expected}`],
      warnings: [],
      rows: rows.length,
    };
  const header = rows[headerAt];
  const data = rows.slice(headerAt + 1).filter((r) => r.length > 1 || r[0] !== "");
  const isPlacement = columns.x !== undefined && columns.y !== undefined;
  const problems: string[] = [];
  const warnings: string[] = [];
  const cell = (row: string[], column: Column) => (columns[column] === undefined ? "" : (row[columns[column]!] ?? ""));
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
    const refs = designators(cell(row, "designator"));
    const count = refs.length || Number(cell(row, "quantity")) || 0;
    if (!refs.length) empty++;
    components += count;
    if (columns.partNumber !== undefined && !cell(row, "partNumber")) withoutNumber++;
    const price = Number(cell(row, "price").replace(/[$\s]/g, "").replace(",", "."));
    if (!cell(row, "price") || !Number.isFinite(price) || price < 0) priced = false;
    else cost += price * count;
  }
  if (empty) problems.push(`${empty} ${empty === 1 ? "line has" : "lines have"} no designator.`);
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
