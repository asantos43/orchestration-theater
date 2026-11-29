// SPDX-License-Identifier: MPL-2.0
import type { CallToolResult } from '@modelcontextprotocol/client';
import {
  NotificationMessageSchema,
  parsePluginManifest,
  type PluginManifest,
} from '@otheater/core';
import { describe, expect, it } from 'vitest';
import type { ActivePlugin } from '../plugins/aggregate.js';
import { StaticPluginSource } from '../plugins/test-plugin-fixture.js';
import { createPluginNotificationChannel, notifyArguments } from './plugin-channel.js';

/**
 * The `plugin` channel with fake plugins and a fake aggregator: no process is started. A plugin is
 * asked only when its manifest declares the capability `notification`.
 */

function manifestOf(id: string, withCapability: boolean): PluginManifest {
  const result = parsePluginManifest({
    manifest_version: 1,
    id,
    version: '1.0.0',
    server: { type: 'stdio', command: ['node', 'server.js'] },
    tools: [
      { name: 'notify', roles: [], effects: 'external_write' },
      { name: 'other', roles: ['author'], effects: 'read' },
    ],
    ...(withCapability ? { capabilities: ['notification'] } : {}),
  });
  if (!result.ok) throw new Error(`invalid manifest: ${JSON.stringify(result.problems)}`);
  return result.manifest;
}

function pluginOf(id: string, withCapability: boolean): ActivePlugin {
  return {
    id,
    version: '1.0.0',
    manifest: manifestOf(id, withCapability),
    dir: '/plugins',
    manifestHash: `hash-${id}`,
  };
}

interface Call {
  readonly plugin: string;
  readonly project: string;
  readonly tool: string;
  readonly args: Record<string, unknown> | undefined;
}

type Answer = CallToolResult | Error;

function setup(plugins: readonly ActivePlugin[], answers: Record<string, Answer> = {}) {
  const calls: Call[] = [];
  const aggregator = {
    callTool: (
      plugin: ActivePlugin,
      project: string,
      tool: string,
      args: Record<string, unknown> | undefined,
    ): Promise<CallToolResult> => {
      calls.push({ plugin: plugin.id, project, tool, args });
      const answer = answers[plugin.id] ?? { content: [{ type: 'text', text: 'ok' }] };
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
  const channel = createPluginNotificationChannel({
    source: new StaticPluginSource({ proj: plugins }),
    aggregator,
  });
  return { channel, calls };
}

const message = (extra: Record<string, unknown> = {}) =>
  NotificationMessageSchema.parse({
    kind: 'failed',
    severity: 'error',
    title: 'The release failed',
    body: 'Step 3 ended with an error.',
    project: 'proj',
    scenarioId: 's1',
    ...extra,
  });

describe('the manifest with the capability notification', () => {
  it('takes the capability when the tool notify has effects external_write', () => {
    expect(manifestOf('mail', true).capabilities).toEqual(['notification']);
    expect(manifestOf('mail', false).capabilities).toBeUndefined();
  });
});

describe('the plugin channel', () => {
  it('calls the tool notify of the plugin that declares the capability, with the message', async () => {
    const { channel, calls } = setup([pluginOf('mail', true)]);
    expect(await channel.deliver(message())).toEqual([
      { channel: 'plugin', plugin: 'mail', status: 'sent' },
    ]);
    expect(calls).toEqual([
      {
        plugin: 'mail',
        project: 'proj',
        tool: 'notify',
        args: {
          kind: 'failed',
          severity: 'error',
          title: 'The release failed',
          body: 'Step 3 ended with an error.',
          scenarioId: 's1',
        },
      },
    ]);
  });

  it('never calls a plugin that does not declare the capability, though it has a tool notify', async () => {
    const { channel, calls } = setup([pluginOf('plain', false), pluginOf('mail', true)]);
    expect(await channel.deliver(message())).toEqual([
      { channel: 'plugin', plugin: 'mail', status: 'sent' },
    ]);
    expect(calls.map((call) => call.plugin)).toEqual(['mail']);
  });

  it('gives no delivery when no plugin declares it, or the message has no project', async () => {
    const none = setup([pluginOf('plain', false)]);
    expect(await none.channel.deliver(message())).toEqual([]);
    expect(none.calls).toHaveLength(0);
    const noProject = setup([pluginOf('mail', true)]);
    expect(await noProject.channel.deliver(message({ project: undefined }))).toEqual([]);
    expect(noProject.calls).toHaveLength(0);
    const otherProject = setup([pluginOf('mail', true)]);
    expect(await otherProject.channel.deliver(message({ project: 'elsewhere' }))).toEqual([]);
  });

  it('asks every plugin, and one that fails never stops the next', async () => {
    const { channel, calls } = setup(
      [pluginOf('a', true), pluginOf('b', true), pluginOf('c', true), pluginOf('d', true)],
      {
        a: {
          isError: true,
          content: [{ type: 'text', text: 'no' }],
          structuredContent: { error: 'plugin_timeout' },
        },
        b: new Error('the process is gone'),
        c: { isError: true, content: [{ type: 'text', text: 'bad address' }] },
      },
    );
    const deliveries = await channel.deliver(message());
    expect(calls.map((call) => call.plugin)).toEqual(['a', 'b', 'c', 'd']);
    expect(deliveries).toEqual([
      expect.objectContaining({ plugin: 'a', status: 'failed', reason: 'timeout' }),
      expect.objectContaining({ plugin: 'b', status: 'failed', reason: 'failed' }),
      expect.objectContaining({ plugin: 'c', status: 'failed', reason: 'failed' }),
      { channel: 'plugin', plugin: 'd', status: 'sent' },
    ]);
  });

  it('leaves the fields that were not set out of the arguments of the tool', () => {
    expect(
      notifyArguments(
        NotificationMessageSchema.parse({ kind: 'info', title: 'Hello', project: 'proj' }),
      ),
    ).toEqual({ kind: 'info', severity: 'info', title: 'Hello', body: '' });
  });

  it('declares the port it implements', () => {
    const { channel } = setup([]);
    expect(channel).toMatchObject({
      id: 'plugin',
      channel: 'plugin',
      implements: { port: 'Notifier', range: '^0.1.0' },
    });
  });
});
