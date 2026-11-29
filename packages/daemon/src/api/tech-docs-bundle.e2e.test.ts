// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call -- the answers of the API are read as loose JSON */
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  FakeClientAdapter,
  FakeClock,
  FakeCodeHost,
  InMemorySecretVault,
} from '@otheater/core/testing';
import { disposeTestGitIsolation } from '@otheater/sdk';
import { parse as parseYaml } from 'yaml';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { removeTempFolders } from '../bundles/bundles.test-support.js';
import { describeWithLauncher } from '../launcher-fixture.js';
import {
  assertFakeAgentBuilt,
  withPlayDaemon,
  type PlayHarness,
} from '../orchestration/e2e-fixture.js';
import { dataPaths } from '../paths.js';

/**
 * Phase 11c, P16 (D8, acceptance (a)): the example bundle `examples/bundles/tech-docs`, written by
 * hand, passes the validator of the installer and installs through the real API of a real daemon
 * (the fake agent, the fake code host, an in-memory vault), with the preview showing every section:
 * roles, prompts, docs, scenario template, preset, workflow and plugin.
 */

/** The folder of the example, from the root of the repository. */
const TECH_DOCS_BUNDLE = resolve(import.meta.dirname, '../../../../examples/bundles/tech-docs');

beforeAll(assertFakeAgentBuilt);
afterAll(disposeTestGitIsolation);
afterEach(removeTempFolders);

function withDaemon(body: (harness: PlayHarness) => Promise<void>): Promise<void> {
  return withPlayDaemon(
    {
      codeHost: new FakeCodeHost(),
      clock: new FakeClock(),
      vault: new InMemorySecretVault(),
      client: (launcher, command, env) =>
        new FakeClientAdapter({ launcher, baseEnv: {}, env, adapterVersion: '1.0.0', command }),
    },
    {},
    body,
  );
}

interface Call {
  readonly status: number;
  readonly json: any;
}

