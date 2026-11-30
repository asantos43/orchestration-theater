// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from './definition.js';
import {
  BUILTIN_STEP_TYPES,
  CODE_RESERVED_OUTPUT_FIELDS,
  effectsOfStep,
  type StepTypeSpec,
} from './step-types.js';
import { validateWorkflow } from './validate.js';

function specOf(id: string): StepTypeSpec {
  const found = BUILTIN_STEP_TYPES.find((spec) => spec.id === id);
  if (found === undefined) throw new Error(`no step type ${id}`);
  return found;
}

function problems(id: string, params: unknown): string[] {
  const result = specOf(id).params.safeParse(params);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe('the code step type', () => {
  it('accepts a script with its options', () => {
    expect(problems('code', { script: 'run.js' })).toEqual([]);
    expect(
      problems('code', {
        script: 'scripts/report.sh',
        from: 'workflow',
        args: ['--fast', 'x'],
        output: { total: 'number', label: 'string' },
        timeout: '5m',
      }),
    ).toEqual([]);
  });

  it('refuses a missing script, an unknown param and an unknown folder', () => {
    expect(problems('code', {})).not.toEqual([]);
    expect(problems('code', { script: 'a.js', extra: 1 })).not.toEqual([]);
    expect(problems('code', { script: 'a.js', from: 'home' })).not.toEqual([]);
    expect(problems('code', { script: '' })).not.toEqual([]);
  });

  it('refuses .., absolute and drive paths', () => {
    for (const script of ['../a.js', 'a/../../b.js', '/etc/a.js', 'C:\\a.js', '\\\\host\\a.js']) {
      expect(problems('code', { script }), script).not.toEqual([]);
    }
  });

  it('refuses a declared output that takes a name the step always sets, or an unknown type', () => {
    for (const name of CODE_RESERVED_OUTPUT_FIELDS) {
      expect(problems('code', { script: 'a.js', output: { [name]: 'string' } }), name).not.toEqual(
        [],
      );
    }
    expect(problems('code', { script: 'a.js', output: { n: 'integer' } })).not.toEqual([]);
    expect(problems('code', { script: 'a.js', output: { BadName: 'string' } })).not.toEqual([]);
  });

  it('refuses a timeout that is not a duration and arguments that are not text', () => {
    expect(problems('code', { script: 'a.js', timeout: 'soon' })).not.toEqual([]);
    expect(problems('code', { script: 'a.js', args: [1] })).not.toEqual([]);
  });

  it('has no role, is not a safe point, and its output has the fields it declares', () => {
    const spec = specOf('code');
    expect(spec.role).toBeNull();
    expect(spec.safePoint).toBe(false);
    expect(effectsOfStep(spec, {})).toEqual(['workspace']);
    expect(spec.outputFor?.({ script: 'a.js', output: { total: 'number' } })).toEqual({
      object: {
        exit_code: 'number',
        stdout: 'string',
        stderr: 'string',
        truncated: 'boolean',
        total: 'number',
      },
    });
  });
});

describe('the model step type', () => {
  const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] };

  it('accepts a prompt with an output schema, and the optional input, input schema and timeout', () => {
    expect(problems('model', { prompt: 'Is it fine?', output_schema: schema })).toEqual([]);
    expect(
      problems('model', {
        prompt: 'Is it fine?',
        input: { text: 'x', list: [1, 2] },
        input_schema: { type: 'object' },
        output_schema: schema,
        timeout: '30s',
      }),
    ).toEqual([]);
  });

  it('needs the prompt and the output schema', () => {
    expect(problems('model', { output_schema: schema })).not.toEqual([]);
    expect(problems('model', { prompt: 'x' })).not.toEqual([]);
    expect(problems('model', { prompt: '', output_schema: schema })).not.toEqual([]);
  });

  it('refuses a schema that cannot be enforced, in the output and in the input', () => {
    expect(problems('model', { prompt: 'x', output_schema: { type: 'nope' } })).not.toEqual([]);
    expect(
      problems('model', { prompt: 'x', output_schema: { $ref: 'http://example.test/s.json' } }),
    ).not.toEqual([]);
    expect(
      problems('model', { prompt: 'x', output_schema: schema, input_schema: { type: 'nope' } }),
    ).not.toEqual([]);
  });

  it('needs a role, uses the agent effect and has the one field result', () => {
    const spec = specOf('model');
    expect(spec.role).toMatchObject({ required: true });
    expect(effectsOfStep(spec, { role: 'director' })).toEqual(['agent']);
    expect(spec.output).toEqual({ object: { result: 'unknown' } });
  });
});

