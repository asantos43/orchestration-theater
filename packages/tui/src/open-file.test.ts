// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  openShownFile,
  safeCopyName,
  shownFileOf,
  type FetchedFile,
  type OpenFilePorts,
  type ShownFile,
} from './open-file.js';
import type { OpenCommand } from './open-url.js';

// No test opens anything: the opener, the daemon and the disk are all fakes.
const FILE: ShownFile = {
  scenarioId: 's1',
  playId: 'p1',
  demandId: 'd1',
  path: 'src/a.ts',
  line: 4,
};

function rig(
  platform: NodeJS.Platform,
  options: {
    env?: Record<string, string>;
    fetched?: FetchedFile | Error;
    works?: boolean;
    writeFails?: boolean;
  } = {},
) {
  const commands: OpenCommand[] = [];
  const written: { name: string; bytes: Uint8Array }[] = [];
  const fetchedFor: ShownFile[] = [];
  const ports: OpenFilePorts = {
    environment: { platform, env: options.env ?? {} },
    run: (command) => {
      commands.push(command);
      return Promise.resolve(options.works ?? true);
    },
    fetchContent: (file) => {
      fetchedFor.push(file);
      const fetched = options.fetched ?? {
        name: 'a.ts',
        encoding: 'utf8' as const,
        content: 'export const a = 1;\n',
        truncated: false,
      };
      return fetched instanceof Error ? Promise.reject(fetched) : Promise.resolve(fetched);
    },
    writeCopy: (name, bytes) => {
      if (options.writeFails === true) return Promise.reject(new Error('disk full'));
      written.push({ name, bytes });
      return Promise.resolve(`/tmp/otheater-file-x/${name}`);
    },
  };
  return { ports, commands, written, fetchedFor };
}

describe('shownFileOf', () => {
  const payload = {
    scenarioId: 's1',
    playId: 'p1',
    demandId: 'd1',
    attemptId: 'a1',
    role: 'actor',
    path: 'src/a.ts',
    line: 4,
    mode: 'auto',
    outcome: 'shown',
  };

  it('reads a files.shown event the Producer is to see', () => {
    expect(shownFileOf({ type: 'files.shown', payload })).toEqual({
      scenarioId: 's1',
      playId: 'p1',
      demandId: 'd1',
      path: 'src/a.ts',
      line: 4,
    });
  });

  it('ignores a denied or disabled show, another type and a payload that is off the contract', () => {
    expect(
      shownFileOf({ type: 'files.shown', payload: { ...payload, outcome: 'denied' } }),
    ).toBeUndefined();
    expect(
      shownFileOf({ type: 'files.shown', payload: { ...payload, outcome: 'disabled' } }),
    ).toBeUndefined();
    expect(shownFileOf({ type: 'files.opened', payload })).toBeUndefined();
    expect(shownFileOf({ type: 'files.shown', payload: { path: 'x' } })).toBeUndefined();
  });
});

describe('openShownFile', () => {
  it('writes a copy and opens it with xdg-open on Linux, the path as one argument', async () => {
    const { ports, commands, written, fetchedFor } = rig('linux');
    const outcome = await openShownFile(FILE, ports);
    expect(outcome).toEqual({ ok: true, command: 'xdg-open', path: '/tmp/otheater-file-x/a.ts' });
    expect(fetchedFor).toEqual([FILE]);
    expect(Buffer.from(written[0]?.bytes ?? []).toString('utf8')).toBe('export const a = 1;\n');
    expect(commands).toEqual([{ command: 'xdg-open', args: ['/tmp/otheater-file-x/a.ts'] }]);
  });

  it('uses open on macOS and rundll32 on Windows', async () => {
    expect((await openShownFile(FILE, rig('darwin').ports)).ok).toBe(true);
    const mac = rig('darwin');
    await openShownFile(FILE, mac.ports);
    expect(mac.commands[0]?.command).toBe('open');
    const win = rig('win32');
    await openShownFile(FILE, win.ports);
    expect(win.commands[0]?.command).toBe('rundll32');
  });

  it('decodes a binary file from base64', async () => {
    const { ports, written } = rig('linux', {
      fetched: { name: 'logo.png', encoding: 'base64', content: 'iVBORw==', truncated: false },
    });
    await openShownFile({ ...FILE, path: 'logo.png' }, ports);
    expect(Buffer.from(written[0]?.bytes ?? [])).toEqual(Buffer.from('iVBORw==', 'base64'));
    expect(written[0]?.name).toBe('logo.png');
  });

  it('does not open over SSH: there is only the notice', async () => {
    const { ports, commands, fetchedFor } = rig('linux', { env: { SSH_CONNECTION: '1 2 3 4' } });
    expect(await openShownFile(FILE, ports)).toEqual({ ok: false, reason: 'remote' });
    expect(commands).toHaveLength(0);
    expect(fetchedFor).toHaveLength(0);
  });

  it('says why it did not open: unreadable, too large, failed to write, opener failed', async () => {
    expect(await openShownFile(FILE, rig('linux', { fetched: new Error('404') }).ports)).toEqual({
      ok: false,
      reason: 'unreadable',
    });
    const cut = rig('linux', {
      fetched: { name: 'big.txt', encoding: 'utf8', content: 'x', truncated: true },
    });
    expect(await openShownFile(FILE, cut.ports)).toEqual({ ok: false, reason: 'too_large' });
    expect(cut.commands).toHaveLength(0);
    expect(await openShownFile(FILE, rig('linux', { writeFails: true }).ports)).toEqual({
      ok: false,
      reason: 'failed',
    });
    expect(await openShownFile(FILE, rig('linux', { works: false }).ports)).toEqual({
      ok: false,
      reason: 'failed',
    });
  });
});

describe('safeCopyName', () => {
  it('keeps only the last segment and drops what the system would take as a path or an option', () => {
    expect(safeCopyName('src/a.ts')).toBe('a.ts');
    expect(safeCopyName('..\\..\\evil.sh')).toBe('evil.sh');
    expect(safeCopyName('--help')).toBe('help');
    expect(safeCopyName('.hidden')).toBe('hidden');
    expect(safeCopyName('a"b|c.txt')).toBe('a_b_c.txt');
    expect(safeCopyName('')).toBe('file');
    expect(safeCopyName('dir/')).toBe('file');
    expect(safeCopyName('x'.repeat(300))).toHaveLength(120);
  });
});
