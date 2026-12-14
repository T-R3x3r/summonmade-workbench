import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fromJsonSchema, McpServer, type ToolAnnotations } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { version as VERSION } from "../package.json";
import { ApiError, Client } from "./client";
import { configPath, keyHint, saveSecret, saveSignIn } from "./config";
import { checkBoard, checkPaths, designFiles, exportBoard, kicadCheck, profileInfo, profileRules, readDesignFile, ruleValue, ruleWhen, writeKicadRules } from "./local";
import { mediaType } from "./media";
import { type JsonSchema, type Operation, operations } from "./spec";

interface ServeOptions {
  url?: string;
  apiKey?: string;
  agent?: string;
}

const instructions = `The Summonmade Workbench on this computer. Summonmade gets custom hardware made and delivered: circuit boards with the parts soldered on, 3D-printed parts, CNC-machined parts and sheet metal, in one order.

Local tools (no account needed):
- list_design_files finds the design files in a folder.
- check_files checks STL, 3MF, STEP, DWG, DXF, Gerber ZIP, ZIP and RAR archives, BOM and placement files (CSV, TSV, XLS, XLSX) and PDF files against the standard factory profile, the same checks that an upload gets.
- profile_rules shows the manufacturing rules (minimum track width, maximum part size and more).
- check_board_file and export_board_file work on a board file on this computer (KiCad .kicad_pcb, .board.json or Circuit JSON): rule checks, then Gerber, drill, BOM and placement files.
- kicad_rules writes the limits of the factory profile as KiCad design rules next to a board; kicad_erc and kicad_drc run the checks of KiCad when KiCad 8 or newer is installed.

Platform tools call the summonmade.com API as the signed-in account. The usual way to order: create_order, upload_file for each file (a local path), submit_order, get_order until the status is quoted, show the person quote.review and the total, and call pay_order with that total only after the person says yes. pay_order gives a payment page for the person. Never promise a price or a date before get_order shows the quote.`;

export function toolSummary(op: Operation) {
  if (op.id === "agentSignUp") return "Create an agent account and save the sign-in on this computer.";
  if (op.id === "createApiKey") return "Create an API key and save the key in a private file. Move the key to a secret store and delete the file.";
  if (op.id === "createWebhook") return "Create a webhook and save the signing secret in a private file. Move the secret to a secret store and delete the file.";
  return op.summary;
}

export const toolName = (id: string) => id.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** "id" after /orders/ is orderId, after /webhooks/ webhookId. */
function paramName(op: Operation, name: string) {
  if (name !== "id") return name;
  const segment = /\/([a-z-]+)\/\{id\}/.exec(op.path)?.[1] ?? "item";
  return `${segment.replace(/s$/, "").replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())}Id`;
}

function toolInput(op: Operation): JsonSchema {
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const p of op.params) {
    if (p.name === "ticket") continue;
    const name = p.in === "path" ? paramName(op, p.name) : p.name;
    properties[name] = { ...p.schema, ...(p.description && { description: p.description }) };
    if (p.required) required.push(name);
  }
  if (op.body?.kind === "binary") {
    properties.file = { type: "string", description: "The path of the file on this computer." };
    required.push("file");
    if (properties.name) {
      properties.name.description = "The file name in the order. Without it, the name of the local file.";
      required.splice(required.indexOf("name"), 1);
    }
  } else if (op.body?.kind === "json") {
    Object.assign(properties, op.body.schema.properties ?? {});
    required.push(...(op.body.schema.required ?? []));
  }
  if (op.binaryResponse) properties.saveTo = { type: "string", description: "Where to save the file on this computer. Pictures without saveTo come back as an image." };
  return { type: "object", properties, ...(required.length && { required: [...new Set(required)] }) };
}

const text = (value: string) => [{ type: "text" as const, text: value }];
const json = (value: unknown) => ({ content: text(JSON.stringify(value, null, 2)), structuredContent: value as Record<string, unknown> });
const failure = (message: string) => ({ content: text(message), isError: true });

