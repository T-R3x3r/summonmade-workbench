/**
 * A small reader for zip archives: the central directory, and one entry at a time inflated with the
 * platform's DecompressionStream. Each entry is limited in size, so a zip bomb cannot fill the memory.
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

const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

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
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50) throw new ZipError("The zip's list of files is damaged.");
    const flags = u16(bytes, at + 8);
    const nameLength = u16(bytes, at + 28);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (!name.endsWith("/"))
      entries.push({
        name,
        method: u16(bytes, at + 10),
        compressedSize: u32(bytes, at + 20),
        size: u32(bytes, at + 24),
        offset: u32(bytes, at + 42),
        encrypted: (flags & 1) === 1,
      });
    at += 46 + nameLength + u16(bytes, at + 30) + u16(bytes, at + 32);
  }
  return entries;
}

/** The content of one entry, at most `limit` bytes after inflating. */
export async function zipRead(bytes: Uint8Array, entry: ZipEntry, limit = 64 * 1024 * 1024): Promise<Uint8Array> {
  if (entry.encrypted) throw new ZipError(`${entry.name} is encrypted. Make the zip without a password.`);
  const local = entry.offset;
  if (u32(bytes, local) !== 0x04034b50) throw new ZipError(`The zip entry ${entry.name} is damaged.`);
  const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data.subarray(0, Math.min(data.length, limit));
  if (entry.method !== 8) throw new ZipError(`${entry.name} uses a compression method that is not supported (${entry.method}).`);
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new ZipError(`${entry.name} is larger than ${Math.round(limit / 1024 / 1024)} MB when unpacked.`);
    }
    chunks.push(value);
  }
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
