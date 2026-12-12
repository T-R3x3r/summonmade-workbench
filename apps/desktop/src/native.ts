import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { DesignFile, DesktopHost } from "./host";

const writeFile = (path: string, data: string | number[]) => invoke<void>("write_file", { path, data });

export const desktopHost: DesktopHost = {
  kind: "desktop",
  startFolder: () => invoke<string | null>("start_folder").then((f) => f ?? undefined),
  pickFolder: () => invoke<string | null>("pick_folder").then((f) => f ?? undefined),
  openRecent: (folder) => invoke<string>("open_recent", { folder }),
  recentFolders: () => invoke<string[]>("recent_folders"),
  listDesignFiles: (folder) => invoke<DesignFile[]>("list_design_files", { folder }),
  readBytes: async (path) => new Uint8Array(await invoke<ArrayBuffer>("read_file", { path })),
  readText: (path) => invoke<string>("read_text", { path }),
  readTextIfExists: (path) => invoke<string | null>("read_text_if_exists", { path }).then((t) => t ?? undefined),
  writeText: writeFile,
  writeBytes: (path, data) => writeFile(path, Array.from(data)),
  openUrl: (url) => openUrl(url),
  reveal: (path) => invoke<void>("reveal", { path }),
};
