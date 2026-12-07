// SPDX-License-Identifier: MPL-2.0
import { createReadStream } from 'node:fs';
import { chmod, mkdir, open, symlink, type FileHandle } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { createGunzip } from 'node:zlib';

/**
 * Takes the folder of the desktop app out of its archive (Phase 13, P8; [proposta]). The release
 * carries the app as one gzipped tar; its SHA-256 is what the signed manifest vouches for, so the
 * bytes are checked before this runs and this only has to be safe with a file whose hash is right
 * (the archive came out of a build the owner signed, but the extractor still never trusts a name).
 *
 * There is no tar library in the daemon (the single executable carries what it needs, nothing more),
 * so this is a small reader of the format, with only what a folder of an app has:
 * - regular files, folders and symbolic links; the long names of GNU (`L`) and of pax (`x`) headers;
 * - nothing outside the destination: an absolute name, a `..`, a backslash or a drive letter stops
 *   the extraction; a link must be relative and only go down (no `..`), so no chain of links can
 *   lead out of the folder;
 * - no hard links, no devices, no files that already exist (`wx`), and limits on the number of
 *   entries and on the bytes (a gzip bomb stops at the limit, not at a full disk).
 * The caller removes the destination when this throws.
 */

const BLOCK = 512;
const DEFAULT_MAX_ENTRIES = 200_000;
const DEFAULT_MAX_BYTES = 4 * 1024 ** 3;

export interface ArchiveLimits {
  readonly maxEntries?: number | undefined;
  readonly maxBytes?: number | undefined;
}

export class ArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArchiveError';
  }
}

interface Active {
  remaining: number;
  pad: number;
  data: (part: Buffer) => Promise<void>;
  end: () => Promise<void>;
}

function text(block: Buffer, from: number, length: number): string {
  const slice = block.subarray(from, from + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end < 0 ? slice.length : end).toString('utf8');
}

/** A number in octal as the header writes it; the base-256 form (a file of 8 GiB or more) is refused. */
function octal(block: Buffer, from: number, length: number): number {
  const first = block[from] ?? 0;
  if ((first & 0x80) !== 0) throw new ArchiveError('a size in the archive is too large');
  const value = text(block, from, length).trim();
  if (value === '') return 0;
  if (!/^[0-7]+$/.test(value)) throw new ArchiveError('a number in a header is not octal');
  return Number.parseInt(value, 8);
}

function checksumOk(block: Buffer): boolean {
  let sum = 0;
  for (let at = 0; at < BLOCK; at += 1) {
    sum += at >= 148 && at < 156 ? 0x20 : (block[at] ?? 0);
  }
  return sum === octal(block, 148, 8);
}

/** The path segments of an entry name, or an error when the name is not a place inside the folder. */
function segmentsOf(raw: string): string[] {
  if (raw.includes('\0') || raw.includes('\\')) {
    throw new ArchiveError('an entry has a name that is not a path of the folder');
  }
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
    throw new ArchiveError('an entry has an absolute name');
  }
  const segments = raw.split('/').filter((part) => part !== '' && part !== '.');
  if (segments.includes('..')) throw new ArchiveError('an entry goes out of the folder');
  return segments;
}

/** `{ path, linkpath }` of a pax header (`<length> <key>=<value>\n` records). */
function parsePax(body: Buffer): { path?: string; linkpath?: string } {
  const found: { path?: string; linkpath?: string } = {};
  let at = 0;
  while (at < body.length) {
    const space = body.indexOf(0x20, at);
    if (space < 0) break;
    const length = Number.parseInt(body.subarray(at, space).toString('latin1'), 10);
    if (!Number.isInteger(length) || length <= space - at + 1 || at + length > body.length) break;
    const record = body.subarray(space + 1, at + length - 1).toString('utf8');
    const equals = record.indexOf('=');
    if (equals > 0) {
      const key = record.slice(0, equals);
      const value = record.slice(equals + 1);
      if (key === 'path') found.path = value;
      if (key === 'linkpath') found.linkpath = value;
    }
    at += length;
  }
  return found;
}

/**
 * Extracts `archive` (a `.tar.gz`) into `into` (created when it is not there). Resolves with the
 * number of entries and of bytes written.
 */
