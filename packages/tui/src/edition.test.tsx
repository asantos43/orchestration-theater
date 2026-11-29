// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it } from 'vitest';
import {
  EDITION_ENV,
  editionNameIn,
  parseEdition,
  parseEditionEnv,
  type TuiEdition,
} from './edition.js';
import { cleanupApps, fixedConnector, renderApp } from './ink.test-support.js';
import { fakeOnline, seedStores } from './layout.test-support.js';
import { UI_ENV, buildTuiCommand } from './launcher.js';

/** The edition in the TUI (Phase 11c, P12): the name in the title, the mark in the header. */

afterEach(cleanupApps);

const ACME: TuiEdition = {
  id: 'acme',
  name: { en: 'Acme Orchestrator', 'pt-BR': 'Orquestrador Acme' },
  shortName: 'acme',
  colors: { primary: '#ff8800', accent: undefined },
};

describe('what the launcher hands over', () => {
  it('reads an edition, with a name as a text or a text per language', () => {
    expect(
      parseEdition({
        id: 'acme',
        name: 'Acme',
        shortName: 'acme',
        colors: { primary: '#ff8800', accent: '#0088ff' },
      }),
    ).toEqual({
      id: 'acme',
      name: 'Acme',
      shortName: 'acme',
      colors: { primary: '#ff8800', accent: '#0088ff' },
    });
    expect(parseEdition({ ...ACME })).toEqual(ACME);
  });

  it('drops a colour that is not #rrggbb, and refuses what has no id, name or mark', () => {
    expect(
      parseEdition({ id: 'a', name: 'A', shortName: 'a', colors: { primary: 'red', accent: 5 } }),
    ).toEqual({ id: 'a', name: 'A', shortName: 'a', colors: {} });
    expect(parseEdition({ name: 'A', shortName: 'a' })).toBeUndefined();
    expect(parseEdition({ id: 'a', shortName: 'a' })).toBeUndefined();
    expect(parseEdition({ id: 'a', name: 'A' })).toBeUndefined();
    expect(parseEdition({ id: 'a', name: 'A', shortName: 'a'.repeat(13) })).toBeUndefined();
    expect(parseEdition({ id: 'a', name: 'A\u001b[31m', shortName: 'a' })).toBeUndefined();
    expect(parseEdition({ id: 'a', name: {}, shortName: 'a' })).toBeUndefined();
    expect(parseEdition('acme')).toBeUndefined();
    expect(parseEdition(null)).toBeUndefined();
  });

  it('reads the environment variable, and takes nothing from a broken one', () => {
    expect(parseEditionEnv(JSON.stringify(ACME))).toMatchObject({ id: 'acme', shortName: 'acme' });
    expect(parseEditionEnv(undefined)).toBeUndefined();
    expect(parseEditionEnv('')).toBeUndefined();
    expect(parseEditionEnv('{not json')).toBeUndefined();
  });

  it('picks the name in the language, else English, else the first one written', () => {
    expect(editionNameIn(ACME, 'pt-BR')).toBe('Orquestrador Acme');
    expect(editionNameIn(ACME, 'en')).toBe('Acme Orchestrator');
    expect(editionNameIn(ACME, 'fr')).toBe('Acme Orchestrator');
    expect(editionNameIn({ ...ACME, name: { 'pt-BR': 'So pt' } }, 'en')).toBe('So pt');
    expect(editionNameIn({ ...ACME, name: 'Plain' }, 'pt-BR')).toBe('Plain');
  });

  it('carries the edition in OT_TUI_EDITION and never inherits one', () => {
    const withEdition = buildTuiCommand({
      dataDir: '/d',
      env: {},
      mainFile: '/m.js',
      edition: ACME,
    });
    expect(parseEditionEnv(withEdition.env[EDITION_ENV])).toMatchObject({ id: 'acme' });
    expect(withEdition.env[UI_ENV]).toBe('{}');

    const stock = buildTuiCommand({
      dataDir: '/d',
      env: { [EDITION_ENV]: JSON.stringify(ACME) },
      mainFile: '/m.js',
    });
    expect(stock.env[EDITION_ENV]).toBeUndefined();
  });
});

describe('the screen of an edition', () => {
  it('puts the name of the edition in the title, in the language of the screen', async () => {
    const en = await renderApp({ connector: fixedConnector({ kind: 'offline' }), edition: ACME });
    expect(await en.waitForText('No daemon is running')).toContain('Acme Orchestrator (OTheater)');
    cleanupApps();

    const pt = await renderApp({
      connector: fixedConnector({ kind: 'offline' }),
      edition: ACME,
      systemLocale: 'pt_BR.UTF-8',
    });
    const frame = await pt.waitForText('Orquestrador Acme (OTheater)');
    expect(frame).not.toContain('Acme Orchestrator');
  });

  it('keeps the title of OTheater when there is no edition', async () => {
    const app = await renderApp({ connector: fixedConnector({ kind: 'offline' }) });
    const frame = await app.waitForText('No daemon is running');
    expect(frame).toContain('OTheater');
    expect(frame).not.toContain('Acme');
  });

  it('puts the short name of the edition in the header, in place of ot', async () => {
    const online = fakeOnline();
    seedStores(online.stores);
    const app = await renderApp({
      connector: online.connector,
      size: { columns: 140, rows: 42 },
      edition: ACME,
    });
    const frame = await app.waitForText('SCENARIOS');
    const header = frame.split('\n').find((line) => line.includes('◆')) ?? '';
    expect(header).toContain('◆ acme');
    expect(header).not.toContain('◆ ot');
  });

  it('draws the header of OTheater with no edition', async () => {
    const online = fakeOnline();
    seedStores(online.stores);
    const app = await renderApp({ connector: online.connector, size: { columns: 140, rows: 42 } });
    const frame = await app.waitForText('SCENARIOS');
    expect(frame.split('\n').find((line) => line.includes('◆')) ?? '').toContain('◆ ot');
  });
});
