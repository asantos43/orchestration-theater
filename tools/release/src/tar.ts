// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, readdir, readlink } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

/**
 * A writer of `.tar.gz` for the archive of the desktop app (Phase 13, P7): the folder `@electron/packager`
 * generates, with its entries at the root of the archive, as the updater of the daemon takes it out
 * (`packages/daemon/src/updates/apply/archive.ts`, P8). There is no tar library in the repository, and the
 * extractor accepts a small subset of the format, so the writer makes exactly that subset and refuses
 * what the extractor would refuse, at build time and not on the machine of a user:
 * - folders, regular files and symbolic links; a link has to be relative and only go down;
 * - no absolute name, no `..`, no backslash; names longer than the ustar field go in a pax header;
 * - the same folder gives the same bytes: entries sorted by name, no owner, a fixed time, the mode
 *   reduced to `0755` or `0644` (`0777` for a link).
 * The content is streamed (an app folder is about 300 MiB), never read whole.
 */

const BLOCK = 512;
/** The largest size the 11 octal digits of a ustar header can hold (8 GiB - 1). */
const MAX_FILE_BYTES = 0o77777777777;

export class TarError extends Error {}

export type TarEntry =
  | { readonly kind: 'dir'; readonly name: string }
  | {
      readonly kind: 'file';
      readonly name: string;
      readonly executable: boolean;
      /** Where the bytes are (a file on disk) or the bytes themselves. */
      readonly source: string | Buffer;
      readonly size: number;
    }
  | { readonly kind: 'symlink'; readonly name: string; readonly target: string };

/** Compares two names by their bytes, so the order does not depend on the locale of the machine. */
export function compareNames(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The name of an entry as the extractor accepts it: relative, with `/`, no `..`, no backslash. */
export function checkEntryName(name: string): void {
  if (name === '' || name.includes('\0') || name.includes('\\')) {
    throw new TarError(`the name "${name}" is not a path of the archive`);
  }
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) {
    throw new TarError(`the name "${name}" is absolute`);
  }
  if (name.split('/').includes('..'))
    throw new TarError(`the name "${name}" goes out of the folder`);
}

/** A link target as the extractor accepts it: relative, no `..`, so a chain of links never leaves the folder. */
export function checkLinkTarget(name: string, target: string): void {
  if (
    target === '' ||
    target.includes('\0') ||
    target.includes('\\') ||
    target.startsWith('/') ||
    /^[A-Za-z]:/.test(target) ||
    target.split('/').includes('..')
  ) {
    throw new TarError(`the link "${name}" points to "${target}", which is not a place below it`);
  }
}

function field(block: Buffer, text: string, at: number, length: number): void {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > length) throw new TarError(`"${text}" does not fit a header field`);
  bytes.copy(block, at);
}

function octal(block: Buffer, value: number, at: number, length: number): void {
  const digits = value.toString(8).padStart(length - 1, '0');
  if (digits.length > length - 1)
    throw new TarError(`${String(value)} does not fit a header field`);
  block.write(digits, at, 'latin1');
}

interface HeaderFields {
  readonly name: string;
  readonly mode: number;
  readonly size: number;
  readonly type: '0' | '2' | '5' | 'x';
  readonly link?: string | undefined;
  readonly mtime: number;
}

function header(fields: HeaderFields): Buffer {
  const block = Buffer.alloc(BLOCK);
  field(block, fields.name, 0, 100);
  octal(block, fields.mode, 100, 8);
  octal(block, 0, 108, 8);
  octal(block, 0, 116, 8);
  octal(block, fields.size, 124, 12);
  octal(block, fields.mtime, 136, 12);
  block.fill(0x20, 148, 156);
  block.write(fields.type, 156, 'latin1');
  if (fields.link !== undefined) field(block, fields.link, 157, 100);
  block.write('ustar\0', 257, 'latin1');
  block.write('00', 263, 'latin1');
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return block;
}

/** One pax record: `<length> <key>=<value>\n`, where the length counts the whole record, its own digits too. */
function paxRecord(key: string, value: string): Buffer {
  const body = Buffer.from(` ${key}=${value}\n`, 'utf8');
  let length = body.length + 1;
  while (String(length).length + body.length !== length)
    length = String(length).length + body.length;
  return Buffer.concat([Buffer.from(String(length), 'latin1'), body]);
}

function padding(size: number): Buffer {
  const rest = size % BLOCK;
  return rest === 0 ? Buffer.alloc(0) : Buffer.alloc(BLOCK - rest);
}

const fits = (text: string): boolean =>
  Buffer.byteLength(text, 'utf8') <= 100 && /^[\x20-\x7e]*$/.test(text);

