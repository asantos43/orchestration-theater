// SPDX-License-Identifier: MPL-2.0
import { desktopScenarioLink } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import { parseDeepLink } from './deep-link.js';

describe('the deep link (Phase 13, P6b)', () => {
  it('opens a scenario, with the route of the web', () => {
    expect(parseDeepLink('otheater://scenario/loja-api')).toEqual({
      ok: true,
      route: 'scenario',
      id: 'loja-api',
      hash: '#/s/loja-api',
    });
  });

  it('reads the scheme and the route in any case, and takes one trailing slash', () => {
    expect(parseDeepLink('OTheater://Scenario/S3/')).toMatchObject({ ok: true, id: 'S3' });
  });

  it('reads the link the web copies', () => {
    const link = desktopScenarioLink('s_1.2-x');
    expect(link).toBeDefined();
    expect(parseDeepLink(link ?? '')).toMatchObject({ ok: true, id: 's_1.2-x' });
  });

  it.each([
    ['https://example.com/scenario/a', 'scheme'],
    ['otheater:scenario/a', 'scheme'],
    ['otheater-evil://scenario/a', 'scheme'],
    ['', 'scheme'],
    ['otheater://', 'route'],
    ['otheater://play/a', 'route'],
    ['otheater://scenarios/a', 'route'],
    ['otheater://scenario/a/b', 'route'],
    ['otheater://scenario', 'id'],
    ['otheater://scenario/', 'id'],
    ['otheater://scenario//', 'id'],
    ['otheater://scenario/a?x=1', 'id'],
    ['otheater://scenario/a#b', 'id'],
    ['otheater://scenario/a%20b', 'id'],
    ['otheater://scenario/a b', 'id'],
    ['otheater://scenario/..', 'id'],
    ['otheater://scenario/-a', 'id'],
    ['otheater://scenario/ação', 'id'],
    [`otheater://scenario/${'x'.repeat(65)}`, 'id'],
  ] as const)('refuses %j (%s)', (link, reason) => {
    expect(parseDeepLink(link)).toEqual({ ok: false, reason });
  });

  it('refuses a link longer than 256 characters before reading it', () => {
    expect(parseDeepLink(`otheater://scenario/${'x'.repeat(300)}`)).toEqual({
      ok: false,
      reason: 'length',
    });
    expect(parseDeepLink(`https://example.com/${'x'.repeat(300)}`)).toEqual({
      ok: false,
      reason: 'length',
    });
    // The longest id the app takes still fits.
    expect(parseDeepLink(`otheater://scenario/${'x'.repeat(64)}`)).toMatchObject({ ok: true });
  });
});
