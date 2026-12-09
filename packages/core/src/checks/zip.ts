/**
 * A small reader for zip archives: the central directory, and one entry at a time inflated with the
 * platform's DecompressionStream. The reader refuses archives that can make a small upload expensive:
 * too many entries, entries that share or overlap their data, and offsets or sizes past the end of
 * the file. Each entry is limited in size, and an optional budget limits the unpacked bytes of all
 * reads of one archive together, so a zip bomb cannot fill the memory.
 */

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  offset: number;
  encrypted: boolean;
}

export class ZipError extends Error {}

/** The most entries, folders included, that one archive can have. */
export const maxZipEntries = 2_000;

/** The most bytes that all reads of one archive can unpack together. */
export const maxUnpackedBytes = 64 * 1024 * 1024;

/** The unpacked bytes that reads of one archive can still use. Give the same budget to every read of an archive. */
export interface UnpackBudget {
  left: number;
  readonly total: number;
}

/** A new budget for the reads of one archive. */
export const unpackBudget = (total = maxUnpackedBytes): UnpackBudget => ({ left: total, total });

const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

/** The entries of the zip's central directory. Folders are left out. */
export function zipEntries(bytes: Uint8Array): ZipEntry[] {
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65_557); at--) {
    if (u32(bytes, at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new ZipError("The file is not a zip archive, or it is damaged.");
  const count = u16(bytes, end + 10);
  let at = u32(bytes, end + 16);
  if (count === 0xffff || at === 0xffffffff) throw new ZipError("The zip uses the ZIP64 format. Make a normal zip of the files.");
  if (count > maxZipEntries)
    throw new ZipError(`The zip holds ${count.toLocaleString("en")} files. Summonmade reads at most ${maxZipEntries.toLocaleString("en")} files from one zip; put only the files of the design in the zip.`);
  const entries: ZipEntry[] = [];
  // The byte range of each entry, from the local header to the end of the data.
  const ranges: [number, number, string][] = [];
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50) throw new ZipError("The zip's list of files is damaged.");
    const flags = u16(bytes, at + 8);
    const nameLength = u16(bytes, at + 28);
    const next = at + 46 + nameLength + u16(bytes, at + 30) + u16(bytes, at + 32);
    if (next > bytes.length) throw new ZipError("The zip's list of files is damaged.");
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (!name.endsWith("/")) {
      const entry: ZipEntry = {
        name,
        method: u16(bytes, at + 10),
        compressedSize: u32(bytes, at + 20),
        size: u32(bytes, at + 24),
        offset: u32(bytes, at + 42),
        encrypted: (flags & 1) === 1,
      };
      if (entry.compressedSize === 0xffffffff || entry.size === 0xffffffff || entry.offset === 0xffffffff)
        throw new ZipError("The zip uses the ZIP64 format. Make a normal zip of the files.");
      const local = entry.offset;
      if (local + 30 > bytes.length || u32(bytes, local) !== 0x04034b50) throw new ZipError(`The zip entry ${name} is damaged: it points past the end of the file.`);
      const dataEnd = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28) + entry.compressedSize;
      if (dataEnd > bytes.length) throw new ZipError(`The zip entry ${name} is damaged: its data goes past the end of the file.`);
      ranges.push([local, dataEnd, name]);
      entries.push(entry);
    }
    at = next;
  }
  // Each entry has its own data. Entries that share or overlap data unpack the same bytes many times.
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i][0] < ranges[i - 1][1])
      throw new ZipError(`The zip entries ${ranges[i - 1][2]} and ${ranges[i][2]} share their data. Make a new zip of the files.`);
  }
  return entries;
}

/**
 * The content of one entry, at most `limit` bytes after inflating. With a budget, the read also stops
 * when the unpacked bytes of all reads of the archive go over the budget, and the budget keeps count.
 */
export async function zipRead(bytes: Uint8Array, entry: ZipEntry, limit = maxUnpackedBytes, budget?: UnpackBudget): Promise<Uint8Array> {
  if (entry.encrypted) throw new ZipError(`${entry.name} is encrypted. Make the zip without a password.`);
  const local = entry.offset;
  if (local + 30 > bytes.length || u32(bytes, local) !== 0x04034b50) throw new ZipError(`The zip entry ${entry.name} is damaged.`);
  const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
  if (start + entry.compressedSize > bytes.length) throw new ZipError(`The zip entry ${entry.name} is damaged: its data goes past the end of the file.`);
  const data = bytes.subarray(start, start + entry.compressedSize);
  const allowed = budget ? Math.min(limit, budget.left) : limit;
  const tooLarge = () =>
    budget && budget.left < limit
      ? new ZipError(`The files in the zip are larger than ${megabytes(budget.total)} together when unpacked. Put fewer or smaller files in the zip.`)
      : new ZipError(`${entry.name} is larger than ${megabytes(limit)} when unpacked.`);
  if (entry.method === 0) {
    if (data.length > allowed) throw tooLarge();
    if (budget) budget.left -= data.length;
    return data;
  }
  if (entry.method !== 8) throw new ZipError(`${entry.name} uses a compression method that is not supported (${entry.method}).`);
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > allowed) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  if (budget) budget.left -= total;
  return join(chunks, total);
}

/**
 * The first `length` bytes of one entry, or fewer when the entry is shorter. The read stops after
 * those bytes, and the budget counts only the bytes that the read unpacked.
 */
export async function zipReadStart(bytes: Uint8Array, entry: ZipEntry, length: number, budget?: UnpackBudget): Promise<Uint8Array> {
  if (entry.encrypted) throw new ZipError(`${entry.name} is encrypted. Make the zip without a password.`);
  const local = entry.offset;
  if (local + 30 > bytes.length || u32(bytes, local) !== 0x04034b50) throw new ZipError(`The zip entry ${entry.name} is damaged.`);
  const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
  if (start + entry.compressedSize > bytes.length) throw new ZipError(`The zip entry ${entry.name} is damaged: its data goes past the end of the file.`);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data.subarray(0, length);
  if (entry.method !== 8) throw new ZipError(`${entry.name} uses a compression method that is not supported (${entry.method}).`);
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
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
      throw new ZipError(`The files in the zip are larger than ${megabytes(budget.total)} together when unpacked. Put fewer or smaller files in the zip.`);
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

/** The part of a path after the last slash. */
export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
