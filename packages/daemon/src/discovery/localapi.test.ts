// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it } from 'vitest';
import {
  FakeLocalApi,
  FAKE_LOGIN_NAME,
  missingSocket,
  silentServer,
} from './fake-localapi.test-support.js';
import { defaultLocalApiSocket, LocalApi, LocalApiError, parseStatus } from './localapi.js';

/**
 * The adapter of the LocalAPI of Tailscale (Phase 12, P19) against a fake on a temporary Unix socket:
 * no real Tailscale, no network. The Windows pipe is not covered here [N].
 */

const posix = process.platform !== 'win32';

describe('defaultLocalApiSocket', () => {
  it('has a socket for Linux and macOS and a named pipe for Windows', () => {
    expect(defaultLocalApiSocket('linux')).toBe('/var/run/tailscale/tailscaled.sock');
    expect(defaultLocalApiSocket('darwin')).toBe('/var/run/tailscaled.socket');
    expect(defaultLocalApiSocket('win32')).toMatch(/^\\\\\.\\pipe\\/);
  });
});

describe('parseStatus', () => {
  const self = { HostName: 'me', TailscaleIPs: ['fd7a::1', '100.64.0.1'], UserID: 7, Online: true };

  it('reads Peer as a map, puts the IPv4 first and leaves Tags empty when it is absent', () => {
    const status = parseStatus({
      BackendState: 'Running',
      Self: self,
      Peer: {
        'nodekey:a': { HostName: 'a', TailscaleIPs: ['100.64.0.2'], UserID: 7, Online: true },
        'nodekey:b': {
          HostName: 'b',
          TailscaleIPs: ['100.64.0.3'],
          Online: false,
          Tags: ['tag:x'],
        },
      },
    });
    expect(status.self.addresses).toEqual(['100.64.0.1', 'fd7a::1']);
    expect(status.peers.map((p) => p.hostName)).toEqual(['a', 'b']);
    expect(status.peers[0]).toMatchObject({ userId: 7, online: true, tags: [] });
    expect(status.peers[1]).toMatchObject({ userId: undefined, online: false, tags: ['tag:x'] });
  });

  it('takes a missing or null Peer as no peers', () => {
    expect(parseStatus({ BackendState: 'Running', Self: self }).peers).toEqual([]);
    expect(parseStatus({ BackendState: 'Running', Self: self, Peer: null }).peers).toEqual([]);
  });

  it('refuses a status of another shape', () => {
    expect(() => parseStatus({ nope: true })).toThrow(LocalApiError);
    expect(() => parseStatus('text')).toThrow(LocalApiError);
  });

  it('does not keep the login name of a user', () => {
    const status = parseStatus({
      BackendState: 'Running',
      Self: { ...self, LoginName: FAKE_LOGIN_NAME },
      Peer: {},
      User: { '7': { ID: 7, LoginName: FAKE_LOGIN_NAME } },
    });
    expect(JSON.stringify(status)).not.toContain(FAKE_LOGIN_NAME);
  });
});

describe.skipIf(!posix)('LocalApi over a Unix socket', () => {
  let fake: FakeLocalApi | undefined;
  const closers: (() => Promise<void>)[] = [];

  afterEach(async () => {
    await fake?.close();
    fake = undefined;
    for (const close of closers.splice(0)) await close();
  });

  async function start(): Promise<FakeLocalApi> {
    fake = await FakeLocalApi.start({
      self: { hostName: 'me', addresses: ['100.64.0.1'], userId: 7 },
      peers: [
        { hostName: 'mine', addresses: ['100.64.0.2'], userId: 7 },
        { hostName: 'tagged', addresses: ['100.64.0.3'], tags: ['tag:otheater'] },
      ],
    });
    return fake;
  }

  it('reads the status with the Host the LocalAPI accepts', async () => {
    const lapi = await start();
    const api = new LocalApi({ socketPath: lapi.socketPath, timeoutMs: 2000 });
    const status = await api.status();
    expect(status.backendState).toBe('Running');
    expect(status.self.hostName).toBe('me');
    expect(status.peers.map((p) => [p.hostName, p.userId, p.tags])).toEqual([
      ['mine', 7, []],
      ['tagged', undefined, ['tag:otheater']],
    ]);
    expect(JSON.stringify(status)).not.toContain(FAKE_LOGIN_NAME);
  });

  it('reads a tailnet with one node (Peer null)', async () => {
    fake = await FakeLocalApi.start({
      self: { hostName: 'alone', addresses: ['100.64.0.1'], userId: 1 },
      peers: [],
    });
    const status = await new LocalApi({ socketPath: fake.socketPath, timeoutMs: 2000 }).status();
    expect(status.peers).toEqual([]);
  });

  it('asks whois for an address of the tailnet and keeps only the user id and the tags', async () => {
    const lapi = await start();
    const api = new LocalApi({ socketPath: lapi.socketPath, timeoutMs: 2000 });
    const mine = await api.whois('100.64.0.2:1');
    expect(mine).toEqual({ userId: 7, tags: [] });
    expect(JSON.stringify(mine)).not.toContain(FAKE_LOGIN_NAME);
    const tagged = await api.whois('100.64.0.3:1');
    expect(tagged).toEqual({ userId: undefined, tags: ['tag:otheater'] });
  });

  it('takes the 404 without JSON of an address outside the tailnet as no answer', async () => {
    const lapi = await start();
    const api = new LocalApi({ socketPath: lapi.socketPath, timeoutMs: 2000 });
    await expect(api.whois('8.8.8.8:1')).resolves.toBeUndefined();
  });

  it('says bad_response for a status that is not JSON, or an error status', async () => {
    const lapi = await start();
    const api = new LocalApi({ socketPath: lapi.socketPath, timeoutMs: 2000 });
    lapi.statusOverride = { status: 200, body: '<html>not tailscale</html>' };
    await expect(api.status()).rejects.toMatchObject({ reason: 'bad_response' });
    lapi.statusOverride = { status: 500, body: 'boom' };
    await expect(api.status()).rejects.toMatchObject({ reason: 'bad_response' });
  });

  it('says no_socket when nothing is at the path', async () => {
    const api = new LocalApi({ socketPath: missingSocket(), timeoutMs: 2000 });
    await expect(api.status()).rejects.toMatchObject({ reason: 'no_socket' });
  });

  it('says timeout when the socket does not answer', async () => {
    const silent = await silentServer();
    closers.push(silent.close);
    const api = new LocalApi({ socketPath: silent.socketPath, timeoutMs: 100 });
    await expect(api.status()).rejects.toMatchObject({ reason: 'timeout' });
  });
});
