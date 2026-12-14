import type { AssemblyRow, FileCheck } from "./types";
import { zipEntries } from "./zip";

const maxCsvRows = 100_000;

/** In all rows together. */
const maxCsvFields = 1_000_000;

/** A file with 100,000 parts is less than 16 MB. */
const maxCsvBytes = 16 * 1024 * 1024;

class CsvError extends Error {}

/** A field is cut out of the text in pieces at its quotes, never built one character at a time. */
function parseCsv(text: string, delimiter: string): string[][] {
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
      throw new CsvError(
        `The file has more than ${maxCsvFields.toLocaleString("en")} fields. A BOM or placement file has one row for each part; upload only that table.`,
      );
    row.push((pieces.length === 1 ? pieces[0] : pieces.join("")).trim());
    pieces = [];
    blank = true;
  };
  const endRow = () => {
    if (rows.length >= maxCsvRows)
      throw new CsvError(
        `The file has more than ${maxCsvRows.toLocaleString("en")} rows. A BOM or placement file has one row for each part; upload only that table.`,
      );
    rows.push(row);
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
  if (quoted) throw new CsvError("A quoted field has no closing quote. Close the field and export again.");
  flush(text.length);
  if (row.length || pieces.length) {
    endField();
    endRow();
  }
  return rows;
}

const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

const aliases = {
  designator: [
    "designator",
    "designators",
    "ref",
    "refs",
    "reference",
    "references",
    "refdes",
    "partreference",
    "referencedesignator",
    "refdesig",
    "componentdesignator",
    "parts",
    "part",
    "name",
  ],
  x: ["midx", "posx", "centerx", "centrex", "x", "locationx", "positionx", "xposition", "refx"],
  y: ["midy", "posy", "centery", "centrey", "y", "locationy", "positiony", "yposition", "refy"],
  rotation: ["rotation", "rot", "angle", "orientation", "rotationdeg", "rotationdegrees"],
  layer: ["layer", "side", "tb", "mountside", "boardside", "mirrored", "mirror"],
  value: ["value", "comment", "val", "partvalue", "name", "description"],
  footprint: ["footprint", "package", "pattern", "case", "packagename", "device"],
  partNumber: [
    "mpn",
    "manufacturerpartnumber",
    "manufacturerpart",
    "manufacturerpartno",
    "mfrpartnumber",
    "mfrpart",
    "mfrpartno",
    "manfpart",
    "manfpartnumber",
    "manufacturerno",
    "partnumber",
    "partno",
  ],
  manufacturer: ["librarymanufacturer", "manufacturer", "mfr", "manuf", "manufacturername", "brand"],
  dnp: ["dnp", "dni", "donotplace", "donotpopulate", "nofit", "notfitted", "donotassemble", "notplaced", "excludedfrombom", "excludefrombom"],
  fit: ["populated", "populate", "fitted", "mount", "assemble", "place", "mounted"],
  polarity: ["polarity", "pin1", "pin1orientation"],
  units: ["units", "unit"],
  ratedVoltage: ["ratedvoltage", "voltagerating", "voltage"],
  quantity: ["qty", "quantity", "count", "qtyperboard"],
  price: ["unitprice", "price", "unitpriceusd", "priceusd", "unitcost", "cost", "unitpricedollars"],
} as const;
type Column = keyof typeof aliases;
type Columns = Partial<Record<Column, number>>;

function columnsOf(header: string[]) {
  const columns: Columns = {};
  const ambiguous: string[] = [];
  const normalized = header.map((h) => (h.length <= 256 ? normalize(h) : ""));
  for (const [column, names] of Object.entries(aliases) as [Column, readonly string[]][]) {
    const titles = column === "x" || column === "y" ? normalized.map((h) => h.replace(/(mm|mils?|in|inch)$/, "")) : normalized;
    for (const name of names) {
      const index = titles.indexOf(name);
      if (index < 0 || (column === "value" && index === columns.designator)) continue;
      const multiple = ["rotation", "layer", "partNumber"].includes(column) && titles.some((title, i) => i !== index && names.includes(title));
      if (multiple || titles.lastIndexOf(name) !== index) ambiguous.push(header[index]);
      columns[column] = index;
      break;
    }
  }
  return { columns, ambiguous };
}

const cellOf = (columns: Columns, row: string[], column: Column) => (columns[column] === undefined ? "" : (row[columns[column]!] ?? ""));

