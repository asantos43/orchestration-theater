// SPDX-License-Identifier: MPL-2.0
import https from 'node:https';
import type { TLSSocket } from 'node:tls';
import { DiscoveryBeaconSchema, type DiscoveryBeacon } from '@otheater/protocol';

/**
 * The probe of the autodiscovery (Phase 12, P19; N381): `GET /v1/discovery/beacon` on the VPN
 * listener of another daemon. [proposta] The certificate of a daemon is its own (self-signed) and a
 * device pins its fingerprint, so the probe does not check a chain: it takes the fingerprint from the
 * TLS handshake itself and compares it with the one the body claims. A daemon that says one thing and
 * presents another is `fingerprint_mismatch`. The fingerprint that is kept is always the one of the
 * handshake. Finding is not trusting: nothing here sends a token, and the first real connection goes
 * through the pairing (N168).
 */

/** How the probe of one node ended. */
export type ProbeResult =
  /** A daemon answered. */
  | { readonly kind: 'daemon'; readonly beacon: DiscoveryBeacon }
  /** Nothing of OTheater is there: refused, timed out, not TLS, another answer, or the beacon is off. */
  | { readonly kind: 'none' }
  /** Something answered the probe with a 200 that is not what the probe answers, or lies about the certificate. */
  | { readonly kind: 'rejected'; readonly reason: 'bad_beacon' | 'fingerprint_mismatch' };

export interface ProbeTarget {
  readonly address: string;
  readonly port: number;
  readonly timeoutMs: number;
}

export type Prober = (target: ProbeTarget) => Promise<ProbeResult>;

/** The body of the beacon is a few dozen bytes; anything past this is not one. */
const MAX_BODY_BYTES = 4096;

/** `AA:BB:..` of Node to the lower-case hex without colons, the form the daemons use. */
function fingerprintOf(socket: TLSSocket): string | undefined {
  const certificate = socket.getPeerCertificate();
  const text: unknown = certificate.fingerprint256;
  if (typeof text !== 'string' || text === '') return undefined;
  return text.replaceAll(':', '').toLowerCase();
}

export const probeBeacon: Prober = ({ address, port, timeoutMs }) =>
  new Promise((resolve) => {
    let settled = false;
    const done = (result: ProbeResult): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const request = https.request(
      {
        host: address,
        port,
        path: '/v1/discovery/beacon',
        method: 'GET',
        // The fingerprint of the handshake is what is checked (see above), not a chain of authorities.
        rejectUnauthorized: false,
        timeout: timeoutMs,
        // A node answers once: no socket is kept for the next scan.
        agent: false,
        headers: { accept: 'application/json' },
      },
      (response) => {
        const real = fingerprintOf(response.socket as TLSSocket);
        if (response.statusCode !== 200) {
          response.resume();
          done({ kind: 'none' });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) {
            request.destroy();
            done({ kind: 'rejected', reason: 'bad_beacon' });
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          let body: unknown;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            done({ kind: 'rejected', reason: 'bad_beacon' });
            return;
          }
          const parsed = DiscoveryBeaconSchema.safeParse(body);
          if (!parsed.success) {
            done({ kind: 'rejected', reason: 'bad_beacon' });
            return;
          }
          if (real === undefined || parsed.data.fingerprint !== real) {
            done({ kind: 'rejected', reason: 'fingerprint_mismatch' });
            return;
          }
          done({ kind: 'daemon', beacon: parsed.data });
        });
        response.on('error', () => {
          done({ kind: 'none' });
        });
      },
    );
    request.on('timeout', () => {
      request.destroy();
      done({ kind: 'none' });
    });
    request.on('error', () => {
      done({ kind: 'none' });
    });
    request.end();
  });
