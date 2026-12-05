// SPDX-License-Identifier: MPL-2.0
import type {
  DiscoveredDaemon,
  DiscoveryLostReason,
  DiscoveryOwnerBase,
  DiscoveryRejectedReason,
  DiscoveryState,
  DiscoveryUnavailableReason,
} from '@otheater/protocol';
import type { DiscoveryOwnerMode } from '../config.js';
import type { Logger } from '../logger.js';
import type { SituationSink } from '../situations.js';
import { LocalApiError, type LocalApiReader, type TailnetNode } from './localapi.js';
import type { Prober, ProbeResult } from './probe.js';

/**
 * The autodiscovery of the daemons on the tailnet (Phase 12, P19; docs/32, N381). At each interval it
 * asks the local Tailscale for the nodes (`LocalApiReader.status`), keeps the online ones the settings
 * let in, probes each one for an OTheater daemon and keeps the answers as a list. Events
 * (`discovery.*`) tell what changed, never the login name of a user. Finding is not trusting: nothing
 * here stores a token or opens a session; the pairing does that (N168).
 *
 * [proposta] Which nodes are probed:
 * - `discovery.tags` not empty: only a node that carries one of the tags (a tagged node has no user,
 *   so `owner` does not apply to it);
 * - otherwise `owner: same_user`: the node of the same Tailscale user as this one, by the `UserID` of
 *   the status (no `whois`); a peer with no `UserID` is asked to `whois`; a tagged node is left out;
 * - `owner: any`: every online node.
 * This node itself is never probed.
 */

export interface DiscoverySettings {
  readonly owner: DiscoveryOwnerMode;
  readonly tags: readonly string[];
  readonly intervalMs: number;
  readonly port: number;
  readonly timeoutMs: number;
  readonly concurrency: number;
}

export interface DiscoveryServiceOptions {
  readonly settings: DiscoverySettings;
  readonly localApi: LocalApiReader;
  readonly probe: Prober;
  /** This daemon's own id: a node that answers with it is this very daemon (another address of it). */
  readonly daemonId: string;
  readonly now: () => number;
  readonly logger: Logger;
  readonly situations?: SituationSink;
}

interface Found extends DiscoveredDaemon {
  /** The address of the Tailscale node, to say why it is gone. */
  readonly nodeKey: string;
}

/** The entry without the node key, which is only the service's own bookkeeping. */
function publicDaemon(entry: Found): DiscoveredDaemon {
  return {
    daemonId: entry.daemonId,
    version: entry.version,
    host: entry.host,
    address: entry.address,
    port: entry.port,
    fingerprint: entry.fingerprint,
    owner: entry.owner,
    foundAt: entry.foundAt,
    seenAt: entry.seenAt,
  };
}

/** The first label of `host.tailnet.ts.net.` when the node has no `HostName`. */
function hostOf(node: TailnetNode): string {
  const fromDns = node.dnsName.split('.')[0] ?? '';
  const host = node.hostName !== '' ? node.hostName : fromDns !== '' ? fromDns : node.addresses[0];
  return (host ?? 'unknown').slice(0, 256);
}

function nodeKeyOf(node: TailnetNode): string {
  return node.addresses[0] ?? node.dnsName;
}

export class DiscoveryService {
  readonly #options: DiscoveryServiceOptions;
  readonly #found = new Map<string, Found>();
  /** `host reason` pairs of a rejection already told: told once until the node answers well. */
  readonly #rejected = new Set<string>();
  #state: DiscoveryState['state'] = 'pending';
  #reason: DiscoveryUnavailableReason | null = null;
  #lastScanAt: number | null = null;
  #nodes = 0;
  #timer: NodeJS.Timeout | undefined;
  #stopped = true;
  /** Set by `stop()`: a scan that is running gives up probing. A scan with no `start()` still works. */
  #closed = false;
  #running: Promise<void> | undefined;

  constructor(options: DiscoveryServiceOptions) {
    this.#options = options;
  }

