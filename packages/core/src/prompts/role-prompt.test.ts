// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it } from 'vitest';
import { NotFound } from '../errors.js';
import { clearActiveRoleRegistry, setActiveRoleRegistry } from '../roles/active.js';
import { RoleRegistry } from '../roles/registry.js';
import { registryRolePromptOf as rolePromptOf } from './role-prompt.js';

const BUNDLE = { origin: 'bundle', owner: 'acme' } as const;

/** A prompt source with the official prompts only, as the real one has. */
const SOURCE = {
  get: (role: string): Promise<string> => {
    if (role.includes('/')) return Promise.reject(new NotFound(`no prompt for ${role}`));
    return Promise.resolve(`PROMPT OF ${role}\n`);
  },
};

afterEach(() => {
  clearActiveRoleRegistry();
});

describe('registryRolePromptOf (Phase 11c, P3)', () => {
  it('gives an official role its own prompt, untouched', async () => {
    expect(await rolePromptOf(SOURCE, 'author')).toBe('PROMPT OF author\n');
  });

  it('gives a derived role the prompt of its parent, then what its contract says', async () => {
    const registry = new RoleRegistry();
    registry.register(
      { id: 'legal', name: 'Legal', summary: 'Reads contracts.', extends: 'reviewer' },
      BUNDLE,
    );
    setActiveRoleRegistry(registry);
    const prompt = await rolePromptOf(SOURCE, 'acme/legal');
    expect(prompt.startsWith('PROMPT OF reviewer')).toBe(true);
    expect(prompt).toContain('You act as the role Legal (acme/legal). Reads contracts.');
  });

  it('gives a new role what its contract says, and never an empty prompt', async () => {
    const registry = new RoleRegistry();
    registry.register({ id: 'fresh', name: 'Fresh', summary: 'Starts from nothing.' }, BUNDLE);
    setActiveRoleRegistry(registry);
    expect(await rolePromptOf(SOURCE, 'acme/fresh')).toBe(
      'You act as the role Fresh (acme/fresh). Starts from nothing.',
    );
    clearActiveRoleRegistry();
    expect(await rolePromptOf(SOURCE, 'acme/fresh')).toBe('You act as the role acme/fresh.');
  });

  it('does not hide a failure of the source other than a missing prompt', async () => {
    const registry = new RoleRegistry();
    registry.register(
      { id: 'legal', name: 'Legal', summary: 'Reads.', extends: 'reviewer' },
      BUNDLE,
    );
    setActiveRoleRegistry(registry);
    const broken = { get: () => Promise.reject(new Error('disk')) };
    await expect(rolePromptOf(broken, 'acme/legal')).rejects.toThrow('disk');
  });
});
