import { invoke } from "@tauri-apps/api/core";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import type { DesignFile, DesktopHost } from "./host";

/**
 * The commands of the Rust side of the app (src-tauri/src/lib.rs): files on this computer. The web
 * view has no other access to the disk, and the commands work only inside the open folder.
 */
export const desktopHost: DesktopHost = {
  kind: "desktop",
  /** The folder named on the command line of the app, if any. */
  startFolder: () => invoke<string | null>("start_folder").then((f) => f ?? undefined),
  pickFolder: () => invoke<string | null>("pick_folder").then((f) => f ?? undefined),
  openRecent: (folder) => invoke<string>("open_recent", { folder }),
  recentFolders: () => invoke<string[]>("recent_folders"),
  listDesignFiles: (folder) => invoke<DesignFile[]>("list_design_files", { folder }),
  readBytes: async (path) => new Uint8Array(await invoke<ArrayBuffer>("read_file", { path })),
  readText: (path) => invoke<string>("read_text", { path }),
  readTextIfExists: (path) => invoke<string | null>("read_text_if_exists", { path }).then((t) => t ?? undefined),
  writeText: (path, text) => invoke<void>("write_text", { path, text }),
  writeBytes: (path, data) => invoke<void>("write_bytes", { path, data: Array.from(data) }),
  openUrl: (url) => openUrl(url),
  reveal: (path) => revealItemInDir(path),
};
