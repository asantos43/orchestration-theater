// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../../config.js';

/** The keys the browser extension adds to `browser:` (Phase 12, P17a). All are [proposta]. */

describe('browser.tabs', () => {
  it('is group by default, and accepts any', () => {
    expect(parseConfig('').browser.tabs).toBe('group');
    expect(parseConfig('browser:\n  tabs: any\n').browser.tabs).toBe('any');
    expect(parseConfig('browser:\n  tabs: group\n').browser.tabs).toBe('group');
  });

  it('refuses a mode it does not know', () => {
    expect(() => parseConfig('browser:\n  tabs: all\n')).toThrow(/browser\.tabs/);
  });
});

describe('browser.extension', () => {
  it('has defaults for every key', () => {
    expect(parseConfig('').browser.extension).toEqual({
      mode: 'on',
      wait_timeout: 60_000,
      command_timeout: 30_000,
      max_sockets: 2,
      max_devices: 8,
      max_result: 16_777_216,
      max_frame: 700_000,
      heartbeat: 15_000,
      touch_hold: 5_000,
      verify_daemon: 'challenge',
      allowed_ids: [],
    });
  });

  it('takes the keys one by one and keeps the others', () => {
    const { extension } = parseConfig(
      'browser:\n  extension:\n    mode: off\n    wait_timeout: 0\n    touch_hold: 0\n',
    ).browser;
    expect(extension).toMatchObject({
      mode: 'off',
      wait_timeout: 0,
      touch_hold: 0,
      max_sockets: 2,
    });
  });

  it('takes max_frame at its bounds (N438)', () => {
    for (const value of [1024, 500_000, 1_000_000]) {
      expect(
        parseConfig(`browser:\n  extension:\n    max_frame: ${String(value)}\n`).browser.extension
          .max_frame,
      ).toBe(value);
    }
  });

  it('takes verify_daemon (challenge or off) and the list of allowed ids (P21b, N439)', () => {
    expect(
      parseConfig('browser:\n  extension:\n    verify_daemon: off\n').browser.extension
        .verify_daemon,
    ).toBe('off');
    expect(
      parseConfig(
        'browser:\n  extension:\n    allowed_ids:\n      - abcdefghijklmnopabcdefghijklmnop\n',
      ).browser.extension.allowed_ids,
    ).toEqual(['abcdefghijklmnopabcdefghijklmnop']);
    for (const bad of ['verify_daemon: maybe', 'allowed_ids: [Not-An-Id]', 'allowed_ids: abc']) {
      expect(() => parseConfig(`browser:\n  extension:\n    ${bad}\n`), bad).toThrow(
        /browser\.extension/,
      );
    }
  });

  it('refuses a value out of range, a mode it does not know and a key that does not exist', () => {
    for (const bad of [
      'mode: maybe',
      'wait_timeout: -1',
      'command_timeout: 0',
      'max_sockets: 0',
      'max_devices: 0',
      'max_result: 0',
      'max_frame: 1023',
      'max_frame: 1000001',
      'max_frame: 1.5',
      'heartbeat: 0',
      'touch_hold: -5',
      'wait_timeout: 1.5',
      'nonsense: 1',
    ]) {
      expect(() => parseConfig(`browser:\n  extension:\n    ${bad}\n`), bad).toThrow(
        /browser\.extension/,
      );
    }
  });
});
