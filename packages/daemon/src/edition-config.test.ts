// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigLayerAnnouncer, loadLayeredConfig, originOf } from './config-layers.js';
import { DaemonConfigSchema } from './config.js';
import { EDITION_FILE_ENV, EDITION_FILE_NAME } from './edition-keys.js';
import { captureLogger } from './test-helpers.js';

const EDITION = [
  'id: acme',
  'name:',
  '  en: Acme Orchestrator',
  '  pt-BR: Orquestrador Acme',
  'short_name: acme',
  'config:',
  '  limits:',
  '    preset: persistent',
  '  pool:',
  '    max_sessions: 3',
  '',
].join('\n');

let dataDir: string;
let configPath: string;

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'otedition-config-'));
  configPath = join(dataDir, 'config.yaml');
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const load = (env: Record<string, string> = {}) => loadLayeredConfig({ configPath, dataDir, env });

describe('edition.* keys', () => {
  it('has the defaults: the file is looked for by itself, the bundles are installed disabled and approved by the user', () => {
    const config = DaemonConfigSchema.parse({});
    expect(config.edition.file).toBe('auto');
    expect(config.edition.preinstalled.enable).toBe('ask');
  });

  it('takes off and a path as edition.file, and ask and off as edition.preinstalled.enable', () => {
    expect(DaemonConfigSchema.parse({ edition: { file: 'off' } }).edition.file).toBe('off');
    expect(DaemonConfigSchema.parse({ edition: { file: 'ed/acme.yaml' } }).edition.file).toBe(
      'ed/acme.yaml',
    );
    expect(
      DaemonConfigSchema.parse({ edition: { preinstalled: { enable: 'off' } } }).edition
        .preinstalled.enable,
    ).toBe('off');
    expect(() =>
      DaemonConfigSchema.parse({ edition: { preinstalled: { enable: 'always' } } }),
    ).toThrow();
  });
});

describe('the edition layer from an edition.yaml', () => {
  it('applies the defaults of the edition, and the user covers them', async () => {
    await writeFile(join(dataDir, EDITION_FILE_NAME), EDITION);
    await writeFile(configPath, 'limits:\n  preset: economical\n');
    const assembled = await load();
    expect(assembled.editionLoad.status).toBe('loaded');
    expect(assembled.edition.status).toBe('applied');
    expect(assembled.config.pool.max_sessions).toBe(3);
    expect(assembled.config.limits.preset).toBe('economical');
    expect(originOf(assembled.origins, 'pool.max_sessions').layer).toBe('edition');
  });

  it('applies the defaults when the user wrote nothing', async () => {
    await writeFile(join(dataDir, EDITION_FILE_NAME), EDITION);
    const assembled = await load();
    expect(assembled.config.limits.preset).toBe('persistent');
    expect(assembled.config.pool.max_sessions).toBe(3);
  });

  it('reads the file named by OT_EDITION_FILE and the one named by edition.file', async () => {
    const named = join(dataDir, 'named.yaml');
    await writeFile(named, EDITION.replace('max_sessions: 3', 'max_sessions: 4'));
    expect((await load({ [EDITION_FILE_ENV]: named })).config.pool.max_sessions).toBe(4);
    await writeFile(configPath, 'edition:\n  file: named.yaml\n');
    expect((await load()).config.pool.max_sessions).toBe(4);
  });

  it('does not look for the file with edition.file: off', async () => {
    await writeFile(join(dataDir, EDITION_FILE_NAME), EDITION);
    await writeFile(configPath, 'edition:\n  file: off\n');
    const assembled = await load();
    expect(assembled.editionLoad.status).toBe('off');
    expect(assembled.config.pool.max_sessions).not.toBe(3);
  });

  it('ignores an invalid edition: the stock configuration runs', async () => {
    await writeFile(join(dataDir, EDITION_FILE_NAME), EDITION.replace('short_name: acme\n', ''));
    const assembled = await load();
    expect(assembled.editionLoad.status).toBe('invalid');
    expect(assembled.config.pool.max_sessions).not.toBe(3);
    expect(assembled.edition.status).toBe('empty');
  });
});

describe('the events of the edition', () => {
  function rig() {
    const store = new InMemoryStore({ clock: new FakeClock() });
    const captured = captureLogger();
    const announcer = new ConfigLayerAnnouncer(store.events, captured.logger);
    const events = async (type: string) =>
      (await store.events.readFrom(0, 100)).filter((event) => event.type === type);
    return { announcer, events, lines: captured.lines };
  }

  it('writes edition.loaded once for the edition it read', async () => {
    await writeFile(join(dataDir, EDITION_FILE_NAME), EDITION);
    const { announcer, events } = rig();
    const assembled = await load();
    await announcer.announce(assembled);
    await announcer.announce(await load());
    const loaded = await events('edition.loaded');
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.payload).toEqual({
      id: 'acme',
      name: 'Acme Orchestrator',
      shortName: 'acme',
      source: 'data',
      bundles: 0,
      config: 'applied',
    });
    expect(await events('edition.invalid')).toHaveLength(0);
  });

  it('writes edition.invalid, and a log line, once for an edition that cannot be used', async () => {
    await writeFile(join(dataDir, EDITION_FILE_NAME), 'id: [unclosed');
    const { announcer, events, lines } = rig();
    await announcer.announce(await load());
    await announcer.announce(await load());
    const invalid = await events('edition.invalid');
    expect(invalid).toHaveLength(1);
    expect(invalid[0]?.payload).toMatchObject({ source: 'data', reason: 'not_yaml' });
    expect(await events('edition.loaded')).toHaveLength(0);
    const logged = lines.filter((line) => line.level === 'warn' && line.msg.includes('edition'));
    expect(logged).toHaveLength(1);
  });

  it('writes edition.invalid again when the fault changes, and nothing for no edition at all', async () => {
    const { announcer, events } = rig();
    await announcer.announce(await load());
    expect(await events('edition.invalid')).toHaveLength(0);
    await writeFile(join(dataDir, EDITION_FILE_NAME), 'id: [unclosed');
    await announcer.announce(await load());
    await writeFile(join(dataDir, EDITION_FILE_NAME), 'id: a\n');
    await announcer.announce(await load());
    expect(await events('edition.invalid')).toHaveLength(2);
  });
});
