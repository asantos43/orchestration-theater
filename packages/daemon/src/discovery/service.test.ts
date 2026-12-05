// SPDX-License-Identifier: MPL-2.0
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { RecordingSituations } from '../test-helpers.js';
import {
  LocalApiError,
  type LocalApiReader,
  type TailnetNode,
  type TailnetStatus,
  type WhoIs,
} from './localapi.js';
import type { ProbeResult, ProbeTarget } from './probe.js';
import { DiscoveryService, type DiscoverySettings } from './service.js';

/**
 * The service of the autodiscovery (Phase 12, P19) with a fake LocalAPI and a fake probe: who is
 * probed, what is told, and what is not. No network and no Tailscale.
 */

const LOGIN = 'someone-private@example.invalid';
const FP_A = 'a'.repeat(64);
const FP_B = 'b'.repeat(64);

function node(host: string, ip: string, extra: Partial<TailnetNode> = {}): TailnetNode {
  return {
    hostName: host,
    dnsName: `${host}.example.ts.net.`,
    addresses: [ip],
    userId: 7,
    online: true,
    tags: [],
    ...extra,
  };
}

const SELF = node('me', '100.64.0.1');

class FakeReader implements LocalApiReader {
  peers: TailnetNode[] = [];
  backendState = 'Running';
  failure: LocalApiError | Error | undefined;
  whoisCalls: string[] = [];
  whoisAnswers = new Map<string, WhoIs | undefined>();
  failWhois = false;

  status(): Promise<TailnetStatus> {
    if (this.failure !== undefined) return Promise.reject(this.failure);
    return Promise.resolve({ backendState: this.backendState, self: SELF, peers: this.peers });
  }

  whois(address: string): Promise<WhoIs | undefined> {
    this.whoisCalls.push(address);
    if (this.failWhois) return Promise.reject(new LocalApiError('bad_response', 'x'));
    return Promise.resolve(this.whoisAnswers.get(address.replace(/:\d+$/, '')));
  }
}

interface Rig {
  readonly reader: FakeReader;
  readonly situations: RecordingSituations;
  readonly service: DiscoveryService;
  readonly probed: ProbeTarget[];
  readonly logs: string[];
  /** What each address answers to the probe; no entry is `none`. */
  readonly answers: Map<string, ProbeResult>;
  clock: number;
}

function rig(settings: Partial<DiscoverySettings> = {}): Rig {
  const reader = new FakeReader();
  const situations = new RecordingSituations();
  const probed: ProbeTarget[] = [];
  const logs: string[] = [];
  const answers = new Map<string, ProbeResult>();
  const state = { clock: 1_000_000 };
  const logger = pino({ level: 'trace' }, { write: (line: string) => void logs.push(line) });
  const service = new DiscoveryService({
    settings: {
      owner: 'same_user',
      tags: [],
      intervalMs: 60_000,
      port: 7443,
      timeoutMs: 1000,
      concurrency: 2,
      ...settings,
    },
    localApi: reader,
    probe: (target) => {
      probed.push(target);
      return Promise.resolve(answers.get(target.address) ?? { kind: 'none' });
    },
    daemonId: 'self-daemon',
    now: () => state.clock,
    logger,
    situations,
  });
  return {
    reader,
    situations,
    service,
    probed,
    logs,
    answers,
    get clock() {
      return state.clock;
    },
    set clock(value: number) {
      state.clock = value;
    },
  };
}

const daemon = (daemonId: string, fingerprint: string): ProbeResult => ({
  kind: 'daemon',
  beacon: { daemonId, version: '1.2.3', fingerprint },
});

