// SPDX-License-Identifier: MPL-2.0
import { ScenarioTemplateSchema, type ScenarioTemplate } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import { overrideKeyProblem, templateOverride, templateProblems } from './template-rules.js';

const TYPES = ['project', 'task', 'chat'];

function make(extra: Record<string, unknown> = {}): ScenarioTemplate {
  return ScenarioTemplateSchema.parse({
    kind: 'scenario_template',
    template_version: 1,
    id: 'docs',
    title: 'Docs',
    base: 'project',
    ...extra,
  });
}

describe('the rules of a scenario template (P8 of Phase 11c)', () => {
  it('accepts a template over an official type', () => {
    for (const base of TYPES) {
      expect(templateProblems(make({ base }), TYPES)).toEqual([]);
    }
  });

  it('refuses a template over a type that does not exist', () => {
    const problems = templateProblems(make({ base: 'epic' }), TYPES);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/base type epic does not exist/);
    expect(problems[0]).toMatch(/never adds a type/);
  });

  it('refuses a profile on a type that is not a project', () => {
    expect(templateProblems(make({ base: 'chat', profile: 'software' }), TYPES)[0]).toMatch(
      /only a template over project has a profile/,
    );
  });

  it('refuses override keys that are not config keys or are in a forbidden family', () => {
    expect(overrideKeyProblem('delivery.mode')).toBeUndefined();
    expect(overrideKeyProblem('Delivery')).toMatch(/not a dotted configuration key/);
    expect(overrideKeyProblem('security.keys')).toMatch(/family/);
    const problems = templateProblems(
      make({ config_override: { 'security.keys': 1, 'delivery.changelog': 'x' } }),
      TYPES,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/security\.keys/);
  });

  it('refuses repeated fields, repo or base on a chat, and a delivery said twice', () => {
    const repeated = templateProblems(
      make({
        fields: [
          { id: 'a', label: 'A', into: 'name' },
          { id: 'a', label: 'A again', into: 'name' },
        ],
      }),
      TYPES,
    );
    expect(repeated.some((text) => text.includes('listed twice'))).toBe(true);
    const chat = templateProblems(
      make({ base: 'chat', fields: [{ id: 'r', label: 'R', into: 'repo' }] }),
      TYPES,
    );
    expect(chat[0]).toMatch(/only a template over project has a repo field/);
    const twice = templateProblems(
      make({ delivery: 'pr', config_override: { 'delivery.mode': 'direct_merge' } }),
      TYPES,
    );
    expect(twice.some((text) => text.includes('say the same thing'))).toBe(true);
  });

  it('builds the override: its own keys, then the delivery, then the fields', () => {
    const template = make({
      delivery: 'pr',
      config_override: { 'delivery.changelog': 'off', 'x.y': 1 },
      fields: [
        { id: 'level', label: 'Level', into: 'config', key: 'x.y' },
        { id: 'flag', label: 'Flag', into: 'config', key: 'x.flag' },
        { id: 'text', label: 'Text', into: 'config', key: 'x.text' },
        { id: 'title', label: 'Title', into: 'name' },
      ],
    });
    expect(
      templateOverride(template, { level: '3', flag: 'true', text: 'abc', title: 'ignored' }),
    ).toEqual({
      'delivery.changelog': 'off',
      'delivery.mode': 'pr',
      'x.y': 3,
      'x.flag': true,
      'x.text': 'abc',
    });
  });

  it('leaves a config field with no value out of the override', () => {
    const template = make({
      config_override: { 'x.y': 1 },
      fields: [{ id: 'level', label: 'Level', into: 'config', key: 'x.y' }],
    });
    expect(templateOverride(template, {})).toEqual({ 'x.y': 1 });
  });
});
