/** The version of the CLI; the build replaces the value with the version in package.json. */
declare const __SUMMONMADE_VERSION__: string | undefined;

export const VERSION = typeof __SUMMONMADE_VERSION__ === "string" ? __SUMMONMADE_VERSION__ : "0.0.0-dev";
