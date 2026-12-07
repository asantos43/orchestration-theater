// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { DEFAULT_DESKTOP_SETTINGS } from './settings.js';
import {
  OT_INIT_ARGS,
  OT_INIT_COMMAND,
  readDesktopSettingsSync,
  requestWebUrl,
  type OtRun,
  type OtRunner,
} from './ot-process.js';

const runner =
  (run: OtRun): OtRunner =>
  () =>
    Promise.resolve(run);

const json = (value: unknown): string => `${JSON.stringify(value)}\n`;

describe('requestWebUrl', () => {
  it('asks for the address of the desktop surface', async () => {
    const calls: (readonly string[])[] = [];
    await requestWebUrl((args) => {
      calls.push(args);
      return Promise.resolve({ exitCode: 1, stdout: '', stderr: '' });
    });
    expect(calls).toEqual([['web', '--json', '--surface', 'desktop']]);
  });

  it('reads the address and its expiry', async () => {
    const result = await requestWebUrl(
      runner({
        exitCode: 0,
        stdout: json({
          url: 'http://127.0.0.1:41500/?code=x',
          expiresAt: '2026-12-07T12:00:00.000Z',
        }),
        stderr: '',
      }),
    );
    expect(result).toEqual({
      ok: true,
      url: 'http://127.0.0.1:41500/?code=x',
      expiresAt: '2026-12-07T12:00:00.000Z',
    });
  });

  it('reads the data folder of the daemon, when `ot` says it (P8b), and takes none for an empty or odd one', async () => {
    const ok = (extra: Record<string, unknown>): Promise<unknown> =>
      requestWebUrl(
        runner({
          exitCode: 0,
          stdout: json({ url: 'http://127.0.0.1:41500/?code=x', expiresAt: 'x', ...extra }),
          stderr: '',
        }),
      );
    expect(await ok({ dataDir: '/data/otheater' })).toMatchObject({ dataDir: '/data/otheater' });
    expect(await ok({})).toMatchObject({ ok: true, dataDir: undefined });
    expect(await ok({ dataDir: '' })).toMatchObject({ dataDir: undefined });
    expect(await ok({ dataDir: 42 })).toMatchObject({ dataDir: undefined });
  });

  it('reads the last line when `ot` printed a notice first', async () => {
    const result = await requestWebUrl(
      runner({
        exitCode: 0,
        stdout: `warming up\n${json({ url: 'http://127.0.0.1:1/' })}`,
        stderr: '',
      }),
    );
    expect(result).toMatchObject({ ok: true, url: 'http://127.0.0.1:1/' });
  });

  it.each([
    ['serve_off', 'serve_off'],
    ['unreachable', 'unreachable'],
    ['rejected', 'unreachable'],
    ['failed', 'unreachable'],
    ['no_daemon', 'no_daemon'],
    ['no_token', 'no_daemon'],
    ['something_new', 'no_daemon'],
  ])('maps the error code %s to the reason %s', async (code, reason) => {
    const result = await requestWebUrl(
      runner({ exitCode: 1, stdout: json({ error: { code, message: 'text' } }), stderr: '' }),
    );
    expect(result).toEqual({ ok: false, reason, detail: 'text' });
  });

  it('says `ot_missing` when the process did not start', async () => {
    const result = await requestWebUrl(
      runner({ exitCode: undefined, stdout: '', stderr: '', spawnError: 'spawn ot ENOENT' }),
    );
    expect(result).toEqual({ ok: false, reason: 'ot_missing', detail: 'spawn ot ENOENT' });
  });

  it('is unreachable, with the stderr, when there is no JSON', async () => {
    expect(
      await requestWebUrl(runner({ exitCode: 2, stdout: 'garbage', stderr: ' crashed \n' })),
    ).toEqual({
      ok: false,
      reason: 'unreachable',
      detail: 'crashed',
    });
    expect(await requestWebUrl(runner({ exitCode: 2, stdout: '', stderr: '' }))).toEqual({
      ok: false,
      reason: 'unreachable',
      detail: 'ot web ended with 2',
    });
  });

  it('does not take a url from a run that failed', async () => {
    const result = await requestWebUrl(
      runner({ exitCode: 1, stdout: json({ url: 'http://x/' }), stderr: '' }),
    );
    expect(result.ok).toBe(false);
  });
});

describe('readDesktopSettingsSync', () => {
  it('reads the leaves of app.desktop', () => {
    const calls: (readonly string[])[] = [];
    const settings = readDesktopSettingsSync((args) => {
      calls.push(args);
      return {
        exitCode: 0,
        stdout: json([
          { path: 'app.desktop.close', value: 'quit' },
          { path: 'app.desktop.gpu', value: 'off' },
        ]),
        stderr: '',
      };
    });
    expect(calls).toEqual([['config', 'get', 'app.desktop', '--json']]);
    expect(settings).toEqual({ ...DEFAULT_DESKTOP_SETTINGS, close: 'quit', gpu: 'off' });
  });

  it('has the defaults when `ot` fails or prints nonsense', () => {
    expect(readDesktopSettingsSync(() => ({ exitCode: 1, stdout: '', stderr: 'x' }))).toEqual(
      DEFAULT_DESKTOP_SETTINGS,
    );
    expect(readDesktopSettingsSync(() => ({ exitCode: 0, stdout: 'nope', stderr: '' }))).toEqual(
      DEFAULT_DESKTOP_SETTINGS,
    );
    expect(
      readDesktopSettingsSync(() => ({
        exitCode: undefined,
        stdout: '',
        stderr: '',
        spawnError: 'ENOENT',
      })),
    ).toEqual(DEFAULT_DESKTOP_SETTINGS);
  });
});

describe('the init command', () => {
  it('is the one without a terminal screen', () => {
    expect(OT_INIT_ARGS).toEqual(['init', '--no-tui']);
    expect(OT_INIT_COMMAND).toBe('ot init');
  });
});
