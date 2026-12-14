export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  offset: number;
}

export class ZipError extends Error {}

const maxZipEntries = 2_000;

export const maxUnpackedBytes = 64 * 1024 * 1024;

/** The unpacked bytes that all reads of one archive share, so that a zip bomb cannot fill the memory. */
interface UnpackBudget {
  left: number;
}

export const unpackBudget = (): UnpackBudget => ({ left: maxUnpackedBytes });

const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

/** Folders are left out. Entries that overlap, or point past the end of the file, are refused. */
export function zipEntries(bytes: Uint8Array): ZipEntry[] {
  return zipDirectory(bytes).entries;
}

export function zipDirectory(bytes: Uint8Array) {
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65_557); at--) {
    if (u32(bytes, at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new ZipError("The file is not a zip archive, or it is damaged.");
  const count = u16(bytes, end + 10);
  const directory = u32(bytes, end + 16);
  let at = directory;
  if (count === 0xffff || at === 0xffffffff) throw new ZipError("The zip uses the ZIP64 format. Make a normal zip of the files.");
  if (count > maxZipEntries)
    throw new ZipError(`The zip holds ${count.toLocaleString("en")} files. Summonmade reads at most ${maxZipEntries.toLocaleString("en")} files from one zip; put only the files of the design in the zip.`);
  if (directory + u32(bytes, end + 12) !== end || end + 22 + u16(bytes, end + 20) !== bytes.length)
    throw new ZipError("The ZIP directory is damaged. Make a new ZIP from the original files.");
  const entries: ZipEntry[] = [];
  const ranges: [number, number, string][] = [];
  let mismatch = false;
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50) throw new ZipError("The zip's list of files is damaged.");
    const flags = u16(bytes, at + 8);
    const nameLength = u16(bytes, at + 28);
    const next = at + 46 + nameLength + u16(bytes, at + 30) + u16(bytes, at + 32);
    if (next > end) throw new ZipError("The zip's list of files is damaged.");
    if (!nameLength || nameLength > 1024) throw new ZipError("A ZIP entry has a missing or long name. Use names of 1 to 1,024 bytes.");
    const raw = bytes.subarray(at + 46, at + 46 + nameLength);
    const name = decoder.decode(raw);
    const local = u32(bytes, at + 42);
    const size = u32(bytes, at + 24);
    const compressedSize = u32(bytes, at + 20);
    const method = u16(bytes, at + 10);
    if (compressedSize === 0xffffffff || size === 0xffffffff || local === 0xffffffff)
      throw new ZipError("The zip uses the ZIP64 format. Make a normal zip of the files.");
    if (local + 30 > directory || u32(bytes, local) !== 0x04034b50) throw new ZipError(`The zip entry ${name} is damaged: it points past the end of the file.`);
    if (/(^\/|\\|:|[\x00-\x1f]|(^|\/)\.\. *(\/|$))/.test(name))
      throw new ZipError("The ZIP contains an unsafe path. Use relative paths without backslashes or parent folders.");
    if ((flags | u16(bytes, local + 6)) & 1) throw new ZipError(name + " is encrypted. Make the zip without a password.");
    if (nameLength !== u16(bytes, local + 26) || !raw.every((byte, j) => byte === bytes[local + 30 + j]) || method !== u16(bytes, local + 8))
      mismatch = true;
    const dataEnd = local + 30 + nameLength + u16(bytes, local + 28) + compressedSize;
    if (dataEnd > directory) throw new ZipError(`The zip entry ${name} is damaged: its data goes past the end of the file.`);
    ranges.push([local, dataEnd, name]);
    if (!name.endsWith("/")) entries.push({ name, method, compressedSize, size, offset: local });
    else if (size) throw new ZipError("A ZIP folder contains file data. Make a new ZIP from the original files.");
    at = next;
  }
  if (at !== end) throw new ZipError("The ZIP file count is incorrect. Make a new ZIP from the original files.");
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i][0] < ranges[i - 1][1])
      throw new ZipError(`The zip entries ${ranges[i - 1][2]} and ${ranges[i][2]} share their data. Make a new zip of the files.`);
  }
  if (mismatch) throw new ZipError("The ZIP headers disagree. Make a new ZIP from the original files.");
  return { entries, count };
}

/** The compressed data of an entry. */
function entryData(bytes: Uint8Array, entry: ZipEntry) {
  const local = entry.offset;
  if (local + 30 > bytes.length || u32(bytes, local) !== 0x04034b50) throw new ZipError(`The zip entry ${entry.name} is damaged.`);
  const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
  if (start + entry.compressedSize > bytes.length) throw new ZipError(`The zip entry ${entry.name} is damaged: its data goes past the end of the file.`);
  if (entry.method !== 0 && entry.method !== 8) throw new ZipError(`${entry.name} uses a compression method that is not supported (${entry.method}).`);
  return bytes.subarray(start, start + entry.compressedSize);
}

const inflate = (data: Uint8Array) => new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();

/** At most `limit` bytes after inflating; the budget counts the unpacked bytes. */
export async function zipRead(bytes: Uint8Array, entry: ZipEntry, limit = maxUnpackedBytes, budget?: UnpackBudget): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const total = await readChunks(bytes, entry, limit, budget, chunks);
  return chunks.length === 1 ? chunks[0] : join(chunks, total);
}

export async function verifyEntry(bytes: Uint8Array, entry: ZipEntry, budget: UnpackBudget) {
  const size = await readChunks(bytes, entry, entry.size, budget);
  if (size !== entry.size) throw new ZipError("A ZIP entry has the wrong size. Make a new ZIP from the original files.");
}

async function readChunks(bytes: Uint8Array, entry: ZipEntry, limit: number, budget?: UnpackBudget, chunks?: Uint8Array[]) {
  const data = entryData(bytes, entry);
  const allowed = budget ? Math.min(limit, budget.left) : limit;
  const tooLarge = () =>
    !chunks ? new ZipError("A ZIP entry has the wrong size. Make a new ZIP from the original files.") :
    budget && budget.left < limit
      ? new ZipError(`The files in the zip are larger than ${megabytes(maxUnpackedBytes)} together when unpacked. Put fewer or smaller files in the zip.`)
      : new ZipError(`${entry.name} is larger than ${megabytes(limit)} when unpacked.`);
  if (entry.method === 0) {
    if (data.length > allowed) throw tooLarge();
    if (budget) budget.left -= data.length;
    chunks?.push(data);
    return data.length;
  }
  const reader = inflate(data);
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > allowed) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks?.push(value);
  }
  if (budget) budget.left -= total;
  return total;
}

/** The first `length` bytes or fewer; the read stops there, and the budget counts only what was unpacked. */
export async function zipReadStart(bytes: Uint8Array, entry: ZipEntry, length: number, budget?: UnpackBudget): Promise<Uint8Array> {
  const data = entryData(bytes, entry);
  if (entry.method === 0) return data.subarray(0, length);
  const reader = inflate(data);
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < length) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    chunks.push(value);
  }
  if (total >= length) await reader.cancel();
  if (budget) {
    if (total > budget.left)
      throw new ZipError(`The files in the zip are larger than ${megabytes(maxUnpackedBytes)} together when unpacked. Put fewer or smaller files in the zip.`);
    budget.left -= total;
  }
  return join(chunks, total).subarray(0, length);
}

function join(chunks: Uint8Array[], total: number) {
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