  /** The list now. */
  snapshot(): DiscoveryState {
    return {
      mode: 'tailnet',
      state: this.#state,
      reason: this.#reason,
      lastScanAt: this.#lastScanAt,
      nodes: this.#nodes,
      daemons: [...this.#found.values()].map((entry) => publicDaemon(entry)),
    };
  }

  /** Scans now and then at each interval. The first scan does not hold the start of the daemon. */
  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    this.#closed = false;
    this.#schedule(0);
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#closed = true;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    await this.#running?.catch(() => undefined);
  }

  #schedule(delayMs: number): void {
    if (this.#stopped) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.scan().finally(() => {
        this.#schedule(this.#options.settings.intervalMs);
      });
    }, delayMs);
    this.#timer.unref();
  }

  /** One scan. Two calls at the same time share the scan that is running. It never rejects. */
  scan(): Promise<void> {
    this.#running ??= this.#scan()
      .catch((error: unknown) => {
        this.#options.logger.error({ err: error }, 'a discovery scan failed');
      })
      .finally(() => {
        this.#running = undefined;
      });
    return this.#running;
  }

  async #scan(): Promise<void> {
    const { localApi, now, logger } = this.#options;
    let status;
    try {
      status = await localApi.status();
      if (status.backendState !== 'Running') {
        throw new LocalApiError('not_running', `Tailscale is ${status.backendState}`);
      }
    } catch (error) {
      const reason: DiscoveryUnavailableReason =
        error instanceof LocalApiError ? error.reason : 'bad_response';
      this.#markUnavailable(reason, error);
      return;
    }

    const wasUnavailable = this.#state === 'unavailable';
    const candidates = await this.#candidates(status.self, status.peers);
    const present = new Map<string, TailnetNode>();
    for (const node of status.peers) present.set(nodeKeyOf(node), node);

    const results = await this.#probeAll(candidates);
    const at = now();
    const seen = new Set<string>();
    for (const { node, base, result } of results) {
      const host = hostOf(node);
      if (result.kind === 'rejected') {
        this.#told(host, result.reason);
        continue;
      }
      this.#clearRejected(host);
      if (result.kind !== 'daemon') continue;
      const { beacon } = result;
      if (beacon.daemonId === this.#options.daemonId) continue;
      seen.add(beacon.daemonId);
      const address = node.addresses[0];
      if (address === undefined) continue;
      const known = this.#found.get(beacon.daemonId);
      const entry: Found = {
        daemonId: beacon.daemonId,
        version: beacon.version,
        host,
        address,
        port: this.#options.settings.port,
        fingerprint: beacon.fingerprint,
        owner: base,
        foundAt: known?.foundAt ?? at,
        seenAt: at,
        nodeKey: nodeKeyOf(node),
      };
      this.#found.set(beacon.daemonId, entry);
      if (known === undefined) {
        logger.info({ host, daemonId: beacon.daemonId }, 'a daemon was found on the tailnet');
        this.#options.situations?.record('discovery.found', {
          daemonId: entry.daemonId,
          host,
          address,
          port: entry.port,
          version: entry.version,
          owner: base,
        });
      }
    }

    const probed = new Set(candidates.map(({ node }) => nodeKeyOf(node)));
    for (const [daemonId, entry] of [...this.#found]) {
      if (seen.has(daemonId)) continue;
      const peer = present.get(entry.nodeKey);
      const reason: DiscoveryLostReason =
        peer === undefined
          ? 'removed'
          : !peer.online
            ? 'offline'
            : probed.has(entry.nodeKey)
              ? 'unreachable'
              : 'removed';
      this.#lose(daemonId, entry, reason);
    }

    this.#state = 'ok';
    this.#reason = null;
    this.#lastScanAt = at;
    this.#nodes = candidates.length;
    if (wasUnavailable) {
      logger.info({ nodes: candidates.length }, 'the local Tailscale can be read again');
      this.#options.situations?.record('discovery.available', { nodes: candidates.length });
    }
  }

  /** The online nodes the settings let in, each with the reason it is listed. */
  async #candidates(
    self: TailnetNode,
    peers: readonly TailnetNode[],
  ): Promise<{ node: TailnetNode; base: DiscoveryOwnerBase }[]> {
    const { owner, tags } = this.#options.settings;
    const chosen: { node: TailnetNode; base: DiscoveryOwnerBase }[] = [];
    for (const node of peers) {
      if (!node.online || node.addresses.length === 0) continue;
      if (tags.length > 0) {
        if (node.tags.some((tag) => tags.includes(tag))) chosen.push({ node, base: 'tag' });
        continue;
      }
      if (owner === 'any') {
        chosen.push({ node, base: 'any' });
        continue;
      }
      if (node.tags.length > 0) continue;
      if (await this.#sameUser(self, node)) chosen.push({ node, base: 'same_user' });
    }
    return chosen;
  }

  async #sameUser(self: TailnetNode, node: TailnetNode): Promise<boolean> {
    if (self.userId === undefined) return false;
    if (node.userId !== undefined) return node.userId === self.userId;
    // [proposta] A peer the status gives no user for is asked to `whois`; a failure leaves it out.
    const address = node.addresses[0];
    if (address === undefined) return false;
    try {
      const who = await this.#options.localApi.whois(`${address}:1`);
      return who?.tags.length === 0 && who.userId === self.userId;
    } catch (error) {
      this.#options.logger.debug({ err: error }, 'whois of a peer failed');
      return false;
    }
  }

  async #probeAll(
    candidates: readonly { node: TailnetNode; base: DiscoveryOwnerBase }[],
  ): Promise<{ node: TailnetNode; base: DiscoveryOwnerBase; result: ProbeResult }[]> {
    const { settings, probe } = this.#options;
    // Kept in the order of the nodes, so the events of one scan come out in a stable order.
    const out: (
      { node: TailnetNode; base: DiscoveryOwnerBase; result: ProbeResult } | undefined
    )[] = [];
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const index = next++;
        const item = candidates[index];
        if (item === undefined || this.#closed) return;
        const address = item.node.addresses[0];
        if (address === undefined) continue;
        let result: ProbeResult;
        try {
          result = await probe({ address, port: settings.port, timeoutMs: settings.timeoutMs });
        } catch {
          result = { kind: 'none' };
        }
        out[index] = { ...item, result };
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(settings.concurrency, candidates.length) }, () => worker()),
    );
    return out.filter((item) => item !== undefined);
  }

  #told(host: string, reason: DiscoveryRejectedReason): void {
    const key = `${host} ${reason}`;
    if (this.#rejected.has(key)) return;
    this.#rejected.add(key);
    this.#options.logger.warn({ host, reason }, 'a node answered the discovery probe badly');
    this.#options.situations?.record('discovery.rejected', { host, reason });
  }

  #clearRejected(host: string): void {
    for (const key of [...this.#rejected])
      if (key.startsWith(`${host} `)) this.#rejected.delete(key);
  }

  #lose(daemonId: string, entry: Found, reason: DiscoveryLostReason): void {
    this.#found.delete(daemonId);
    this.#options.logger.info(
      { host: entry.host, daemonId, reason },
      'a daemon left the tailnet list',
    );
    this.#options.situations?.record('discovery.lost', { daemonId, host: entry.host, reason });
  }

  /** The local Tailscale could not be read: the list goes empty, and the episode is told once. */
  #markUnavailable(reason: DiscoveryUnavailableReason, error: unknown): void {
    const { logger, situations, now } = this.#options;
    const changed = this.#state !== 'unavailable' || this.#reason !== reason;
    for (const [daemonId, entry] of [...this.#found]) this.#lose(daemonId, entry, 'unavailable');
    this.#state = 'unavailable';
    this.#reason = reason;
    this.#lastScanAt = now();
    this.#nodes = 0;
    if (changed) {
      logger.warn({ reason, err: error }, 'the local Tailscale could not be read');
      situations?.record('discovery.unavailable', { reason });
    }
  }
}
