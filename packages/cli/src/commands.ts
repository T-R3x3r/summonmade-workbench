import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import { createInterface } from "node:readline/promises";
import { buildInput, flagHelp, kebab, readValue } from "./api-input";
import { type Args, bool, flag, flags, UsageError } from "./args";
import { browserLogin, openBrowser, revokeTokens } from "./auth";
import { Client } from "./client";
import { apiUrl, configPath, keyHint, readConfig, removeSignIn, saveSignIn } from "./config";
import { checkBoard, checkPaths, type DesignFile, designFiles, exportBoard, kicadCheck, kicadProject, profileInfo, profileRules, readDesignFile, ruleValue, ruleWhen, writeKicadRules } from "./local";
import { mediaType } from "./media";
import { bold, dim, fields, green, money, red, status, table, yellow } from "./output";
import { operation, operations } from "./spec";
import * as views from "./views";

export interface Ctx {
  args: Args;
  url?: string;
  apiKey?: string;
  agent?: string;
  values: string[];
  json: boolean;
  client: () => Client;
  print: (text: string) => void;
  write: (data: string | Uint8Array) => void;
  /** Writes to standard error, so standard output stays clean for --json. */
  note: (text: string) => void;
  result: (data: unknown, view?: (data: any) => string) => void;
}

export interface Command {
  words: string[];
  group: string;
  summary: string;
  usage?: string;
  operations?: string[];
  flags?: [string, string][];
  // biome-ignore lint/suspicious/noConfusingVoidType: a command without an exit code ends with 0.
  run(ctx: Ctx): Promise<number | void>;
}

const commands: Command[] = [];
const add = (command: Command) => commands.push(command);

/** "id:order" maps the value to the parameter id and shows <order> in the usage. */
const parse = (names: string[]) => names.map((n) => ({ name: n.split(":")[0], shown: n.split(":")[1] ?? kebab(n.split(":")[0]) }));

function apiCommand(words: string[], group: string, opId: string, names: string[] = [], view?: (data: any) => string, summary?: string) {
  const op = operation(opId);
  const positional = parse(names);
  add({
    words,
    group,
    summary: summary ?? op.summary,
    usage: positional.map((p) => `<${p.shown}>`).join(" "),
    operations: [opId],
    flags: flagHelp(op, positional.map((p) => p.name)),
    async run(ctx) {
      const input = buildInput(op, positional.map((p) => p.name), ctx.values, ctx.args.flags);
      ctx.result(await ctx.client().call(op, input), view);
    },
  });
}

function fileCommand(words: string[], group: string, opId: string, names: string[], fileName: (path: Record<string, string>) => string, summary?: string) {
  const op = operation(opId);
  const positional = parse(names);
  add({
    words,
    group,
    summary: summary ?? op.summary,
    usage: positional.map((p) => `<${p.shown}>`).join(" "),
    operations: [opId],
    flags: [["-o, --out <file>", "Where to save the file."], ...flagHelp(op, positional.map((p) => p.name))],
    async run(ctx) {
      const input = buildInput(op, positional.map((p) => p.name), ctx.values, ctx.args.flags);
      const bytes = (await ctx.client().call(op, input)) as Uint8Array;
      const destination = flag(ctx.args, "out");
      const out = destination ?? fileName(input.path);
      if (!destination && /[\\/:]/.test(out)) throw new UsageError("The download name contains a path. Choose a file with --out.");
      if (out === "-") {
        ctx.write(bytes);
        return;
      }
      writeFileSync(out, bytes);
      if (ctx.json) ctx.print(JSON.stringify({ file: out, bytes: bytes.length }));
      else ctx.print(`Saved ${out} ${dim(`(${Math.ceil(bytes.length / 1024)} KB)`)}`);
    },
  });
}

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim());
  } finally {
    rl.close();
  }
}

