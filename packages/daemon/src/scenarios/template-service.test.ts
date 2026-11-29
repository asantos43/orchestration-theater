// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  InvalidInput,
  NotFound,
  ScenarioTemplateSchema,
  type ScenarioSectionFile,
} from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { ScenarioTemplateRoleMode } from '../config.js';
import { buildDaemonRegistries } from '../registries.js';
import { ScenarioCatalog, scenarioCatalogFile } from './catalog.js';
import type { CreatedScenario, CreateScenarioInput } from './service.js';
import { ScenarioTemplateService } from './template-service.js';

let dir: string;
let catalog: ScenarioCatalog;
let store: InMemoryStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'otheater-template-service-'));
  catalog = new ScenarioCatalog(scenarioCatalogFile(dir));
  store = new InMemoryStore({ clock: new FakeClock() });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function template(extra: Record<string, unknown> = {}): ScenarioSectionFile {
  return ScenarioTemplateSchema.parse({
    kind: 'scenario_template',
    template_version: 1,
    id: 'docs-site',
    title: 'Documentation site',
    base: 'project',
    ...extra,
  });
}

interface Setup {
  readonly service: ScenarioTemplateService;
  readonly create: Mock<(input: CreateScenarioInput) => Promise<CreatedScenario>>;
  readonly bind: Mock;
}

interface SetupOptions {
  readonly roles?: ScenarioTemplateRoleMode;
  readonly created?: boolean;
  readonly workflow?: 'present' | 'missing' | 'no_engine';
}

function setup(options: SetupOptions = {}): Setup {
  const create = vi.fn((input: CreateScenarioInput): Promise<CreatedScenario> =>
    Promise.resolve({
      scenario: { id: 'sc-1', type: input.type, name: input.name ?? 'demo' },
      created: options.created ?? true,
    } as unknown as CreatedScenario),
  );
  const bind = vi.fn(() => Promise.resolve({ id: 'bind-1' }));
  const workflow = options.workflow ?? 'present';
  const service = new ScenarioTemplateService({
    catalog,
    scenarios: { create },
    registries: buildDaemonRegistries(),
    store,
    roles: () => options.roles ?? 'strict',
    ...(workflow === 'no_engine'
      ? {}
      : {
          workflows: {
            library: {
              assertAllowed: () => undefined,
              resolve: () => Promise.resolve(workflow === 'present' ? ({} as never) : undefined),
            },
            bindings: { create: bind as never },
          },
        }),
  });
  return { service, create, bind };
}

async function install(file: ScenarioSectionFile, bundle = 'docs-kit'): Promise<void> {
  await catalog.putBundle(bundle, { enabled: true, files: [file] });
}

async function applied(): Promise<readonly Record<string, unknown>[]> {
  return (await store.events.readFrom(0, 100))
    .filter((event) => event.type === 'scenario.template.applied')
    .map((event) => event.payload as Record<string, unknown>);
}

