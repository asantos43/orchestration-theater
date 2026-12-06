// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import { ApiRequestError, type RolesDraft, type SettingsApi } from '@otheater/client';
import type {
  AddExecutorBody,
  ApiExecutor,
  ApiRoles,
  SetupModel,
  SetupModels,
} from '@otheater/protocol';
import { useCallback, useState } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TabRegistry } from '../../registry.js';
import { click, mountApp, query, settle, type MountedApp } from '../../test-support.js';
import type { PageTools, Tone } from './actions.js';
import { executorIdOf } from './role-editor-model.js';
import { LiveRoles, type RolesEditorEnv } from './roles.js';
import { DEFAULT_ROLES_WEB_CONFIG, type RolesWebConfig } from './roles-config.js';

/*
 * The Roles tab with the role editor (N448, issue #630): a change that needs a new Executor waits in
 * the card; Save creates the Executors (route addExecutor), then writes the list through the
 * configuration route and says so in the message strip. A change that needs none goes to the draft of
 * the page, as the reorder did.
 */

const PROFILE = 'codex/main';

let app: MountedApp | undefined;

const added = vi.fn<(body: AddExecutorBody) => void>();
const written = vi.fn<(edit: unknown) => void>();
const reload = vi.fn<() => void>();

interface Options {
  readonly config?: RolesWebConfig;
  readonly addError?: Error;
  readonly putError?: Error;
  readonly warnings?: readonly string[];
  readonly withAdd?: boolean;
}
let options: Options = {};

