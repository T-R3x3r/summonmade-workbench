/** The places of the supplier names in a text, without the places inside long runs of Base64 data. */
export function findNames(text: string): { index: number; length: number }[];
/** The file with the supplier names replaced, or undefined when the file holds no name to replace. */
export function neutralizeSource(code: string, fileName?: string): string | undefined;
/** An esbuild plugin that removes the supplier names from the installed packages that a build loads. */
export function neutralNamesEsbuild(): { name: string; setup(build: unknown): void };
/** A Vite plugin that removes the supplier names from installed packages and checks the output files. */
export function neutralNamesVite(options?: { ownCode?: boolean }): { name: string; transform(code: string, id: string): { code: string; map: null } | null; generateBundle(options: unknown, bundle: Record<string, unknown>): void };
/** The places of the supplier names in the files of a folder, as "file:line". */
export function checkFolder(dir: string): string[];
