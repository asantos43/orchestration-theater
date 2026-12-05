// SPDX-License-Identifier: MPL-2.0
import { win32 } from 'node:path';
import type { CommandRunner } from '../../service/command-runner.js';

/**
 * For whom OTheater is installed on Windows (Phase 12, P23b; N413). The setup.exe of Inno Setup (P23)
 * writes `InstallScope` (`all` or `user`) and `InstallDir` under `HKA\Software\OTheater`: `HKLM` for
 * all users, `HKCU` only for me. The updater reads them to know whether replacing the install needs
 * the administrator. [proposta] The scope counts only when the `InstallDir` of the key is the folder
 * of the running executable: a copy of `ot.exe` somewhere else (a portable one, a checkout) is not
 * the install the key describes, and such a daemon keeps swapping its own executable.
 *
 * Nothing here writes: it runs `reg.exe query` through the {@link CommandRunner}, so a test gives a
 * fake and no test reads the real registry.
 */

export type InstallScope = 'all' | 'user';

/** What the registry says about the install the daemon runs from. */
export interface InstallInfo {
  readonly scope: InstallScope;
  /** `InstallDir` of the key, as the setup wrote it. */
  readonly installDir: string;
}

const KEY = 'Software\\OTheater';

/** The keys looked at, in order: `HKLM` first (all users), then `HKCU`; the 32-bit view is the last try. */
const QUERIES: readonly { readonly scope: InstallScope; readonly args: readonly string[] }[] = [
  { scope: 'all', args: ['query', `HKLM\\${KEY}`, '/reg:64'] },
  { scope: 'all', args: ['query', `HKLM\\${KEY}`, '/reg:32'] },
  { scope: 'user', args: ['query', `HKCU\\${KEY}`] },
];

/** The values of the output of `reg query` (`    Name    REG_SZ    Value`). */
export function parseRegQuery(output: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s+(\S+)\s+REG_\w+\s+(.*?)\s*$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) values.set(match[1], match[2]);
  }
  return values;
}

/** The same folder: Windows paths compare with no regard to case, separators or a trailing one. */
export function sameFolder(a: string, b: string): boolean {
  const clean = (text: string): string => win32.normalize(text).replace(/[\\/]+$/, '');
  return clean(a).toLowerCase() === clean(b).toLowerCase();
}

export interface ReadScopeInput {
  readonly platform: NodeJS.Platform;
  readonly run: CommandRunner;
  /** The running executable (`process.execPath` of the install). */
  readonly exe: string;
}

/**
 * The scope of the install `exe` belongs to, or `undefined` when it cannot be told (not Windows,
 * no key, a key of another folder, `reg.exe` that fails). `undefined` is the safe answer: it keeps
 * the swap of the executable, which never asks for the administrator.
 */
export async function readInstallScope(input: ReadScopeInput): Promise<InstallInfo | undefined> {
  if (input.platform !== 'win32') return undefined;
  const folder = win32.dirname(input.exe);
  for (const query of QUERIES) {
    const result = await input.run('reg.exe', query.args, { timeoutMs: 10_000 });
    if (result.code !== 0 || result.spawnFailed === true) continue;
    const values = parseRegQuery(result.stdout);
    const dir = values.get('InstallDir');
    if (dir === undefined || !sameFolder(dir, folder)) continue;
    // The key the value is under decides when the value is odd: HKLM is all users, HKCU only me.
    const written = values.get('InstallScope');
    const scope: InstallScope = written === 'all' || written === 'user' ? written : query.scope;
    return { scope, installDir: dir };
  }
  return undefined;
}
