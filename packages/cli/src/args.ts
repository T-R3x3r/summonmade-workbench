const BOOLEAN_FLAGS = new Set([
  "json",
  "help",
  "version",
  "yes",
  "open",
  "color",
  "quiet",
  "force",
]);

const SHORT: Record<string, string> = { h: "help", v: "version", o: "out", y: "yes", q: "quiet" };

export interface Args {
  positional: string[];
  flags: Map<string, string[] | boolean>;
}

export class UsageError extends Error {}

export function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const flags = new Map<string, string[] | boolean>();
  const add = (name: string, value: string) => {
    const current = flags.get(name);
    flags.set(name, Array.isArray(current) ? [...current, value] : [value]);
  };
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    if (word === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    const long = /^--([a-zA-Z][\w-]*)(?:=(.*))?$/s.exec(word);
    const short = /^-([a-zA-Z])$/.exec(word);
    if (!long && !short) {
      positional.push(word);
      continue;
    }
    let name = long ? long[1] : SHORT[short![1]];
    if (!name) throw new UsageError(`Unknown flag ${word}.`);
    const inline = long?.[2];
    if (BOOLEAN_FLAGS.has(name) || (name.startsWith("no-") && BOOLEAN_FLAGS.has(name.slice(3)))) {
      let value = true;
      if (name.startsWith("no-")) {
        name = name.slice(3);
        value = false;
      }
      if (inline !== undefined) value = !/^(false|0|no)$/i.test(inline);
      flags.set(name, value);
      continue;
    }
    if (inline !== undefined) {
      add(name, inline);
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || (next.startsWith("--") && next.length > 2)) throw new UsageError(`The flag --${name} needs a value.`);
    add(name, next);
    i++;
  }
  return { positional, flags };
}

export function flag(args: Args, name: string): string | undefined {
  const value = args.flags.get(name);
  return Array.isArray(value) ? value[value.length - 1] : undefined;
}

export function flags(args: Args, name: string): string[] {
  const value = args.flags.get(name);
  return Array.isArray(value) ? value : [];
}

export const bool = (args: Args, name: string) => args.flags.get(name) === true;