describe('the delivery step type', () => {
  const valid = {
    via: 'plugin_tool',
    tool: 'mail__send',
    recipient: 'team@example.test',
    recipient_arg: 'to',
    artifact: '${nodes.write.result}',
    artifact_arg: 'body',
  };

  it('accepts a delivery through a plugin tool', () => {
    expect(problems('delivery', valid)).toEqual([]);
    expect(problems('delivery', { ...valid, args: { subject: 'Report' }, timeout: '1m' })).toEqual(
      [],
    );
    expect(problems('delivery', { ...valid, artifact: { title: 'x' } })).toEqual([]);
  });

  it('refuses a way of delivery that does not exist yet', () => {
    expect(problems('delivery', { ...valid, via: 'sms' })).not.toEqual([]);
    expect(problems('delivery', { ...valid, via: 'notifier' })).not.toEqual([]);
  });

  it('fixes the recipient in the definition: no interpolation', () => {
    expect(problems('delivery', { ...valid, recipient: '${nodes.model.result}' })).toEqual([
      'the recipient is fixed in the definition',
    ]);
    expect(problems('delivery', { ...valid, recipient: '' })).not.toEqual([]);
  });

  it('refuses the same argument for the recipient and the artifact', () => {
    expect(problems('delivery', { ...valid, artifact_arg: 'to' })).toEqual([
      'the recipient and the artifact go in different arguments',
    ]);
  });

  it('refuses args that carry the recipient or the artifact argument', () => {
    expect(problems('delivery', { ...valid, args: { to: 'someone@else.test' } })).toEqual([
      'to is set by the step: it cannot also be in args',
    ]);
    expect(problems('delivery', { ...valid, args: { body: 'other' } })).toEqual([
      'body is set by the step: it cannot also be in args',
    ]);
  });

  it('refuses a name of argument that is not an identifier, and missing params', () => {
    expect(problems('delivery', { ...valid, recipient_arg: 'to-address' })).not.toEqual([]);
    expect(problems('delivery', { ...valid, recipient_arg: '' })).not.toEqual([]);
    for (const name of ['via', 'tool', 'recipient', 'recipient_arg', 'artifact_arg']) {
      const rest = Object.fromEntries(Object.entries(valid).filter(([key]) => key !== name));
      expect(problems('delivery', rest), name).not.toEqual([]);
    }
  });

  it('has no role and calls a tool', () => {
    const spec = specOf('delivery');
    expect(spec.role).toBeNull();
    expect(effectsOfStep(spec, {})).toEqual(['tool']);
  });
});

describe('the typed steps in a definition', () => {
  function flow(nodes: WorkflowDefinition['nodes'], edges: string[]): WorkflowDefinition {
    return { id: 'typed', version: '1.0.0', engine: '>=1 <2', nodes, edges };
  }

  it('accepts a code, a model and a delivery in a line', () => {
    const result = validateWorkflow(
      flow(
        {
          collect: { step: 'code', params: { script: 'collect.js', output: { count: 'number' } } },
          summarize: {
            step: 'model',
            role: 'director',
            params: {
              prompt: 'Summarise ${nodes.collect.stdout}',
              output_schema: { type: 'object', properties: { text: { type: 'string' } } },
            },
          },
          send: {
            step: 'delivery',
            params: {
              via: 'plugin_tool',
              tool: 'mail__send',
              recipient: 'team@example.test',
              recipient_arg: 'to',
              artifact: '${nodes.summarize.result}',
              artifact_arg: 'body',
            },
          },
        },
        ['collect -> summarize', 'summarize -> send', 'send -> done'],
      ),
    );
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('knows the fields a code step declares, and no others', () => {
    const nodes = (field: string): WorkflowDefinition['nodes'] => ({
      collect: { step: 'code', params: { script: 'collect.js', output: { count: 'number' } } },
      note: { step: 'notify', params: { message: `n=\${nodes.collect.${field}}` } },
    });
    const edges = ['collect -> note', 'note -> done'];
    expect(validateWorkflow(flow(nodes('count'), edges)).errors).toEqual([]);
    expect(validateWorkflow(flow(nodes('exit_code'), edges)).errors).toEqual([]);
    expect(validateWorkflow(flow(nodes('missing'), edges)).errors.map((e) => e.code)).toContain(
      'interpolation_ref',
    );
  });

  it('refuses a model with no role, and a code with a path that leaves the folder', () => {
    const noRole = validateWorkflow(
      flow(
        {
          ask: {
            step: 'model',
            params: { prompt: 'x', output_schema: { type: 'string' } },
          },
        },
        ['ask -> done'],
      ),
    );
    expect(noRole.ok).toBe(false);
    const escape = validateWorkflow(
      flow({ run: { step: 'code', params: { script: '../out.js' } } }, ['run -> done']),
    );
    expect(escape.ok).toBe(false);
  });

  it('asks that the tool of a delivery is installed, as it does for call_tool', () => {
    const definition = flow(
      {
        send: {
          step: 'delivery',
          params: {
            via: 'plugin_tool',
            tool: 'mail__send',
            recipient: 'team@example.test',
            recipient_arg: 'to',
            artifact: 'the report',
            artifact_arg: 'body',
          },
        },
      },
      ['send -> done'],
    );
    const missing = validateWorkflow(definition, { installed: { tools: [] } });
    expect(missing.errors.map((e) => e.code)).toEqual(['missing_tool']);
    expect(validateWorkflow(definition, { installed: { tools: ['mail__send'] } }).errors).toEqual(
      [],
    );
  });
});