add({
  words: ["login"],
  group: "Sign-in",
  summary: "Sign in in the browser, or save an API key.",
  flags: [
    ["--api-key <key|->", "Save an API key instead of the browser sign-in; - reads the key from standard input."],
    ["--no-open", "Print the sign-in link without opening a browser."],
    ["--url <address>", "The API address to keep, for example http://localhost:8787."],
  ],
  async run(ctx) {
    const url = apiUrl(ctx.url);
    const key = ctx.apiKey;
    if (key !== undefined) {
      const account = (await new Client({ url, apiKey: key }).call(operation("getAccount"))) as Record<string, string>;
      saveSignIn(url, { apiKey: key });
      ctx.result({ signedIn: true, method: "api-key", account }, () => `${green("Signed in")} with the API key ${keyHint(key)} as ${account.email ?? account.id}.`);
      return;
    }
    const tokens = await browserLogin(url, ctx.note, ctx.args.flags.get("open") !== false);
    saveSignIn(url, { oauth: tokens });
    const account = (await new Client({ url }).call(operation("getAccount"))) as Record<string, string>;
    ctx.result({ signedIn: true, method: "browser", account }, () => `${green("Signed in")} as ${account.email ?? account.id}.`);
  },
});

add({
  words: ["logout"],
  group: "Sign-in",
  summary: "Sign out: remove the saved sign-in and end the browser sign-in on the server.",
  async run(ctx) {
    const config = readConfig();
    if (config.oauth) await revokeTokens(config.oauth);
    removeSignIn();
    ctx.result({ signedIn: false }, () => "Signed out.");
  },
});

add({
  words: ["whoami"],
  group: "Sign-in",
  summary: "Show the account and how the CLI signs in.",
  operations: ["getAccount"],
  async run(ctx) {
    const client = ctx.client();
    const signIn = client.signIn();
    const method =
      signIn.kind === "key" ? `API key ${keyHint(signIn.key)} (${signIn.from})` : signIn.kind === "oauth" ? `browser sign-in (${signIn.tokens.scope ?? "orders"})` : "none";
    if (signIn.kind === "none") {
      ctx.result({ signedIn: false, url: client.url }, () => `Not signed in to ${client.url}. Run summonmade login.`);
      return 1;
    }
    const account = (await client.call(operation("getAccount"))) as Record<string, string>;
    ctx.result({ signedIn: true, url: client.url, method: signIn.kind, account }, () =>
      fields([
        ["Account", account.id],
        ["Email", account.email],
        ["Status", account.status],
        ["Sign-in", method],
        ["Server", client.url],
        ["Settings", configPath()],
      ]),
    );
  },
});

add({
  words: ["signup"],
  group: "Sign-in",
  summary: "Make an account for an agent and save the API key. A person claims the account later.",
  usage: "",
  operations: ["agentSignUp"],
  flags: [
    ["--name <name>", "Required. The agent's name, which order events show."],
    ["--human-email <email>", "The person's email; Summonmade sends the claim code there."],
  ],
  async run(ctx) {
    const op = operation("agentSignUp");
    const input = buildInput(op, [], ctx.values, ctx.args.flags);
    const client = ctx.client();
    const response = await client.send(op.method, op.path, { json: input.json, auth: false });
    const { apiKey, ...data } = (await response.json()) as { apiKey: string; account?: { id: string } };
    saveSignIn(client.url, { apiKey });
    ctx.result({ ...data, key: keyHint(apiKey), savedIn: configPath() }, views.signedUp);
  },
});

apiCommand(["claim"], "Sign-in", "claimAccount", ["humanEmail:email"], views.account);
apiCommand(["claim", "verify"], "Sign-in", "verifyClaim", ["code"], views.account);
apiCommand(["account"], "Sign-in", "getAccount", [], views.account);
apiCommand(["account", "update"], "Sign-in", "updateAccount", [], views.account);

