// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { decideNavigation, isWebUrl, originOf } from './navigation.js';

const ORIGIN = 'http://127.0.0.1:41500';

describe('originOf', () => {
  it('gives the origin of an http(s) address', () => {
    expect(originOf('http://127.0.0.1:41500/chat?x=1')).toBe(ORIGIN);
    expect(originOf('https://example.com/a')).toBe('https://example.com');
  });

  it('gives nothing for another scheme or a broken address', () => {
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,x',
      'otheater://open',
      'nope',
      '',
    ]) {
      expect(originOf(url)).toBeUndefined();
    }
  });
});

describe('isWebUrl', () => {
  it('is true only for http and https', () => {
    expect(isWebUrl('https://example.com')).toBe(true);
    expect(isWebUrl('ftp://example.com')).toBe(false);
  });
});

describe('decideNavigation', () => {
  it('allows the origin of the daemon, whatever the path', () => {
    expect(decideNavigation(ORIGIN, `${ORIGIN}/`)).toBe('allow');
    expect(decideNavigation(ORIGIN, `${ORIGIN}/a/b?c=d#e`)).toBe('allow');
  });

  it('sends another origin to the system browser, even the same host on another port or scheme', () => {
    expect(decideNavigation(ORIGIN, 'https://example.com')).toBe('external');
    expect(decideNavigation(ORIGIN, 'http://127.0.0.1:41501/')).toBe('external');
    expect(decideNavigation(ORIGIN, 'https://127.0.0.1:41500/')).toBe('external');
    // A look-alike host does not pass for the origin.
    expect(decideNavigation(ORIGIN, 'http://127.0.0.1.evil.test:41500/')).toBe('external');
    expect(decideNavigation(ORIGIN, 'http://127.0.0.1:41500@evil.test/')).toBe('external');
  });

  it('blocks every other scheme', () => {
    for (const url of [
      'file:///x',
      'javascript:alert(1)',
      'data:text/html,x',
      'otheater://open',
      'blob:http://x/y',
      'not a url',
    ]) {
      expect(decideNavigation(ORIGIN, url)).toBe('block');
    }
  });

  it('never allows while the origin is not known', () => {
    expect(decideNavigation(undefined, ORIGIN)).toBe('external');
    expect(decideNavigation(undefined, 'file:///x')).toBe('block');
  });
});
