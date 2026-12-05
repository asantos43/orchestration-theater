// SPDX-License-Identifier: MPL-2.0
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writePrivateFile } from './api/files.js';
import { DAEMON_ID, RemoteRig } from './api/remote/remote-rig.test-support.js';
import { EXIT_FAILED, EXIT_OK, type CommandContext } from './commands.js';
import { runDiscoverCommand } from './commands-discover.js';
import { createTranslator } from './i18n.js';
import { registerDiscoveryRoutes } from './discovery/start.js';

const YAML = 'api:\n  remote: vpn\n  vpn:\n    port: auto\n';
const FINGERPRINT = 'ab'.repeat(32);

/** A `fetch` that answers the same JSON to whatever it is asked. */
const answering =
  (body: unknown, status = 200): typeof fetch =>
  () =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );

describe('ot discover (Phase 12, P19)', () => {
  let rig: RemoteRig;
  let out: string[];
  let err: string[];
  let context: CommandContext;

  beforeEach(async () => {
    rig = await RemoteRig.create();
    out = [];
    err = [];
    context = {
      dataDir: rig.dir,
      t: await createTranslator('en'),
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    };
  });
  afterEach(async () => {
    await rig.dispose();
  });

  const writeToken = (): Promise<void> => writePrivateFile(rig.paths.apiToken, `${rig.token}\n`);

  it('says the discovery is off, asking the real daemon', async () => {
    const booted = await rig.boot({ yaml: YAML });
    registerDiscoveryRoutes(booted.api.handlers, {
      daemonId: DAEMON_ID,
      version: '1.0.0',
      service: undefined,
      remote: booted.remote,
    });
    await writeToken();
    expect(await runDiscoverCommand(context)).toBe(EXIT_OK);
    expect(out.join('\n')).toContain('Discovery is off');
    expect(err).toEqual([]);
  });

  it('prints one daemon per line with the fingerprint in colons', async () => {
    await rig.boot({ yaml: YAML });
    await writeToken();
    const state = {
      mode: 'tailnet',
      state: 'ok',
      reason: null,
      lastScanAt: 5,
      nodes: 3,
      daemons: [
        {
          daemonId: '22222222-2222-4222-8222-222222222222',
          version: '1.2.3',
          host: 'node-b',
          address: '100.64.0.2',
          port: 7443,
          fingerprint: FINGERPRINT,
          owner: 'same_user',
          foundAt: 1,
          seenAt: 5,
        },
      ],
    };
    expect(await runDiscoverCommand(context, answering(state))).toBe(EXIT_OK);
    const text = out.join('\n');
    expect(text).toContain('22222222-2222-4222-8222-222222222222  node-b  100.64.0.2:7443');
    expect(text).toContain('version 1.2.3');
    expect(text).toContain('AB:AB:AB');
  });

  it('says why it is unavailable, and that nothing was found', async () => {
    await rig.boot({ yaml: YAML });
    await writeToken();
    const base = { mode: 'tailnet', lastScanAt: 5, nodes: 2, daemons: [] };
    await runDiscoverCommand(
      context,
      answering({ ...base, state: 'unavailable', reason: 'no_socket' }),
    );
    expect(out.join('\n')).toContain('reason: no_socket');
    out.length = 0;
    await runDiscoverCommand(context, answering({ ...base, state: 'ok', reason: null }));
    expect(out.join('\n')).toContain('No daemon found (2 nodes');
  });

  it('fails clearly with no daemon, with a refusal or with an answer it does not know', async () => {
    expect(await runDiscoverCommand(context)).toBe(EXIT_FAILED);
    expect(err.join('\n')).toContain('No daemon is running');
    await rig.boot({ yaml: YAML });
    await writeToken();
    err.length = 0;
    expect(await runDiscoverCommand(context, answering({}, 403))).toBe(EXIT_FAILED);
    expect(err.join('\n')).toContain('HTTP 403');
    err.length = 0;
    expect(await runDiscoverCommand(context, answering({ nope: true }))).toBe(EXIT_FAILED);
    expect(err.join('\n')).toContain('could not answer');
  });
});