async function callTool(client: Client, op: Operation, input: Record<string, unknown>) {
  const path: Record<string, string> = {};
  const query: Record<string, unknown> = {};
  for (const p of op.params) {
    const value = input[p.in === "path" ? paramName(op, p.name) : p.name];
    if (value === undefined || value === null) continue;
    if (p.in === "path") path[p.name] = String(value);
    else query[p.name] = value;
  }
  let body: { json?: unknown; bytes?: Uint8Array; contentType?: string } = {};
  if (op.body?.kind === "binary") {
    const file = String(input.file ?? "");
    path.name ??= basename(file);
    body = { bytes: readDesignFile(file), contentType: mediaType(path.name) };
  } else if (op.body?.kind === "json") {
    const fields = Object.keys(op.body.schema.properties ?? {});
    body = { json: Object.fromEntries(fields.filter((f) => input[f] !== undefined).map((f) => [f, input[f]])) };
  }
  const result = await client.call(op, { path, query, ...body, auth: op.id !== "agentSignUp" });
  if (op.id === "agentSignUp") {
    const { apiKey, ...rest } = result as { apiKey: string };
    saveSignIn(client.url, { apiKey });
    return json({ ...rest, key: keyHint(apiKey), savedIn: configPath() });
  }
  if (op.id === "createApiKey" || op.id === "createWebhook") {
    const { apiKey, secret, ...rest } = result as { apiKey?: string; secret?: string };
    const value = apiKey ?? secret;
    if (!value) return failure("The server returned no secret. Check the account before trying again.");
    return json({ ...rest, savedIn: saveSecret(value) });
  }
  if (!(result instanceof Uint8Array)) return json(result);
  const saveTo = typeof input.saveTo === "string" && input.saveTo ? input.saveTo : undefined;
  if (saveTo) {
    writeFileSync(saveTo, result);
    return json({ saved: saveTo, bytes: result.length });
  }
  const png = result.length > 8 && result[0] === 0x89 && result[1] === 0x50;
  if (png) return { content: [{ type: "image" as const, data: Buffer.from(result).toString("base64"), mimeType: "image/png" }] };
  if (result.length <= 512 * 1024) return json({ bytes: result.length, contentBase64: Buffer.from(result).toString("base64") });
  return failure(`The file has ${result.length} bytes. Give saveTo to save the file on this computer.`);
}

interface LocalTool {
  name: string;
  title: string;
  description: string;
  input: JsonSchema;
  /** True for a tool that writes or replaces files. */
  writes?: boolean;
  run(input: Record<string, any>): Promise<unknown> | unknown;
}

const path = (description: string): JsonSchema => ({ type: "string", description });

export const localTools: LocalTool[] = [
  {
    name: "list_design_files",
    title: "List design files",
    description: "Lists the design files in a folder and its subfolders: meshes (STL, OBJ, textured ZIP, 3MF), PNG, JPEG, STEP, DWG, DXF, ZIP and RAR archives, BOM and placement files (CSV, TSV, XLS, XLSX), PDF, KiCad and board files.",
    input: { type: "object", properties: { folder: path("The folder; the current folder without it.") } },
    run: ({ folder }) => ({ files: designFiles(folder ?? ".") }),
  },
  {
    name: "check_files",
    title: "Check design files",
    description:
      "Checks files on this computer against the standard factory profile, with the same checks that an upload to an order gets: closed meshes and size limits, STEP units and parts, DWG headers, DXF outlines, Gerber layers and drills, BOM and placement columns. A folder checks every design file in the folder.",
    input: { type: "object", properties: { process: { type: "string", enum: ["cnc", "sheet-metal", "3d-print"] }, material: { type: "string", description: "Sheet material with thickness or print material for size and color checks." }, paths: { type: "array", items: { type: "string" }, description: "Files or folders." } }, required: ["paths"] },
    run: async ({ paths, material, process }) => {
      const files = await checkPaths(paths, material, process);
      return { passed: files.every((f) => f.check.ok), files };
    },
  },
  {
    name: "profile_rules",
    title: "Rules of the factory profile",
    description: "Shows the manufacturing rules of the standard factory profile, such as the minimum track width of a board or the largest 3D print. Words filter the rules by id or title.",
    input: {
      type: "object",
      properties: {
        words: { type: "string", description: "Words such as track, drill, wall or size." },
        process: { type: "string", enum: ["pcb", "pcb-assembly", "3d-print", "cnc", "sheet-metal"], description: "Only the rules of one process." },
      },
    },
    run: ({ words, process }) => ({
      profile: profileInfo(),
      rules: profileRules(words ?? "", process).map((r) => ({ id: r.id, process: r.process, kind: r.kind, title: r.title, value: ruleValue(r), when: ruleWhen(r) || undefined, unit: r.unit })),
    }),
  },
  {
    name: "check_board_file",
    title: "Check a board",
    description: "Checks a circuit board file (KiCad .kicad_pcb, .board.json or Circuit JSON) against the standard factory profile: clearances, track widths, drills, copper to the edge, silkscreen and more.",
    input: { type: "object", properties: { file: path("The board file.") }, required: ["file"] },
    run: ({ file }) => checkBoard(file),
  },
  {
    name: "export_board_file",
    title: "Export the files of a board",
    description: "Writes the manufacturing files of a board: Gerber and drill files with a Gerber zip, the BOM, the pick and place file and KiCad files.",
    input: { type: "object", properties: { file: path("The board file."), outDir: path("The folder for the files; <board>-files next to the board without it.") }, required: ["file"] },
    writes: true,
    run: ({ file, outDir }) => exportBoard(file, outDir),
  },
  {
    name: "kicad_erc",
    title: "KiCad electrical rule check",
    description: "Runs the electrical rule check of KiCad on a schematic (.kicad_sch). Needs KiCad 8 or newer.",
    input: { type: "object", properties: { file: path("The .kicad_sch file.") }, required: ["file"] },
    run: ({ file }) => kicadCheck("erc", file),
  },
  {
    name: "kicad_rules",
    title: "KiCad design rules from the factory profile",
    description:
      "Writes a KiCad custom design rules file (.kicad_dru) with the limits of the standard factory profile for the copper layers, copper and thickness of a .kicad_pcb board, next to the board by default. The design rule check of KiCad (kicad_drc) then tests the factory limits. A rules file that the Workbench did not write stays unless force is true.",
    input: {
      type: "object",
      properties: {
        file: path("The .kicad_pcb file."),
        out: path("The rules file; <board>.kicad_dru next to the board without it."),
        force: { type: "boolean", description: "Replace a rules file that the Workbench did not write." },
      },
      required: ["file"],
    },
    writes: true,
    run: ({ file, out, force }) => writeKicadRules(file, out, force === true),
  },
  {
    name: "kicad_drc",
    title: "KiCad design rule check",
    description: "Runs the design rule check of KiCad on a board (.kicad_pcb), with schematic parity. Needs KiCad 8 or newer; a KiCad release with the zone refill option refills the zones first.",
    input: { type: "object", properties: { file: path("The .kicad_pcb file.") }, required: ["file"] },
    run: ({ file }) => kicadCheck("drc", file),
  },
];