apiCommand(["keys", "list"], "Keys and webhooks", "listApiKeys", [], views.keys);
apiCommand(["keys", "create"], "Keys and webhooks", "createApiKey", ["name"], views.createdKey);
apiCommand(["keys", "delete"], "Keys and webhooks", "deleteApiKey", ["id:key"], views.deleted);
apiCommand(["webhooks", "list"], "Keys and webhooks", "listWebhooks", [], views.webhooks);
apiCommand(["webhooks", "create"], "Keys and webhooks", "createWebhook", ["url"], views.createdWebhook);
apiCommand(["webhooks", "delete"], "Keys and webhooks", "deleteWebhook", ["id:webhook"], views.deleted);

apiCommand(["catalog"], "Orders", "getCatalog", [], views.catalog);
apiCommand(["catalog", "options"], "Orders", "getCatalogOptions", ["process"]);
apiCommand(["catalog", "search"], "Orders", "searchCatalogParts", ["q:query"]);
apiCommand(["catalog", "part"], "Orders", "getCatalogPart", ["number"]);
apiCommand(["catalog", "import"], "Orders", "importCatalogBom");
apiCommand(["catalog", "series"], "Orders", "filterCatalogSeries", ["number"]);
apiCommand(["catalog", "layout"], "Orders", "prepareLayout");
apiCommand(["components", "search"], "Orders", "searchElectronicParts", ["q:query"]);
apiCommand(["components", "part"], "Orders", "getElectronicPart", ["mpn"]);
apiCommand(["components", "bom"], "Orders", "checkBom");
apiCommand(["components", "check"], "Orders", "checkLooseParts");
apiCommand(["components", "alternatives"], "Orders", "findPartAlternatives", ["mpn"]);
apiCommand(["components", "consignment"], "Orders", "checkConsignment", ["mpn"]);
apiCommand(["components", "global"], "Orders", "searchGlobalParts", ["mpn"]);
apiCommand(["components", "inquiry"], "Orders", "previewPartsInquiry", ["mpn"]);
add({
  words: ["components", "check-file"],
  group: "Orders",
  summary: "Check a loose parts BOM from a CSV, XLS or XLSX file.",
  usage: "<file>",
  operations: ["checkLoosePartsFile"],
  flags: [
    ["--ship-country <code>", "Required. The ISO country code of the delivery address, such as DE, GB or US."],
    ["--page <number>", "The page of the result."],
  ],
  async run(ctx) {
    const [path] = ctx.values;
    const shipCountry = flag(ctx.args, "ship-country");
    if (!path || !shipCountry) throw new UsageError("Name the file and the country: summonmade components check-file <file> --ship-country DE.");
    const result = await ctx.client().call(operation("checkLoosePartsFile"), {
      query: { shipCountry, page: flag(ctx.args, "page") },
      bytes: readDesignFile(path),
      contentType: "application/octet-stream",
    });
    ctx.result(result);
  },
});
apiCommand(["orders", "list"], "Orders", "listOrders", [], views.orders);
apiCommand(["orders", "create"], "Orders", "createOrder", [], views.order);
apiCommand(["orders", "get"], "Orders", "getOrder", ["id:order"], views.orderDetail);
apiCommand(["orders", "update"], "Orders", "updateOrder", ["id:order"], views.order);
apiCommand(["orders", "submit"], "Orders", "submitOrder", ["id:order"], views.order);
apiCommand(["orders", "cancel"], "Orders", "cancelOrder", ["id:order"], views.order);
apiCommand(["orders", "review"], "Orders", "answerReview", ["id:order"]);
apiCommand(["orders", "reorder"], "Orders", "reorderOrder", ["id:order"], views.order);
apiCommand(["orders", "message"], "Orders", "postMessage", ["id:order", "text"], views.order);
apiCommand(["guide", "get"], "Orders", "getInstructions", ["id:order"], views.instructions);
apiCommand(["guide", "set"], "Orders", "setInstructions", ["id:order", "markdown:@file.md"], views.order, "Write the assembly guide of an order from a Markdown file (@guide.md, or - for standard input).");

