// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { checkJsonSchema, compileJsonSchema } from './json-schema-check.js';

const LABELLED = {
  type: 'object',
  properties: { label: { enum: ['bug', 'feature'] }, score: { type: 'number', minimum: 0 } },
  required: ['label', 'score'],
  additionalProperties: false,
};

function compiled(schema: unknown): (value: unknown) => readonly string[] {
  const result = compileJsonSchema(schema);
  if (!result.ok) throw new Error(result.error);
  return result.check;
}

describe('compileJsonSchema', () => {
  it('accepts a value that fits and reports nothing', () => {
    expect(compiled(LABELLED)({ label: 'bug', score: 2 })).toEqual([]);
  });

  it('reports each problem with its path', () => {
    const check = compiled(LABELLED);
    expect(check({ label: 'bug' })).toEqual([expect.stringMatching(/^\$\.score: /)]);
    expect(check({ label: 'chore', score: 1 })).toEqual([expect.stringMatching(/^\$\.label: /)]);
    expect(check({ label: 'bug', score: -1 })).toEqual([expect.stringMatching(/^\$\.score: /)]);
    expect(check({ label: 'bug', score: 1, extra: true })).toHaveLength(1);
  });

  it('names the root as $ and the items of a list by their position', () => {
    expect(compiled({ type: 'string', minLength: 3 })('ab')[0]).toMatch(/^\$: /);
    expect(compiled({ type: 'array', items: { type: 'integer' } })([1, 1.5])[0]).toMatch(
      /^\$\.1: /,
    );
  });

  it('keeps the number of problems small', () => {
    const check = compiled({ type: 'array', items: { type: 'string' } });
    expect(check(Array.from({ length: 100 }, () => 1)).length).toBeLessThanOrEqual(20);
  });

  it('refuses, instead of skipping, a schema that cannot be enforced', () => {
    expect(compileJsonSchema({ type: 'nope' })).toMatchObject({ ok: false });
    expect(compileJsonSchema({ $ref: 'http://example.test/schema.json' })).toMatchObject({
      ok: false,
    });
  });

  it('refuses what is not an object', () => {
    for (const bad of [null, 'string', 3, [], undefined]) {
      expect(compileJsonSchema(bad)).toEqual({ ok: false, error: 'a JSON Schema is an object' });
    }
  });
});

describe('checkJsonSchema', () => {
  it('compiles and checks in one step, and takes an unusable schema as one problem', () => {
    expect(checkJsonSchema({ type: 'string' }, 'x')).toEqual([]);
    expect(checkJsonSchema({ type: 'string' }, 4)).toHaveLength(1);
    expect(checkJsonSchema({ type: 'nope' }, 4)[0]).toContain('the schema is not usable');
  });
});
