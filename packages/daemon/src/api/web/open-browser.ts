// SPDX-License-Identifier: MPL-2.0
import { spawn } from 'node:child_process';

/** Opens an address in the browser of the system; rejects when no program could be started. */
export type OpenUrl = (url: string) => Promise<void>;

/**
 * The program that opens an address, by platform (`ot web`, Phase 12, P4). [proposta] `xdg-open` on
 * Linux and the other Unixes, `open` on macOS, the URL handler of the shell on Windows (`start` is
 * a command of `cmd`, which would read the `&` of an address). The address is one argument, never a
 * shell line.
 */
export function openerFor(platform: NodeJS.Platform): { command: string; args: readonly string[] } {
  if (platform === 'darwin') return { command: 'open', args: [] };
  if (platform === 'win32') return { command: 'rundll32', args: ['url.dll,FileProtocolHandler'] };
  return { command: 'xdg-open', args: [] };
}

/** The real {@link OpenUrl}: starts the opener detached and does not wait for the browser. */
export function systemOpenUrl(platform: NodeJS.Platform): OpenUrl {
  return (url) =>
    new Promise<void>((resolve, reject) => {
      const { command, args } = openerFor(platform);
      const child = spawn(command, [...args, url], { detached: true, stdio: 'ignore' });
      child.once('error', (error) => {
        reject(error);
      });
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
    });
}
