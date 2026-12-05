// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  DISCOVERY_BEACON_MODES,
  DISCOVERY_MODES,
  DISCOVERY_OWNER_MODES,
  parseConfig,
} from './config.js';

describe('parseConfig, the discovery block (P19 of Phase 12; N381)', () => {
  it('defaults: off, same user, no tag, a scan every 60s, the socket and the port by the system', () => {
    expect(parseConfig('').discovery).toEqual({
      mode: 'off',
      owner: 'same_user',
      tags: [],
      interval: 60_000,
      socket: 'auto',
      port: 'auto',
      beacon: 'auto',
      timeout: 3000,
      concurrency: 8,
    });
  });

  it('lists the modes and rejects any other word', () => {
    expect(DISCOVERY_MODES).toEqual(['off', 'tailnet']);
    expect(DISCOVERY_OWNER_MODES).toEqual(['same_user', 'any']);
    expect(DISCOVERY_BEACON_MODES).toEqual(['auto', 'on', 'off']);
    for (const mode of DISCOVERY_MODES) {
      expect(parseConfig(`discovery:\n  mode: ${mode}\n`).discovery.mode).toBe(mode);
    }
    for (const owner of DISCOVERY_OWNER_MODES) {
      expect(parseConfig(`discovery:\n  owner: ${owner}\n`).discovery.owner).toBe(owner);
    }
    for (const beacon of DISCOVERY_BEACON_MODES) {
      expect(parseConfig(`discovery:\n  beacon: ${beacon}\n`).discovery.beacon).toBe(beacon);
    }
    expect(() => parseConfig('discovery:\n  mode: lan\n')).toThrow(/discovery\.mode/);
    expect(() => parseConfig('discovery:\n  owner: tag\n')).toThrow(/discovery\.owner/);
    expect(() => parseConfig('discovery:\n  beacon: maybe\n')).toThrow(/discovery\.beacon/);
  });

  it('takes tags as a list of Tailscale tags and refuses anything else', () => {
    expect(parseConfig('discovery:\n  tags: [tag:otheater, tag:ci-1]\n').discovery.tags).toEqual([
      'tag:otheater',
      'tag:ci-1',
    ]);
    for (const bad of ['otheater', '"tag:"', '"tag:Bad Name"', '"tag:a/b"', '1']) {
      expect(() => parseConfig(`discovery:\n  tags: [${bad}]\n`)).toThrow(/tags/);
    }
  });

  it('takes the interval as a duration of at least 5s', () => {
    expect(parseConfig('discovery:\n  interval: 5s\n').discovery.interval).toBe(5000);
    expect(parseConfig('discovery:\n  interval: 5m\n').discovery.interval).toBe(300_000);
    for (const bad of ['4s', '0s', 'soon']) {
      expect(() => parseConfig(`discovery:\n  interval: ${bad}\n`)).toThrow(/interval/);
    }
  });

  it('takes the socket as auto or a path, and refuses an empty one or control characters', () => {
    expect(parseConfig('discovery:\n  socket: /run/ts/tailscaled.sock\n').discovery.socket).toBe(
      '/run/ts/tailscaled.sock',
    );
    expect(() => parseConfig('discovery:\n  socket: ""\n')).toThrow(/socket/);
    expect(() => parseConfig('discovery:\n  socket: "a\\nb"\n')).toThrow(/socket/);
  });

  it('takes the port as auto or 1 to 65535', () => {
    expect(parseConfig('discovery:\n  port: 9000\n').discovery.port).toBe(9000);
    expect(parseConfig('discovery:\n  port: auto\n').discovery.port).toBe('auto');
    for (const bad of ['0', '65536', '1.5', 'random']) {
      expect(() => parseConfig(`discovery:\n  port: ${bad}\n`)).toThrow(/port/);
    }
  });

  it('takes the timeout as a duration and the concurrency as 1 to 64', () => {
    const { discovery } = parseConfig('discovery:\n  timeout: 500ms\n  concurrency: 64\n');
    expect(discovery.timeout).toBe(500);
    expect(discovery.concurrency).toBe(64);
    expect(() => parseConfig('discovery:\n  timeout: 0s\n')).toThrow(/timeout/);
    expect(() => parseConfig('discovery:\n  concurrency: 0\n')).toThrow(/concurrency/);
    expect(() => parseConfig('discovery:\n  concurrency: 65\n')).toThrow(/concurrency/);
  });

  it('refuses a key it does not know', () => {
    expect(() => parseConfig('discovery:\n  mdns: true\n')).toThrow(/discovery/);
  });
});
