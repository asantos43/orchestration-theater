// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { lstat, open, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ACTIVE_ATTEMPT_STATES,
  NotFound,
  type AttemptRecord,
  type PathHost,
  type Store,
} from '@otheater/core';
import type {
  ApiFileContent,
  ApiFileEntry,
  ApiFileList,
  ApiFileSaved,
  ApiFilesTarget,
  FilesEditMode,
  FilesEditRefusalReason,
  SaveFileBody,
} from '@otheater/protocol';
import { ApiFailure } from '../api/handlers.js';
import type { SituationCorrelation, SituationSink } from '../situations.js';
import { nodePathHost } from '../tools/host.js';
import { looksBinary, mimeFromName, mimeOf, SNIFF_BYTES } from './mime.js';
import {
  confineToWorktree,
  isHiddenName,
  WorktreePathRefusal,
  type ConfinedPath,
} from './paths.js';

/**
 * The files of the worktree of a demand, for the Arquivos panel (Phase 12, P12b; architecture
 * section 10, N376). It reads and writes only inside the worktree of an attempt, resolved from the
 * registry: no caller hands it an absolute path, and no answer carries one. [proposta] Everything
 * here that the plan leaves open: the pick of the attempt, the version of a file, the order of a
 * listing.
 *
 * No event or log line holds the content of a file: the events say the path, the size and the type.
 */

/** `app.files`, read at each call. */
export interface FilesSettings {
  readonly edit: FilesEditMode;
  /** Bytes: the largest read and the largest save. */
  readonly maxSize: number;
  /** Names that are never listed, opened or saved. */
  readonly hidden: readonly string[];
}

export interface WorktreeFilesOptions {
  readonly store: Pick<Store, 'scenarios' | 'plays' | 'attempts'>;
  readonly settings: () => FilesSettings;
  readonly situations?: SituationSink | undefined;
  readonly host?: PathHost | undefined;
}

/** Which demand the files are read from; with neither field, the latest attempt of the scenario. */
export interface FilesSelector {
  readonly playId?: string | undefined;
  readonly demandId?: string | undefined;
}

interface Target {
  readonly attempt: AttemptRecord;
  readonly api: ApiFilesTarget;
  /** The ids every event of this target carries in its payload. */
  readonly ids: { readonly playId: string; readonly demandId: string; readonly attemptId: string };
  /** The same, in the envelope of the event. */
  readonly place: SituationCorrelation;
}

interface Loaded {
  readonly bytes: Buffer;
  readonly head: Buffer;
  /** Bytes on disk. */
  readonly size: number;
  readonly truncated: boolean;
}

const CURSOR_DIR = '0';
const CURSOR_FILE = '1';

function versionOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 24);
}

function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/** The refusals of a save, as the API answers them. */
const REFUSAL_CODE: Readonly<
  Record<FilesEditRefusalReason, 'conflict' | 'forbidden' | 'not_found' | 'payload_too_large'>
> = {
  actor_active: 'conflict',
  off: 'forbidden',
  not_text: 'conflict',
  too_large: 'payload_too_large',
  changed_on_disk: 'conflict',
  outside_worktree: 'forbidden',
  hidden: 'not_found',
  not_a_file: 'not_found',
};

export class WorktreeFiles {
  readonly #o: WorktreeFilesOptions;
  readonly #host: PathHost;

  constructor(options: WorktreeFilesOptions) {
    this.#o = options;
    this.#host = options.host ?? nodePathHost();
  }

