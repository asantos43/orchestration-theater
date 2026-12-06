// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { createWebI18n, webResources } from './i18n.js';
import { ROLE_IDS, roleName } from './role-name.js';

/*
 * The name of a role on the screens (issue #626, N445): one source, the `roles` map of the catalog,
 * with the seven names of the glossary and the id for a role the glossary does not know.
 */

const NAMES = {
  'pt-BR': ['Diretor', 'Consultor', 'Autor', 'Revisor', 'Roteirista', 'Ator', 'Crítico'],
  en: ['Director', 'Consultant', 'Author', 'Reviewer', 'Scriptwriter', 'Actor', 'Critic'],
} as const;

describe('roleName', () => {
  it.each(['pt-BR', 'en'] as const)(
    'names the seven roles of the glossary in %s',
    async (locale) => {
      const i18n = await createWebI18n(locale);
      const t = i18n.getFixedT(locale);
      expect(ROLE_IDS.map((id) => roleName(t, id))).toEqual(NAMES[locale]);
    },
  );

  it('keeps the id of a role the glossary does not know (a custom one, of a bundle)', async () => {
    const i18n = await createWebI18n('pt-BR');
    const t = i18n.getFixedT('pt-BR');
    expect(roleName(t, 'acme/legal')).toBe('acme/legal');
    expect(roleName(t, 'scripter')).toBe('scripter');
  });

  it('has the same seven ids in the map of the web and of the TUI catalogs, and no old name of the Director', () => {
    const resources = webResources();
    for (const locale of ['pt-BR', 'en']) {
      for (const namespace of ['web', 'tui']) {
        const catalog = resources[locale]?.[namespace] as { roles: Record<string, string> };
        expect(Object.keys(catalog.roles), `${locale} ${namespace}`).toEqual([...ROLE_IDS]);
        expect(JSON.stringify(catalog), `${locale} ${namespace}`).not.toMatch(
          /Orquestrador|Orchestrator/,
        );
      }
    }
  });
});