describe('DiscoveryService', () => {
  it('is pending before the first scan, and the list is empty', () => {
    const { service } = rig();
    expect(service.snapshot()).toEqual({
      mode: 'tailnet',
      state: 'pending',
      reason: null,
      lastScanAt: null,
      nodes: 0,
      daemons: [],
    });
  });

  it('probes only the online nodes of the same user, never itself nor a tagged node', async () => {
    const r = rig();
    r.reader.peers = [
      node('mine', '100.64.0.2'),
      node('other-user', '100.64.0.3', { userId: 8 }),
      node('asleep', '100.64.0.4', { online: false }),
      node('tagged', '100.64.0.5', { userId: undefined, tags: ['tag:otheater'] }),
    ];
    r.answers.set('100.64.0.2', daemon('daemon-mine', FP_A));
    await r.service.scan();
    expect(r.probed.map((p) => p.address)).toEqual(['100.64.0.2']);
    expect(r.probed[0]).toMatchObject({ port: 7443, timeoutMs: 1000 });
    const snapshot = r.service.snapshot();
    expect(snapshot).toMatchObject({ state: 'ok', reason: null, nodes: 1 });
    expect(snapshot.daemons).toEqual([
      {
        daemonId: 'daemon-mine',
        version: '1.2.3',
        host: 'mine',
        address: '100.64.0.2',
        port: 7443,
        fingerprint: FP_A,
        owner: 'same_user',
        foundAt: 1_000_000,
        seenAt: 1_000_000,
      },
    ]);
    expect(r.reader.whoisCalls).toEqual([]);
    expect(r.situations.of('discovery.found')).toEqual([
      {
        daemonId: 'daemon-mine',
        host: 'mine',
        address: '100.64.0.2',
        port: 7443,
        version: '1.2.3',
        owner: 'same_user',
      },
    ]);
  });

  it('asks whois for a peer the status gives no user for, and leaves out the one that is not the same user', async () => {
    const r = rig();
    r.reader.peers = [
      node('no-id-mine', '100.64.0.2', { userId: undefined }),
      node('no-id-other', '100.64.0.3', { userId: undefined }),
      node('no-id-unknown', '100.64.0.4', { userId: undefined }),
    ];
    r.reader.whoisAnswers.set('100.64.0.2', { userId: 7, tags: [] });
    r.reader.whoisAnswers.set('100.64.0.3', { userId: 9, tags: [] });
    await r.service.scan();
    expect(r.reader.whoisCalls).toEqual(['100.64.0.2:1', '100.64.0.3:1', '100.64.0.4:1']);
    expect(r.probed.map((p) => p.address)).toEqual(['100.64.0.2']);
  });

  it('leaves the peer out when whois fails', async () => {
    const r = rig();
    r.reader.peers = [node('x', '100.64.0.2', { userId: undefined })];
    r.reader.failWhois = true;
    await r.service.scan();
    expect(r.probed).toEqual([]);
    expect(r.service.snapshot().state).toBe('ok');
  });

  it('with tags, probes only the nodes that carry one of them, whatever the user', async () => {
    const r = rig({ tags: ['tag:otheater'] });
    r.reader.peers = [
      node('mine', '100.64.0.2'),
      node('tagged', '100.64.0.3', { userId: undefined, tags: ['tag:otheater', 'tag:b'] }),
      node('other-tag', '100.64.0.4', { userId: undefined, tags: ['tag:b'] }),
    ];
    r.answers.set('100.64.0.3', daemon('daemon-tagged', FP_B));
    await r.service.scan();
    expect(r.probed.map((p) => p.address)).toEqual(['100.64.0.3']);
    expect(r.service.snapshot().daemons.map((d) => d.owner)).toEqual(['tag']);
  });

  it('with owner any, probes every online node', async () => {
    const r = rig({ owner: 'any' });
    r.reader.peers = [
      node('a', '100.64.0.2'),
      node('b', '100.64.0.3', { userId: 8 }),
      node('c', '100.64.0.4', { online: false }),
    ];
    await r.service.scan();
    expect(r.probed.map((p) => p.address).sort()).toEqual(['100.64.0.2', '100.64.0.3']);
  });

  it('does not list this very daemon when another address of it answers', async () => {
    const r = rig();
    r.reader.peers = [node('mine', '100.64.0.2')];
    r.answers.set('100.64.0.2', daemon('self-daemon', FP_A));
    await r.service.scan();
    expect(r.service.snapshot().daemons).toEqual([]);
    expect(r.situations.of('discovery.found')).toEqual([]);
  });

  it('tells found once, keeps foundAt and moves seenAt', async () => {
    const r = rig();
    r.reader.peers = [node('mine', '100.64.0.2')];
    r.answers.set('100.64.0.2', daemon('d1', FP_A));
    await r.service.scan();
    r.clock += 60_000;
    await r.service.scan();
    expect(r.situations.of('discovery.found')).toHaveLength(1);
    expect(r.service.snapshot().daemons[0]).toMatchObject({
      foundAt: 1_000_000,
      seenAt: 1_060_000,
    });
    expect(r.service.snapshot().lastScanAt).toBe(1_060_000);
  });

  it('tells lost with the reason: offline, removed, unreachable', async () => {
    const r = rig({ owner: 'any' });
    r.reader.peers = [node('a', '100.64.0.2'), node('b', '100.64.0.3'), node('c', '100.64.0.4')];
    r.answers.set('100.64.0.2', daemon('da', FP_A));
    r.answers.set('100.64.0.3', daemon('db', FP_B));
    r.answers.set('100.64.0.4', daemon('dc', 'c'.repeat(64)));
    await r.service.scan();
    expect(r.service.snapshot().daemons).toHaveLength(3);

    r.reader.peers = [node('a', '100.64.0.2', { online: false }), node('c', '100.64.0.4')];
    r.answers.delete('100.64.0.4');
    await r.service.scan();
    expect(r.situations.of('discovery.lost')).toEqual([
      { daemonId: 'da', host: 'a', reason: 'offline' },
      { daemonId: 'db', host: 'b', reason: 'removed' },
      { daemonId: 'dc', host: 'c', reason: 'unreachable' },
    ]);
    expect(r.service.snapshot().daemons).toEqual([]);
  });

  it('tells rejected once per node and reason, and again after the node answers well', async () => {
    const r = rig();
    r.reader.peers = [node('liar', '100.64.0.2')];
    r.answers.set('100.64.0.2', { kind: 'rejected', reason: 'fingerprint_mismatch' });
    await r.service.scan();
    await r.service.scan();
    expect(r.situations.of('discovery.rejected')).toEqual([
      { host: 'liar', reason: 'fingerprint_mismatch' },
    ]);
    expect(r.service.snapshot().daemons).toEqual([]);

    r.answers.set('100.64.0.2', daemon('d1', FP_A));
    await r.service.scan();
    r.answers.set('100.64.0.2', { kind: 'rejected', reason: 'fingerprint_mismatch' });
    await r.service.scan();
    expect(r.situations.of('discovery.rejected')).toHaveLength(2);
  });

  it('tells unavailable once per episode, empties the list and tells available when it is back', async () => {
    const r = rig();
    r.reader.peers = [node('mine', '100.64.0.2')];
    r.answers.set('100.64.0.2', daemon('d1', FP_A));
    await r.service.scan();

    r.reader.failure = new LocalApiError('no_socket', 'ENOENT');
    await r.service.scan();
    await r.service.scan();
    expect(r.situations.of('discovery.unavailable')).toEqual([{ reason: 'no_socket' }]);
    expect(r.situations.of('discovery.lost')).toEqual([
      { daemonId: 'd1', host: 'mine', reason: 'unavailable' },
    ]);
    expect(r.service.snapshot()).toMatchObject({
      state: 'unavailable',
      reason: 'no_socket',
      nodes: 0,
      daemons: [],
    });

    r.reader.failure = new LocalApiError('refused', 'EACCES');
    await r.service.scan();
    expect(r.situations.of('discovery.unavailable')).toEqual([
      { reason: 'no_socket' },
      { reason: 'refused' },
    ]);

    r.reader.failure = undefined;
    await r.service.scan();
    expect(r.situations.of('discovery.available')).toEqual([{ nodes: 1 }]);
    expect(r.service.snapshot()).toMatchObject({ state: 'ok', reason: null });
    expect(r.service.snapshot().daemons).toHaveLength(1);
  });

  it('is unavailable (not_running) while Tailscale is not Running', async () => {
    const r = rig();
    r.reader.backendState = 'NeedsLogin';
    await r.service.scan();
    expect(r.service.snapshot()).toMatchObject({ state: 'unavailable', reason: 'not_running' });
    expect(r.situations.of('discovery.unavailable')).toEqual([{ reason: 'not_running' }]);
  });

  it('takes an error that is not a LocalApiError as bad_response', async () => {
    const r = rig();
    r.reader.failure = new Error('weird');
    await r.service.scan();
    expect(r.service.snapshot()).toMatchObject({ state: 'unavailable', reason: 'bad_response' });
  });

  it('probes at most `concurrency` nodes at the same time', async () => {
    let running = 0;
    let most = 0;
    const reader = new FakeReader();
    reader.peers = Array.from({ length: 6 }, (_, i) =>
      node(`n${String(i)}`, `100.64.1.${String(i)}`),
    );
    const service = new DiscoveryService({
      settings: {
        owner: 'same_user',
        tags: [],
        intervalMs: 60_000,
        port: 7443,
        timeoutMs: 1000,
        concurrency: 2,
      },
      localApi: reader,
      probe: async () => {
        running++;
        most = Math.max(most, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running--;
        return { kind: 'none' } as const;
      },
      daemonId: 'self-daemon',
      now: () => 1,
      logger: pino({ level: 'silent' }),
    });
    await service.scan();
    expect(most).toBe(2);
  });

  it('runs one scan at a time and shares the one that is running', async () => {
    const r = rig();
    r.reader.peers = [node('mine', '100.64.0.2')];
    await Promise.all([r.service.scan(), r.service.scan()]);
    expect(r.probed).toHaveLength(1);
  });

  it('never puts the login name of a user in a log or an event', async () => {
    const r = rig();
    r.reader.peers = [node('mine', '100.64.0.2'), node('liar', '100.64.0.3')];
    r.answers.set('100.64.0.2', daemon('d1', FP_A));
    r.answers.set('100.64.0.3', { kind: 'rejected', reason: 'bad_beacon' });
    await r.service.scan();
    r.reader.failure = new LocalApiError('refused', 'EACCES');
    await r.service.scan();
    const said =
      JSON.stringify(r.situations.recorded) +
      r.logs.join('') +
      JSON.stringify(r.service.snapshot());
    expect(said).not.toContain(LOGIN);
    expect(said).not.toContain('LoginName');
  });

  it('starts scanning on its own and stops', async () => {
    const r = rig({ intervalMs: 5000 });
    r.reader.peers = [node('mine', '100.64.0.2')];
    r.answers.set('100.64.0.2', daemon('d1', FP_A));
    r.service.start();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(r.service.snapshot().state).toBe('ok');
    await r.service.stop();
    const before = r.probed.length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(r.probed.length).toBe(before);
  });
});
