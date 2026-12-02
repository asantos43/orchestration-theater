// SPDX-License-Identifier: MPL-2.0

/**
 * Where the viewers get their files from. It replaces the `window.fb` bridge of the Folder Browser (the
 * viewers called `window.fb.openExternal`, and read the bytes the Electron shell gave them). This package does not
 * know the daemon or the web: the host (the web, later the TUI's local viewer) implements a `FileSource` over its own
 * API and hands it to the components.
 *
 * Paths are the source's own: opaque strings the package never parses, except for the file name (the part after the
 * last `/` or `\`), which it uses to guess the type when the source gives none.
 */

/** What a path is. */
export type EntryKind = 'file' | 'directory' | 'symlink' | 'other';

/** One entry of a listing. */
export interface FileEntry {
  /** The entry's name, without the directory. */
  name: string;
  /** The path to pass back to the source for this entry. */
  path: string;
  kind: EntryKind;
  /** Size in bytes, when the source knows it without reading the file. */
  size?: number;
}

/** The type and size of a path (the "file type" of the source), read without reading the bytes. */
export interface FileStat {
  path: string;
  kind: EntryKind;
  /** Size in bytes. */
  size: number;
  /** The media type the source declares, if any (`text/markdown`). Absent or generic: the file name decides. */
  mediaType?: string;
  /** Modification time, in milliseconds since the epoch, when known. */
  modifiedMs?: number;
  /** True when the source will refuse `write` for this path. */
  readOnly?: boolean;
}

/**
 * Where a file is, in relation to the worktree the person is working in. A file `external` to it (an attachment, a
 * file of another folder, anything an agent produced outside the worktree) is not trusted: the viewers open it in an
 * isolated frame (`SandboxFrame`), by the `externalMode` option.
 */
export type FileOrigin = 'worktree' | 'external';

export interface FileSource {
  /** Which of the two the files of this source are. A host with both makes one source for each. */
  readonly origin: FileOrigin;
  /** The type and size of a path. Rejects when the path does not exist or cannot be read. */
  stat(path: string): Promise<FileStat>;
  /** The whole file. Rejects when it does not exist or cannot be read. */
  read(path: string): Promise<Uint8Array>;
  /** The entries of a directory. */
  list(path: string): Promise<readonly FileEntry[]>;
  /** Replaces the file. The viewers of this package are read-only and never call it: it is for the editor that comes after them. */
  write(path: string, bytes: Uint8Array): Promise<void>;
}

/** The last part of a path, whatever the separator. */
export function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part !== undefined && part !== '') return part;
  }
  return path;
}

/**
 * A `FileSource` over a map of paths to bytes, for tests and for a host that already has the files in memory. A
 * `write` replaces the entry; a directory is any prefix that ends in `/`.
 */
export function memorySource(
  files: Readonly<Record<string, Uint8Array | string>>,
  options: { origin?: FileOrigin; mediaTypes?: Readonly<Record<string, string>> } = {},
): FileSource {
  const store = new Map<string, Uint8Array>();
  const encoder = new TextEncoder();
  for (const [path, value] of Object.entries(files)) {
    store.set(path, typeof value === 'string' ? encoder.encode(value) : value);
  }
  const missing = (path: string): Error => new Error(`no such file: ${path}`);
  return {
    origin: options.origin ?? 'worktree',
    stat(path) {
      const bytes = store.get(path);
      if (bytes === undefined) {
        const prefix = path.endsWith('/') ? path : `${path}/`;
        if ([...store.keys()].some((key) => key.startsWith(prefix))) {
          return Promise.resolve({ path, kind: 'directory', size: 0 });
        }
        return Promise.reject(missing(path));
      }
      const mediaType = options.mediaTypes?.[path];
      return Promise.resolve({
        path,
        kind: 'file',
        size: bytes.byteLength,
        ...(mediaType === undefined ? {} : { mediaType }),
      });
    },
    read(path) {
      const bytes = store.get(path);
      return bytes === undefined ? Promise.reject(missing(path)) : Promise.resolve(bytes.slice());
    },
    list(path) {
      const prefix = path === '' || path.endsWith('/') ? path : `${path}/`;
      const seen = new Map<string, FileEntry>();
      for (const [key, bytes] of store) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const slash = rest.indexOf('/');
        if (slash === -1) {
          seen.set(rest, { name: rest, path: key, kind: 'file', size: bytes.byteLength });
        } else {
          const name = rest.slice(0, slash);
          seen.set(name, { name, path: `${prefix}${name}`, kind: 'directory' });
        }
      }
      return Promise.resolve([...seen.values()]);
    },
    write(path, bytes) {
      store.set(path, bytes.slice());
      return Promise.resolve();
    },
  };
}