add({
  words: ["orders", "wait"],
  group: "Orders",
  summary: "Wait while the factory reads the files and prices the order, then show the order.",
  usage: "<order>",
  operations: ["getOrder"],
  flags: [["--timeout <seconds>", "How long to wait; 600 by default."]],
  async run(ctx) {
    const [id] = ctx.values;
    if (!id) throw new UsageError("Name the order: summonmade orders wait <order>.");
    const op = operation("getOrder");
    const seconds = Number(flag(ctx.args, "timeout") ?? 600);
    if (!(seconds > 0)) throw new UsageError("--timeout needs a number of seconds.");
    const until = Date.now() + seconds * 1000;
    let data = (await ctx.client().call(op, { path: { id } })) as { order: { status: string } };
    while (data.order.status === "quoting" && Date.now() < until) {
      if (!ctx.json) ctx.note(dim("The factory is reading the files…"));
      await new Promise((resolve) => setTimeout(resolve, 5000));
      data = (await ctx.client().call(op, { path: { id } })) as { order: { status: string } };
    }
    ctx.result(data, views.orderDetail);
    return data.order.status === "quoting" ? 3 : 0;
  },
});

add({
  words: ["quote"],
  group: "Orders",
  summary: "Show the quote of an order: what the factory makes, every line and the total.",
  usage: "<order>",
  operations: ["getOrder"],
  async run(ctx) {
    const [id] = ctx.values;
    if (!id) throw new UsageError("Name the order: summonmade quote <order>.");
    const data = (await ctx.client().call(operation("getOrder"), { path: { id } })) as { order: Record<string, any> };
    ctx.result({ id, status: data.order.status, quote: data.order.quote }, () => `${bold(data.order.title)}  ${status(data.order.status)}\n\n${views.quoteText(data.order)}`);
  },
});

add({
  words: ["pay"],
  group: "Orders",
  summary: "Accept the quote and get the secure payment page of an order.",
  usage: "<order>",
  operations: ["payOrder", "getOrder"],
  flags: [
    ["--total <cents>", "The quoted total in US cents that the person accepted. Without it, the CLI shows the quote and asks."],
    ["-y, --yes", "Accept the quoted total without a question."],
    ["--open", "Open the payment page in the browser."],
  ],
  async run(ctx) {
    const [id] = ctx.values;
    if (!id) throw new UsageError("Name the order: summonmade pay <order>.");
    const client = ctx.client();
    const { order } = (await client.call(operation("getOrder"), { path: { id } })) as { order: Record<string, any> };
    if (!order.quote) throw new UsageError(`The order has no quote yet (status: ${order.status}). Submit the order and wait for the quote.`);
    const quoted = order.quote.totalCents as number;
    const given = flag(ctx.args, "total");
    let total = given === undefined ? undefined : Number(given);
    if (total !== undefined && total !== quoted) throw new UsageError(`The quote is ${money(quoted)} (${quoted} cents), not ${money(total)}. Check the quote with summonmade quote ${id}.`);
    if (total === undefined) {
      if (!ctx.json) ctx.note(views.quoteText(order));
      if (bool(ctx.args, "yes") || (await confirm(`Pay ${money(quoted)}?`))) total = quoted;
      else throw new UsageError(`Not confirmed. Run summonmade pay ${id} --total ${quoted} to accept ${money(quoted)}.`);
    }
    const checkout = (await client.call(operation("payOrder"), { path: { id }, json: { totalCents: total } })) as { url: string };
    if (bool(ctx.args, "open")) openBrowser(checkout.url);
    ctx.result(checkout, views.checkout);
  },
});

