/**
 * Where the files of the Workbench come from. The desktop app reads and writes a folder on this
 * computer through its Rust side (native.ts). A web page shows a folder that a website serves, and
 * only reads it (web.ts).
 */

export type FileKind = "mesh" | "step" | "dxf" | "gerber" | "bom" | "pdf" | "kicad-board" | "kicad-schematic" | "board" | "guide";

export interface DesignFile {
  /** The path that the host reads: an absolute path on the desktop, an address on the web. */
  path: string;
  /** The path from the open folder, with forward slashes. */
  rel: string;
  name: string;
  kind: FileKind;
  bytes: number;
}

interface Reader {
  /** The folder to open at the start, if any. */
  startFolder(): Promise<string | undefined>;
  listDesignFiles(folder: string): Promise<DesignFile[]>;
  readBytes(path: string): Promise<Uint8Array>;
  readText(path: string): Promise<string>;
  /** The text of a file, or undefined when the file does not exist. */
  readTextIfExists(path: string): Promise<string | undefined>;
}

export interface DesktopHost extends Reader {
  kind: "desktop";
  /** A folder that the person picks in the folder dialog; undefined when the dialog closes. */
  pickFolder(): Promise<string | undefined>;
  openRecent(folder: string): Promise<string>;
  /** The folders that the person opened before, the newest first. */
  recentFolders(): Promise<string[]>;
  writeText(path: string, text: string): Promise<void>;
  writeBytes(path: string, data: Uint8Array): Promise<void>;
  openUrl(url: string): Promise<void>;
  /** Shows the file in the file manager of the system. */
  reveal(path: string): Promise<void>;
}

export interface WebHost extends Reader {
  kind: "web";
}

export type Host = DesktopHost | WebHost;

/** The kind of a design file by its name, or undefined for other files. The Rust side has the same list (kind_of in src-tauri/src/lib.rs). */
export function kindOf(name: string): FileKind | undefined {
  const lower = name.toLowerCase();
  if (lower.endsWith(".board.json") || lower.endsWith(".circuit.json")) return "board";
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";
  switch (ext) {
    case "stl":
    case "3mf":
      return "mesh";
    case "step":
    case "stp":
      return "step";
    case "dxf":
      return "dxf";
    case "zip":
      return "gerber";
    case "csv":
      return "bom";
    case "pdf":
      return "pdf";
    case "kicad_pcb":
      return "kicad-board";
    case "kicad_sch":
      return "kicad-schematic";
    case "md":
      return "guide";
    default:
      return undefined;
  }
}

/** Joins a folder and a relative path with the separator of the folder. */
export function joinPath(folder: string, rel: string) {
  const sep = folder.includes("\\") ? "\\" : "/";
  return `${folder.replace(/[\\/]+$/, "")}${sep}${rel.split("/").join(sep)}`;
}

export const parentOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "");
export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;
