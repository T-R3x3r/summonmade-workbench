import document from "../openapi.json";

/**
 * The operations of the summonmade.com API, read from a copy of https://summonmade.com/openapi.json
 * (openapi.json in this package; scripts/update-openapi.mjs refreshes the copy). The CLI commands and
 * the MCP tools are built from these operations, so their parameters, bodies and help texts match
 * the API.
 */

export interface JsonSchema {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: unknown[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  default?: unknown;
  $ref?: string;
  [key: string]: unknown;
}

export interface Param {
  name: string;
  in: "path" | "query";
  required: boolean;
  description?: string;
  schema: JsonSchema;
}

export interface Operation {
  id: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  summary: string;
  description?: string;
  /** The group of the operation: orders, designs, keys, webhooks, agents, account, catalog. */
  tag: string;
  params: Param[];
  /** A JSON body with its schema, a raw file, or no body. */
  body?: { kind: "json"; schema: JsonSchema } | { kind: "binary" };
  /** True when the API answers with a file instead of JSON. */
  binaryResponse: boolean;
}

interface RawOperation {
  operationId: string;
  summary: string;
  description?: string;
  tags?: string[];
  parameters?: { name: string; in: string; required?: boolean; description?: string; schema: JsonSchema }[];
  requestBody?: { content: Record<string, { schema: JsonSchema }> };
  responses: Record<string, { content?: Record<string, unknown> }>;
}

const schemas = (document as unknown as { components: { schemas: Record<string, JsonSchema> } }).components.schemas;

/** A schema with every `$ref` replaced by the schema it names. A reference to itself becomes `{}`. */
export function deref(schema: JsonSchema, seen: string[] = []): JsonSchema {
  if (Array.isArray(schema)) return schema.map((item) => deref(item, seen)) as unknown as JsonSchema;
  if (!schema || typeof schema !== "object") return schema;
  if (typeof schema.$ref === "string") {
    const name = schema.$ref.split("/").pop() ?? "";
    if (seen.includes(name) || !schemas[name]) return {};
    const { $ref: _ref, ...rest } = schema;
    return { ...deref(schemas[name], [...seen, name]), ...deref(rest as JsonSchema, seen) };
  }
  const out: JsonSchema = {};
  for (const [key, value] of Object.entries(schema)) out[key] = value && typeof value === "object" ? deref(value as JsonSchema, seen) : value;
  return out;
}

function toOperation(method: string, path: string, raw: RawOperation): Operation {
  const content = raw.requestBody?.content ?? {};
  const json = Object.entries(content).find(([type]) => type.includes("json"));
  const body: Operation["body"] = json ? { kind: "json", schema: deref(json[1].schema) } : Object.keys(content).length ? { kind: "binary" } : undefined;
  const success = Object.entries(raw.responses).find(([status]) => status.startsWith("2"))?.[1];
  return {
    id: raw.operationId,
    method: method.toUpperCase() as Operation["method"],
    path,
    summary: raw.summary,
    description: raw.description,
    tag: raw.tags?.[0] ?? path.split("/")[3] ?? "",
    params: (raw.parameters ?? [])
      .filter((p) => p.in === "path" || p.in === "query")
      .map((p) => ({ name: p.name, in: p.in as Param["in"], required: Boolean(p.required), description: p.description, schema: deref(p.schema) })),
    body,
    binaryResponse: Boolean(success?.content && !Object.keys(success.content).some((type) => type.includes("json"))),
  };
}

export const operations: Operation[] = Object.entries((document as { paths: Record<string, Record<string, RawOperation>> }).paths).flatMap(
  ([path, methods]) => Object.entries(methods).map(([method, raw]) => toOperation(method, path, raw)),
);

export function operation(id: string): Operation {
  const found = operations.find((op) => op.id === id);
  if (!found) throw new Error(`The API has no operation ${id}.`);
  return found;
}

/** The version of the API document that this copy was made from. */
export const apiVersion = (document as { info: { version: string } }).info.version;