add({
  words: ["files", "upload"],
  group: "Orders",
  summary: "Upload design files to a draft order; each file gets the automatic check.",
  usage: "<order> <file...>",
  operations: ["uploadFile"],
  flags: [
    ["--part <key>", "The part of the order that the files belong to, such as p1."],
    ["--as <name>", "The file name in the order, for one file."],
  ],
  async run(ctx) {
    const [id, ...paths] = ctx.values;
    if (!id || !paths.length) throw new UsageError("Name the order and the files: summonmade files upload <order> <file...>.");
    const op = operation("uploadFile");
    const as = flag(ctx.args, "as");
    if (as && paths.length > 1) throw new UsageError("--as works with one file.");
    const results: { name: string; check: unknown }[] = [];
    let failed = false;
    for (const path of paths) {
      const name = as ?? basename(path);
      const order = (await ctx.client().call(op, {
        path: { id, name },
        query: { part: flag(ctx.args, "part") },
        bytes: readDesignFile(path),
        contentType: mediaType(name),
      })) as { files?: { name: string; check: { ok: boolean; summary: string; problems: string[]; warnings: string[] } | null }[] };
      const check = order.files?.find((f) => f.name === name)?.check ?? null;
      results.push({ name, check });
      if (check && !check.ok) failed = true;
      if (!ctx.json) {
        ctx.print(`${check ? (check.ok ? green("ok   ") : red("fails")) : dim("sent ")} ${name}${check ? `  ${dim(check.summary)}` : ""}`);
        for (const p of check?.problems ?? []) ctx.print(`      ${red(p)}`);
        for (const w of check?.warnings ?? []) ctx.print(`      ${yellow(w)}`);
      }
    }
    if (ctx.json) ctx.print(JSON.stringify({ order: id, files: results }, null, 2));
    return failed ? 1 : 0;
  },
});

fileCommand(["files", "download"], "Orders", "downloadFile", ["id:order", "name:file"], (p) => p.name);
apiCommand(["files", "delete"], "Orders", "deleteFile", ["id:order", "name:file"], views.order);

apiCommand(["designs", "list"], "Designs", "listDesigns", [], views.designs);
apiCommand(["designs", "create"], "Designs", "createDesign", [], views.design);
apiCommand(["designs", "get"], "Designs", "getDesign", ["id:design"], views.design);
apiCommand(["designs", "update"], "Designs", "updateDesign", ["id:design"], views.design);
apiCommand(["designs", "delete"], "Designs", "deleteDesign", ["id:design"], views.deleted);
apiCommand(["designs", "undo"], "Designs", "undoDesign", ["id:design"], (d) => `${green("Undone:")} ${d.label}\n\n${views.design(d.design)}`);
apiCommand(["designs", "redo"], "Designs", "redoDesign", ["id:design"], (d) => `${green("Done again:")} ${d.label}\n\n${views.design(d.design)}`);
apiCommand(["designs", "order"], "Designs", "orderDesign", ["id:design"], views.designOrder);
fileCommand(["designs", "picture"], "Designs", "getDesignPicture", ["id:design"], (p) => `${p.id}.png`);

apiCommand(["parts", "set"], "Designs", "setPart", ["id:design", "part"], views.designResult);
apiCommand(["parts", "remove"], "Designs", "removePart", ["id:design", "part"], views.design);
fileCommand(["parts", "mesh"], "Designs", "getPartMesh", ["id:design", "part"], (p) => `${p.id}-${p.part}.stl`);
fileCommand(["parts", "picture"], "Designs", "getPartPicture", ["id:design", "part"], (p) => `${p.id}-${p.part}.png`);

