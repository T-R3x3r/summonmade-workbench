import { baseName, type DesignFile, kindOf, type WebHost } from "./host";

export function webHost(folder: string): WebHost {
  const base = folder.replace(/\/+$/, "");
  let list: Promise<Map<string, number>> | undefined;
  const files = () =>
    (list ??= fetch(`${base}/files.json`, { redirect: "error" }).then(async (response) => {
      if (!response.ok) throw new Error(`The folder ${base} has no list of files (HTTP ${response.status}). Reload the page.`);
      const data = (await response.json()) as { files: { path: string; bytes: number }[] };
      const paths = new Map<string, number>();
      for (const { path, bytes } of data.files) {
        if (typeof path !== "string" || path.includes("\\") || path.split("/").some((part) => !part || part === "." || part === "..")) {
          throw new Error("The folder lists an invalid file path. Check files.json and reload the page.");
        }
        paths.set(path, bytes);
      }
      return paths;
    }));

  const blobs = new Map<string, Promise<Blob | undefined>>();
  const fetchFile = async (rel: string) => {
    if (!(await files()).has(rel)) return undefined;
    const response = await fetch(`${base}/${rel.split("/").map(encodeURIComponent).join("/")}`, { redirect: "error" });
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