const binaryNote = (op: Operation) => (op.binaryResponse ? " Give saveTo to save the file on this computer." : "");

function createServer(options: ServeOptions) {
  const mcp = new McpServer({ name: "summonmade", title: "Summonmade Workbench", version: VERSION }, { instructions });
  let client: Client | undefined;
  const clientFor = () => {
    const agent = options.agent || process.env.SUMMONMADE_AGENT || mcp.server.getClientVersion()?.name || "MCP client";
    client ??= new Client({ url: options.url, apiKey: options.apiKey, agent });
    return client;
  };

  for (const tool of localTools)
    mcp.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: fromJsonSchema(tool.input as never),
        annotations: { title: tool.title, readOnlyHint: !tool.writes, destructiveHint: Boolean(tool.writes), openWorldHint: false },
      },
      (async (input: Record<string, unknown>) => {
        try {
          return json(await tool.run(input ?? {}));
        } catch (error) {
          return failure(error instanceof Error ? error.message : String(error));
        }
      }) as never,
    );

  for (const op of operations) {
    const name = toolName(op.id);
    const annotations: ToolAnnotations = {
      title: toolSummary(op).replace(/\.$/, ""),
      readOnlyHint: op.method === "GET" && !op.binaryResponse,
      destructiveHint: op.binaryResponse || op.method === "DELETE" || /cancel/i.test(op.id),
      idempotentHint: op.method === "GET" || op.method === "PUT",
      openWorldHint: true,
    };
    mcp.registerTool(
      name,
      {
        title: annotations.title,
        description: [toolSummary(op), op.description, binaryNote(op)].filter(Boolean).join(" ").trim(),
        inputSchema: fromJsonSchema(toolInput(op) as never),
        annotations,
      },
      (async (input: Record<string, unknown>) => {
        const c = clientFor();
        if (!op.public && c.signIn().kind === "none")
          return failure("Not signed in to Summonmade. Run `summonmade login` in a terminal, or set SUMMONMADE_API_KEY, then try again.");
        try {
          return await callTool(c, op, input ?? {});
        } catch (error) {
          if (error instanceof ApiError) return failure(error.body ? `${error.message}\n${JSON.stringify(error.body)}` : error.message);
          return failure(error instanceof Error ? error.message : String(error));
        }
      }) as never,
    );
  }
  return mcp;
}

export async function serve(options: ServeOptions) {
  const handle = serveStdio(() => createServer(options), { onerror: (error) => process.stderr.write(`summonmade mcp: ${error.message}\n`) });
  await new Promise<void>((resolve) => {
    process.stdin.on("end", resolve);
    process.stdin.on("close", resolve);
  });
  await handle.close();
}