  async list(
    scenarioId: string,
    selector: FilesSelector,
    path: string,
    page: { readonly after?: string | undefined; readonly limit: number },
  ): Promise<ApiFileList> {
    const target = await this.#target(scenarioId, selector);
    const settings = this.#o.settings();
    const confined = await this.#confine(target, path, settings);
    const dirents = await this.#readDir(confined.real);
    const keyed = dirents
      .filter((entry) => !isHiddenName(this.#host, entry.name, settings.hidden))
      .map((entry) => ({
        entry,
        key: `${entry.isDirectory() ? CURSOR_DIR : CURSOR_FILE}${entry.name}`,
      }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const after = page.after;
    const rest = after === undefined ? keyed : keyed.filter((item) => item.key > after);
    const slice = rest.slice(0, page.limit);
    const items: ApiFileEntry[] = [];
    for (const { entry } of slice) {
      const stat = await lstat(join(confined.real, entry.name)).catch(() => undefined);
      if (stat === undefined) continue;
      const named = entry.isDirectory() ? null : mimeFromName(entry.name);
      items.push({
        name: entry.name,
        path: confined.relative === '' ? entry.name : `${confined.relative}/${entry.name}`,
        kind: entry.isDirectory() ? 'dir' : stat.isSymbolicLink() ? 'symlink' : 'file',
        size: entry.isDirectory() ? 0 : stat.size,
        mime: named?.mime ?? null,
        binary: named === null ? null : named.binary,
        modifiedAt: Math.max(0, Math.floor(stat.mtimeMs)),
      });
    }
    const last = slice.at(-1);
    return {
      target: target.api,
      path: confined.relative,
      items,
      nextCursor: rest.length > slice.length && last !== undefined ? last.key : null,
    };
  }

  async read(scenarioId: string, selector: FilesSelector, path: string): Promise<ApiFileContent> {
    const target = await this.#target(scenarioId, selector);
    const settings = this.#o.settings();
    const confined = await this.#confine(target, path, settings);
    const loaded = await this.#load(confined, settings.maxSize);
    const name = confined.relative.split('/').at(-1) ?? confined.relative;
    const type = mimeOf(name, loaded.head);
    const decoded = type.binary ? undefined : decodeText(loaded.bytes, loaded.truncated);
    const isText = decoded !== undefined;
    if (!isText && loaded.truncated) {
      throw new ApiFailure(
        'payload_too_large',
        `The file is over app.files.max_size (${String(settings.maxSize)} bytes)`,
        { details: { reason: 'too_large', size: loaded.size, limit: settings.maxSize } },
      );
    }
    const binary = !isText;
    // A name that says text over bytes that are not text: the bytes win.
    const mime = !isText && !type.binary ? 'application/octet-stream' : type.mime;
    const readOnlyReason: ApiFileContent['readOnlyReason'] = !isText
      ? 'not_text'
      : loaded.truncated
        ? 'too_large'
        : target.api.readOnlyReason;
    const content: ApiFileContent = {
      target: target.api,
      path: confined.relative,
      name,
      mime,
      size: loaded.size,
      kind: isText ? 'text' : mime.startsWith('image/') ? 'image' : 'binary',
      binary,
      encoding: isText ? 'utf8' : 'base64',
      content: isText ? decoded : Buffer.from(loaded.bytes).toString('base64'),
      truncated: loaded.truncated,
      version: versionOf(loaded.bytes),
      editable: readOnlyReason === null,
      readOnlyReason,
    };
    this.#o.situations?.record(
      'files.opened',
      {
        scenarioId,
        ...target.ids,
        path: confined.relative,
        mime,
        size: loaded.size,
        binary,
        truncated: loaded.truncated,
      },
      target.place,
    );
    return content;
  }

  async save(scenarioId: string, body: SaveFileBody): Promise<ApiFileSaved> {
    const target = await this.#target(scenarioId, body);
    const settings = this.#o.settings();
    const refuse = (
      reason: FilesEditRefusalReason,
      message: string,
      extra: Record<string, number> = {},
    ): never => this.#refuse(scenarioId, target, body.path, settings.edit, reason, message, extra);
    if (settings.edit === 'off') refuse('off', 'Saving files is off (app.files.edit: off)');
    if (settings.edit === 'idle_only' && target.api.active) {
      refuse('actor_active', 'An Actor is working on this demand (app.files.edit: idle_only)');
    }
    let confined: ConfinedPath;
    try {
      confined = await confineToWorktree(
        this.#host,
        target.attempt.worktree,
        body.path,
        settings.hidden,
      );
    } catch (error) {
      if (error instanceof WorktreePathRefusal) {
        if (error.reason === 'outside_worktree') refuse('outside_worktree', error.message);
        if (error.reason === 'hidden') refuse('hidden', error.message);
        if (error.reason === 'no_worktree') throw noWorktree();
        refuse('not_a_file', 'There is no such file in the worktree');
      }
      throw error;
    }
    const bytes = Buffer.from(body.content, 'utf8');
    if (bytes.length > settings.maxSize) {
      refuse(
        'too_large',
        `The text is over app.files.max_size (${String(settings.maxSize)} bytes)`,
        {
          size: bytes.length,
          limit: settings.maxSize,
        },
      );
    }
    let current: Loaded;
    try {
      current = await this.#load(confined, settings.maxSize);
    } catch (error) {
      if (error instanceof ApiFailure && error.code === 'not_found') {
        refuse('not_a_file', 'There is no such file in the worktree');
      }
      throw error;
    }
    const name = confined.relative.split('/').at(-1) ?? confined.relative;
    if (
      current.truncated ||
      mimeOf(name, current.head).binary ||
      decodeText(current.bytes, false) === undefined
    ) {
      refuse('not_text', 'Only a text file that fits app.files.max_size can be saved');
    }
    let overwritten = false;
    if (body.expectedVersion !== undefined && body.expectedVersion !== versionOf(current.bytes)) {
      if (body.overwrite !== true) {
        refuse('changed_on_disk', 'The file changed on disk after it was opened');
      }
      overwritten = true;
    }
    await writeFile(confined.real, bytes);
    this.#o.situations?.record(
      'files.saved',
      {
        scenarioId,
        ...target.ids,
        path: confined.relative,
        size: bytes.length,
        mode: settings.edit,
        overwritten,
      },
      target.place,
    );
    return {
      target: target.api,
      path: confined.relative,
      size: bytes.length,
      version: versionOf(bytes),
      overwritten,
    };
  }

  /** The worktree an attempt works in, for `show_file`: confined, hidden names refused. */
  async confineFor(
    worktree: string,
    path: string,
  ): Promise<{ readonly relative: string; readonly size: number }> {
    const settings = this.#o.settings();
    const confined = await confineToWorktree(this.#host, worktree, path, settings.hidden);
    const stat = await lstat(confined.real).catch(() => undefined);
    if (!stat?.isFile()) {
      throw new WorktreePathRefusal('not_found', 'There is no such file in the worktree');
    }
    return { relative: confined.relative, size: stat.size };
  }

  async #load(confined: ConfinedPath, maxSize: number): Promise<Loaded> {
    let handle;
    try {
      handle = await open(confined.real, 'r');
    } catch (error) {
      const code = errorCode(error);
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        throw new ApiFailure('not_found', 'There is no such file in the worktree', {
          details: { reason: 'not_found' },
        });
      }
      throw error;
    }
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) {
        throw new ApiFailure('not_found', 'The path is not a file', {
          details: { reason: 'not_a_file' },
        });
      }
      const wanted = Math.min(stat.size, maxSize);
      const bytes = Buffer.alloc(wanted);
      let filled = 0;
      while (filled < wanted) {
        const { bytesRead } = await handle.read(bytes, filled, wanted - filled, filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
      }
      const read = bytes.subarray(0, filled);
      return {
        bytes: read,
        head: read.subarray(0, Math.min(read.length, SNIFF_BYTES)),
        size: stat.size,
        truncated: stat.size > maxSize,
      };
    } finally {
      await handle.close();
    }
  }

