// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  checkAgentOutput,
  checkValueAgainstType,
  describeSchemaLines,
  describeTypeDeep,
  exampleOfType,
} from './agent-output.js';
import { FieldTypeSchema, type FieldType } from './field-types.js';

const SCHEMA: Record<string, FieldType> = {
  decision: { enum: ['fix', 'ask_info'] },
  question: 'string',
  score: 'number',
  ok: 'boolean',
  tags: { list: 'string' },
  where: { object: { file: 'string', line: 'number' } },
  extra: 'unknown',
};

const GOOD = {
  decision: 'fix',
  question: 'Which version?',
  score: 3,
  ok: true,
  tags: ['a', 'b'],
  where: { file: 'x.ts', line: 4 },
  extra: { anything: 1 },
};

describe('checkAgentOutput', () => {
  it('accepts an answer that has every field with its type, and keeps only the schema fields', () => {
    const result = checkAgentOutput(SCHEMA, { ...GOOD, note: 'not in the schema' });
    expect(result).toEqual({ ok: true, values: GOOD });
  });

  it('accepts any answer object when the schema is empty', () => {
    expect(checkAgentOutput({}, { anything: 1 })).toEqual({ ok: true, values: {} });
  });

  it('names every field that is missing or of another type, with its reason', () => {
    const result = checkAgentOutput(SCHEMA, {
      decision: 'later',
      question: 7,
      score: Number.NaN,
      tags: ['a', 2],
      where: { file: 'x.ts' },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems).toEqual([
      'decision must be one of "fix" | "ask_info", got "later"',
      'question must be string, got number',
      'score must be number, got number',
      'ok is missing',
      'tags[1] must be string, got number',
      'where.line is missing',
      'extra is missing',
    ]);
  });

  it('refuses an answer that is not an object', () => {
    for (const answer of [null, 'text', 3, ['a']]) {
      expect(checkAgentOutput({ a: 'string' }, answer).ok).toBe(false);
    }
  });

  it('does not read an inherited property as a field', () => {
    const schema: Record<string, FieldType> = Object.fromEntries([['constructor', 'string']]);
    expect(checkAgentOutput(schema, {}).ok).toBe(false);
  });
});

describe('checkValueAgainstType and the text of a schema', () => {
  it('checks a list of objects deeply', () => {
    const type: FieldType = { list: { object: { n: 'number' } } };
    expect(checkValueAgainstType([{ n: 1 }, { n: 'x' }], type, 'items')).toEqual([
      'items[1].n must be number, got string',
    ]);
    expect(checkValueAgainstType('x', type, 'items')).toEqual(['items must be a list, got string']);
  });

  it('describes the types and the lines the agent is told', () => {
    expect(describeTypeDeep({ list: { enum: ['a'] } })).toBe('list of one of "a"');
    expect(
      describeSchemaLines({ decision: { enum: ['fix', 'ask_info'] }, question: 'string' }),
    ).toEqual(['- decision: one of "fix" | "ask_info"', '- question: string']);
  });
});

describe('exampleOfType', () => {
  it('gives a value that passes the check of its own schema', () => {
    const example = Object.fromEntries(
      Object.entries(SCHEMA).map(([name, type]) => [name, exampleOfType(type)]),
    );
    expect(checkAgentOutput(SCHEMA, example).ok).toBe(true);
    expect(example.decision).toBe('fix');
  });
});

describe('FieldTypeSchema', () => {
  it('reads the types as written in a definition', () => {
    const types = ['string', { enum: ['a'] }, { list: 'number' }, { object: { a: 'boolean' } }];
    for (const type of types) expect(FieldTypeSchema.safeParse(type).success).toBe(true);
  });

  it('refuses what is not a type', () => {
    const types = [
      'text',
      { enum: [] },
      { list: 'x' },
      { object: { Bad: 'string' } },
      { other: 1 },
    ];
    for (const type of types) expect(FieldTypeSchema.safeParse(type).success).toBe(false);
  });
});
