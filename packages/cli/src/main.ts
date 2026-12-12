import { readValue } from "./api-input";
import { type Args, bool, flag, parseArgs, UsageError } from "./args";
import { AuthError } from "./auth";
import { ApiError, Client } from "./client";
import { type Command, commands, type Ctx, findCommand } from "./commands";
import { bold, dim, plain, red, setColor } from "./output";
import { apiVersion } from "./spec";
import { version as VERSION } from "../package.json";

export const GLOBAL_FLAGS: [string, string][] = [
  ["--json", "Print JSON for scripts and agents."],
  ["--url <address>", "The API address; https://summonmade.com by default (or SUMMONMADE_API_URL)."],
  ["--api-key <key>", "Use this API key (or SUMMONMADE_API_KEY) instead of the saved sign-in."],
  ["--agent <name>", "The name that order events show for changes (or SUMMONMADE_AGENT)."],
  ["--no-color", "Print without colors (or NO_COLOR)."],
  ["-q, --quiet", "Print no notes, only results."],
  ["-h, --help", "Show help."],
  ["-v, --version", "Show the version."],
];
const GLOBAL_NAMES = ["json", "url", "api-key", "agent", "color", "quiet", "help", "version"];

export const GROUPS = ["Sign-in", "Orders", "Designs", "Keys and webhooks", "Local", "Agents", "API"];

const pad = (rows: [string, string][]) => {
  const width = Math.min(34, Math.max(...rows.map(([left]) => left.length)));
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${dim(right)}`).join("\n");
};

const usageOf = (c: Command) => `summonmade ${c.words.join(" ")}${c.usage ? ` ${c.usage}` : ""}`;

function mainHelp(): string {
  const sections = GROUPS.map((group) => {
    const rows = commands.filter((c) => c.group === group).map((c) => [`${c.words.join(" ")}${c.usage ? ` ${c.usage}` : ""}`, firstSentence(c.summary)] as [string, string]);
    return rows.length ? `${bold(group)}\n${pad(rows)}` : "";
  }).filter(Boolean);
  return [
    `${bold("summonmade")} ${dim(VERSION)}  Order custom hardware from the terminal, and check design files on this computer.`,
    "",
    `${bold("Usage")}  summonmade <command> [values] [flags]`,
    "",
    ...sections.flatMap((s) => [s, ""]),
    `${bold("Global flags")}\n${pad(GLOBAL_FLAGS)}`,
    "",
    dim("Run summonmade <command> --help for the flags of a command. Docs: https://summonmade.com/docs/cli/"),
  ].join("\n");
}

const firstSentence = (text: string) => /^.*?\.(?=\s|$)/.exec(text)?.[0] ?? text;

function commandHelp(c: Command): string {
  return [
    `${bold("Usage")}  ${usageOf(c)} [flags]`,
    "",
    c.summary,
    ...(c.flags?.length ? ["", bold("Flags"), pad(c.flags)] : []),
    ...(c.operations?.length ? ["", dim(`API: ${c.operations.join(", ")}`)] : []),
  ].join("\n");
}

function groupHelp(word: string): string | undefined {
  const found = commands.filter((c) => c.words[0] === word);
  if (!found.length) return undefined;
  return [`${bold("Commands")}`, pad(found.map((c) => [`${c.words.join(" ")}${c.usage ? ` ${c.usage}` : ""}`, firstSentence(c.summary)]))].join("\n");
}

/** Returns the exit code: 0 done, 1 a check failed or the API refused, 2 a usage error, 3 `orders wait` timed out. */
export async function main(argv: string[]): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`${red("Error:")} ${(error as Error).message}\n`);
    return 2;
  }
  const json = bool(args, "json");
  setColor(args.flags.has("color") ? bool(args, "color") : undefined);
  const quiet = bool(args, "quiet");
  const print = (text: string) => process.stdout.write(`${text}\n`);

  if (bool(args, "version")) {
    print(json ? JSON.stringify({ version: VERSION, api: apiVersion, node: process.versions.node }) : `summonmade ${VERSION} (API ${apiVersion}, Node.js ${process.versions.node})`);
    return 0;
  }
  const words = args.positional[0] === "help" ? args.positional.slice(1) : args.positional;
  const help = bool(args, "help") || args.positional[0] === "help";
  const found = findCommand(words);
  if (!found) {
    if (!words.length) {
      print(mainHelp());
      return 0;
    }
    const group = groupHelp(words[0]);
    if (group && (help || words.length === 1)) {
      print(group);
      return help ? 0 : 2;
    }
    process.stderr.write(`${red("Error:")} Unknown command ${words.join(" ")}. Run summonmade --help for the commands.\n`);
    return 2;
  }
  if (help) {
    print(commandHelp(found.command));
    return 0;
  }

  const own = new Map(args.flags);
  for (const name of GLOBAL_NAMES) own.delete(name);
  const url = flag(args, "url");
  const apiKeyFlag = flag(args, "api-key");
  let client: Client | undefined;
  const ctx: Ctx = {
    args: { positional: args.positional, flags: own },
    values: found.rest,
    json,
    url,
    agent: flag(args, "agent"),
    client: () => {
      client ??= new Client({ url, apiKey: ctx.apiKey, agent: ctx.agent ?? process.env.SUMMONMADE_AGENT });
      return client;
    },
    print,
    write: (data) => process.stdout.write(data),
    note: (text) => {
      if (!quiet) process.stderr.write(`${text}\n`);
    },
    result: (data, view) => {
      if (json) print(JSON.stringify(data, null, 2));
      else print(view ? view(data) : plain(data));
    },
  };
  try {
    if (apiKeyFlag !== undefined) {
      ctx.apiKey = readValue(apiKeyFlag).trim();
      if (!ctx.apiKey) throw new UsageError("The API key is empty. Give a key or omit --api-key.");
    }
    return (await found.command.run(ctx)) ?? 0;
  } catch (error) {
    return report(error, json, found.command);
  }
}

function report(error: unknown, json: boolean, command: Command): number {
  const usage = error instanceof UsageError;
  const message = error instanceof Error ? error.message : String(error);
  if (json) {
    const body = error instanceof ApiError ? { message, status: error.status, problem: error.body } : { message };
    process.stdout.write(`${JSON.stringify({ error: body }, null, 2)}\n`);
  } else {
    process.stderr.write(`${red("Error:")} ${message}\n`);
    if (usage) process.stderr.write(`${dim(`Usage: ${usageOf(command)}. Run summonmade ${command.words.join(" ")} --help for the flags.`)}\n`);
    else if (!(error instanceof ApiError) && !(error instanceof AuthError) && process.env.SUMMONMADE_DEBUG && error instanceof Error) process.stderr.write(`${error.stack}\n`);
  }
  return usage ? 2 : 1;
}
