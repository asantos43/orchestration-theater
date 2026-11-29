// SPDX-License-Identifier: MPL-2.0
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  editionBrandOf,
  editionFragment,
  editionName,
  loadEdition,
  type EditionLoad,
} from './edition.js';
import { EDITION_FILE_AUTO, EDITION_FILE_ENV, EDITION_FILE_NAME } from './edition-keys.js';

const HASH = `sha256:${'a'.repeat(64)}`;

const VALID = [
  'id: acme',
  'name:',
  '  en: Acme Orchestrator',
  '  pt-BR: Orquestrador Acme',
  'short_name: acme',
  'colors:',
  '  primary: "#ff8800"',
  '  accent: "#0088ff"',
  'bundles:',
  '  - origin: ./bundles/review',
  `    hash: ${HASH}`,
  'config:',
  '  limits:',
  '    preset: persistent',
  '',
].join('\n');

let dir: string;
let dataDir: string;
let otherDir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'otedition-'));
  dataDir = join(dir, 'data');
  otherDir = join(dir, 'other');
  await mkdir(dataDir);
  await mkdir(otherDir);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const find = (setting = EDITION_FILE_AUTO, env: Record<string, string> = {}, execDir?: string) =>
  loadEdition({ setting, dataDir, env, execDir });

function invalidOf(load: EditionLoad) {
  if (load.status !== 'invalid') throw new Error(`expected invalid, got ${load.status}`);
  return load;
}

describe('where the edition is read from', () => {
  it('finds nothing when no file is anywhere', async () => {
    expect(await find()).toEqual({ status: 'none' });
  });

  it('reads <data>/edition.yaml', async () => {
    await writeFile(join(dataDir, EDITION_FILE_NAME), VALID);
    const load = await find();
    expect(load.status).toBe('loaded');
    if (load.status !== 'loaded') return;
    expect(load.source).toBe('data');
    expect(load.edition.id).toBe('acme');
    expect(load.edition.shortName).toBe('acme');
    expect(load.edition.colors).toEqual({ primary: '#ff8800', accent: '#0088ff' });
    expect(load.edition.config).toEqual({ limits: { preset: 'persistent' } });
  });

  it('prefers the variable to the data folder, and the path of edition.file to both', async () => {
    await writeFile(join(dataDir, EDITION_FILE_NAME), VALID);
    const fromEnv = join(otherDir, 'env.yaml');
    await writeFile(fromEnv, VALID.replace('id: acme', 'id: from-env'));
    const named = join(otherDir, 'named.yaml');
    await writeFile(named, VALID.replace('id: acme', 'id: named'));

    const env = await find(EDITION_FILE_AUTO, { [EDITION_FILE_ENV]: fromEnv });
    expect(env.status === 'loaded' && [env.edition.id, env.source]).toEqual(['from-env', 'env']);

    const path = await find(named, { [EDITION_FILE_ENV]: fromEnv });
    expect(path.status === 'loaded' && [path.edition.id, path.source]).toEqual(['named', 'path']);
  });

  it('reads edition.yaml next to the executable when nothing else is there', async () => {
    await writeFile(join(otherDir, EDITION_FILE_NAME), VALID);
    const load = await find(EDITION_FILE_AUTO, {}, otherDir);
    expect(load.status === 'loaded' && load.source).toBe('binary');
  });

  it('does nothing with edition.file: off, even with a file in place', async () => {
    await writeFile(join(dataDir, EDITION_FILE_NAME), VALID);
    expect(await find('off')).toEqual({ status: 'off' });
  });

  it('calls invalid a file that was named and is not there', async () => {
    const load = invalidOf(await find(join(otherDir, 'missing.yaml')));
    expect(load.reason).toBe('unreadable');
    expect(load.source).toBe('path');
    const env = invalidOf(
      await find(EDITION_FILE_AUTO, { [EDITION_FILE_ENV]: join(otherDir, 'missing.yaml') }),
    );
    expect(env.source).toBe('env');
  });

  it('refuses a folder and a file that is too big', async () => {
    await mkdir(join(otherDir, 'folder.yaml'));
    expect(invalidOf(await find(join(otherDir, 'folder.yaml'))).reason).toBe('unreadable');
    const big = join(otherDir, 'big.yaml');
    await writeFile(big, `id: ${'x'.repeat(300 * 1024)}`);
    expect(invalidOf(await find(big)).reason).toBe('unreadable');
  });
});

