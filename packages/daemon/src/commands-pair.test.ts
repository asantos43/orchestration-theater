// SPDX-License-Identifier: MPL-2.0
import { rm } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writePrivateFile } from './api/files.js';
import { FIXED_CODE, RemoteRig } from './api/remote/remote-rig.test-support.js';
import { readTlsFingerprint } from './api/remote/tls-store.js';
import { EXIT_FAILED, EXIT_OK, type CommandContext } from './commands.js';
import { colonFingerprint, runApiFingerprintCommand, runPairCommand } from './commands-pair.js';
import { createTranslator } from './i18n.js';

describe('colonFingerprint', () => {
  it('prints the hex pairs in capitals, joined by colons', () => {
    expect(colonFingerprint('00ff1a2b')).toBe('00:FF:1A:2B');
  });
});

describe('ot pair and ot api fingerprint', () => {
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

  describe('against a daemon on the VPN', () => {
    it('shows the code, how long it lasts, the address and the fingerprint, and nothing else says the code', async () => {
      const booted = await rig.boot({ yaml: 'api:\n  remote: vpn\n  vpn:\n    port: auto\n' });
      await writeToken();
      expect(await runPairCommand(context, 'issue', undefined)).toBe(EXIT_OK);
      const text = out.join('\n');
      expect(text).toContain(`Pairing code: ${FIXED_CODE}`);
      expect(text).toContain('expires in 120 s');
      expect(text).toContain(`Address: ${booted.remote?.publicUrl ?? 'missing'}`);
      expect(text).toContain(colonFingerprint(booted.remote?.tls?.fingerprint ?? 'missing'));
      expect(err).toEqual([]);
      expect(rig.everythingSaid()).not.toContain(FIXED_CODE);
    });

    it('lists the devices, and says so when there is none', async () => {
      const booted = await rig.boot({ yaml: 'api:\n  remote: vpn\n  vpn:\n    port: auto\n' });
      await writeToken();
      expect(await runPairCommand(context, 'list', undefined)).toBe(EXIT_OK);
      expect(out).toEqual(['No paired devices.']);
      out.length = 0;
      await booted.remote?.devices.add('Phone');
      expect(await runPairCommand(context, 'list', undefined)).toBe(EXIT_OK);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatch(/Phone {2}paired \d{4}-\d{2}-\d{2}T.* {2}last seen never$/);
    });

    it('revokes a device by its id, and says there is no such device for another', async () => {
      const booted = await rig.boot({ yaml: 'api:\n  remote: vpn\n  vpn:\n    port: auto\n' });
      await writeToken();
      const added = await booted.remote?.devices.add('Phone');
      expect(await runPairCommand(context, 'revoke', added?.id)).toBe(EXIT_OK);
      expect(out.join('\n')).toContain('Device revoked');
      expect(booted.remote?.devices.size).toBe(0);
      out.length = 0;
      expect(await runPairCommand(context, 'revoke', added?.id)).toBe(EXIT_FAILED);
      expect(err.join('\n')).toContain('There is no such device');
    });

    it('reads the fingerprint of the certificate with no daemon needed', async () => {
      const booted = await rig.boot({ yaml: 'api:\n  remote: vpn\n  vpn:\n    port: auto\n' });
      expect(await runApiFingerprintCommand(context)).toBe(EXIT_OK);
      expect(out).toEqual([colonFingerprint(booted.remote?.tls?.fingerprint ?? 'missing')]);
      expect(out[0]).toBe(
        colonFingerprint((await readTlsFingerprint(rig.paths.apiTlsCert)) ?? 'missing'),
      );
    });

    it('says there is no certificate when the file is not there', async () => {
      expect(await runApiFingerprintCommand(context)).toBe(EXIT_FAILED);
      expect(err.join('\n')).toContain('There is no certificate');
    });
  });

  describe('against a daemon behind a proxy', () => {
    it('says the certificate is the proxy one, with no fingerprint to check', async () => {
      await rig.boot({
        yaml: 'api:\n  remote: proxy\n  proxy:\n    public_url: https://ot.example.com\n',
      });
      await writeToken();
      expect(await runPairCommand(context, 'issue', undefined)).toBe(EXIT_OK);
      const text = out.join('\n');
      expect(text).toContain('Address: https://ot.example.com');
      expect(text).toContain('reverse proxy');
      expect(text).not.toContain('fingerprint (SHA-256)');
    });

    it('tells the port the reverse proxy must call, which is not the main one (P21a)', async () => {
      const booted = await rig.boot({
        yaml: 'api:\n  remote: proxy\n  proxy:\n    public_url: https://ot.example.com\n',
      });
      await writeToken();
      expect(await runPairCommand(context, 'issue', undefined)).toBe(EXIT_OK);
      const proxyPort = booted.remote?.proxyPort;
      expect(proxyPort).toBeGreaterThan(0);
      expect(out.join('\n')).toContain(`127.0.0.1:${String(proxyPort)}`);
    });
  });

  describe('when it cannot ask', () => {
    it('says so with no daemon running', async () => {
      expect(await runPairCommand(context, 'issue', undefined)).toBe(EXIT_FAILED);
      expect(err.join('\n')).toContain('No daemon is running');
    });

    it('says so with no token file', async () => {
      await rig.boot({ yaml: 'api:\n  remote: vpn\n  vpn:\n    port: auto\n' });
      await rm(rig.paths.apiToken, { force: true });
      expect(await runPairCommand(context, 'issue', undefined)).toBe(EXIT_FAILED);
      expect(err.join('\n')).toContain('api-token');
    });

    it('says pairing is off when the remote side is off (the routes are not there)', async () => {
      await rig.boot({ yaml: 'api:\n  remote: off\n' });
      await writeToken();
      expect(await runPairCommand(context, 'issue', undefined)).toBe(EXIT_FAILED);
      expect(err.join('\n')).toContain('Pairing is off');
    });

    it('says the token is not the daemon one when the daemon refuses it', async () => {
      await rig.boot({ yaml: 'api:\n  remote: vpn\n  vpn:\n    port: auto\n' });
      await writePrivateFile(rig.paths.apiToken, `${'f'.repeat(64)}\n`);
      expect(await runPairCommand(context, 'issue', undefined)).toBe(EXIT_FAILED);
      expect(err.join('\n')).toContain('HTTP 401');
    });

    it('says the daemon could not be reached when the call fails', async () => {
      await rig.boot({ yaml: 'api:\n  remote: vpn\n  vpn:\n    port: auto\n' });
      await writeToken();
      const refusing = (() => Promise.reject(new Error('refused'))) as unknown as typeof fetch;
      expect(await runPairCommand(context, 'issue', undefined, refusing)).toBe(EXIT_FAILED);
      expect(err.join('\n')).toContain('Could not reach the daemon API');
    });

    it('says the daemon could not answer for any other status or an answer it does not understand', async () => {
      await rig.boot({ yaml: 'api:\n  remote: vpn\n  vpn:\n    port: auto\n' });
      await writeToken();
      const broken = (() =>
        Promise.resolve(new Response('', { status: 500 }))) as unknown as typeof fetch;
      expect(await runPairCommand(context, 'list', undefined, broken)).toBe(EXIT_FAILED);
      expect(err.join('\n')).toContain('HTTP 500');
      err.length = 0;
      const odd = (() =>
        Promise.resolve(new Response('{"nope":1}', { status: 200 }))) as unknown as typeof fetch;
      expect(await runPairCommand(context, 'issue', undefined, odd)).toBe(EXIT_FAILED);
      expect(err.join('\n')).toContain('HTTP 200');
    });
  });
});
