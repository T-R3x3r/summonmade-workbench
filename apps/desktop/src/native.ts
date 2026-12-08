import { invoke, isTauri } from "@tauri-apps/api/core";

/**
 * The commands of the Rust side of the app (src-tauri/src/lib.rs): files on this computer. The web
 * view has no other access to the disk, and the commands work only inside the open folder.
 */

export type FileKind = "mesh" | "step" | "dxf" | "gerber" | "bom" | "pdf" | "kicad-board" | "kicad-schematic" | "board";

export interface DesignFile {
  /** The absolute path. */
  path: string;
  /** The path from the open folder, with forward slashes. */
  rel: string;
  name: string;
  kind: FileKind;
  bytes: number;
}

export const inApp = () => isTauri();

export const listDesignFiles = (folder: string) => invoke<DesignFile[]>("list_design_files", { folder });

export async function readBytes(path: string): Promise<Uint8Array> {
  return new Uint8Array(await invoke<ArrayBuffer>("read_file", { path }));
}

export const readText = (path: string) => invoke<string>("read_text", { path });

/** The text of a file, or undefined when the file does not exist. */
export const readTextIfExists = (path: string) => invoke<string | null>("read_text_if_exists", { path }).then((t) => t ?? undefined);

/** Opens the folder named on the command line of the app, if any. */
export const startFolder = () => invoke<string | null>("start_folder").then((f) => f ?? undefined);

/** Opens a folder that the person picks in the folder dialog; undefined when the dialog closes. */
export const pickFolder = () => invoke<string | null>("pick_folder").then((f) => f ?? undefined);

/** Opens a folder from the list of recent folders. */
export const openRecent = (folder: string) => invoke<string>("open_recent", { folder });

/** The folders that the person opened before, the newest first. */
export const recentFolders = () => invoke<string[]>("recent_folders");

export const writeText = (path: string, text: string) => invoke<void>("write_text", { path, text });

export const writeBytes = (path: string, data: Uint8Array) => invoke<void>("write_bytes", { path, data: Array.from(data) });

/** Joins a folder and a relative path with the separator of the folder. */
export function joinPath(folder: string, rel: string) {
  const sep = folder.includes("\\") ? "\\" : "/";
  return `${folder.replace(/[\\/]+$/, "")}${sep}${rel.split("/").join(sep)}`;
}

export const parentOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "");
export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;
