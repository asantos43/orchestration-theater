// SPDX-License-Identifier: MPL-2.0
import { PLAY_WORKFLOW, validateWorkflow, type ValidWorkflow } from '@otheater/workflows';
import { describe, expect, it } from 'vitest';
import { workflowYaml } from './bundles.test-support.js';
import { parsePluginManifest } from '@otheater/core';
import {
  addedPermissions,
  describePluginPermissions,
  describeWorkflowPermissions,
  permissionKeys,
} from './permissions.js';

function valid(document: unknown): ValidWorkflow {
  const result = validateWorkflow(document);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.workflow;
}

describe('describeWorkflowPermissions', () => {
  it('reads tools, plugins, effects and public writes from the validated definition', () => {
    const workflow = valid({
      ...JSON.parse(workflowYaml('triage', '1.0.0', { requiresTools: ['lint'] })),
      requires: { tools: ['lint'], plugins: ['github'] },
    });
    const permissions = describeWorkflowPermissions([workflow]);
    expect(permissions.tools).toEqual(['lint']);
    expect(permissions.plugins).toEqual(['github']);
    expect(permissions.publicWrites).toEqual(['comment']);
    expect(permissions.effects).not.toContain('none');
    expect(permissions.effects.length).toBeGreaterThan(0);
  });

  it('adds the tool a call_tool node names and joins several workflows without repeats', () => {
    const base = JSON.parse(workflowYaml('a', '1.0.0')) as Record<string, unknown>;
    const withTool = valid({
      ...base,
      id: 'b',
      nodes: { run: { step: 'call_tool', params: { tool: 'lint' } } },
      edges: ['run -> done when output.ok', 'run -> failed'],
    });
    const permissions = describeWorkflowPermissions([valid(base), withTool, valid(base)]);
    expect(permissions.tools).toEqual(['lint']);
    expect(permissions.publicWrites).toEqual(['comment']);
  });

  it('asks for the effect tool, and for no workspace and no code host, from a delivery applied_change (P16b)', () => {
    const deliver = (params: Record<string, unknown>): ValidWorkflow =>
      valid({
        id: 'ship',
        version: '1.0.0',
        engine: '>=1 <2',
        nodes: { ship: { step: 'deliver', params } },
        edges: ['ship -> done when output.outcome == "delivered"', 'ship -> failed'],
      });
    const applied = describeWorkflowPermissions([
      deliver({ mode: 'applied_change', plugin: 'docs_publish', tool: 'publish_doc' }),
    ]);
    expect(applied.effects).toEqual(['tool']);
    expect(applied.publicWrites).toEqual([]);
    const asked = describeWorkflowPermissions([deliver({ mode: 'ask' })]);
    expect(asked.effects).toEqual(['workspace', 'write_code_host']);
    expect(asked.publicWrites).toEqual(['push']);
  });

  it('shows nothing for a workflow that asks for nothing', () => {
    const permissions = describeWorkflowPermissions([valid(PLAY_WORKFLOW)]);
    expect(permissions.tools).toEqual([]);
    expect(permissions.plugins).toEqual([]);
  });
});

describe('permissionKeys and addedPermissions', () => {
  const permissions = {
    tools: ['lint'],
    plugins: ['github'],
    effects: ['agent'],
    publicWrites: ['comment' as const],
  };

  it('flattens the permissions into stable keys', () => {
    expect(permissionKeys(permissions)).toEqual([
      'tool:lint',
      'plugin:github',
      'effect:agent',
      'public_write:comment',
    ]);
  });

  it('reports everything in a first install and only the new ones in an update', () => {
    expect(addedPermissions([], permissions)).toEqual(permissionKeys(permissions));
    expect(addedPermissions(['tool:lint', 'plugin:github'], permissions)).toEqual([
      'effect:agent',
      'public_write:comment',
    ]);
    expect(addedPermissions(permissionKeys(permissions), permissions)).toEqual([]);
  });
});

describe('describePluginPermissions', () => {
  function manifest(id: string, extra: Record<string, unknown> = {}, effects = 'read') {
    const result = parsePluginManifest({
      manifest_version: 1,
      id,
      version: '1.0.0',
      server: { type: 'stdio', command: ['node', 'server.js'] },
      tools: [{ name: 'query', roles: ['actor'], effects }],
      ...extra,
    });
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    return result.manifest;
  }

  it('reads the plugin, its tools and how its server runs from the manifest', () => {
    expect(describePluginPermissions([manifest('db')])).toEqual({
      tools: ['db__query'],
      plugins: ['db'],
      effects: ['plugin_server_stdio'],
      publicWrites: [],
    });
  });

  it('adds the effect of a tool that is not read, and the secrets, without repeats', () => {
    const permissions = describePluginPermissions([
      manifest('db', { secrets: ['PG_URL'] }, 'external_write'),
      manifest('files', {}, 'local_write'),
      manifest('more', {}, 'external_write'),
    ]);
    expect(permissions.plugins).toEqual(['db', 'files', 'more']);
    expect(permissions.effects).toEqual([
      'plugin_external_write',
      'plugin_local_write',
      'plugin_secrets',
      'plugin_server_stdio',
    ]);
  });

  it('shows nothing for no plugin', () => {
    expect(describePluginPermissions([])).toEqual({
      tools: [],
      plugins: [],
      effects: [],
      publicWrites: [],
    });
  });
});