async function spreadsheet(bytes: Uint8Array) {
  try {
    if (bytes[0] === 0x50 && zipEntries(bytes).reduce((sum, entry) => sum + entry.size, 0) > maxCsvBytes)
      throw new CsvError("The workbook expands to more than 16 MB. Export the assembly table as CSV.");
    const { read, utils } = await import("xlsx");
    const book = read(bytes, { type: "array", sheets: 0, cellHTML: false, cellFormula: false, sheetRows: maxCsvRows + 1 });
    const sheet = book.Sheets[book.SheetNames[0]];
    const range = utils.decode_range(sheet["!fullref"] ?? sheet["!ref"] ?? "A1");
    if (range.e.r >= maxCsvRows || (range.e.r + 1) * (range.e.c + 1) > maxCsvFields)
      throw new CsvError("The sheet is too large. Export only the assembly table.");
    range.s = { r: 0, c: 0 };
    return utils.sheet_to_json<unknown[]>(sheet, { range, header: 1, raw: true, defval: "", blankrows: true }).map((row) => row.map((v) => String(v).trim()));
  } catch (error) {
    if (error instanceof CsvError) throw error;
    throw new CsvError("The workbook could not be read. Export the first sheet as CSV.");
  }
}

async function readTable(bytes: Uint8Array, mode: "assembly" | "loose" = "assembly") {
  const isHeader = (columns: Columns) =>
    mode === "loose" ? columns.partNumber !== undefined && columns.quantity !== undefined : columns.designator !== undefined && Object.keys(columns).length >= 2;
  if (bytes.length > maxCsvBytes) throw new CsvError("The file is larger than 16 MB. Export only the assembly table.");
  const binary = (bytes[0] === 0xd0 && bytes[1] === 0xcf) || (bytes[0] === 0x50 && bytes[1] === 0x4b);
  const text = binary ? "" : new TextDecoder(bytes[0] === 255 ? "utf-16le" : "utf-8").decode(bytes).replace(/^\uFEFF/, "");
  const firstLines = text.slice(0, 65536).split(/\r?\n/, 15);
  const delimiters = [",", ";", "\t"];
  const delimiter =
    delimiters.find((d) =>
      firstLines.some((line) => {
        if (!line.includes(d)) return false;
        const { columns } = columnsOf(line.split(d));
        return isHeader(columns);
      }),
    ) ?? delimiters.sort((a, b) => text.slice(0, 65536).split(b).length - text.slice(0, 65536).split(a).length)[0];
  const rows = binary ? await spreadsheet(bytes) : parseCsv(text, delimiter);
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const header = rows[i];
    const { columns, ambiguous } = columnsOf(header);
    if (!isHeader(columns)) continue;
    if (mode === "loose" && header.filter((name) => aliases.quantity.some((alias) => alias === normalize(name))).length > 1)
      throw new CsvError("The BOM has several quantity columns. Keep one quantity column.");
    if (ambiguous.length)
      throw new CsvError("Row " + (i + 1) + " has more than one column for " + ambiguous.join(", ") + ". Keep one column for each field.");
    if (header.length * (rows.length - i) > maxCsvFields) throw new CsvError("The table is too large. Export only the assembly columns.");
    const data = rows
      .slice(i + 1)
      .map((cells, index) => ({ cells, row: i + index + 2 }))
      .filter(({ cells }) => cells.some(Boolean));
    return { header, columns, data };
  }
  if (mode === "loose") throw new CsvError("Add MPN and Quantity columns to the BOM and export again.");
  throw new CsvError("The file has no Designator column with part or position data. Export the table with column names.");
}

type Table = Awaited<ReturnType<typeof readTable>>;

const noFit = /^(dnp|dni|dnf|dnl|n\/?f|no fit|not fitted|do not (place|populate|assemble))$/i;
function skipped(cell: (column: Column) => string) {
  return (
    /^(1|true|yes|y|x)$/i.test(cell("dnp")) ||
    /^(0|false|no|n)$/i.test(cell("fit")) ||
    (["dnp", "fit", "value", "partNumber", "footprint"] as const).some((key) => noFit.test(cell(key)))
  );
}

function* lines({ header, columns, data }: Table) {
  for (const { cells, row } of data) {
    const cell = (column: Column) => cellOf(columns, cells, column);
    yield { row, cells, cell, skip: skipped(cell), header };
  }
}

export async function readBom(bytes: Uint8Array, mode: "assembly" | "loose" = "assembly") {
  const parts = [];
  let count = 0;
  const table = await readTable(bytes, mode);
  if (mode === "loose" && table.data.length > 800) throw new CsvError("The BOM has more than 800 rows. Split the BOM into smaller files.");
  for (const { row, cells, cell, skip, header } of lines(table)) {
    if (skip) continue;
    const designators = mode === "assembly" ? cell("designator") : "";
    count += designatorCount(designators);
    if (count > maxCsvRows) throw new CsvError(tooManyComponents);
    parts.push({
      row,
      designators: designatorsOf(designators),
      quantity: cell("quantity"),
      value: cell("value"),
      footprint: cell("footprint"),
      partNumber: cell("partNumber"),
      manufacturer: cell("manufacturer"),
      ratedVoltage: cell("ratedVoltage"),
      cells: Object.fromEntries(header.map((title, i) => [title, cells[i] ?? ""])),
    });
  }
  return parts;
}