  async #readDir(real: string) {
    try {
      return await readdir(real, { withFileTypes: true });
    } catch (error) {
      const code = errorCode(error);
      if (code === 'ENOENT') {
        throw new ApiFailure('not_found', 'There is no such folder in the worktree', {
          details: { reason: 'not_found' },
        });
      }
      if (code === 'ENOTDIR') {
        throw new ApiFailure('not_found', 'The path is not a folder', {
          details: { reason: 'not_a_folder' },
        });
      }
      throw error;
    }
  }

  async #confine(target: Target, path: string, settings: FilesSettings): Promise<ConfinedPath> {
    try {
      return await confineToWorktree(this.#host, target.attempt.worktree, path, settings.hidden);
    } catch (error) {
      if (error instanceof WorktreePathRefusal) {
        if (error.reason === 'no_worktree') throw noWorktree();
        throw new ApiFailure(
          error.reason === 'outside_worktree' ? 'forbidden' : 'not_found',
          error.message,
          { details: { reason: error.reason } },
        );
      }
      throw error;
    }
  }

  /** A save that does not happen: the event says why, and the API answers with the same reason. */
  #refuse(
    scenarioId: string,
    target: Target,
    path: string,
    mode: FilesEditMode,
    reason: FilesEditRefusalReason,
    message: string,
    extra: Record<string, number>,
  ): never {
    this.#o.situations?.record(
      'files.edit_refused',
      {
        scenarioId,
        ...target.ids,
        path: path.slice(0, 1024) || '.',
        reason,
        mode,
      },
      target.place,
    );
    throw new ApiFailure(REFUSAL_CODE[reason], message, { details: { reason, ...extra } });
  }

  /**
   * The attempt whose worktree answers: among the attempts of the demand (or of the scenario, with
   * no selector), the latest one that still works, else the latest of all. `active` says an Actor
   * works on the same play and demand now, whatever attempt was picked.
   */
  async #target(scenarioId: string, selector: FilesSelector): Promise<Target> {
    const { store } = this.#o;
    if ((await store.scenarios.get(scenarioId)) === undefined) {
      throw new NotFound(`There is no scenario "${scenarioId}"`);
    }
    const plays = await store.plays.list({ scenarioId });
    const playIds = new Set(plays.map((play) => play.id));
    if (selector.playId !== undefined && !playIds.has(selector.playId)) {
      throw new NotFound(`There is no play "${selector.playId}" in this scenario`);
    }
    const rows = (await store.attempts.list()).filter(
      (row) =>
        playIds.has(row.playId) &&
        (selector.playId === undefined || row.playId === selector.playId) &&
        (selector.demandId === undefined || row.demandId === selector.demandId),
    );
    const isActive = (row: AttemptRecord): boolean => ACTIVE_ATTEMPT_STATES.includes(row.state);
    const latest = (list: readonly AttemptRecord[]): AttemptRecord | undefined =>
      [...list].sort(
        (a, b) => b.createdAt - a.createdAt || (a.attemptId < b.attemptId ? 1 : -1),
      )[0];
    const attempt = latest(rows.filter(isActive)) ?? latest(rows);
    if (attempt === undefined) throw noWorktree();
    const active = rows.some(
      (row) => row.playId === attempt.playId && row.demandId === attempt.demandId && isActive(row),
    );
    const edit = this.#o.settings().edit;
    const readOnlyReason: ApiFilesTarget['readOnlyReason'] =
      edit === 'off' ? 'off' : edit === 'idle_only' && active ? 'actor_active' : null;
    return {
      attempt,
      api: {
        playId: attempt.playId,
        demandId: attempt.demandId,
        attemptId: attempt.attemptId,
        branch: attempt.branch,
        active,
        editMode: edit,
        editable: readOnlyReason === null,
        readOnlyReason,
      },
      ids: { playId: attempt.playId, demandId: attempt.demandId, attemptId: attempt.attemptId },
      place: { scenarioId, playId: attempt.playId, attemptId: attempt.attemptId },
    };
  }
}

function noWorktree(): ApiFailure {
  return new ApiFailure('not_found', 'This scenario has no worktree to show', {
    details: { reason: 'no_worktree' },
  });
}

/** The text of the bytes, or `undefined` when they are not UTF-8. A cut file drops a half character at its end. */
function decodeText(bytes: Uint8Array, truncated: boolean): string | undefined {
  if (looksBinary(bytes)) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: truncated });
  } catch {
    return undefined;
  }
}