describe('what makes an edition invalid', () => {
  async function load(text: string): Promise<EditionLoad> {
    await writeFile(join(dataDir, EDITION_FILE_NAME), text);
    return find();
  }

  it('is not YAML', async () => {
    expect(invalidOf(await load('id: [unclosed')).reason).toBe('not_yaml');
  });

  it('misses a field, has a field nobody knows or a colour that is not #rrggbb', async () => {
    expect(invalidOf(await load(VALID.replace('id: acme\n', ''))).reason).toBe('schema');
    expect(invalidOf(await load(`${VALID}extra: 1\n`)).reason).toBe('schema');
    expect(invalidOf(await load(VALID.replace('#ff8800', 'orange'))).reason).toBe('schema');
    expect(invalidOf(await load(VALID.replace('id: acme', 'id: Acme Corp'))).reason).toBe('schema');
    expect(invalidOf(await load(VALID.replace(HASH, 'sha256:abc'))).reason).toBe('schema');
    expect(invalidOf(await load('- a\n- b\n')).reason).toBe('schema');
  });

  it('refuses an npm origin and a git origin with no ref', async () => {
    const npm = invalidOf(await load(VALID.replace('./bundles/review', 'npm:some-bundle')));
    expect(npm.reason).toBe('bundle');
    expect(npm.detail).toMatch(/bundles\.0\.origin/);
    const noRef = invalidOf(
      await load(VALID.replace('./bundles/review', 'git:https://example.invalid/repo.git')),
    );
    expect(noRef.reason).toBe('bundle');
  });

  it('lists the same origin twice', async () => {
    const twice = VALID.replace(
      'config:',
      `  - origin: ./bundles/review\n    hash: ${HASH}\nconfig:`,
    );
    expect(invalidOf(await load(twice)).reason).toBe('bundle');
  });

  it('has a fragment that is not a valid configuration or that sets edition.*', async () => {
    const bad = invalidOf(await load(VALID.replace('preset: persistent', 'preset: nonsense')));
    expect(bad.reason).toBe('fragment');
    const own = invalidOf(await load(`${VALID}  edition:\n    file: off\n`));
    expect(own.reason).toBe('fragment');
    expect(own.detail).toMatch(/edition/);
  });
});

describe('what an edition gives', () => {
  it('turns a folder origin into an absolute path next to the file and keeps a git origin with its ref', async () => {
    const text = VALID.replace(
      'config:',
      `  - origin: git:https://example.invalid/kit.git#v1.2.0\n    hash: sha256:${'b'.repeat(64)}\nconfig:`,
    );
    await writeFile(join(dataDir, EDITION_FILE_NAME), text);
    const load = await find();
    if (load.status !== 'loaded') throw new Error('not loaded');
    expect(load.edition.bundles).toEqual([
      { origin: join(dataDir, 'bundles', 'review'), hash: HASH },
      { origin: 'git:https://example.invalid/kit.git#v1.2.0', hash: `sha256:${'b'.repeat(64)}` },
    ]);
  });

  it('takes a name as a text or as a text per language', async () => {
    await writeFile(join(dataDir, EDITION_FILE_NAME), VALID);
    const load = await find();
    if (load.status !== 'loaded') throw new Error('not loaded');
    expect(editionName(load.edition.name, 'pt-BR')).toBe('Orquestrador Acme');
    expect(editionName(load.edition.name, 'en')).toBe('Acme Orchestrator');
    expect(editionName(load.edition.name, 'fr')).toBe('Acme Orchestrator');
    expect(editionName({ 'pt-BR': 'So portugues' }, 'en')).toBe('So portugues');
    expect(editionName('Plain', 'pt-BR')).toBe('Plain');
  });

  it('gives the brand and the fragment of an edition in use and nothing otherwise', async () => {
    await writeFile(join(dataDir, EDITION_FILE_NAME), VALID);
    const load = await find();
    expect(editionBrandOf(load)).toEqual({
      id: 'acme',
      name: { en: 'Acme Orchestrator', 'pt-BR': 'Orquestrador Acme' },
      shortName: 'acme',
      colors: { primary: '#ff8800', accent: '#0088ff' },
    });
    expect(editionFragment(load)).toEqual({ limits: { preset: 'persistent' } });
    for (const none of [{ status: 'none' }, { status: 'off' }] as const) {
      expect(editionBrandOf(none)).toBeUndefined();
      expect(editionFragment(none)).toEqual({});
    }
  });

  it('accepts a minimal edition: a short name, no colours, no bundles, no fragment', async () => {
    await writeFile(join(dataDir, EDITION_FILE_NAME), 'id: tiny\nname: Tiny\nshort_name: tiny\n');
    const load = await find();
    if (load.status !== 'loaded') throw new Error('not loaded');
    expect(load.edition.bundles).toEqual([]);
    expect(load.edition.config).toEqual({});
    expect(load.edition.colors).toEqual({ primary: undefined, accent: undefined });
  });
});
