// SPDX-License-Identifier: MPL-2.0
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DaemonId } from '@otheater/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generateApiToken, writePrivateFile } from './api/files.js';
import { ApiServer } from './api/server.js';
import { WebGateway } from './api/web/index.js';
import { openerFor } from './api/web/open-browser.js';
import { EXIT_FAILED, EXIT_OK, type CommandContext } from './commands.js';
import { runWebCommand, type WebOpenMode } from './commands-web.js';
import { createTranslator } from './i18n.js';
import { createSilentLogger } from './logger.js';
import { dataPaths } from './paths.js';
import { makeTempDataDir, RecordingSituations } from './test-helpers.js';

/**
 * `ot web` (Phase 12, P4): it asks a real daemon API (in this process, on loopback) for a code, and
 * the browser is a fake that records the address. No real browser is ever opened.
 */

const DAEMON_ID = '3f2b8a52-6a9a-4a0e-9c7e-7d3e0f6a1b11' as DaemonId;

describe('ot web', () => {
  let dir: string;
  let dispose: () => Promise<void>;
  let situations: RecordingSituations;
  const servers: ApiServer[] = [];
  let out: string[];
  let err: string[];

  beforeEach(async () => {
    const tmp = await makeTempDataDir();
    dir = tmp.dir;
    dispose = tmp.dispose;
    situations = new RecordingSituations();
    out = [];
    err = [];
  });

  afterEach(async () => {
    for (const server of servers.splice(0)) await server.stop();
    await dispose();
  });

  async function context(): Promise<CommandContext> {
    return {
      dataDir: dir,
      t: await createTranslator('en'),
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    };
  }

  async function daemon(serveWeb: boolean): Promise<ApiServer> {
    await mkdir(join(dir, 'web'), { recursive: true });
    await writeFile(join(dir, 'web', 'index.html'), '<!doctype html>');
    const paths = dataPaths(dir);
    const web = new WebGateway({
      sessionTtlMs: 3_600_000,
      codeTtlMs: 60_000,
      maxSessions: 8,
      distDir: await realpath(join(dir, 'web')),
      rejectionWindowMs: 10_000,
      now: () => Date.now(),
      logger: createSilentLogger(),
      situations,
    });
    // The daemon proper writes the token file at start; `ot web` reads it from there.
    const token = generateApiToken();
    await writePrivateFile(paths.apiToken, token);
    const server = await ApiServer.start({
      port: 'auto',
      token,
      tokenMode: 'persistent',
      tokenFile: paths.apiToken,
      discoveryFile: paths.apiDiscovery,
      daemonId: DAEMON_ID,
      maxBodyBytes: 1024,
      rejectionWindowMs: 10_000,
      now: () => Date.now(),
      logger: createSilentLogger(),
      situations,
      ...(serveWeb ? { web } : {}),
    });
    servers.push(server);
    return server;
  }

  function run(mode: WebOpenMode, opened: string[] = [], fail = false): Promise<number> {
    return context().then((ctx) =>
      runWebCommand(ctx, mode, {
        openUrl: (url) => {
          opened.push(url);
          return fail ? Promise.reject(new Error('no browser')) : Promise.resolve();
        },
      }),
    );
  }

  it('asks the daemon for a code and opens the address with it, without printing the code', async () => {
    const api = await daemon(true);
    const opened: string[] = [];
    expect(await run('auto', opened)).toBe(EXIT_OK);
    expect(opened).toHaveLength(1);
    const address = new URL(opened[0] ?? '');
    expect(address.origin).toBe(api.url);
    const code = address.searchParams.get('code') ?? '';
    expect(code.length).toBeGreaterThanOrEqual(16);
    expect(out.join('\n')).toContain('60 s');
    expect(out.join('\n')).not.toContain(code);
    expect(err).toEqual([]);
    // The code is good once, for the page, and nobody else has seen it.
    const signIn = await fetch(`${api.url}/v1/web/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: api.url },
      body: JSON.stringify({ code }),
    });
    expect(signIn.status).toBe(200);
  });

  it('only prints the address with `print`, and opens nothing', async () => {
    await daemon(true);
    const opened: string[] = [];
    expect(await run('print', opened)).toBe(EXIT_OK);
    expect(opened).toEqual([]);
    expect(out.join('\n')).toMatch(/http:\/\/127\.0\.0\.1:\d+\/\?code=/);
  });

  it('prints the address when no browser could be started', async () => {
    await daemon(true);
    expect(await run('auto', [], true)).toBe(EXIT_OK);
    expect(out.join('\n')).toMatch(/Could not open a browser[\s\S]*\?code=/);
  });

  it('does nothing and says so with `off`', async () => {
    await daemon(true);
    const opened: string[] = [];
    expect(await run('off', opened)).toBe(EXIT_FAILED);
    expect(opened).toEqual([]);
    expect(err.join('\n')).toContain('web.open: off');
  });

  it('says the daemon does not serve the web with `web.serve: off`', async () => {
    await daemon(false);
    expect(await run('auto')).toBe(EXIT_FAILED);
    expect(err.join('\n')).toContain('web.serve: off');
  });

  it('says there is no daemon when none is running', async () => {
    expect(await run('auto')).toBe(EXIT_FAILED);
    expect(err.join('\n')).toContain('No daemon is running');
  });
});

describe('the program that opens an address', () => {
  it('is the one of each system, with the address as an argument of its own', () => {
    expect(openerFor('linux')).toEqual({ command: 'xdg-open', args: [] });
    expect(openerFor('darwin')).toEqual({ command: 'open', args: [] });
    expect(openerFor('win32')).toEqual({
      command: 'rundll32',
      args: ['url.dll,FileProtocolHandler'],
    });
    expect(openerFor('freebsd').command).toBe('xdg-open');
  });
});