{
  const op = operation("setBoard");
  add({
    words: ["boards", "set"],
    group: "Designs",
    summary: op.summary,
    usage: "<design> <part>",
    operations: ["setBoard"],
    flags: [["--kicad <folder|file.kicad_pcb>", "Import a KiCad project: the board, with the schematic and the project file next to the board."], ...flagHelp(op, ["id", "part", "kicad"])],
    async run(ctx) {
      const kicad = flag(ctx.args, "kicad");
      const rest = new Map(ctx.args.flags);
      rest.delete("kicad");
      const input = buildInput(op, ["id", "part"], ctx.values, rest);
      if (kicad) input.json = { ...(input.json as object), kicad: kicadProject(kicad) };
      ctx.result(await ctx.client().call(op, input), views.designResult);
    },
  });
}
apiCommand(["boards", "get"], "Designs", "getBoard", ["id:design", "part"]);
apiCommand(["boards", "edit"], "Designs", "editBoard", ["id:design", "part"], views.designResult);
apiCommand(["boards", "check"], "Designs", "checkBoard", ["id:design", "part"], views.boardReport);
fileCommand(["boards", "look"], "Designs", "getBoardLook", ["id:design", "part"], (p) => `${p.id}-${p.part}-look.png`);

add({
  words: ["api"],
  group: "API",
  summary: "Send any request to the API and print the answer.",
  usage: "<method> <path>",
  flags: [
    ["--data <json|@file|->", "A JSON body."],
    ["--file <path>", "A file as the body (for uploads)."],
    ["--query <name=value>", "A query parameter; repeat the flag for more."],
    ["-o, --out <file>", "Save a file answer."],
  ],
  async run(ctx) {
    const [method, path] = ctx.values;
    if (!method || !path) throw new UsageError("Name the method and the path: summonmade api GET /api/v1/orders.");
    const query = Object.fromEntries(
      flags(ctx.args, "query").map((q) => {
        const at = q.indexOf("=");
        if (at < 1) throw new UsageError(`--query needs name=value, not ${q}.`);
        return [q.slice(0, at), q.slice(at + 1)];
      }),
    );
    const data = flag(ctx.args, "data");
    const file = flag(ctx.args, "file");
    const response = await ctx.client().send(method.toUpperCase(), path, {
      query,
      json: data !== undefined ? JSON.parse(readValue(data)) : undefined,
      bytes: file ? readDesignFile(file) : undefined,
      contentType: file ? mediaType(file) : undefined,
    });
    const type = response.headers.get("Content-Type") ?? "";
    if (type.includes("json")) ctx.print(JSON.stringify(await response.json(), null, 2));
    else {
      const bytes = new Uint8Array(await response.arrayBuffer());
      const out = flag(ctx.args, "out");
      if (out) {
        writeFileSync(out, bytes);
        ctx.print(`Saved ${out}`);
      } else ctx.write(type.startsWith("text/") ? new TextDecoder().decode(bytes) : `${bytes.length} bytes of ${type}; save them with --out <file>.\n`);
    }
  },
});

add({
  words: ["operations"],
  group: "API",
  summary: "List the operations of the API and the command of each.",
  async run(ctx) {
    const rows = operations.map((op) => ({ ...op, command: commands.find((c) => c.operations?.includes(op.id))?.words.join(" ") ?? "api" }));
    ctx.result(
      rows.map(({ id, method, path, summary, command }) => ({ id, method, path, summary, command: `summonmade ${command}` })),
      () =>
        table(rows, [
          { title: "Operation", value: (r) => r.id },
          { title: "Method", value: (r) => r.method },
          { title: "Path", value: (r) => r.path },
          { title: "Command", value: (r) => `summonmade ${r.command}` },
        ]),
    );
  },
});

