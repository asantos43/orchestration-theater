// SPDX-License-Identifier: MPL-2.0
import { createPrivateKey } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import type { ApiTlsGeneratedReason } from '@otheater/protocol';
import { isPrivateRegularFile, writePrivateFile } from '../files.js';
import {
  keyMatchesCertificate,
  makeSelfSigned,
  readCertificate,
  type CertificateInfo,
} from './x509.js';

/**
 * The certificate and the key of the VPN listener, kept in the data folder (Phase 12, P18a, N168):
 * `api-tls-key.pem` (mode 0600) and `api-tls-cert.pem`. They are made on the first start of
 * `api.remote: vpn` and reused after, so the fingerprint a device pinned stays the same until the
 * certificate runs out of time or a file is damaged. [proposta] A new one is made only for those two
 * reasons (and `api.tls.generated` says so), never because the address of the VPN changed: the device
 * pins the fingerprint, not the name, so a change of address does not need a new certificate.
 */

export interface TlsMaterial {
  readonly key: string;
  readonly cert: string;
  /** SHA-256 of the DER of the certificate, lower-case hex without colons. */
  readonly fingerprint: string;
  /** End of the validity, in milliseconds since the epoch. */
  readonly notAfter: number;
}

export interface LoadTlsOptions {
  readonly keyFile: string;
  readonly certFile: string;
  /** `api.vpn.cert_validity`, in ms. */
  readonly validityMs: number;
  /** The address of the interface and every `api.vpn.hosts` entry: they go in the `subjectAltName`. */
  readonly hosts: readonly string[];
  readonly commonName: string;
  readonly now: () => number;
  /** Told when a new certificate was made and stored. */
  readonly onGenerated?: (
    reason: ApiTlsGeneratedReason,
    info: Pick<TlsMaterial, 'fingerprint' | 'notAfter'>,
  ) => void;
}

/** A day of slack before `notBefore`, for a device whose clock is a little behind. */
const CLOCK_SLACK_MS = 86_400_000;

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** The certificate in the data folder when it is good, with the reason it is not when it is not. */
async function existing(
  options: LoadTlsOptions,
): Promise<{ ok: TlsMaterial } | { reason: ApiTlsGeneratedReason }> {
  const [keyText, certText] = await Promise.all([
    readText(options.keyFile),
    readText(options.certFile),
  ]);
  if (keyText === undefined && certText === undefined) return { reason: 'first' };
  if (keyText === undefined || certText === undefined) return { reason: 'unreadable' };
  // A key that others could read is as good as published: it is replaced, not reused.
  if (!(await isPrivateRegularFile(options.keyFile))) return { reason: 'unreadable' };
  let info: CertificateInfo;
  try {
    info = readCertificate(certText);
    if (!keyMatchesCertificate(certText, createPrivateKey(keyText)))
      return { reason: 'unreadable' };
  } catch {
    return { reason: 'unreadable' };
  }
  if (!(info.notAfter > options.now())) return { reason: 'expired' };
  return {
    ok: { key: keyText, cert: certText, fingerprint: info.fingerprint, notAfter: info.notAfter },
  };
}

/**
 * The certificate and key of the VPN listener: the ones in the data folder when they are good, else a
 * new pair, written key first (0600) and certificate after, so a start that dies between the two writes
 * leaves a state the next start reads as `unreadable` and replaces.
 */
export async function loadOrCreateTls(options: LoadTlsOptions): Promise<TlsMaterial> {
  const found = await existing(options);
  if ('ok' in found) return found.ok;
  const at = options.now();
  const made = makeSelfSigned({
    commonName: options.commonName,
    dnsNames: options.hosts.filter((host) => isIP(host) === 0),
    ipAddresses: options.hosts.filter((host) => isIP(host) !== 0),
    notBefore: at - CLOCK_SLACK_MS,
    notAfter: at + options.validityMs,
  });
  await writePrivateFile(options.keyFile, made.keyPem);
  await writePrivateFile(options.certFile, made.certPem);
  const notAfter = readCertificate(made.certPem).notAfter;
  options.onGenerated?.(found.reason, { fingerprint: made.fingerprint, notAfter });
  return { key: made.keyPem, cert: made.certPem, fingerprint: made.fingerprint, notAfter };
}

/** The fingerprint of the certificate in `certFile`, or `undefined` when there is none (or it is not one). */
export async function readTlsFingerprint(certFile: string): Promise<string | undefined> {
  try {
    const text = await readText(certFile);
    return text === undefined ? undefined : readCertificate(text).fingerprint;
  } catch {
    return undefined;
  }
}
