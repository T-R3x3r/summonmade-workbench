import { baseName, type DesignFile, kindOf, type WebHost } from "./host";

/**
 * A folder that a website serves, read-only. Next to the files, the folder holds files.json, the
 * list of its files: {"files": [{"path": "electronics/board.kicad_pcb", "bytes": 1249514}]}. The
 * host reads only the files in that list, so a missing file is known without a request.
 */
export function webHost(folder: string): WebHost {
  const base = folder.replace(/\/+$/, "");
  let list: Promise<Map<string, number>> | undefined;
  const files = () =>
    (list ??= fetch(`${base}/files.json`).then(async (response) => {
      if (!response.ok) throw new Error(`The folder ${base} has no list of files (HTTP ${response.status}). Reload the page.`);
      const data = (await response.json()) as { files: { path: string; bytes: number }[] };
      return new Map(data.files.map((f) => [f.path, f.bytes]));
    }));

  /**
   * The content of a file of the folder, or undefined when the folder has no such file. The folder
   * never changes, so each file is fetched once and kept; a failed fetch is tried again next time.
   */
  const blobs = new Map<string, Promise<Blob | undefined>>();
  const fetchFile = async (rel: string) => {
    if (!(await files()).has(rel)) return undefined;
    const response = await fetch(`${base}/${rel.split("/").map(encodeURIComponent).join("/")}`);
    if (!response.ok) throw new Error(`${rel} could not be read (HTTP ${response.status}). Reload the page.`);
    return response.blob();
  };
  const blobOf = (path: string) => {
    const rel = path.startsWith(`${base}/`) ? path.slice(base.length + 1) : "";
    let blob = blobs.get(rel);
    if (!blob) {
      blob = fetchFile(rel);
      blobs.set(rel, blob);
      blob.catch(() => blobs.delete(rel));
    }
    return blob;
  };
  const read = async (path: string) => {
    const blob = await blobOf(path);
    if (!blob) throw new Error(`${baseName(path)} is not in this folder.`);
    return blob;
  };

  return {
    kind: "web",
    startFolder: async () => base,
    listDesignFiles: async () => {
      const found: DesignFile[] = [];
      for (const [rel, bytes] of [...(await files())].sort(([a], [b]) => a.localeCompare(b))) {
        const name = baseName(rel);
        const kind = kindOf(name);
        if (kind) found.push({ path: `${base}/${rel}`, rel, name, kind, bytes });
      }
      return found;
    },
    readBytes: async (path) => new Uint8Array(await (await read(path)).arrayBuffer()),
    readText: async (path) => (await read(path)).text(),
    readTextIfExists: async (path) => (await blobOf(path))?.text(),
  };
}
