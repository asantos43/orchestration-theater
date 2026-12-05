// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { parseDaemonAddress } from './address.js';

describe('parseDaemonAddress', () => {
  it('takes the loopback with a port, with or without the scheme', () => {
    const expected = { http: 'http://127.0.0.1:7777', ws: 'ws://127.0.0.1:7777' };
    expect(parseDaemonAddress('127.0.0.1:7777')).toEqual(expected);
    expect(parseDaemonAddress('http://127.0.0.1:7777')).toEqual(expected);
    expect(parseDaemonAddress('  http://127.0.0.1:7777/some/path?x=1  ')).toEqual(expected);
    expect(parseDaemonAddress('localhost:8080')).toEqual({
      http: 'http://localhost:8080',
      ws: 'ws://localhost:8080',
    });
  });

  it('refuses any other host, so the token never goes to another machine', () => {
    for (const text of [
      'example.com:7777',
      'http://192.168.0.2:7777',
      'http://127.0.0.1.evil.test:7777',
      'http://localhost.evil.test:7777',
      'http://[::1]:7777',
      'http://0.0.0.0:7777',
    ]) {
      expect(parseDaemonAddress(text), text).toBeUndefined();
    }
  });

  it('refuses https, other schemes, credentials, a missing or bad port and empty text', () => {
    for (const text of [
      'https://127.0.0.1:7777',
      'ws://127.0.0.1:7777',
      'ftp://127.0.0.1:7777',
      'http://user:pass@127.0.0.1:7777',
      'http://127.0.0.1',
      'http://127.0.0.1:0',
      'http://127.0.0.1:70000',
      '',
      '   ',
      '::::',
    ]) {
      expect(parseDaemonAddress(text), text).toBeUndefined();
    }
  });
});
