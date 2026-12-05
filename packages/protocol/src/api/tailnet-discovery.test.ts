// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { validateEventPayload } from '../events.js';
import {
  DiscoveredDaemonSchema,
  DiscoveryBeaconSchema,
  DiscoveryStateSchema,
  DISCOVERY_UNAVAILABLE_REASONS,
} from './tailnet-discovery.js';
import { API_ROUTES } from './registry.js';

const FINGERPRINT = 'ab'.repeat(32);

const daemon = {
  daemonId: '22222222-2222-4222-8222-222222222222',
  version: '1.0.0',
  host: 'node-b',
  address: '100.64.0.2',
  port: 7443,
  fingerprint: FINGERPRINT,
  owner: 'same_user',
  foundAt: 1,
  seenAt: 2,
};

describe('the autodiscovery routes (Phase 12, P19)', () => {
  it('are in the registry: the list with a token and the probe under it', () => {
    expect(API_ROUTES.getDiscovery).toMatchObject({ method: 'GET', path: '/v1/discovery' });
    expect(API_ROUTES.getDiscoveryBeacon).toMatchObject({
      method: 'GET',
      path: '/v1/discovery/beacon',
    });
  });

  it('take a beacon of an id, a version and a hex SHA-256, and nothing more', () => {
    const beacon = { daemonId: daemon.daemonId, version: '1.0.0', fingerprint: FINGERPRINT };
    expect(DiscoveryBeaconSchema.safeParse(beacon).success).toBe(true);
    expect(
      DiscoveryBeaconSchema.safeParse({ ...beacon, fingerprint: 'AB'.repeat(32) }).success,
    ).toBe(false);
    expect(
      DiscoveryBeaconSchema.safeParse({ ...beacon, fingerprint: 'ab:'.repeat(32) }).success,
    ).toBe(false);
    expect(DiscoveryBeaconSchema.safeParse({ ...beacon, loginName: 'x' }).success).toBe(false);
  });

  it('list a daemon with no field for the user of the node', () => {
    expect(DiscoveredDaemonSchema.safeParse(daemon).success).toBe(true);
    expect(DiscoveredDaemonSchema.safeParse({ ...daemon, loginName: 'x' }).success).toBe(false);
    expect(DiscoveredDaemonSchema.safeParse({ ...daemon, owner: 'nobody' }).success).toBe(false);
    expect(DiscoveredDaemonSchema.safeParse({ ...daemon, port: 0 }).success).toBe(false);
  });

  it('say off, pending, ok or unavailable, with the reason only when it applies', () => {
    const base = { mode: 'tailnet', lastScanAt: null, nodes: 0, daemons: [] };
    for (const state of ['off', 'pending', 'ok', 'unavailable']) {
      expect(DiscoveryStateSchema.safeParse({ ...base, state, reason: null }).success, state).toBe(
        true,
      );
    }
    for (const reason of DISCOVERY_UNAVAILABLE_REASONS) {
      expect(
        DiscoveryStateSchema.safeParse({ ...base, state: 'unavailable', reason }).success,
        reason,
      ).toBe(true);
    }
    expect(DiscoveryStateSchema.safeParse({ ...base, state: 'ok', reason: 'nope' }).success).toBe(
      false,
    );
  });
});

describe('the events of the autodiscovery (Phase 12, P19)', () => {
  it('validate their payloads, strictly', () => {
    const found = {
      daemonId: daemon.daemonId,
      host: 'node-b',
      address: '100.64.0.2',
      port: 7443,
      version: '1.0.0',
      owner: 'tag',
    };
    expect(validateEventPayload('discovery.found', 1, found)).toEqual(found);
    expect(() =>
      validateEventPayload('discovery.found', 1, { ...found, loginName: 'x' }),
    ).toThrow();
    const lost = { daemonId: daemon.daemonId, host: 'node-b', reason: 'offline' };
    expect(validateEventPayload('discovery.lost', 1, lost)).toEqual(lost);
    expect(() => validateEventPayload('discovery.lost', 1, { ...lost, reason: 'gone' })).toThrow();
    expect(
      validateEventPayload('discovery.rejected', 1, { host: 'n', reason: 'fingerprint_mismatch' }),
    ).toEqual({ host: 'n', reason: 'fingerprint_mismatch' });
    expect(validateEventPayload('discovery.unavailable', 1, { reason: 'no_socket' })).toEqual({
      reason: 'no_socket',
    });
    expect(() => validateEventPayload('discovery.unavailable', 1, { reason: 'x' })).toThrow();
    expect(validateEventPayload('discovery.available', 1, { nodes: 3 })).toEqual({ nodes: 3 });
  });
});
