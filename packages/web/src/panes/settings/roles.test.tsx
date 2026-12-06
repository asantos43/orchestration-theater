// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import type { ApiRoles } from '@otheater/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TabRegistry } from '../../registry.js';
import { click, mountApp, query, settle, type MountedApp } from '../../test-support.js';
import { LiveRoles } from './roles.js';

/*
 * The names on the page of the roles (issue #626, N445): the seven names of the glossary with a
 * capital letter, in the language of the app, and the id for a role of a bundle.
 */

let app: MountedApp | undefined;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

const IDS = ['director', 'consultant', 'author', 'reviewer', 'scriptwriter', 'actor', 'critic'];

function rolesOf(ids: readonly string[]): ApiRoles {
  return {
    preset: 'moderate',
    capabilityCheck: 'warn',
    allowedProfiles: [],
    roles: ids.map((role) => ({
      role,
      origin: 'builtin',
      extends: null,
      source: 'config',
      whenExhausted: 'next',
      executors: [],
      next: null,
    })),
    notes: [],
  } as unknown as ApiRoles;
}

function Harness() {
  return <LiveRoles roles={rolesOf([...IDS, 'acme/legal'])} draft={{}} onDraft={() => undefined} />;
}

/** The titles of the cards of the page, in the language asked, without the arrow of the card. */
async function titles(locale: 'en' | 'pt-BR'): Promise<string[]> {
  app = await mountApp({
    registry: new TabRegistry([{ id: 'roles-harness', labelKey: 'tabs.settings', Pane: Harness }]),
    locale,
  });
  click(query(app.container, '#menu-add .ib'));
  click(query(app.container, '#menu-pop [data-open="roles-harness"]'));
  const root = app.container;
  await settle(() => root.querySelector('.roles') !== null, 'the roles');
  return Array.from(root.querySelectorAll('.roles h3')).map((title) =>
    title.textContent.replace(/^[▾▸]\s*/, '').trim(),
  );
}

describe('the names of the roles on the page of the Settings', () => {
  it('are the seven names of the glossary in Portuguese, and the id of a role of a bundle', async () => {
    expect(await titles('pt-BR')).toEqual([
      'Diretor',
      'Consultor',
      'Autor',
      'Revisor',
      'Roteirista',
      'Ator',
      'Crítico',
      'acme/legal',
    ]);
  });

  it('are the seven names of the glossary in English, and the id of a role of a bundle', async () => {
    expect(await titles('en')).toEqual([
      'Director',
      'Consultant',
      'Author',
      'Reviewer',
      'Scriptwriter',
      'Actor',
      'Critic',
      'acme/legal',
    ]);
  });
});