export async function extractTarGz(
  archive: string,
  into: string,
  limits: ArchiveLimits = {},
): Promise<{ readonly entries: number; readonly bytes: number }> {
  const maxEntries = limits.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
  await mkdir(into, { recursive: true, mode: 0o755 });

  let pending: Buffer = Buffer.alloc(0);
  let active: Active | undefined;
  let longName: string | undefined;
  let longLink: string | undefined;
  let pax: { path?: string; linkpath?: string } = {};
  const end = { reached: false };
  let entries = 0;
  let bytes = 0;
  const opened: { current: FileHandle | undefined } = { current: undefined };

  const countEntry = (): void => {
    entries += 1;
    if (entries > maxEntries) throw new ArchiveError('the archive has too many entries');
  };
  const countBytes = (size: number): void => {
    bytes += size;
    if (bytes > maxBytes) throw new ArchiveError('the archive is larger than it is allowed to be');
  };
  const place = (segments: readonly string[]): string => join(into, ...segments);

  /** Reads the header at the start of `pending` and sets what follows it (`active`). */
  const startEntry = async (header: Buffer): Promise<void> => {
    if (!checksumOk(header)) throw new ArchiveError('a header of the archive is damaged');
    const type = String.fromCharCode(header[156] ?? 0);
    const size = octal(header, 124, 12);
    const pad = (BLOCK - (size % BLOCK)) % BLOCK;
    const mode = octal(header, 100, 8) & 0o777;
    const isUstar = text(header, 257, 5) === 'ustar';
    const prefix = isUstar ? text(header, 345, 155) : '';
    const own = text(header, 0, 100);
    const name = pax.path ?? longName ?? (prefix === '' ? own : `${prefix}/${own}`);
    const linkname = pax.linkpath ?? longLink ?? text(header, 157, 100);

    if (type === 'L' || type === 'K' || type === 'x') {
      if (size > 64 * 1024) throw new ArchiveError('a header of the archive is too long');
      const chunks: Buffer[] = [];
      active = {
        remaining: size,
        pad,
        data: (part) => {
          chunks.push(Buffer.from(part));
          return Promise.resolve();
        },
        end: () => {
          const body = Buffer.concat(chunks);
          if (type === 'x') pax = { ...pax, ...parsePax(body) };
          else if (type === 'L') longName = text(body, 0, body.length);
          else longLink = text(body, 0, body.length);
          return Promise.resolve();
        },
      };
      return;
    }
    if (type === 'g') {
      // A global pax header: nothing in it that the folder of an app needs.
      active = {
        remaining: size,
        pad,
        data: () => Promise.resolve(),
        end: () => Promise.resolve(),
      };
      return;
    }

    countEntry();
    const segments = segmentsOf(name);
    longName = undefined;
    longLink = undefined;
    pax = {};

    if (type === '5') {
      if (segments.length > 0) await mkdir(place(segments), { recursive: true, mode: 0o755 });
      active = {
        remaining: size,
        pad,
        data: () => Promise.resolve(),
        end: () => Promise.resolve(),
      };
      return;
    }
    if (type === '2') {
      const target = linkname;
      if (
        target === '' ||
        target.startsWith('/') ||
        target.includes('\\') ||
        target.includes('\0') ||
        /^[A-Za-z]:/.test(target) ||
        target.split('/').includes('..')
      ) {
        throw new ArchiveError('a link of the archive points out of the folder');
      }
      if (segments.length === 0) throw new ArchiveError('a link of the archive has no name');
      const at = place(segments);
      await mkdir(dirname(at), { recursive: true, mode: 0o755 });
      await symlink(target, at);
      active = {
        remaining: size,
        pad,
        data: () => Promise.resolve(),
        end: () => Promise.resolve(),
      };
      return;
    }
    if (type === '0' || type === '\0' || type === '7') {
      if (segments.length === 0) throw new ArchiveError('a file of the archive has no name');
      countBytes(size);
      const at = place(segments);
      await mkdir(dirname(at), { recursive: true, mode: 0o755 });
      // The owner can always read and write what was extracted; the execute bits are kept.
      const handle = await open(at, 'wx', (mode | 0o600) & 0o777);
      opened.current = handle;
      active = {
        remaining: size,
        pad,
        data: async (part) => {
          await handle.write(part, 0, part.length);
        },
        end: async () => {
          opened.current = undefined;
          await handle.close();
          await chmod(at, (mode | 0o600) & 0o777);
        },
      };
      return;
    }
    throw new ArchiveError(`the archive has an entry of a kind that is not accepted (${type})`);
  };

  const consume = async (): Promise<void> => {
    while (!end.reached) {
      if (active === undefined) {
        if (pending.length < BLOCK) return;
        const header = pending.subarray(0, BLOCK);
        pending = pending.subarray(BLOCK);
        if (header.every((byte) => byte === 0)) {
          end.reached = true;
          return;
        }
        await startEntry(header);
        continue;
      }
      if (active.remaining > 0) {
        if (pending.length === 0) return;
        const take = Math.min(active.remaining, pending.length);
        const part = pending.subarray(0, take);
        pending = pending.subarray(take);
        active.remaining -= take;
        await active.data(part);
        continue;
      }
      if (active.pad > 0) {
        if (pending.length === 0) return;
        const skip = Math.min(active.pad, pending.length);
        pending = pending.subarray(skip);
        active.pad -= skip;
        continue;
      }
      const done = active;
      active = undefined;
      await done.end();
    }
  };

  try {
    const gunzip = createGunzip();
    const source = createReadStream(archive);
    source.on('error', (error) => gunzip.destroy(error));
    source.pipe(gunzip);
    for await (const chunk of gunzip) {
      const piece = chunk as Buffer;
      pending = pending.length === 0 ? piece : Buffer.concat([pending, piece]);
      await consume();
    }
    await consume();
    if (!end.reached && (active !== undefined || pending.length > 0)) {
      throw new ArchiveError('the archive ends in the middle of an entry');
    }
  } finally {
    await opened.current?.close().catch(() => undefined);
  }
  return { entries, bytes };
}

/**
 * Whether `child` is `parent` or inside it (both absolute). Both are resolved first, so a `..` in
 * `child` (the `exe` of a presence file, say) cannot climb out of `parent`, and the separators are
 * the system's (`/a/desktop/x` is under `/a/desktop` on Windows too).
 */
export function isInside(parent: string, child: string): boolean {
  const folder = resolve(parent);
  const path = resolve(child);
  return path === folder || path.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`);
}
