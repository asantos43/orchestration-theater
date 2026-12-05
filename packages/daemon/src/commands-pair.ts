// SPDX-License-Identifier: MPL-2.0
import { API_ROUTES, DeviceListSchema, PairCodeSchema, type AnyApiRoute } from '@otheater/protocol';
import { readApiToken, readDiscovery } from './api/files.js';
import { readTlsFingerprint } from './api/remote/tls-store.js';
import { EXIT_FAILED, EXIT_OK, type CommandContext } from './commands.js';
import { dataPaths } from './paths.js';

/** The `fetch` the commands use to reach the daemon; tests give their own. */
export type PairFetch = typeof fetch;

/** `AA:BB:..`, the way OpenSSL and the browsers print the SHA-256 of a certificate. */
export function colonFingerprint(hex: string): string {
  return (hex.toUpperCase().match(/.{2}/g) ?? []).join(':');
}

/**
 * `ot pair`, `ot pair list` and `ot pair revoke <id>` (Phase 12, P18a, N398). They ask the running
 * daemon over the loopback, with the owner token read from `api-token` (the routes answer to that
 * token only). `ot pair` prints the six digits, how long they live, the address a device calls and the
 * fingerprint of the certificate it must pin: that fingerprint is the trust of the pairing, so it is
 * read here, on the machine of the daemon, and typed (or scanned, in Phase 14) on the device. The code
 * is shown on the screen and nowhere else: no log, no event, no file.
 */
export async function runPairCommand(
  context: CommandContext,
  action: 'issue' | 'list' | 'revoke',
  id: string | undefined,
  fetchImpl: PairFetch = fetch,
): Promise<number> {
  const paths = dataPaths(context.dataDir);
  const discovery = await readDiscovery(paths.apiDiscovery);
  if (discovery.kind !== 'live') {
    context.err(context.t('pair.noApi'));
    return EXIT_FAILED;
  }
  const token = await readApiToken(paths.apiToken);
  if (token === undefined) {
    context.err(context.t('pair.noToken'));
    return EXIT_FAILED;
  }
  const route: AnyApiRoute =
    action === 'issue'
      ? API_ROUTES.createPairCode
      : action === 'list'
        ? API_ROUTES.listDevices
        : API_ROUTES.revokeDevice;
  const path =
    action === 'revoke' ? route.path.replace(':id', encodeURIComponent(id ?? '')) : route.path;
  let response: Response;
  try {
    response = await fetchImpl(`${discovery.info.url}${path}`, {
      method: route.method,
      headers: { authorization: `Bearer ${token}` },
    });
  } catch {
    context.err(context.t('pair.unreachable', { url: discovery.info.url }));
    return EXIT_FAILED;
  }
  if (response.status === 404) {
    context.err(context.t(action === 'revoke' ? 'pair.noSuchDevice' : 'pair.remoteOff'));
    return EXIT_FAILED;
  }
  if (response.status === 401 || response.status === 403) {
    context.err(context.t('pair.rejected', { status: response.status }));
    return EXIT_FAILED;
  }
  if (!response.ok) {
    context.err(context.t('pair.failed', { status: response.status }));
    return EXIT_FAILED;
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (action === 'revoke') {
    context.out(context.t('pair.revoked'));
    return EXIT_OK;
  }
  if (action === 'list') {
    const parsed = DeviceListSchema.safeParse(body);
    if (!parsed.success) {
      context.err(context.t('pair.failed', { status: response.status }));
      return EXIT_FAILED;
    }
    if (parsed.data.devices.length === 0) {
      context.out(context.t('pair.noDevices'));
      return EXIT_OK;
    }
    for (const device of parsed.data.devices) {
      context.out(
        context.t('pair.device', {
          id: device.id,
          name: device.name,
          createdAt: new Date(device.createdAt).toISOString(),
          lastSeen:
            device.lastSeenAt === null
              ? context.t('pair.never')
              : new Date(device.lastSeenAt).toISOString(),
        }),
      );
    }
    return EXIT_OK;
  }
  const parsed = PairCodeSchema.safeParse(body);
  if (!parsed.success) {
    context.err(context.t('pair.failed', { status: response.status }));
    return EXIT_FAILED;
  }
  const code = parsed.data;
  context.out(
    context.t('pair.code', {
      code: code.code,
      seconds: Math.max(1, Math.round(code.expiresInMs / 1000)),
    }),
  );
  context.out(context.t('pair.address', { url: code.url }));
  context.out(
    code.fingerprint === null
      ? context.t('pair.proxyCertificate')
      : context.t('pair.fingerprint', { fingerprint: colonFingerprint(code.fingerprint) }),
  );
  // Phase 12, P21a: the reverse proxy must call the port of its own, so the person is told which one it is.
  if (code.mode === 'proxy' && discovery.info.proxyPort !== undefined) {
    context.out(context.t('pair.proxyPort', { port: discovery.info.proxyPort }));
  }
  return EXIT_OK;
}

/**
 * `ot api fingerprint`: the SHA-256 of the certificate of the VPN listener, read from the file in the data
 * folder (no daemon needed; the file is there once the daemon has started with `api.remote: vpn`).
 */
export async function runApiFingerprintCommand(context: CommandContext): Promise<number> {
  const found = await readTlsFingerprint(dataPaths(context.dataDir).apiTlsCert);
  if (found === undefined) {
    context.err(context.t('api.noCertificate'));
    return EXIT_FAILED;
  }
  context.out(colonFingerprint(found));
  return EXIT_OK;
}
