// SPDX-License-Identifier: MPL-2.0
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

/**
 * A minimal reader of the asar format (the archive Electron apps ship their code in): a pickle
 * with a JSON tree of the files, then the bytes of the files. Nothing is extracted to disk: a file
 * is read from its range, on demand. Files listed as `unpacked` live next to the archive, outside
 * it, and are not readable here.
 *
 * Layout: four little-endian uint32 (the pickle size of the size, the pickle size of the header,
 * the payload size, the length of the JSON string), the JSON string, and then the data, which
 * starts at `8 + headerPickleSize`.
 */

/** Where the bytes come from: a file on disk, or a buffer in memory (the tests). */
export interface ByteSource {
  readonly size: number;
  read(offset: number, length: number): Buffer;
  close(): void;
}

export interface AsarArchive {
  /** The path of every packed file, with `/` separators. */
  readonly paths: readonly string[];
  /** The bytes of a file; throws when the path is not in the archive or is not packed. */
  read(path: string): Buffer;
  has(path: string): boolean;
  close(): void;
}

export class AsarError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AsarError';
  }
}

interface AsarNode {
  readonly files?: Record<string, AsarNode>;
  readonly size?: number;
  readonly offset?: string;
  readonly unpacked?: boolean;
  readonly link?: string;
}

/** The biggest header the reader accepts: an app has a few thousand entries, not millions. */
const MAX_HEADER_BYTES = 64 * 1024 * 1024;

export function bufferSource(buffer: Buffer): ByteSource {
  return {
    size: buffer.length,
    read(offset, length) {
      if (offset < 0 || length < 0 || offset + length > buffer.length) {
        throw new AsarError('Read outside of the buffer.');
      }
      return buffer.subarray(offset, offset + length);
    },
    close() {
      // A buffer holds nothing to release.
    },
  };
}

export function fileSource(path: string): ByteSource {
  const fd = openSync(path, 'r');
  let size: number;
  try {
    size = fstatSync(fd).size;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
  return {
    size,
    read(offset, length) {
      if (offset < 0 || length < 0 || offset + length > size) {
        throw new AsarError('Read outside of the file.');
      }
      const out = Buffer.alloc(length);
      let done = 0;
      while (done < length) {
        const n = readSync(fd, out, done, length - done, offset + done);
        if (n === 0) throw new AsarError('Unexpected end of the file.');
        done += n;
      }
      return out;
    },
    close() {
      closeSync(fd);
    },
  };
}

export function parseAsar(source: ByteSource): AsarArchive {
  if (source.size < 16) throw new AsarError('Too small to be an asar archive.');
  const prefix = source.read(0, 16);
  if (prefix.readUInt32LE(0) !== 4) throw new AsarError('Not an asar archive (bad magic).');
  const headerPickleSize = prefix.readUInt32LE(4);
  const jsonLength = prefix.readUInt32LE(12);
  if (
    headerPickleSize > MAX_HEADER_BYTES ||
    jsonLength > headerPickleSize ||
    16 + jsonLength > source.size
  ) {
    throw new AsarError('Bad asar header size.');
  }
  let root: AsarNode;
  try {
    root = JSON.parse(source.read(16, jsonLength).toString('utf8')) as AsarNode;
  } catch {
    throw new AsarError('The asar header is not valid JSON.');
  }
  const dataStart = 8 + headerPickleSize;
  const nodes = new Map<string, AsarNode>();
  const walk = (node: AsarNode, prefixPath: string): void => {
    for (const [name, child] of Object.entries(node.files ?? {})) {
      const path = prefixPath === '' ? name : `${prefixPath}/${name}`;
      if (child.files !== undefined) walk(child, path);
      else if (child.unpacked !== true && child.link === undefined) nodes.set(path, child);
    }
  };
  walk(root, '');
  return {
    paths: [...nodes.keys()],
    has: (path) => nodes.has(path),
    read(path) {
      const node = nodes.get(path);
      if (node?.size === undefined || node.offset === undefined) {
        throw new AsarError(`Not a packed file of the archive: ${path}`);
      }
      return source.read(dataStart + Number(node.offset), node.size);
    },
    close: () => {
      source.close();
    },
  };
}

export function openAsar(path: string): AsarArchive {
  const source = fileSource(path);
  try {
    return parseAsar(source);
  } catch (error) {
    source.close();
    throw error;
  }
}
