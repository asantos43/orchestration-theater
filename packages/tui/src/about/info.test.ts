// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CREDITS,
  DOCS_URL,
  LICENSE_ID,
  REPO_URL,
  SHORT_CREDITS,
  aboutInfo,
  tuiVersion,
} from './info.js';

/** What the window "Sobre" says about the product (N404): the credits are checked against the pins. */

function pins(path: string): Record<string, string> {
  const file = fileURLToPath(new URL(path, import.meta.url));
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  return parsed.dependencies ?? {};
}

describe('CREDITS', () => {
  it('each credit has the version pinned in the package.json of the TUI or of the daemon', () => {
    const all = { ...pins('../../../daemon/package.json'), ...pins('../../package.json') };
    const names: Record<string, string> = {
      Ink: 'ink',
      React: 'react',
      Hono: 'hono',
      ws: 'ws',
      Zod: 'zod',
    };
    for (const credit of CREDITS) {
      const pinned = all[names[credit.name] ?? credit.name];
      expect(pinned, credit.name).toBe(credit.version);
    }
  });

  it('every credit says its licence and the short line has five of them', () => {
    expect(CREDITS.every((credit) => credit.license !== '')).toBe(true);
    expect(SHORT_CREDITS).toBe(5);
    expect(CREDITS.slice(0, SHORT_CREDITS).map((credit) => credit.name)).toEqual([
      'Ink',
      'React',
      'Hono',
      'ws',
      'Zod',
    ]);
  });
});

describe('aboutInfo', () => {
  it('the version is the one of the package.json of the TUI', () => {
    const own = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'),
    ) as { version: string };
    expect(tuiVersion()).toBe(own.version);
    expect(aboutInfo().version).toBe(own.version);
  });

  it('the commit and the build are unknown when the bundle did not define them', () => {
    const info = aboutInfo();
    expect(info.commit).toBeUndefined();
    expect(info.build).toBeUndefined();
  });

  it('the links are the repository and its documentation over https', () => {
    const info = aboutInfo();
    expect(info.repoUrl).toBe(REPO_URL);
    expect(info.docsUrl).toBe(DOCS_URL);
    expect(info.license).toBe(LICENSE_ID);
    for (const url of [REPO_URL, DOCS_URL]) expect(url.startsWith('https://')).toBe(true);
    expect(DOCS_URL.startsWith(REPO_URL)).toBe(true);
  });
});
