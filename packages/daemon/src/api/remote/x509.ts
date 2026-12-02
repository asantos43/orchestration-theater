// SPDX-License-Identifier: MPL-2.0
import {
  X509Certificate,
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from 'node:crypto';
import { isIP } from 'node:net';

/**
 * A self-signed certificate for the TLS of `api.remote: vpn` (Phase 12, P18a, N168). [proposta] The
 * choice of how to make it: no dependency and no `openssl` binary, because Node has no API that
 * signs a certificate. The daemon builds the DER of an X.509 v3 by hand (a few dozen lines of
 * length-prefixed bytes) around an ECDSA P-256 key of `node:crypto`, signs it with ECDSA and SHA-256,
 * and the tests read it back with `crypto.X509Certificate`, which checks the signature. The
 * certificate is a leaf (`CA:FALSE`, `digitalSignature`, `serverAuth`) with a `subjectAltName` for the
 * address of the VPN and the names the person listed. The device does not trust a chain: it pins the
 * SHA-256 of the certificate (the fingerprint), so what this has to get right is only that a TLS
 * stack accepts it and that the fingerprint is stable until the file is replaced.
 */

// ---- DER ----

const TAG = {
  integer: 0x02,
  bitString: 0x03,
  octetString: 0x04,
  oid: 0x06,
  utf8String: 0x0c,
  utcTime: 0x17,
  generalizedTime: 0x18,
  sequence: 0x30,
  set: 0x31,
  boolean: 0x01,
} as const;

function lengthOf(size: number): Buffer {
  if (size < 0x80) return Buffer.from([size]);
  if (size < 0x100) return Buffer.from([0x81, size]);
  if (size < 0x10000) return Buffer.from([0x82, size >> 8, size & 0xff]);
  throw new Error('a DER element this large is not needed here');
}

function der(tag: number, ...parts: readonly Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), lengthOf(body.length), body]);
}

/** A non-negative INTEGER from its big-endian bytes: no redundant leading zero, one when the top bit is set. */
function integer(bytes: Buffer): Buffer {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start += 1;
  const trimmed = bytes.subarray(start);
  const first = trimmed[0] ?? 0;
  return der(TAG.integer, first >= 0x80 ? Buffer.concat([Buffer.from([0]), trimmed]) : trimmed);
}

function oid(dotted: string): Buffer {
  const numbers = dotted.split('.').map(Number);
  const [first, second, ...rest] = numbers;
  if (first === undefined || second === undefined) throw new Error(`bad OID ${dotted}`);
  const bytes: number[] = [first * 40 + second];
  for (const value of rest) {
    const chunk: number[] = [value & 0x7f];
    let remaining = Math.floor(value / 128);
    while (remaining > 0) {
      chunk.unshift((remaining & 0x7f) | 0x80);
      remaining = Math.floor(remaining / 128);
    }
    bytes.push(...chunk);
  }
  return der(TAG.oid, Buffer.from(bytes));
}

const OID = {
  ecdsaWithSha256: '1.2.840.10045.4.3.2',
  commonName: '2.5.4.3',
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  extKeyUsage: '2.5.29.37',
  subjectAltName: '2.5.29.17',
  serverAuth: '1.3.6.1.5.5.7.3.1',
} as const;

function time(milliseconds: number): Buffer {
  const date = new Date(milliseconds);
  const pad = (value: number, width = 2): string => String(value).padStart(width, '0');
  const year = date.getUTCFullYear();
  const rest =
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z';
  // RFC 5280 4.1.2.5: UTCTime up to 2049, GeneralizedTime from 2050.
  return year < 2050
    ? der(TAG.utcTime, Buffer.from(pad(year % 100) + rest, 'ascii'))
    : der(TAG.generalizedTime, Buffer.from(pad(year, 4) + rest, 'ascii'));
}

/** The bytes of an IPv4 or IPv6 address (4 or 16), or `undefined` when the text is neither. */
export function ipBytes(address: string): Buffer | undefined {
  const text = address.split('%')[0] ?? address;
  const family = isIP(text);
  if (family === 4) return Buffer.from(text.split('.').map(Number));
  if (family !== 6) return undefined;
  // IPv6: expand `::` and an embedded IPv4 tail into eight groups of 16 bits.
  let groups = text;
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(groups)?.[1];
  if (tail !== undefined) {
    const quad = tail.split('.').map(Number);
    groups = `${groups.slice(0, -tail.length)}${(((quad[0] ?? 0) << 8) | (quad[1] ?? 0)).toString(16)}:${(((quad[2] ?? 0) << 8) | (quad[3] ?? 0)).toString(16)}`;
  }
  const [head = '', back] = groups.split('::');
  const front = head === '' ? [] : head.split(':');
  const after = back === undefined || back === '' ? [] : back.split(':');
  const missing = 8 - front.length - after.length;
  const all =
    back === undefined ? front : [...front, ...Array<string>(missing).fill('0'), ...after];
  if (all.length !== 8) return undefined;
  const out = Buffer.alloc(16);
  all.forEach((group, index) => {
    out.writeUInt16BE(parseInt(group, 16), index * 2);
  });
  return out;
}

// ---- the certificate ----