describe('creating a scenario from a template (P8 of Phase 11c)', () => {
  it('creates the scenario over the base type, binds the workflow and writes the event', async () => {
    await install(
      template({
        workflow: 'review',
        roles: ['author', 'reviewer'],
        delivery: 'pr',
        config_override: { 'delivery.changelog': 'required' },
      }),
    );
    const { service, create, bind } = setup();
    const result = await service.create({
      template: 'docs-kit/docs-site',
      repo: '/work/repo',
    });
    expect(result.template.name).toBe('docs-kit/docs-site');
    expect(create).toHaveBeenCalledWith({
      type: 'project',
      repo: '/work/repo',
      configOverride: { 'delivery.changelog': 'required', 'delivery.mode': 'pr' },
    });
    expect(bind).toHaveBeenCalledWith({ scenarioId: 'sc-1', workflowId: 'review' });
    expect(await applied()).toEqual([
      {
        scenarioId: 'sc-1',
        template: 'docs-kit/docs-site',
        bundleId: 'docs-kit',
        base: 'project',
        workflow: 'review',
        bindingId: 'bind-1',
        roles: ['author', 'reviewer'],
        ignoredRoles: [],
        delivery: 'pr',
        profile: null,
        overrideKeys: ['delivery.changelog', 'delivery.mode'],
      },
    ]);
  });

  it('refuses a template that is not in the registry, and one over another type than asked', async () => {
    await install(template());
    const { service, create } = setup();
    await expect(service.create({ template: 'docs-kit/nothing' })).rejects.toThrow(NotFound);
    await expect(service.create({ template: 'docs-kit/docs-site', type: 'chat' })).rejects.toThrow(
      /is over the type project, not chat/,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('does not create a scenario from a template over a type that does not exist', async () => {
    await install(template({ base: 'epic' }));
    const { service, create } = setup();
    await expect(
      service.create({ template: 'docs-kit/docs-site', repo: '/work/repo' }),
    ).rejects.toThrow(/base type epic does not exist/);
    expect(create).not.toHaveBeenCalled();
    expect(await applied()).toEqual([]);
  });

  it('refuses an unknown role when scenarios.templates.roles is strict', async () => {
    await install(template({ roles: ['author', 'ghost'] }));
    const { service, create } = setup({ roles: 'strict' });
    await expect(
      service.create({ template: 'docs-kit/docs-site', repo: '/work/repo' }),
    ).rejects.toThrow(/ghost/);
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps going and says which roles it left out when it is ignore', async () => {
    await install(template({ roles: ['author', 'ghost'] }));
    const { service } = setup({ roles: 'ignore' });
    await service.create({ template: 'docs-kit/docs-site', repo: '/work/repo' });
    expect(await applied()).toMatchObject([{ roles: ['author'], ignoredRoles: ['ghost'] }]);
  });

  it('checks the workflow before it creates anything', async () => {
    await install(template({ workflow: 'review' }));
    const missing = setup({ workflow: 'missing' });
    await expect(
      missing.service.create({ template: 'docs-kit/docs-site', repo: '/work/repo' }),
    ).rejects.toThrow(NotFound);
    expect(missing.create).not.toHaveBeenCalled();
    const none = setup({ workflow: 'no_engine' });
    await expect(
      none.service.create({ template: 'docs-kit/docs-site', repo: '/work/repo' }),
    ).rejects.toThrow(/no workflow engine/);
    expect(none.create).not.toHaveBeenCalled();
  });

  it('asks for the required fields, refuses unknown ones and uses the defaults', async () => {
    await install(
      template({
        fields: [
          { id: 'title', label: 'Title', required: true, into: 'name' },
          { id: 'level', label: 'Level', default: '2', into: 'config', key: 'docs.level' },
        ],
      }),
    );
    const { service, create } = setup();
    await expect(
      service.create({ template: 'docs-kit/docs-site', repo: '/work/repo' }),
    ).rejects.toThrow(InvalidInput);
    await expect(
      service.create({
        template: 'docs-kit/docs-site',
        repo: '/work/repo',
        fields: { title: 'T', other: 'x' },
      }),
    ).rejects.toThrow(/has no field "other"/);
    await service.create({
      template: 'docs-kit/docs-site',
      repo: '/work/repo',
      fields: { title: 'My docs' },
    });
    expect(create).toHaveBeenCalledWith({
      type: 'project',
      repo: '/work/repo',
      name: 'My docs',
      configOverride: { 'docs.level': 2 },
    });
  });

  it('lets what the request says directly stand for the field that is about it', async () => {
    await install(
      template({
        fields: [
          { id: 'repo', label: 'Repository', required: true, into: 'repo' },
          { id: 'branch', label: 'Base', default: 'trunk', into: 'base' },
        ],
      }),
    );
    const { service, create } = setup();
    await service.create({ template: 'docs-kit/docs-site', repo: '/work/repo' });
    expect(create).toHaveBeenCalledWith({
      type: 'project',
      repo: '/work/repo',
      base: 'trunk',
    });
    create.mockClear();
    await service.create({ template: 'docs-kit/docs-site', repo: '/work/repo', base: 'main' });
    expect(create).toHaveBeenCalledWith({ type: 'project', repo: '/work/repo', base: 'main' });
  });

  it('passes the profile of the template: software as it is, a bare id of its own bundle', async () => {
    await install(template({ profile: 'software' }));
    const first = setup();
    await first.service.create({ template: 'docs-kit/docs-site', newProject: true, repo: '/w/r' });
    expect(first.create).toHaveBeenCalledWith({
      type: 'project',
      repo: '/w/r',
      newProject: true,
      profile: 'software',
    });
    await catalog.putBundle('docs-kit', {
      enabled: true,
      files: [
        template({ profile: 'docs' }),
        {
          kind: 'project_profile',
          id: 'docs',
          version: 1,
          title: 'Docs',
          files: [{ path: 'README.md', content: '# {{ot:name}}' }],
        },
      ],
    });
    const second = setup();
    await second.service.create({ template: 'docs-kit/docs-site', newProject: true, repo: '/w/r' });
    expect(second.create).toHaveBeenCalledWith(
      expect.objectContaining({ profile: 'docs-kit/docs' }),
    );
    expect(await applied()).toMatchObject([{ profile: 'software' }, { profile: 'docs-kit/docs' }]);
  });

  it('refuses a bare profile id its bundle does not bring', async () => {
    await install(template({ profile: 'docs' }));
    const { service, create } = setup();
    await expect(
      service.create({ template: 'docs-kit/docs-site', newProject: true, repo: '/w/r' }),
    ).rejects.toThrow(/does not bring/);
    expect(create).not.toHaveBeenCalled();
  });

  it('only reopens a scenario that was already there: no binding and no event', async () => {
    await install(template({ workflow: 'review' }));
    const { service, bind } = setup({ created: false });
    const result = await service.create({ template: 'docs-kit/docs-site', repo: '/work/repo' });
    expect(result.created).toBe(false);
    expect(bind).not.toHaveBeenCalled();
    expect(await applied()).toEqual([]);
  });

  it('lists the templates of the enabled bundles only', async () => {
    await install(template());
    const { service } = setup();
    expect((await service.list()).map((entry) => entry.name)).toEqual(['docs-kit/docs-site']);
    await catalog.setEnabled('docs-kit', false);
    expect(await service.list()).toEqual([]);
  });
});