const tooManyComponents = "The BOM names more than 100,000 components. Export one board at a time.";
/** The pieces of a BOM cell such as "R1, R2, R5-R7". */
function* designatorPieces(cell: string): Generator<{ name: string } | { prefix: string; first: number; last: number; width: number }> {
  for (const part of cell.matchAll(/[^\s,;]+/g)) {
    const range = /^([A-Za-z_]+)(\d+)-\1?(\d+)$/.exec(part[0]);
    const first = Number(range?.[2]);
    const last = Number(range?.[3]);
    yield range && Number.isSafeInteger(last) && last >= first && last - first < 1000
      ? { prefix: range[1], first, last, width: range[2].startsWith("0") ? range[2].length : 0 }
      : { name: part[0] };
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
    else for (let n = piece.first; n <= piece.last; n++) found.push(`${piece.prefix}${String(n).padStart(piece.width, "0")}`);
  }
  return found;
}

const unitOf = (s: string) => /(mm|mils?|inch|in)\s*[\])]?\s*$/i.exec(s)?.[1].toLowerCase().replace("inch", "in").replace("mils", "mil");
const publicText = (s: string) => (s && !/\bC\d{3,}\b/i.test(s) ? s : undefined);

export async function checkCsv(name: string, bytes: Uint8Array): Promise<FileCheck> {
  const hint = /cpl|pos|place|centroid|pick|xy|coordinate/i.test(name) && !/bom/i.test(name);
  const format = name.slice(name.lastIndexOf(".") + 1).toUpperCase();
  let table: Table;
  try {
    table = await readTable(bytes);
  } catch (error) {
    if (!(error instanceof CsvError)) throw error;
    return {
      ok: false,
      kind: hint ? "placement" : "bom",
      format,
      summary: "The assembly table could not be read.",
      problems: [error.message],
      warnings: [],
    };
  }
  const { header, columns, data } = table;
  const placement = columns.x !== undefined || columns.y !== undefined || (columns.rotation !== undefined && (hint || columns.layer !== undefined));
  const problems: string[] = [];
  const warnings: string[] = [];
  const assembly: AssemblyRow[] = [];
  const seen = new Map<string, number>();
  const units = new Set<string>();
  let components = 0;
  let bottom = 0;
  let cost = 0;
  let priced = columns.price !== undefined;
  if (hint && !placement) problems.push("The placement file has no X or Y column. Export both positions in mm.");
  if (!placement && columns.value === undefined && columns.footprint === undefined && columns.partNumber === undefined)
    problems.push("The BOM has no part details. Add a value, footprint or manufacturer part number.");
  if (!placement && columns.partNumber === undefined)
    warnings.push("The BOM has no part number column. Add manufacturer part numbers to identify the parts.");
  for (const { row, cell, skip } of lines(table)) {
    const ref = cell("designator");
    const count = placement ? 1 : designatorCount(ref);
    if (!skip) components += count;
    if (count + assembly.length > maxCsvRows) {
      problems.push(tooManyComponents);
      break;
    }
    if (!skip && cell("dnp") && !/^(no|n|false|0|-)$/i.test(cell("dnp"))) problems.push("Row " + row + " has an unclear DNP flag. Use yes or no.");
    const refs = placement || !count ? [ref] : designatorsOf(ref);
    if (!ref) problems.push("Row " + row + " has no designator. Give each part a reference.");
    if (placement && /[\s,;]/.test(ref)) problems.push("Row " + row + " has several designators. Give each position one row.");
    if (!placement && !skip && cell("quantity") && Number(cell("quantity")) !== count)
      problems.push("Row " + row + " has " + count + " designators. Make the quantity match the designators.");
    for (const designator of refs) {
      const key = designator.toUpperCase();
      if (designator && !/^[A-Za-z0-9_][A-Za-z0-9_.+:/-]*$/.test(designator))
        problems.push("Row " + row + " has an unclear designator. Use a reference such as R1.");
      if (seen.has(key))
        problems.push("Row " + row + " repeats " + designator + " from row " + seen.get(key) + ". Give each part a unique designator.");
      else if (key) seen.set(key, row);
      const part: AssemblyRow = { row, designator, skipped: skip, polarity: publicText(cell("polarity")) };
      assembly.push(part);
      if (skip) continue;
      if (!placement) {
        part.value = publicText(cell("value"));
        part.footprint = publicText(cell("footprint"));
        part.mpn = publicText(cell("partNumber"));
        part.manufacturer = publicText(cell("manufacturer"));
        if (designator === refs[0] && !part.mpn && !part.value && !part.footprint)
          problems.push("Row " + row + " has no part details. Add a value or manufacturer part number.");
        continue;
      }
      const side = normalize(cell("layer"));
      const mirror = /^mirror/i.test(header[columns.layer ?? -1] ?? "");
      if (/^(b|bot|bottom|back|bcu|bottomlayer|16)$/.test(side) || (mirror && /^(yes|true|1)$/.test(side))) {
        part.side = "bottom";
        bottom++;
      } else if (/^(t|top|front|fcu|toplayer)$/.test(side) || (mirror ? /^(no|false|0)$/.test(side) : side === "1")) part.side = "top";
      else problems.push("Row " + row + " has no clear side. Set Layer to Top or Bottom.");
      const angle = cell("rotation")
        .replace(/\s*(°|deg)$/i, "")
        .replace(",", ".");
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(angle) || Number(angle) < 0 || Number(angle) > 360)
        problems.push("Row " + row + " needs a rotation from 0 to 360 degrees. Check the angle and export again.");
      else part.rotation = Number(angle);
      for (const axis of ["x", "y"] as const) {
        const value = cell(axis);
        const match = /^([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*(mm|mils?|in|inch)?$/i.exec(value);
        const declared = unitOf(header[columns[axis] ?? -1] ?? "");
        const unit = unitOf(value) ?? unitOf(cell("units")) ?? declared ?? "mm";
        if (declared) units.add(declared);
        if (cell("units")) units.add(unitOf(cell("units")) ?? "unknown");
        units.add(unit);
        const mm = Number(match?.[1].replace(",", ".")) * (unit === "mil" ? 0.0254 : unit === "in" ? 25.4 : 1);
        if (!Number.isFinite(mm))
          problems.push("Row " + row + " has no " + axis.toUpperCase() + " position. Export the placement file again with positions in mm.");
        else part[axis === "x" ? "xMm" : "yMm"] = unit === "mm" ? mm : Number(mm.toPrecision(14));
      }
    }
    if (skip) warnings.push("Row " + row + " is marked do not place. Check that the part should stay off the board.");
    else if (!placement) {
      const price = Number(cell("price").replace(/[$\s]/g, "").replace(",", "."));
      if (!cell("price") || !Number.isFinite(price) || price < 0) priced = false;
      else cost += price * count;
    }
  }
  if (units.size > 1 || units.has("unknown")) problems.push("The placement file mixes units or has an unknown unit. Export every position in mm.");
  if (!components) problems.push("The file has no parts to place. Export the populated parts.");
  const partCount = `${components} ${components === 1 ? "component" : "components"}`;
  const summary = placement
    ? `Placement for ${partCount}${bottom ? `, ${bottom} on the bottom side` : ""}.`
    : `BOM with ${data.length} ${data.length === 1 ? "line" : "lines"} and ${partCount} per board.`;
  return {
    ok: !problems.length,
    kind: placement ? "placement" : "bom",
    format: (placement ? "Placement " : "BOM ") + format,
    summary,
    problems,
    warnings,
    rows: data.length,
    columns: Object.values(columns)
      .sort((a, b) => a - b)
      .map((i) => header[i]),
    components,
    assembly,
    ...(!placement && priced && { componentCostCents: Math.round(cost * 100) }),
  };
}

export function reviewAssembly(checks: FileCheck[]) {
  const boms = checks.filter((c) => c.kind === "bom");
  const placements = checks.filter((c) => c.kind === "placement");
  if (boms.length > 1 || placements.length > 1) {
    for (const c of [...boms, ...placements]) {
      c.ok = false;
      c.problems.push("Several files describe the same board. Give each board one BOM and one placement file.");
    }
    return;
  }
  const [bom] = boms;
  const [placement] = placements;
  if (!bom?.assembly || !placement?.assembly) return;
  const parts = new Map(bom.assembly.map((p) => [p.designator, p]));
  const placed = new Set<string>();
  for (const p of placement.assembly) {
    if (p.skipped) continue;
    const line = parts.get(p.designator);
    if (!line || line.skipped)
      placement.problems.push(
        "Row " + p.row + " places " + p.designator + (line ? " marked do not place" : " without a BOM line") + ". Check both files and export again.",
      );
    else {
      placed.add(p.designator);
      Object.assign(p, {
        manufacturer: line.manufacturer,
        mpn: line.mpn,
        matched: line.matched,
        value: line.value,
        footprint: line.footprint,
        polarity: p.polarity ?? line.polarity,
      });
    }
  }
  for (const p of parts.values())
    if (!p.skipped && !placed.has(p.designator))
      bom.problems.push("Row " + p.row + " lists " + p.designator + " without a placement. Add a position or mark the part do not place.");
  bom.ok = !bom.problems.length;
  placement.ok = !placement.problems.length;
}
