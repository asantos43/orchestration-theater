// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ApiClient } from '@otheater/client';
import { API_ROUTES, FilesShownPayloadSchema, type ApiEventEnvelope } from '@otheater/protocol';
import { isRemote } from './mouse/clipboard.js';
import { openCommand, runOpenCommand, type OpenPorts } from './open-url.js';

/**
 * The terminal side of `show_file` (Phase 12, P12b). [proposta] An Actor offers a file of its
 * worktree (`files.shown`); the terminal says so and, on the machine of the person, opens a copy of
 * the file with the opener of the system (`xdg-open`, `open`, `rundll32`; the same command as the
 * sign-in link). It is a copy: the worktree is never opened in place, and nothing the person does
 * to the copy goes back. Over SSH the opener would open on the other machine, so there is only the
 * notice. A text over `app.files.max_size` came cut by the daemon and is not opened.
 *
 * Every side effect is a port, so a test opens nothing.
 */

/** A file an Actor asked to show: what the event says, no content. */
export interface ShownFile {
  readonly scenarioId: string;
  readonly playId?: string | undefined;
  readonly demandId?: string | undefined;
  /** Relative to the worktree, with `/`. */
  readonly path: string;
  readonly line?: number | undefined;
}

/** The part of the answer of `GET /v1/scenarios/:id/files/content` the terminal needs. */
export interface FetchedFile {
  readonly name: string;
  readonly encoding: 'utf8' | 'base64';
  readonly content: string;
  readonly truncated: boolean;
}

export interface OpenFilePorts extends OpenPorts {
  readonly fetchContent: (file: ShownFile) => Promise<FetchedFile>;
  /** Writes the bytes into a new private folder and returns the path of the file. */
  readonly writeCopy: (name: string, bytes: Uint8Array) => Promise<string>;
}

export type OpenFileOutcome =
  | { readonly ok: true; readonly command: string; readonly path: string }
  | { readonly ok: false; readonly reason: 'remote' | 'unreadable' | 'too_large' | 'failed' };

/** The event `files.shown` as a file to open: only the ones the Producer is to see. */
export function shownFileOf(
  event: Pick<ApiEventEnvelope, 'type' | 'payload'>,
): ShownFile | undefined {
  if (event.type !== 'files.shown') return undefined;
  const parsed = FilesShownPayloadSchema.safeParse(event.payload);
  if (!parsed.success || parsed.data.outcome !== 'shown') return undefined;
  const { scenarioId, playId, demandId, path, line } = parsed.data;
  return { scenarioId, playId, demandId, path, line };
}

/** The last segment of a name as a file name that is safe to write: no separator, no leading dash. */
export function safeCopyName(name: string): string {
  const last = name.split(/[\\/]/).at(-1) ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = last.replace(/[\x00-\x1f\x7f"<>:|?*]/g, '_').replace(/^[-.\s]+/, '');
  return cleaned === '' ? 'file' : cleaned.slice(0, 120);
}

/** Fetches the file from the daemon, writes a copy and opens it. Never throws. */
export async function openShownFile(
  file: ShownFile,
  ports: OpenFilePorts,
): Promise<OpenFileOutcome> {
  if (isRemote(ports.environment)) return { ok: false, reason: 'remote' };
  let fetched: FetchedFile;
  try {
    fetched = await ports.fetchContent(file);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  if (fetched.truncated) return { ok: false, reason: 'too_large' };
  const bytes =
    fetched.encoding === 'base64'
      ? Buffer.from(fetched.content, 'base64')
      : Buffer.from(fetched.content, 'utf8');
  let path: string;
  try {
    path = await ports.writeCopy(safeCopyName(fetched.name), bytes);
  } catch {
    return { ok: false, reason: 'failed' };
  }
  const command = openCommand(path, ports.environment.platform);
  const ok = await ports.run(command).catch(() => false);
  return ok ? { ok: true, command: command.command, path } : { ok: false, reason: 'failed' };
}

/** The ports of this machine: the REST client of the daemon, a private temporary folder and the opener. */
export function systemOpenFilePorts(client: ApiClient): OpenFilePorts {
  return {
    environment: { platform: process.platform, env: process.env },
    run: runOpenCommand,
    async fetchContent(file) {
      const answer = await client.call(API_ROUTES.getFileContent, {
        params: { scenarioId: file.scenarioId },
        query: {
          path: file.path,
          ...(file.playId === undefined ? {} : { playId: file.playId }),
          ...(file.demandId === undefined ? {} : { demandId: file.demandId }),
        },
      });
      return {
        name: answer.name,
        encoding: answer.encoding,
        content: answer.content,
        truncated: answer.truncated,
      };
    },
    async writeCopy(name, bytes) {
      const dir = await mkdtemp(join(tmpdir(), 'otheater-file-'));
      const path = join(dir, name);
      await writeFile(path, bytes, { mode: 0o600 });
      return path;
    },
  };
}