add({
  words: ["check"],
  group: "Local",
  summary: "Check design files against the standard factory profile: STL, OBJ, textured ZIP, PNG, JPEG, 3MF, STEP, DWG, DXF, Gerber ZIP, ZIP and RAR archives, BOM and placement files (CSV, TSV, XLS, XLSX), PDF. A folder checks every design file in the folder.",
  usage: "<file|folder...>",
  flags: [
    ["--process <id>", "Check model sizes for cnc, sheet-metal or 3d-print."],
    ["--material <name>", "Check the sheet thickness or print dimensions and color for this material."],
  ],
  async run(ctx) {
    if (!ctx.values.length) throw new UsageError("Name files or folders: summonmade check case.stl board.zip.");
    const results = await checkPaths(ctx.values, flag(ctx.args, "material"), flag(ctx.args, "process"));
    ctx.result(results, (rows: typeof results) =>
      rows.length
        ? rows
            .map((r) =>
              [
                `${r.check.ok ? green("ok   ") : red("fails")} ${bold(r.path)}  ${dim(r.check.format)}`,
                `      ${r.check.summary}`,
                ...(r.check.assembly ?? []).map(p => {
                  const fields = [`Row ${p.row}`, p.designator, p.skipped ? "do not place" : "", p.manufacturer, p.mpn, p.value, p.footprint, p.side];
                  if (p.xMm !== undefined) fields.push(`X ${p.xMm} mm`);
                  if (p.yMm !== undefined) fields.push(`Y ${p.yMm} mm`);
                  if (p.rotation !== undefined) fields.push(`${p.rotation}°`);
                  if (p.polarity) fields.push(p.polarity);
                  return "      " + fields.filter(Boolean).join("  ");
                }),
                ...r.check.problems.map((p) => `      ${red(p)}`),
                ...r.check.warnings.map((w) => `      ${yellow(w)}`),
              ].join("\n"),
            )
            .join("\n")
        : dim("No design files found."),
    );
    return results.some((r) => !r.check.ok) ? 1 : 0;
  },
});

add({
  words: ["files", "list"],
  group: "Local",
  summary: "List the design files in a folder: meshes, STEP, DWG, DXF, Gerber, BOM, KiCad and board files.",
  usage: "[folder]",
  async run(ctx) {
    const folder = ctx.values[0] ?? ".";
    ctx.result(designFiles(folder), (rows: DesignFile[]) =>
      table(rows, [
        { title: "File", value: (f) => f.path },
        { title: "Kind", value: (f) => f.kind },
        { title: "Size", value: (f) => `${Math.ceil(f.bytes / 1024)} KB` },
      ], "No design files in this folder."),
    );
  },
});

add({
  words: ["profile"],
  group: "Local",
  summary: "Show the rules of the standard factory profile. Words filter the rules by id or title.",
  usage: "[words...]",
  flags: [["--process <id>", "Only the rules of one process: pcb, pcb-assembly, 3d-print, cnc, sheet-metal."]],
  async run(ctx) {
    const rules = profileRules(ctx.values.join(" "), flag(ctx.args, "process"));
    const info = profileInfo();
    ctx.result({ profile: info, rules }, () =>
      [
        `${bold(info.title)} ${dim(info.version)}  ${dim(`${rules.length} of ${info.rules} rules`)}`,
        "",
        table(rules, [
          { title: "Rule", value: (r) => r.id },
          { title: "Kind", value: (r) => (r.kind === "limit" ? r.kind : dim(r.kind)) },
          { title: "Value", value: (r) => ruleValue(r) },
          { title: "When", value: (r) => ruleWhen(r) || dim("always") },
          { title: "Title", value: (r) => r.title },
        ], "No rule matches."),
      ].join("\n"),
    );
  },
});

add({
  words: ["board", "check"],
  group: "Local",
  summary: "Check a board against the standard factory profile: a KiCad .kicad_pcb, a .board.json or Circuit JSON.",
  usage: "<board>",
  async run(ctx) {
    const [file] = ctx.values;
    if (!file) throw new UsageError("Name the board: summonmade board check board.kicad_pcb.");
    const report = await checkBoard(file);
    ctx.result(report, (r: typeof report) =>
      [`${bold(r.board)}  ${r.passed ? green("passes") : red("fails")}  ${dim(`${r.counts.error} errors, ${r.counts.warning} warnings, ${r.profile}`)}`, "", views.boardFindings(r.findings)].join("\n"),
    );
    return report.passed ? 0 : 1;
  },
});

