// SPDX-License-Identifier: MPL-2.0
import {
  API_ROUTES,
  ExtensionDeviceListSchema,
  ExtensionPairCodeSchema,
  type AnyApiRoute,
} from '@otheater/protocol';
import { readApiToken, readDiscovery } from './api/files.js';
import { EXIT_FAILED, EXIT_OK, type CommandContext } from './commands.js';
import { dataPaths } from './paths.js';

/** The `fetch` the command uses to reach the daemon; tests give their own. */
export type ExtensionFetch = typeof fetch;

export type ExtensionAction = 'pair-code' | 'list' | 'revoke';

/**
 * `ot extension pair-code`, `ot extension list` and `ot extension revoke <id>` (Phase 12, P17a). They
 * ask the running daemon over the loopback with the owner token read from `api-token` (the routes
 * answer to that token only), as `ot pair` does for a phone. `pair-code` prints the six digits, how
 * long they live and the address to type in the popup of the extension. The code is shown on the
 * screen and nowhere else: no log, no event, no file. There is no certificate to check: the extension
 * talks to the daemon over the loopback only.
 */
export async function runExtensionCommand(
  context: CommandContext,
  action: ExtensionAction,
  id: string | undefined,
  fetchImpl: ExtensionFetch = fetch,
): Promise<number> {
  const paths = dataPaths(context.dataDir);
  const discovery = await readDiscovery(paths.apiDiscovery);
  if (discovery.kind !== 'live') {
    context.err(context.t('extension.noApi'));
    return EXIT_FAILED;
  }
  const token = await readApiToken(paths.apiToken);
  if (token === undefined) {
    context.err(context.t('extension.noToken'));
    return EXIT_FAILED;
  }
  const route: AnyApiRoute =
    action === 'pair-code'
      ? API_ROUTES.createExtensionPairCode
      : action === 'list'
        ? API_ROUTES.listExtensionDevices
        : API_ROUTES.revokeExtensionDevice;
  const path =
    action === 'revoke' ? route.path.replace(':id', encodeURIComponent(id ?? '')) : route.path;
  let response: Response;
  try {
    response = await fetchImpl(`${discovery.info.url}${path}`, {
      method: route.method,
      headers: { authorization: `Bearer ${token}` },
    });
  } catch {
    context.err(context.t('extension.unreachable', { url: discovery.info.url }));
    return EXIT_FAILED;
  }
  if (response.status === 404) {
    context.err(context.t(action === 'revoke' ? 'extension.noSuchDevice' : 'extension.off'));
    return EXIT_FAILED;
  }
  if (response.status === 401 || response.status === 403) {
    context.err(context.t('extension.rejected', { status: response.status }));
    return EXIT_FAILED;
  }
  if (!response.ok) {
    context.err(context.t('extension.failed', { status: response.status }));
    return EXIT_FAILED;
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (action === 'revoke') {
    context.out(context.t('extension.revoked'));
    return EXIT_OK;
  }
  if (action === 'list') {
    const parsed = ExtensionDeviceListSchema.safeParse(body);
    if (!parsed.success) {
      context.err(context.t('extension.failed', { status: response.status }));
      return EXIT_FAILED;
    }
    if (parsed.data.devices.length === 0) {
      context.out(context.t('extension.noDevices'));
      return EXIT_OK;
    }
    for (const device of parsed.data.devices) {
      context.out(
        context.t('extension.device', {
          id: device.id,
          name: device.name,
          state: context.t(
            device.stopped
              ? 'extension.stopped'
              : device.connected
                ? 'extension.connected'
                : 'extension.offline',
          ),
          createdAt: new Date(device.createdAt).toISOString(),
          lastSeen:
            device.lastSeenAt === null
              ? context.t('extension.never')
              : new Date(device.lastSeenAt).toISOString(),
        }),
      );
    }
    return EXIT_OK;
  }
  const parsed = ExtensionPairCodeSchema.safeParse(body);
  if (!parsed.success) {
    context.err(context.t('extension.failed', { status: response.status }));
    return EXIT_FAILED;
  }
  context.out(
    context.t('extension.code', {
      code: parsed.data.code,
      seconds: Math.max(1, Math.round(parsed.data.expiresInMs / 1000)),
    }),
  );
  context.out(context.t('extension.address', { url: parsed.data.url }));
  return EXIT_OK;
}
