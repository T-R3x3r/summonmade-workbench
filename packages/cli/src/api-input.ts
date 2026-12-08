import { existsSync, readFileSync } from "node:fs";
import { UsageError } from "./args";
import type { JsonSchema, Operation } from "./spec";

/**
 * Turns command-line values into the path, query and JSON body of an API operation, by the schemas of
 * the OpenAPI document. A body field `shipCountry` is the flag --ship-country; numbers, booleans,
 * arrays and objects are read by their schema type. A value "@file" reads the file, and "-" reads
 * standard input. --data gives the full JSON body; flags change single fields of it.
 */

export const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

export function readValue(value: string): string {
  if (value === "-") return readFileSync(0, "utf8");
  if (value.startsWith("@") && value.length > 1) {
    const path = value.slice(1);
    if (!existsSync(path)) throw new UsageError(`The file ${path} does not exist.`);
    return readFileSync(path, "utf8");
  }
  return value;
}

const types = (schema: JsonSchema): string[] => {
  if (Array.isArray(schema.type)) return schema.type;
  if (schema.type) return [schema.type];
  const options = schema.anyOf ?? schema.oneOf;
  if (options) return options.flatMap(types);
  if (schema.properties) return ["object"];
  return [];
};

/** A value of a flag, as the schema wants it. */
export function coerce(name: string, raw: string, schema: JsonSchema): unknown {
  const kinds = types(schema);
  const text = readValue(raw);
  if (kinds.includes("string") && !kinds.some((k) => k === "object" || k === "array")) return text;
  if (kinds.length && kinds.every((k) => k === "integer" || k === "number" || k === "null")) {
    if (kinds.includes("null") && text === "null") return null;
    const n = Number(text);
    if (!Number.isFinite(n) || (kinds.includes("integer") && !kinds.includes("number") && !Number.isInteger(n))) throw new UsageError(`--${name} needs a number${kinds.includes("integer") ? " without decimals" : ""}.`);
    return n;
  }
  if (kinds.includes("boolean") && !kinds.includes("string")) {
    if (/^(true|yes|1)$/i.test(text)) return true;
    if (/^(false|no|0)$/i.test(text)) return false;
    throw new UsageError(`--${name} needs true or false.`);
  }
  if (kinds.includes("object") || kinds.includes("array")) {
    try {
      return JSON.parse(text);
    } catch {
      if (kinds.includes("string")) return text;
      throw new UsageError(`--${name} needs JSON, for example --${name} '${kinds.includes("array") ? "[1, 2]" : '{"key": "value"}'}' or --${name} @file.json.`);
    }
  }
  return text;
}

export interface Input {
  path: Record<string, string>;
  query: Record<string, unknown>;
  json?: Record<string, unknown> | unknown;
}

/**
 * The input of an operation from positional values (in the order of `names`: path parameters first,
 * then body or query fields) and flags.
 */
export function buildInput(op: Operation, names: string[], values: string[], flags: Map<string, string[] | boolean>): Input {
  const input: Input = { path: {}, query: {} };
  const bodySchema = op.body?.kind === "json" ? op.body.schema : undefined;
  const properties = bodySchema?.properties ?? {};
  let body: Record<string, unknown> | undefined;
  const data = flags.get("data");
  if (Array.isArray(data)) {
    try {
      body = JSON.parse(readValue(data[data.length - 1]));
    } catch (error) {
      throw new UsageError(`--data needs a JSON object: ${(error as Error).message}`);
    }
  }
  const setField = (name: string, raw: string) => {
    const param = op.params.find((p) => p.name === name);
    if (param?.in === "path") input.path[name] = raw;
    else if (param?.in === "query") input.query[name] = coerce(kebab(name), raw, param.schema);
    else if (properties[name]) (body ??= {})[name] = coerce(kebab(name), raw, properties[name]);
    else throw new UsageError(`${op.id} has no field ${name}.`);
  };
  names.forEach((name, i) => {
    if (values[i] !== undefined) setField(name, values[i]);
  });
  if (values.length > names.length) throw new UsageError(`Too many values: ${values.slice(names.length).join(" ")}.`);
  for (const p of op.params) {
    const value = flags.get(kebab(p.name)) ?? flags.get(p.name);
    if (Array.isArray(value)) setField(p.name, value[value.length - 1]);
  }
  for (const name of Object.keys(properties)) {
    const value = flags.get(kebab(name));
    if (Array.isArray(value)) setField(name, value[value.length - 1]);
  }
  const missingPath = op.params.filter((p) => p.in === "path" && !input.path[p.name]).map((p) => p.name);
  if (missingPath.length) throw new UsageError(`Missing ${missingPath.join(", ")}.`);
  if (bodySchema) {
    const missing = (bodySchema.required ?? []).filter((name) => body?.[name] === undefined);
    if (missing.length) throw new UsageError(`Missing ${missing.map((m) => `--${kebab(m)}`).join(", ")}.`);
    input.json = body ?? {};
  }
  return input;
}

/** Help lines for the flags of an operation: query parameters and body fields with their types. */
export function flagHelp(op: Operation, positional: string[]): [string, string][] {
  const lines: [string, string][] = [];
  const typeText = (schema: JsonSchema) => {
    if (schema.enum) return schema.enum.join("|");
    if (typeof schema.const === "string") return schema.const;
    const kinds = types(schema).filter((k) => k !== "null");
    if (kinds.includes("object") || kinds.includes("array")) return "json";
    return kinds[0] === "integer" ? "number" : (kinds[0] ?? "value");
  };
  for (const p of op.params) if (p.in === "query" && !positional.includes(p.name) && p.name !== "ticket") lines.push([`--${kebab(p.name)} <${typeText(p.schema)}>`, p.description ?? ""]);
  if (op.body?.kind === "json") {
    const required = op.body.schema.required ?? [];
    let fields = 0;
    for (const [name, schema] of Object.entries(op.body.schema.properties ?? {})) {
      if (positional.includes(name)) continue;
      lines.push([`--${kebab(name)} <${typeText(schema)}>`, `${required.includes(name) ? "Required. " : ""}${schema.description ?? ""}`.trim()]);
      fields++;
    }
    lines.push(["--data <json|@file|->", fields ? "The JSON body; the flags above change single fields." : "The JSON body."]);
  }
  return lines;
}
