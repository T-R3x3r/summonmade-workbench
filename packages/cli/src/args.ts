/**
 * A small parser of command-line arguments, without dependencies.
 *
 * - `--name value` and `--name=value` give a value; a flag given twice keeps both values.
 * - A flag in `BOOLEAN_FLAGS` takes no value: `--json` is true, `--no-json` is false.
 * - `--` ends the flags; every later word is a positional argument.
 * - Short forms: -h (help), -v (version), -o (out), -y (yes), -q (quiet).
 */

export const BOOLEAN_FLAGS = new Set([
  "json",
  "help",
  "version",
  "yes",
  "open",
  "color",
  "quiet",
  "browser",
  "wait",
  "force",
  "fresh",
  "all",
  "details",
]);

const SHORT: Record<string, string> = { h: "help", v: "version", o: "out", y: "yes", q: "quiet" };

export interface Args {
  /** Positional arguments: the command words, then the values. */
  positional: string[];
  /** Flags by name, without the dashes. */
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

/** The last value of a flag, or undefined. */
export function flag(args: Args, name: string): string | undefined {
  const value = args.flags.get(name);
  return Array.isArray(value) ? value[value.length - 1] : undefined;
}

/** Every value of a flag that can repeat. */
export function flags(args: Args, name: string): string[] {
  const value = args.flags.get(name);
  return Array.isArray(value) ? value : [];
}

export function bool(args: Args, name: string, fallback = false): boolean {
  const value = args.flags.get(name);
  return typeof value === "boolean" ? value : fallback;
}