add({
  words: ["board", "export"],
  group: "Local",
  summary: "Write the files of a board: Gerber and drill files (and a zip), BOM, pick and place, KiCad files.",
  usage: "<board>",
  flags: [["--out <folder>", "The folder for the files; <board>-files next to the board by default."]],
  async run(ctx) {
    const [file] = ctx.values;
    if (!file) throw new UsageError("Name the board: summonmade board export board.kicad_pcb.");
    const result = await exportBoard(file, flag(ctx.args, "out"));
    ctx.result(result, (r: typeof result) =>
      [`${green("Wrote")} ${r.files.length} files to ${r.folder}`, ...r.steps.filter((s) => s.error).map((s) => `${red("failed")} ${s.name}: ${s.error}`)].join("\n"),
    );
    return result.steps.some((s) => s.error) ? 1 : 0;
  },
});

for (const kind of ["erc", "drc"] as const)
  add({
    words: ["kicad", kind],
    group: "Local",
    summary: kind === "erc" ? "Run the electrical rule check of KiCad on a schematic (needs KiCad 8 or newer)." : "Run the design rule check of KiCad on a board, with schematic parity (needs KiCad 8 or newer). A KiCad release with the zone refill option refills the zones first.",
    usage: kind === "erc" ? "<file.kicad_sch>" : "<file.kicad_pcb>",
    async run(ctx) {
      const [file] = ctx.values;
      if (!file) throw new UsageError(`Name the file: summonmade kicad ${kind} ${kind === "erc" ? "board.kicad_sch" : "board.kicad_pcb"}.`);
      const report = kicadCheck(kind, file);
      ctx.result(report, (r: typeof report) =>
        [
          `${bold(basename(r.file))}  ${r.passed ? green("passes") : red("fails")}  ${dim(`${r.errors} errors, ${r.warnings} warnings, KiCad ${r.kicad}`)}`,
          ...r.violations.map((v) => `${status(v.severity)}  ${v.description}${v.items.length ? dim(`  ${v.items.join("; ")}`) : ""}`),
        ].join("\n"),
      );
      return report.passed ? 0 : 1;
    },
  });

add({
  words: ["kicad", "rules"],
  group: "Local",
  summary: "Write a KiCad custom design rules file (.kicad_dru) with the limits of the standard factory profile for the copper layers, copper and thickness of a board. The design rule check of KiCad then tests the factory limits.",
  usage: "<file.kicad_pcb>",
  flags: [
    ["--out <file>", "The rules file; <board>.kicad_dru next to the board by default, which KiCad reads."],
    ["--force", "Replace a rules file that the Workbench did not write."],
  ],
  async run(ctx) {
    const [file] = ctx.values;
    if (!file) throw new UsageError("Name the board: summonmade kicad rules board.kicad_pcb.");
    const result = await writeKicadRules(file, flag(ctx.args, "out"), bool(ctx.args, "force"));
    ctx.result(result, (r: typeof result) =>
      [
        `${green("Wrote")} ${r.rules} rules of the factory profile ${r.profile} to ${r.file}`,
        dim(`For ${r.context.layers} copper layers, ${r.context.copperOz} oz copper, ${r.context.thicknessMm} mm board. Run summonmade kicad drc, or Inspect > Design Rules Checker in KiCad.`),
      ].join("\n"),
    );
  },
});

add({
  words: ["mcp"],
  group: "Agents",
  summary: "Start the local MCP server on standard input and output, for Claude Code, Codex, Cursor and other agents.",
  async run(ctx) {
    const { serve } = await import("./mcp");
    await serve({ url: ctx.url, apiKey: ctx.apiKey, agent: ctx.agent });
  },
});

export { commands };

export function findCommand(words: string[]): { command: Command; rest: string[] } | undefined {
  const sorted = [...commands].sort((a, b) => b.words.length - a.words.length);
  for (const command of sorted) if (command.words.every((w, i) => words[i] === w)) return { command, rest: words.slice(command.words.length) };
  return undefined;
}
