type FileKind = "mesh" | "step" | "dxf" | "gerber" | "bom" | "pdf" | "kicad-board" | "kicad-schematic" | "board" | "guide";

export interface DesignFile {
  path: string;
  /** From the open folder, with forward slashes. */
  rel: string;
  name: string;
  kind: FileKind;
  bytes: number;
}

interface Reader {
  startFolder(): Promise<string | undefined>;
  listDesignFiles(folder: string): Promise<DesignFile[]>;
  readBytes(path: string): Promise<Uint8Array>;
  readText(path: string): Promise<string>;
  readTextIfExists(path: string): Promise<string | undefined>;
}

export interface DesktopHost extends Reader {
  kind: "desktop";
  pickFolder(): Promise<string | undefined>;
  openRecent(folder: string): Promise<string>;
  recentFolders(): Promise<string[]>;
  writeText(path: string, text: string): Promise<void>;
  writeBytes(path: string, data: Uint8Array): Promise<void>;
  openUrl(url: string): Promise<void>;
  reveal(path: string): Promise<void>;
}

export interface WebHost extends Reader {
  kind: "web";
}

export type Host = DesktopHost | WebHost;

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

export function joinPath(folder: string, rel: string) {
  const sep = folder.includes("\\") ? "\\" : "/";
  return `${folder.replace(/[\\/]+$/, "")}${sep}${rel.split("/").join(sep)}`;
}

export const parentOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "");
export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;