async function call(
  harness: PlayHarness,
  method: string,
  path: string,
  body?: unknown,
): Promise<Call> {
  const token = (await readFile(dataPaths(harness.dataDir).apiToken, 'utf8')).trim();
  const response = await fetch(`${harness.daemon.api.url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined
        ? {}
        : { 'content-type': 'application/json', 'idempotency-key': randomUUID() }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, json: await response.json() };
}

const SECTIONS = ['workflows', 'roles', 'prompts', 'docs', 'plugins', 'scenarios', 'presets'];

describe('the manifest of the example bundle', () => {
  it('lists every file it ships with the sha256 of the bytes on disk, so the manifest does not drift', async () => {
    const manifest = parseYaml(await readFile(`${TECH_DOCS_BUNDLE}/bundle.yaml`, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(manifest.id).toBe('tech-docs');
    expect(Object.keys(manifest).filter((key) => SECTIONS.includes(key))).toEqual(SECTIONS);
    for (const section of SECTIONS) {
      for (const entry of manifest[section] as { path: string; sha256: string }[]) {
        const bytes = await readFile(`${TECH_DOCS_BUNDLE}/${entry.path}`);
        expect([entry.path, createHash('sha256').update(bytes).digest('hex')]).toEqual([
          entry.path,
          entry.sha256,
        ]);
      }
    }
  });
});

describeWithLauncher('the tech-docs example bundle in a daemon (P16 of Phase 11c, D8)', () => {
  it('passes the validator, with every section in the answer', async () => {
    await withDaemon(async (harness) => {
      const validated = await call(harness, 'POST', '/v1/bundles/validate', {
        path: TECH_DOCS_BUNDLE,
      });
      expect(validated.status).toBe(200);
      expect(validated.json).toMatchObject({
        valid: true,
        bundleId: 'tech-docs',
        version: '1.0.0',
      });
      const sections: { name: string; items: { path: string }[] }[] = validated.json.sections;
      expect(sections.map((section) => section.name)).toEqual(SECTIONS);
      const pathsOf = (name: string): string[] =>
        (sections.find((section) => section.name === name)?.items ?? []).map((item) => item.path);
      expect(pathsOf('roles')).toEqual(['roles/writer.yaml', 'roles/diagrammer.yaml']);
      expect(pathsOf('prompts')).toEqual(['prompts/writer.md', 'prompts/diagrammer.md']);
      expect(pathsOf('docs')).toEqual(['docs/style-guide.md', 'docs/glossary.md']);
      expect(pathsOf('scenarios')).toEqual(['scenarios/document-module.yaml']);
      expect(pathsOf('presets')).toEqual(['presets/short-piece.yaml']);
      expect(pathsOf('workflows')).toEqual(['workflows/publish-docs.yaml']);
      expect(pathsOf('plugins')).toEqual([expect.stringContaining('plugins/docs_publish')]);
      // What the Producer is asked to approve: a plugin that writes outside and asks for secrets.
      expect(validated.json.permissions.plugins).toContain('docs_publish');
      expect(validated.json.permissions.tools).toEqual(
        expect.arrayContaining(['docs_publish__publish_doc', 'docs_publish__unpublish_doc']),
      );
      expect(validated.json.permissions.effects).toEqual(
        expect.arrayContaining(['plugin_external_write', 'plugin_secrets', 'plugin_server_stdio']),
      );
      // The delivery applied_change calls a tool of a plugin: it asks for the effect `tool`, and for
      // no workspace and no code host (P16b).
      expect(validated.json.permissions.effects).toEqual(expect.arrayContaining(['agent', 'tool']));
      expect(validated.json.permissions.effects).not.toContain('workspace');
      expect(validated.json.permissions.effects).not.toContain('write_code_host');
      expect(validated.json.permissions.publicWrites).toEqual([]);
    });
  });

  it('installs with the hash of the preview, and the template and the plugin are there', async () => {
    await withDaemon(async (harness) => {
      const preview = await call(harness, 'POST', '/v1/bundles/install', {
        origin: TECH_DOCS_BUNDLE,
      });
      expect(preview.status).toBe(200);
      expect(preview.json.status).toBe('preview');
      expect(
        preview.json.preview.sections.map((section: { name: string }) => section.name),
      ).toEqual(SECTIONS);

      const done = await call(harness, 'POST', '/v1/bundles/install', {
        origin: TECH_DOCS_BUNDLE,
        approvedHash: preview.json.preview.hash,
      });
      expect(done.status).toBe(200);
      expect(done.json.status).toBe('installed');
      const saved: { section: string; ref: string }[] = done.json.saved;
      expect([...new Set(saved.map((item) => item.section))]).toEqual(SECTIONS);
      expect(saved.filter((item) => item.section === 'roles').map((item) => item.ref)).toEqual([
        'tech-docs/writer',
        'tech-docs/diagrammer',
      ]);

      const bundle = await call(harness, 'GET', '/v1/bundles/tech-docs');
      expect(bundle.status).toBe(200);
      expect(bundle.json.bundle).toMatchObject({ id: 'tech-docs', version: '1.0.0' });

      // The scenario template is listed under the name of the bundle, over the `project` type (it
      // goes back to `task` with Phase 9b; P16b, owner decision of 2026-11-29).
      const templates = await call(harness, 'GET', '/v1/scenario-templates');
      expect(templates.json.items).toEqual([
        expect.objectContaining({
          name: 'tech-docs/document-module',
          bundleId: 'tech-docs',
          base: 'project',
        }),
      ]);

      // The plugin is installed and left off: turning it on is the Producer's, per scenario.
      const plugins = await call(harness, 'GET', '/v1/plugins');
      expect(plugins.json.plugins.map((plugin: { id: string }) => plugin.id)).toContain(
        'docs_publish',
      );
    });
  });
});