beforeEach(() => {
  localStorage.clear();
  options = {};
  added.mockClear();
  written.mockClear();
  reload.mockClear();
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

function model(id: string): SetupModel {
  return {
    id,
    name: null,
    family: null,
    efforts: [],
    local: false,
    contextWindow: null,
    floating: null,
    preset: [],
    registered: [],
  };
}

const CATALOG: SetupModels = {
  profileId: PROFILE,
  kind: 'token_plan',
  login: 'logged_in',
  preset: 'balanced',
  catalog: 'listed',
  reason: null,
  models: [model('gpt-a'), model('gpt-c')],
  notes: [],
};

function executor(modelId: string, effort: string): ApiExecutor {
  return {
    id: executorIdOf(modelId, effort, PROFILE),
    profileId: PROFILE,
    client: 'codex',
    profile: 'main',
    model: modelId,
    effort,
    provider: 'openai',
    validity: 'valid',
    invalidReason: null,
    configured: true,
    roles: ['author'],
  };
}

const EXECUTORS = [executor('gpt-a', 'high'), executor('gpt-b', 'medium')];

const ROLES = {
  preset: 'balanced',
  capabilityCheck: 'warn',
  allowedProfiles: [],
  roles: [
    {
      role: 'author',
      origin: 'builtin',
      extends: null,
      source: 'config',
      whenExhausted: 'next',
      executors: EXECUTORS.map((one) => ({ id: one.id, blockedBy: null })),
      next: null,
    },
  ],
  notes: [],
} as unknown as ApiRoles;

function fakeApi(): SettingsApi {
  const api = {
    putConfig: (edit: unknown) => {
      written(edit);
      return options.putError === undefined
        ? Promise.resolve({})
        : Promise.reject(options.putError);
    },
    ...(options.withAdd === false
      ? {}
      : {
          addExecutor: (body: AddExecutorBody) => {
            added(body);
            if (options.addError !== undefined) return Promise.reject(options.addError);
            return Promise.resolve({
              id: executorIdOf(body.model, body.effort ?? null, body.profileId),
              warnings: options.warnings ?? [],
            });
          },
        }),
    setup: { models: () => Promise.resolve(CATALOG) },
  };
  return api as unknown as SettingsApi;
}

function Harness() {
  const [draft, setDraft] = useState<RolesDraft>({});
  const [message, setMessage] = useState<{ text: string; tone: Tone } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const say = useCallback((text: string, tone: Tone) => {
    setMessage({ text, tone });
  }, []);
  const act = useCallback(
    async (command: () => Promise<void>) => {
      setBusy(true);
      try {
        await command();
      } catch (failure) {
        say(failure instanceof Error ? failure.message : String(failure), 'err');
      } finally {
        setBusy(false);
      }
    },
    [say],
  );
  const tools = { api: fakeApi(), say, act, busy, reload } as unknown as PageTools;
  const editor: RolesEditorEnv = {
    tools,
    executors: EXECUTORS,
    accounts: [{ profileId: PROFILE, usable: true }],
    config: options.config ?? DEFAULT_ROLES_WEB_CONFIG,
  };
  return (
    <>
      {message === undefined ? null : (
        <p className={`note ${message.tone}`} role="status">
          {message.text}
        </p>
      )}
      <output data-testid="draft">{JSON.stringify(draft)}</output>
      <LiveRoles roles={ROLES} draft={draft} onDraft={setDraft} editor={editor} />
    </>
  );
}

async function mountRoles(next: Options = {}): Promise<HTMLElement> {
  options = next;
  app = await mountApp({
    registry: new TabRegistry([{ id: 'roles-harness', labelKey: 'tabs.settings', Pane: Harness }]),
    locale: 'en',
  });
  click(query(app.container, '#menu-add .ib'));
  click(query(app.container, '#menu-pop [data-open="roles-harness"]'));
  const root = app.container;
  await settle(() => root.querySelector('.roles .role-editor') !== null, 'the roles');
  return root;
}

function ids(root: HTMLElement): string[] {
  return Array.from(root.querySelectorAll('.role-editor li')).map(
    (item) => item.getAttribute('data-id') ?? '',
  );
}

function status(root: HTMLElement): string {
  return root.querySelector('[role="status"]')?.textContent ?? '';
}

function pick(select: HTMLSelectElement, value: string): void {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** Opens "+ Adicionar" and adds `gpt-c` with `low` and `medium` (the model starts on medium). */
async function addGptC(root: HTMLElement): Promise<void> {
  click(query(root, '.re-add'));
  await settle(() => root.querySelector('select.re-model') !== null, 'the models');
  pick(query(root, 'select.re-model') as HTMLSelectElement, 'gpt-c');
  click(query(root, '.re-efforts-new [data-effort="low"]'));
  click(query(root, '.re-confirm'));
}

describe('the Roles tab with the role editor', () => {
  it('keeps a new Executor in the card until Save, and writes nothing before', async () => {
    const root = await mountRoles();
    await addGptC(root);
    expect(ids(root)).toEqual([
      'gpt-a-high@codex/main',
      'gpt-b-medium@codex/main',
      'gpt-c-low@codex/main',
      'gpt-c-medium@codex/main',
    ]);
    expect(root.querySelector('.re-pending')).not.toBeNull();
    expect(added).not.toHaveBeenCalled();
    expect(written).not.toHaveBeenCalled();
    // Discard goes back to the list of the daemon.
    click(query(root, '.re-discard'));
    expect(ids(root)).toEqual(['gpt-a-high@codex/main', 'gpt-b-medium@codex/main']);
    expect(root.querySelector('.re-pending')).toBeNull();
  });

  it('creates the missing Executors on Save and writes the whole list through the config route', async () => {
    const root = await mountRoles();
    await addGptC(root);
    click(query(root, '.re-save'));
    await settle(() => written.mock.calls.length > 0, 'the config route');
    expect(added.mock.calls.map(([body]) => body)).toEqual([
      { profileId: PROFILE, model: 'gpt-c', effort: 'low', presetExpand: false },
      { profileId: PROFILE, model: 'gpt-c', effort: 'medium', presetExpand: false },
    ]);
    expect(written).toHaveBeenCalledWith({
      set: [
        {
          path: ['roles', 'author', 'executors'],
          value: [
            'gpt-a-high@codex/main',
            'gpt-b-medium@codex/main',
            'gpt-c-low@codex/main',
            'gpt-c-medium@codex/main',
          ],
        },
      ],
    });
    await settle(() => status(root) !== '', 'the message');
    expect(status(root)).toContain('4 Executor');
    expect(status(root)).toContain('2 created');
    expect(reload).toHaveBeenCalled();
    expect(root.querySelector('.re-pending')).toBeNull();
  });

  it('leaves the new Executors to the presets with new_executor: presets', async () => {
    const root = await mountRoles({
      config: { ...DEFAULT_ROLES_WEB_CONFIG, newExecutor: 'presets' },
    });
    await addGptC(root);
    click(query(root, '.re-save'));
    await settle(() => written.mock.calls.length > 0, 'the config route');
    expect(added.mock.calls.every(([body]) => !('presetExpand' in body))).toBe(true);
  });

  it('puts the new Executors at the start with add_at: start', async () => {
    const root = await mountRoles({ config: { ...DEFAULT_ROLES_WEB_CONFIG, addAt: 'start' } });
    await addGptC(root);
    expect(ids(root).slice(0, 2)).toEqual(['gpt-c-low@codex/main', 'gpt-c-medium@codex/main']);
  });

  it('says the warnings of the daemon in the message and in the warn tone', async () => {
    const root = await mountRoles({ warnings: ['the model is not in the preset'] });
    await addGptC(root);
    click(query(root, '.re-save'));
    await settle(() => status(root).includes('not in the preset'), 'the warning');
    expect(query(root, '[role="status"]').className).toContain('warn');
  });

  it('writes nothing to the list when the Executor cannot be created', async () => {
    const root = await mountRoles({ addError: new Error('model refused') });
    await addGptC(root);
    click(query(root, '.re-save'));
    await settle(() => status(root).includes('model refused'), 'the failure');
    expect(written).not.toHaveBeenCalled();
    // The card keeps the edit, so the person can try again.
    expect(root.querySelector('.re-pending')).not.toBeNull();
  });

  it('uses the Executor that already exists when the daemon says conflict', async () => {
    const conflict = new ApiRequestError({
      status: 409,
      body: { code: 'conflict', message: 'already there' },
    });
    const root = await mountRoles({ addError: conflict });
    await addGptC(root);
    click(query(root, '.re-save'));
    await settle(() => written.mock.calls.length > 0, 'the config route');
    expect(written).toHaveBeenCalledOnce();
  });

  it('says it when the config route refuses the list', async () => {
    const refused = new ApiRequestError({
      status: 400,
      body: { code: 'invalid_input', message: 'bad list' },
    });
    const root = await mountRoles({ putError: refused });
    await addGptC(root);
    click(query(root, '.re-save'));
    await settle(() => status(root).includes('bad list'), 'the refusal');
    expect(query(root, '[role="status"]').className).toContain('err');
    expect(root.querySelector('.re-pending')).not.toBeNull();
  });

  it('sends a change that needs no new Executor to the draft of the page', async () => {
    const root = await mountRoles();
    click(query(root, 'li[data-id="gpt-a-high@codex/main"] .re-down'));
    expect(ids(root)).toEqual(['gpt-b-medium@codex/main', 'gpt-a-high@codex/main']);
    expect(root.querySelector('.re-pending')).toBeNull();
    expect(query(root, '[data-testid="draft"]').textContent).toContain('gpt-b-medium@codex/main');
    expect(written).not.toHaveBeenCalled();
  });

  it('only reorders when the route of the registration is missing', async () => {
    const root = await mountRoles({ withAdd: false });
    await addGptC(root);
    click(query(root, '.re-save'));
    await settle(() => status(root) !== '', 'the message');
    expect(status(root)).toContain('registration route');
    expect(written).not.toHaveBeenCalled();
  });
});
