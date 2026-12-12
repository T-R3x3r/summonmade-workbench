export function findNames(text: string): { index: number; length: number }[];
export function neutralNamesEsbuild(): { name: string; setup(build: unknown): void };
export function neutralNamesVite(options?: { ownCode?: boolean }): { name: string; transform(code: string, id: string): { code: string; map: null } | null; generateBundle(options: unknown, bundle: Record<string, unknown>): void };
export function checkFolder(dir: string): string[];
