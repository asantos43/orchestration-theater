// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { createTuiI18n, loadTuiCatalogs } from './locale.js';
import { ROLE_IDS, roleName } from './role-name.js';

/*
 * The name of a role on the screens of the TUI (issue #626, N445): the `roles` map of `tui.json`,
 * with the seven names of the glossary, and the id for a role the glossary does not know.
 */

const NAMES = {
  'pt-BR': ['Diretor', 'Consultor', 'Autor', 'Revisor', 'Roteirista', 'Ator', 'Crítico'],
  en: ['Director', 'Consultant', 'Author', 'Reviewer', 'Scriptwriter', 'Actor', 'Critic'],
} as const;

describe('roleName', () => {
  it.each(['pt-BR', 'en'] as const)(
    'names the seven roles of the glossary in %s',
    async (locale) => {
      const i18n = await createTuiI18n(locale);
      const t = i18n.getFixedT(locale);
      expect(ROLE_IDS.map((id) => roleName(t, id))).toEqual(NAMES[locale]);
    },
  );

  it('keeps the id of a role the glossary does not know (a custom one, of a bundle)', () => {
    const t = (key: string) => `[${key}]`;
    expect(roleName(t, 'acme/legal')).toBe('acme/legal');
    expect(roleName(t, 'scripter')).toBe('scripter');
    expect(roleName(t, 'critic')).toBe('[roles.critic]');
  });

  it('has the seven ids in the catalogs and no old name of the Director', () => {
    const resources = loadTuiCatalogs();
    for (const locale of ['pt-BR', 'en']) {
      const catalog = resources[locale]?.tui as { roles: Record<string, string> };
      expect(Object.keys(catalog.roles), locale).toEqual([...ROLE_IDS]);
      expect(JSON.stringify(catalog), locale).not.toMatch(/Orquestrador|Orchestrator/);
    }
  });
});