export interface SelfSignedOptions {
  /** The common name of the subject and the issuer (the same: self-signed). */
  readonly commonName: string;
  /** Names for the `subjectAltName` (`dNSName`). */
  readonly dnsNames: readonly string[];
  /** Addresses for the `subjectAltName` (`iPAddress`); an entry that is not an address is ignored. */
  readonly ipAddresses: readonly string[];
  /** Start and end of the validity, in milliseconds since the epoch. */
  readonly notBefore: number;
  readonly notAfter: number;
}

export interface SelfSigned {
  /** PKCS#8 PEM of the private key. */
  readonly keyPem: string;
  readonly certPem: string;
  /** SHA-256 of the DER of the certificate, lower-case hex without colons. */
  readonly fingerprint: string;
}

function subjectAltName(options: SelfSignedOptions): Buffer {
  const names: Buffer[] = [];
  for (const name of options.dnsNames) {
    names.push(der(0x82, Buffer.from(name, 'ascii')));
  }
  for (const address of options.ipAddresses) {
    const bytes = ipBytes(address);
    if (bytes !== undefined) names.push(der(0x87, bytes));
  }
  return der(
    TAG.sequence,
    oid(OID.subjectAltName),
    der(TAG.octetString, der(TAG.sequence, ...names)),
  );
}

function extensions(options: SelfSignedOptions): Buffer {
  const critical = der(TAG.boolean, Buffer.from([0xff]));
  const list = [
    // CA:FALSE: an empty `BasicConstraints` (the default of `cA` is FALSE).
    der(TAG.sequence, oid(OID.basicConstraints), critical, der(TAG.octetString, der(TAG.sequence))),
    // digitalSignature (bit 0): what ECDHE signs the handshake with.
    der(
      TAG.sequence,
      oid(OID.keyUsage),
      critical,
      der(TAG.octetString, der(TAG.bitString, Buffer.from([0x07, 0x80]))),
    ),
    der(
      TAG.sequence,
      oid(OID.extKeyUsage),
      der(TAG.octetString, der(TAG.sequence, oid(OID.serverAuth))),
    ),
    subjectAltName(options),
  ];
  // `[3] EXPLICIT Extensions`.
  return der(0xa3, der(TAG.sequence, ...list));
}

/** Makes a key pair and a self-signed certificate for it. Random: a new serial and a new key each call. */
export function makeSelfSigned(options: SelfSignedOptions): SelfSigned {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const algorithm = der(TAG.sequence, oid(OID.ecdsaWithSha256));
  const name = der(
    TAG.sequence,
    der(
      TAG.set,
      der(TAG.sequence, oid(OID.commonName), der(TAG.utf8String, Buffer.from(options.commonName))),
    ),
  );
  // A positive serial of 16 random bytes whose top bit is clear (RFC 5280: at most 20 octets).
  const serialBytes = randomBytes(16);
  serialBytes[0] = (serialBytes[0] ?? 0) & 0x7f;
  if (serialBytes[0] === 0) serialBytes[0] = 1;
  const tbs = der(
    TAG.sequence,
    der(0xa0, integer(Buffer.from([2]))), // version: v3
    integer(serialBytes),
    algorithm,
    name,
    der(TAG.sequence, time(options.notBefore), time(options.notAfter)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    extensions(options),
  );
  const signature = sign('sha256', tbs, privateKey);
  const certificate = der(
    TAG.sequence,
    tbs,
    algorithm,
    der(TAG.bitString, Buffer.concat([Buffer.from([0]), signature])),
  );
  return {
    keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    certPem: pemOf(certificate),
    fingerprint: createHash('sha256').update(certificate).digest('hex'),
  };
}

function pemOf(derBytes: Buffer): string {
  const body = derBytes.toString('base64').replace(/(.{64})/g, '$1\n');
  return `-----BEGIN CERTIFICATE-----\n${body}${body.endsWith('\n') ? '' : '\n'}-----END CERTIFICATE-----\n`;
}

// ---- reading it back ----

export interface CertificateInfo {
  /** SHA-256 of the DER, lower-case hex without colons. */
  readonly fingerprint: string;
  readonly notBefore: number;
  readonly notAfter: number;
  /** The `subjectAltName` entries as text (`DNS:host`, `IP Address:100.64.0.7`). */
  readonly alternativeNames: readonly string[];
}

/** `AB:CD:...` (the form of `X509Certificate.fingerprint256`) as lower-case hex without colons. */
export function normalizeFingerprint(text: string): string {
  return text.replace(/:/g, '').toLowerCase();
}

/** What a PEM certificate says; throws `Error` when it is not a certificate. */
export function readCertificate(certPem: string): CertificateInfo {
  const certificate = new X509Certificate(certPem);
  return {
    fingerprint: normalizeFingerprint(certificate.fingerprint256),
    notBefore: Date.parse(certificate.validFrom),
    notAfter: Date.parse(certificate.validTo),
    alternativeNames: (certificate.subjectAltName ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry !== ''),
  };
}

/** True when `key` is the private key of the certificate (a file that was swapped by hand fails). */
export function keyMatchesCertificate(certPem: string, key: KeyObject): boolean {
  return new X509Certificate(certPem).checkPrivateKey(key);
}
