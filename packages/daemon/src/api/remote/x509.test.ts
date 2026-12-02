// SPDX-License-Identifier: MPL-2.0
import { X509Certificate, createPrivateKey, createPublicKey } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ipBytes,
  keyMatchesCertificate,
  makeSelfSigned,
  normalizeFingerprint,
  readCertificate,
} from './x509.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-02T12:00:00Z');

function make(overrides: Partial<Parameters<typeof makeSelfSigned>[0]> = {}) {
  return makeSelfSigned({
    commonName: 'otheater-test',
    dnsNames: ['daemon.example.test'],
    ipAddresses: ['100.64.0.7', 'fd7a:115c:a1e0::1'],
    notBefore: NOW - DAY,
    notAfter: NOW + 30 * DAY,
    ...overrides,
  });
}

describe('ipBytes', () => {
  it('gives the bytes of an IPv4 and of an IPv6 address', () => {
    expect([...(ipBytes('100.64.0.7') ?? [])]).toEqual([100, 64, 0, 7]);
    expect(ipBytes('::1')?.length).toBe(16);
    expect(ipBytes('::1')?.[15]).toBe(1);
    expect(ipBytes('fd7a:115c:a1e0::1')?.[0]).toBe(0xfd);
    expect([...(ipBytes('::ffff:10.0.0.1')?.subarray(12) ?? [])]).toEqual([10, 0, 0, 1]);
  });

  it('ignores a zone id and rejects what is not an address', () => {
    expect(ipBytes('fe80::1%eth0')?.length).toBe(16);
    expect(ipBytes('host.example')).toBeUndefined();
    expect(ipBytes('999.1.1.1')).toBeUndefined();
  });
});

describe('makeSelfSigned', () => {
  it('makes a certificate that node reads, with the fingerprint it reports', () => {
    const made = make();
    const certificate = new X509Certificate(made.certPem);
    expect(normalizeFingerprint(certificate.fingerprint256)).toBe(made.fingerprint);
    expect(made.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(certificate.subject).toBe('CN=otheater-test');
    expect(certificate.issuer).toBe('CN=otheater-test');
    expect(certificate.ca).toBe(false);
  });

  it('is signed by its own key', () => {
    const made = make();
    const certificate = new X509Certificate(made.certPem);
    expect(certificate.verify(createPublicKey(made.keyPem))).toBe(true);
    expect(certificate.checkPrivateKey(createPrivateKey(made.keyPem))).toBe(true);
  });

  it('carries the names and addresses in the subjectAltName, and the validity it was given', () => {
    const made = make();
    const info = readCertificate(made.certPem);
    expect(info.alternativeNames).toContain('DNS:daemon.example.test');
    expect(info.alternativeNames).toContain('IP Address:100.64.0.7');
    expect(
      info.alternativeNames.some((entry) => entry.startsWith('IP Address:FD7A:115C:A1E0')),
    ).toBe(true);
    // The date is written in whole seconds.
    expect(info.notBefore).toBe(NOW - DAY);
    expect(info.notAfter).toBe(NOW + 30 * DAY);
    expect(info.fingerprint).toBe(made.fingerprint);
  });

  it('is good for the addresses it names and for no other', () => {
    const certificate = new X509Certificate(make().certPem);
    expect(certificate.checkIP('100.64.0.7')).toBe('100.64.0.7');
    expect(certificate.checkIP('100.64.0.8')).toBeUndefined();
    expect(certificate.checkHost('daemon.example.test')).toBe('daemon.example.test');
  });

  it('writes a date after 2049 as GeneralizedTime and node still reads it', () => {
    const far = Date.parse('2060-01-01T00:00:00Z');
    expect(readCertificate(make({ notAfter: far }).certPem).notAfter).toBe(far);
  });

  it('makes a new key and a new serial each time', () => {
    const a = make();
    const b = make();
    expect(a.fingerprint).not.toBe(b.fingerprint);
    expect(a.keyPem).not.toBe(b.keyPem);
    expect(new X509Certificate(a.certPem).serialNumber).not.toBe(
      new X509Certificate(b.certPem).serialNumber,
    );
  });

  it('keyMatchesCertificate tells a swapped key', () => {
    const a = make();
    const b = make();
    expect(keyMatchesCertificate(a.certPem, createPrivateKey(a.keyPem))).toBe(true);
    expect(keyMatchesCertificate(a.certPem, createPrivateKey(b.keyPem))).toBe(false);
  });
});

describe('readCertificate', () => {
  it('throws for text that is not a certificate', () => {
    expect(() => readCertificate('not a certificate')).toThrow();
  });
});

describe('normalizeFingerprint', () => {
  it('drops the colons and lower-cases', () => {
    expect(normalizeFingerprint('AB:CD:0F')).toBe('abcd0f');
  });
});
