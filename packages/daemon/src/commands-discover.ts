// SPDX-License-Identifier: MPL-2.0
import { API_ROUTES, DiscoveryStateSchema } from '@otheater/protocol';
import { readApiToken, readDiscovery } from './api/files.js';
import { EXIT_FAILED, EXIT_OK, type CommandContext } from './commands.js';
import { colonFingerprint, type PairFetch } from './commands-pair.js';
import { dataPaths } from './paths.js';

/**
 * `ot discover` (Phase 12, P19, N381): the daemons the running daemon found on the tailnet. It asks
 * `GET /v1/discovery` over the loopback with the owner token, the way `ot pair` does, and prints one line
 * per daemon (id, host, address and port, version) and the fingerprint to compare when pairing. It says
 * why when the discovery is off or unavailable. It writes nothing and never prints the user of a node.
 */
export async function runDiscoverCommand(
  context: CommandContext,
  fetchImpl: PairFetch = fetch,
): Promise<number> {
  const paths = dataPaths(context.dataDir);
  const discovery = await readDiscovery(paths.apiDiscovery);
  if (discovery.kind !== 'live') {
    context.err(context.t('discover.noApi'));
    return EXIT_FAILED;
  }
  const token = await readApiToken(paths.apiToken);
  if (token === undefined) {
    context.err(context.t('discover.noToken'));
    return EXIT_FAILED;
  }
  const route = API_ROUTES.getDiscovery;
  let response: Response;
  try {
    response = await fetchImpl(`${discovery.info.url}${route.path}`, {
      method: route.method,
      headers: { authorization: `Bearer ${token}` },
    });
  } catch {
    context.err(context.t('discover.unreachable', { url: discovery.info.url }));
    return EXIT_FAILED;
  }
  if (response.status === 401 || response.status === 403) {
    context.err(context.t('discover.rejected', { status: String(response.status) }));
    return EXIT_FAILED;
  }
  const parsed = response.ok
    ? DiscoveryStateSchema.safeParse(await response.json().catch(() => undefined))
    : undefined;
  if (parsed?.success !== true) {
    context.err(context.t('discover.failed', { status: String(response.status) }));
    return EXIT_FAILED;
  }
  const state = parsed.data;
  if (state.state === 'off') {
    context.out(context.t('discover.off'));
    return EXIT_OK;
  }
  if (state.state === 'pending') {
    context.out(context.t('discover.pending'));
    return EXIT_OK;
  }
  if (state.state === 'unavailable') {
    context.out(context.t('discover.unavailable', { reason: state.reason ?? 'unknown' }));
    return EXIT_OK;
  }
  if (state.daemons.length === 0) {
    context.out(context.t('discover.none', { nodes: String(state.nodes) }));
    return EXIT_OK;
  }
  for (const daemon of state.daemons) {
    context.out(
      context.t('discover.daemon', {
        id: daemon.daemonId,
        host: daemon.host,
        address: daemon.address,
        port: String(daemon.port),
        version: daemon.version,
        fingerprint: colonFingerprint(daemon.fingerprint),
      }),
    );
  }
  return EXIT_OK;
}
