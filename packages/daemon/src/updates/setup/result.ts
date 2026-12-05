// SPDX-License-Identifier: MPL-2.0
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';

/**
 * What the script of the elevated setup left (Phase 12, P23b; N413). The setup stops the daemon that
 * started it, so the daemon cannot always be there to hear how it ended: the script writes one small
 * JSON file, and whichever daemon is up reads it (the old one, while it waits; the new one, at its
 * start). The file is in the data folder of the user, who can write it: it only decides what is
 * told, never what is run, and it is read as untrusted (size, schema).
 *
 * `outcome`:
 * - `elevated`: the UAC was accepted and the setup is running as the administrator;
 * - `exited`: the setup ended; `exitCode` says how (see `classifySetupExit`);
 * - `denied`: the person refused the UAC (Win32 error 1223);
 * - `request_failed`: the request for the administrator could not be made (`detail`: why).
 */

export const SETUP_OUTCOMES = ['elevated', 'exited', 'denied', 'request_failed'] as const;
export type SetupOutcome = (typeof SETUP_OUTCOMES)[number];

const MAX_RESULT_BYTES = 8 * 1024;

export const SetupResultSchema = z.strictObject({
  v: z.literal(1),
  /** The version the setup installs, and the one that asked for it. */
  to: z.string().min(1).max(64),
  from: z.string().min(1).max(64).optional(),
  outcome: z.enum(SETUP_OUTCOMES),
  exitCode: z.int().nullish(),
  detail: z.string().max(512).nullish(),
  /** Milliseconds since the epoch, the clock of the machine. */
  at: z.int().min(0),
  /** A daemon already told this end; it does not tell it again. */
  reported: z.boolean().optional(),
});
export type SetupResult = z.infer<typeof SetupResultSchema>;

/** The files of the handoff, in `<dataDir>/updates/setup/`. */
export interface SetupFiles {
  readonly dir: string;
  /** What the script leaves. */
  readonly result: string;
  /** The daemon creates it when it gave up waiting: the script does not run the setup after it. */
  readonly abandoned: string;
}

export function setupFilesOf(dataDir: string): SetupFiles {
  const dir = join(dataDir, 'updates', 'setup');
  return {
    dir,
    result: join(dir, 'result.json'),
    abandoned: join(dir, 'abandoned'),
  };
}

/** The result, `undefined` when there is none or it is not one (a damaged file is as good as none). */
export async function readSetupResult(file: string): Promise<SetupResult | undefined> {
  try {
    if ((await stat(file)).size > MAX_RESULT_BYTES) return undefined;
    const raw = await readFile(file, 'utf8');
    const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
    const parsed = SetupResultSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Writes the result whole (a rename, so a reader never sees half of it). */
export async function writeSetupResult(file: string, result: SetupResult): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const partial = `${file}.${String(process.pid)}.tmp`;
  await writeFile(partial, JSON.stringify(result), 'utf8');
  await rename(partial, file);
}

/** Clears what an earlier attempt left, before a new one. */
export async function clearSetupFiles(files: SetupFiles): Promise<void> {
  await rm(files.result, { force: true });
  await rm(files.abandoned, { force: true });
}

/** The daemon gave up waiting: the script, if it is still waiting for the UAC, must not run the setup. */
export async function markAbandoned(files: SetupFiles): Promise<void> {
  await mkdir(files.dir, { recursive: true });
  await writeFile(files.abandoned, '', 'utf8');
}
