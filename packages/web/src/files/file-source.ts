// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import type { ApiFileContent, ApiFileEntry, ApiFileList, ApiFileSaved } from '@otheater/protocol';
import type { EntryKind, FileEntry, FileSource, FileStat } from '@otheater/file-viewers';

/*
 * The `FileSource` of `@otheater/file-viewers` over the daemon (P12c of docs/32): the files of the
 * worktree of a demand, read and saved through the three file routes of the API (P12b). The viewers
 * do not know the daemon; this is the one place where the two meet.
 */

/** Which worktree: a play or a demand; with neither, the daemon takes the latest attempt that works. */
export interface WorktreeTarget {
  readonly playId?: string | undefined;
  readonly demandId?: string | undefined;
}

export interface SaveOptions {
  /** `version` of the read the edit started from: a file that changed since is refused. */
  readonly expectedVersion?: string | undefined;
  /** Save even if the file changed on disk since `expectedVersion`. */
  readonly overwrite?: boolean | undefined;
}

/** A listing of a folder is read in pages of this size; the tree asks for more with the cursor. */
export const TREE_PAGE_SIZE = 200;
/** [proposta] `list` of the `FileSource` (which the viewers never call) stops after this many pages. */
const MAX_LIST_PAGES = 50;

const ENTRY_KIND: Readonly<Record<ApiFileEntry['kind'], EntryKind>> = {
  file: 'file',
  dir: 'directory',
  symlink: 'symlink',
};

/** The bytes of a file as the API carries them: `utf8` text or `base64`. */
export function bytesOfContent(content: Pick<ApiFileContent, 'encoding' | 'content'>): Uint8Array {
  if (content.encoding === 'utf8') return new TextEncoder().encode(content.content);
  const binary = atob(content.content);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export class WorktreeFileSource implements FileSource {
  readonly origin = 'worktree' as const;
  readonly #client: ApiClient;
  readonly #scenarioId: string;
  readonly #target: WorktreeTarget;
  /** The last read of each path: the panel reads a file fresh, and the viewer's `stat` and `read` reuse that read. */
  readonly #reads = new Map<string, Promise<ApiFileContent>>();
  /** The version of the file as it was read or saved last, for `write`. */
  readonly #versions = new Map<string, string>();

  constructor(client: ApiClient, scenarioId: string, target: WorktreeTarget = {}) {
    this.#client = client;
    this.#scenarioId = scenarioId;
    this.#target = target;
  }

  get scenarioId(): string {
    return this.#scenarioId;
  }

  #targetQuery(): { playId?: string; demandId?: string } {
    return {
      ...(this.#target.playId === undefined ? {} : { playId: this.#target.playId }),
      ...(this.#target.demandId === undefined ? {} : { demandId: this.#target.demandId }),
    };
  }

  /** One page of one folder (`path` empty is the worktree itself). */
  listPage(path: string, after?: string, signal?: AbortSignal): Promise<ApiFileList> {
    return this.#client.listFiles(
      this.#scenarioId,
      {
        ...this.#targetQuery(),
        ...(path === '' ? {} : { path }),
        ...(after === undefined ? {} : { after }),
        limit: TREE_PAGE_SIZE,
      },
      { signal },
    );
  }

  /** Reads the file now, from the daemon, and keeps the read for the `stat` and `read` that follow. */
  content(path: string, signal?: AbortSignal): Promise<ApiFileContent> {
    const read = this.#client
      .getFileContent(this.#scenarioId, { ...this.#targetQuery(), path }, { signal })
      .then((content) => {
        this.#versions.set(path, content.version);
        return content;
      });
    this.#reads.set(path, read);
    read.catch(() => {
      if (this.#reads.get(path) === read) this.#reads.delete(path);
    });
    return read;
  }

  /** Forgets the kept read of a path (or of all), so the next `stat` reads again. */
  invalidate(path?: string): void {
    if (path === undefined) this.#reads.clear();
    else this.#reads.delete(path);
  }

  #kept(path: string): Promise<ApiFileContent> {
    return this.#reads.get(path) ?? this.content(path);
  }

  async stat(path: string): Promise<FileStat> {
    const content = await this.#kept(path);
    return {
      path,
      kind: 'file',
      size: content.size,
      mediaType: content.mime,
      readOnly: !content.editable,
    };
  }

  async read(path: string): Promise<Uint8Array> {
    return bytesOfContent(await this.#kept(path));
  }

  async list(path: string): Promise<readonly FileEntry[]> {
    const entries: FileEntry[] = [];
    let after: string | undefined;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const answer = await this.listPage(path, after);
      for (const item of answer.items) {
        entries.push({
          name: item.name,
          path: item.path,
          kind: ENTRY_KIND[item.kind],
          size: item.size,
        });
      }
      if (answer.nextCursor === null) break;
      after = answer.nextCursor;
    }
    return entries;
  }

  /** Saves the text of a file. A refusal is an `ApiRequestError`: `details.reason` says why (`changed_on_disk`, `actor_active`...). */
  async save(path: string, text: string, options: SaveOptions = {}): Promise<ApiFileSaved> {
    const saved = await this.#client.putFileContent(
      this.#scenarioId,
      {
        ...this.#targetQuery(),
        path,
        content: text,
        ...(options.expectedVersion === undefined
          ? {}
          : { expectedVersion: options.expectedVersion }),
        ...(options.overwrite === true ? { overwrite: true } : {}),
      },
      { idempotencyKey: crypto.randomUUID() },
    );
    this.#versions.set(path, saved.version);
    this.#reads.delete(path);
    return saved;
  }

  /** The `FileSource` contract: the text goes back with the version of the last read, so a file that changed since is refused. */
  async write(path: string, bytes: Uint8Array): Promise<void> {
    const expectedVersion = this.#versions.get(path);
    await this.save(path, new TextDecoder('utf-8').decode(bytes), { expectedVersion });
  }
}
