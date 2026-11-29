// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InvalidInput, type ScenarioSectionFile } from '@otheater/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SOFTWARE_PROFILE_ID } from '../project/profiles.js';
import { catalogName, ScenarioCatalog, scenarioCatalogFile } from './catalog.js';

let dir: string;
let catalog: ScenarioCatalog;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'otheater-catalog-'));
  catalog = new ScenarioCatalog(scenarioCatalogFile(dir));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const template = (id: string, base = 'project'): ScenarioSectionFile => ({
  kind: 'scenario_template',
  template_version: 1,
  id,
  title: `Template ${id}`,
  base,
  roles: [],
  config_override: {},
  fields: [],
});

const profile = (id: string): ScenarioSectionFile => ({
  kind: 'project_profile',
  id,
  version: 1,
  title: `Profile ${id}`,
  files: [{ path: 'README.md', content: '# {{ot:name}}\n' }],
});

describe('the registry of scenario templates and profiles (P8 of Phase 11c)', () => {
  it('is empty with no file, and the software profile is always the first profile', async () => {
    expect(await catalog.templates()).toEqual([]);
    const profiles = await catalog.profiles();
    expect(profiles.map((entry) => entry.name)).toEqual([SOFTWARE_PROFILE_ID]);
    expect((await catalog.profile(SOFTWARE_PROFILE_ID))?.bundleId).toBeNull();
  });

  it('names what a bundle brings <bundle>/<id>, sorted by name', async () => {
    await catalog.putBundle('zeta', { enabled: true, files: [template('b'), profile('p')] });
    await catalog.putBundle('acme', { enabled: true, files: [template('a')] });
    expect((await catalog.templates()).map((entry) => entry.name)).toEqual(['acme/a', 'zeta/b']);
    expect((await catalog.template('zeta/b'))?.bundleId).toBe('zeta');
    expect((await catalog.profiles()).map((entry) => entry.name)).toEqual([
      SOFTWARE_PROFILE_ID,
      'zeta/p',
    ]);
    expect(catalogName('zeta', 'b')).toBe('zeta/b');
  });

  it('hides what a disabled bundle brought, and shows it again when enabled', async () => {
    await catalog.putBundle('acme', { enabled: true, files: [template('a'), profile('p')] });
    await catalog.setEnabled('acme', false);
    expect(await catalog.templates()).toEqual([]);
    expect(await catalog.profile('acme/p')).toBeUndefined();
    expect((await catalog.bundle('acme'))?.enabled).toBe(false);
    await catalog.setEnabled('acme', true);
    expect(await catalog.template('acme/a')).toBeDefined();
  });

  it('replaces a bundle that is saved again and forgets a removed one', async () => {
    await catalog.putBundle('acme', { enabled: true, files: [template('a')] });
    await catalog.putBundle('acme', { enabled: true, files: [template('c')] });
    expect((await catalog.templates()).map((entry) => entry.name)).toEqual(['acme/c']);
    await catalog.removeBundle('acme');
    await catalog.removeBundle('acme');
    expect(await catalog.templates()).toEqual([]);
  });

  it('leaves alone a bundle it does not have', async () => {
    await catalog.setEnabled('nobody', true);
    expect(await catalog.bundle('nobody')).toBeUndefined();
  });

  it('keeps every write when they come at the same time', async () => {
    await Promise.all(
      ['a', 'b', 'c', 'd'].map((id) =>
        catalog.putBundle(id, { enabled: true, files: [template('t')] }),
      ),
    );
    expect((await catalog.templates()).map((entry) => entry.name)).toEqual([
      'a/t',
      'b/t',
      'c/t',
      'd/t',
    ]);
  });

  it('refuses a file that is not a registry, saying where', async () => {
    const file = scenarioCatalogFile(dir);
    await writeFile(file, '{not json');
    await expect(catalog.templates()).rejects.toThrow(InvalidInput);
    await writeFile(file, JSON.stringify({ version: 2, bundles: {} }));
    await expect(catalog.templates()).rejects.toThrow(/not a registry of scenario templates/);
  });
});