/** The blocks of one entry, content included. */
async function* entryBlocks(entry: TarEntry, mtime: number): AsyncGenerator<Buffer> {
  checkEntryName(entry.name);
  const name = entry.kind === 'dir' ? `${entry.name}/` : entry.name;
  const link = entry.kind === 'symlink' ? entry.target : undefined;
  if (entry.kind === 'symlink') checkLinkTarget(entry.name, entry.target);
  if (entry.kind === 'file' && entry.size > MAX_FILE_BYTES) {
    throw new TarError(`${entry.name} is larger than a ustar header can say`);
  }
  if (!fits(name) || (link !== undefined && !fits(link))) {
    const records = Buffer.concat([
      ...(fits(name) ? [] : [paxRecord('path', name)]),
      ...(link === undefined || fits(link) ? [] : [paxRecord('linkpath', link)]),
    ]);
    yield header({ name: 'PaxHeader', mode: 0o644, size: records.length, type: 'x', mtime });
    yield records;
    yield padding(records.length);
  }
  const shortName = fits(name) ? name : 'pax-name';
  const shortLink = link === undefined ? undefined : fits(link) ? link : 'pax-link';
  if (entry.kind === 'dir') {
    yield header({ name: shortName, mode: 0o755, size: 0, type: '5', mtime });
  } else if (entry.kind === 'symlink') {
    yield header({ name: shortName, mode: 0o777, size: 0, type: '2', link: shortLink, mtime });
  } else {
    yield header({
      name: shortName,
      mode: entry.executable ? 0o755 : 0o644,
      size: entry.size,
      type: '0',
      mtime,
    });
    let written = 0;
    if (typeof entry.source === 'string') {
      for await (const chunk of createReadStream(entry.source)) {
        const part = chunk as Buffer;
        written += part.length;
        if (written > entry.size) break;
        yield part;
      }
    } else {
      written = entry.source.length;
      yield entry.source;
    }
    if (written !== entry.size) throw new TarError(`${entry.name} changed while it was being read`);
    yield padding(entry.size);
  }
}

export interface WriteTarOptions {
  /** The time written in every header, in seconds. Default 0: the same folder gives the same archive. */
  readonly mtime?: number | undefined;
  /** gzip level. Default 9. */
  readonly level?: number | undefined;
}

export interface TarResult {
  readonly bytes: number;
  readonly sha256: string;
  readonly entries: number;
}

/** Writes `entries` (in the order given: sort them first) as a `.tar.gz` at `out`. */
export async function writeTarGz(
  entries: readonly TarEntry[],
  out: string,
  options: WriteTarOptions = {},
): Promise<TarResult> {
  const mtime = options.mtime ?? 0;
  const names = new Set<string>();
  for (const entry of entries) {
    if (names.has(entry.name)) throw new TarError(`${entry.name} is in the archive twice`);
    names.add(entry.name);
  }
  async function* blocks(): AsyncGenerator<Buffer> {
    for (const entry of entries) yield* entryBlocks(entry, mtime);
    yield Buffer.alloc(BLOCK * 2);
  }
  await pipeline(
    Readable.from(blocks()),
    createGzip({ level: options.level ?? 9 }),
    createWriteStream(out),
  );
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(out)) {
    const part = chunk as Buffer;
    bytes += part.length;
    hash.update(part);
  }
  return { bytes, sha256: hash.digest('hex'), entries: entries.length };
}

/**
 * The entries of a folder, sorted, with their names relative to it. Refuses what the extractor would:
 * a link that is absolute or goes up, a name with a backslash, anything that is not a folder, a file
 * or a link (a device, a socket).
 */
export async function collectEntries(folder: string): Promise<TarEntry[]> {
  const found: TarEntry[] = [];
  async function walk(directory: string, prefix: string): Promise<void> {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const name = prefix === '' ? item.name : `${prefix}/${item.name}`;
      const full = path.join(directory, item.name);
      const stats = await lstat(full);
      if (stats.isDirectory()) {
        found.push({ kind: 'dir', name });
        await walk(full, name);
      } else if (stats.isSymbolicLink()) {
        const target = await readlink(full);
        checkLinkTarget(name, target);
        found.push({ kind: 'symlink', name, target });
      } else if (stats.isFile()) {
        found.push({
          kind: 'file',
          name,
          executable: (stats.mode & 0o111) !== 0,
          source: full,
          size: stats.size,
        });
      } else {
        throw new TarError(`${name} is not a folder, a file or a link`);
      }
    }
  }
  await walk(folder, '');
  for (const entry of found) checkEntryName(entry.name);
  return found.sort((a, b) => compareNames(a.name, b.name));
}
