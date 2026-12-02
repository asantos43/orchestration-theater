// SPDX-License-Identifier: MPL-2.0
import { chmod, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDataDir } from '../../test-helpers.js';
import { loadOrCreateTls, readTlsFingerprint, type LoadTlsOptions } from './tls-store.js';
import { makeSelfSigned, readCertificate } from './x509.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-02T12:00:00Z');
const posix = process.platform !== 'win32';

describe('loadOrCreateTls', () => {
  let dir: string;
  let dispose: () => Promise<void>;
  let keyFile: string;
  let certFile: string;
  let generated: string[];
  const clock = { at: NOW };

  beforeEach(async () => {
    const tmp = await makeTempDataDir();
    dir = tmp.dir;
    dispose = tmp.dispose;
    keyFile = join(dir, 'api-tls-key.pem');
    certFile = join(dir, 'api-tls-cert.pem');
    generated = [];
    clock.at = NOW;
  });
  afterEach(async () => {
    await dispose();
  });

  const options = (): LoadTlsOptions => ({
    keyFile,
    certFile,
    validityMs: 30 * DAY,
    hosts: ['100.64.0.7', 'daemon.example.test'],
    commonName: 'otheater-test',
    now: () => clock.at,
    onGenerated: (reason) => generated.push(reason),
  });

  it('makes the pair on the first start, key at 0600, and reuses it after', async () => {
    const first = await loadOrCreateTls(options());
    expect(generated).toEqual(['first']);
    if (posix) expect((await stat(keyFile)).mode & 0o777).toBe(0o600);
    const second = await loadOrCreateTls(options());
    expect(second.fingerprint).toBe(first.fingerprint);
    expect(second.notAfter).toBe(first.notAfter);
    expect(generated).toEqual(['first']);
    expect(await readTlsFingerprint(certFile)).toBe(first.fingerprint);
  });

  it('makes a new one when the certificate has run out', async () => {
    const first = await loadOrCreateTls(options());
    clock.at = NOW + 31 * DAY;
    const second = await loadOrCreateTls(options());
    expect(second.fingerprint).not.toBe(first.fingerprint);
    expect(generated).toEqual(['first', 'expired']);
  });

  it('makes a new one when a file is garbled, or the key is not the one of the certificate', async () => {
    const first = await loadOrCreateTls(options());
    await writeFile(certFile, 'garbage');
    const second = await loadOrCreateTls(options());
    expect(second.fingerprint).not.toBe(first.fingerprint);

    const other = makeSelfSigned({
      commonName: 'x',
      dnsNames: [],
      ipAddresses: [],
      notBefore: NOW - DAY,
      notAfter: NOW + DAY,
    });
    await writeFile(keyFile, other.keyPem, { mode: 0o600 });
    const third = await loadOrCreateTls(options());
    expect(third.fingerprint).not.toBe(second.fingerprint);
    expect(generated).toEqual(['first', 'unreadable', 'unreadable']);
  });

  it('makes a new one when only one of the two files is there', async () => {
    await loadOrCreateTls(options());
    await rm(certFile);
    await loadOrCreateTls(options());
    expect(generated).toEqual(['first', 'unreadable']);
  });

  it.runIf(posix)('replaces a key that others could read', async () => {
    const first = await loadOrCreateTls(options());
    await chmod(keyFile, 0o644);
    const second = await loadOrCreateTls(options());
    expect(second.fingerprint).not.toBe(first.fingerprint);
    expect(generated).toEqual(['first', 'unreadable']);
    expect((await stat(keyFile)).mode & 0o777).toBe(0o600);
  });

  it('puts the hosts in the certificate, addresses and names apart', async () => {
    const made = await loadOrCreateTls(options());
    const info = readCertificate(made.cert);
    expect(info.alternativeNames).toContain('IP Address:100.64.0.7');
    expect(info.alternativeNames).toContain('DNS:daemon.example.test');
    expect(await readFile(certFile, 'utf8')).toBe(made.cert);
  });
});

describe('readTlsFingerprint', () => {
  it('is undefined for a missing file and for a file that is not a certificate', async () => {
    const tmp = await makeTempDataDir();
    try {
      const file = join(tmp.dir, 'cert.pem');
      expect(await readTlsFingerprint(file)).toBeUndefined();
      await writeFile(file, 'nope');
      expect(await readTlsFingerprint(file)).toBeUndefined();
    } finally {
      await tmp.dispose();
    }
  });
});
