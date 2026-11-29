// SPDX-License-Identifier: MPL-2.0
import type { SetupExecutor, SetupModel, SetupModels } from '@otheater/protocol';
import { FakeClock, InMemorySecretVault, InMemoryStore } from '@otheater/core/testing';
import type { i18n as I18nInstance } from 'i18next';
import { cleanup, render } from 'ink-testing-library';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { copyTechDocs, removeTechDocsFolders } from '../bundles/tech-docs.test-support.js';
import { plain, waitFor } from '../ink.test-support.js';
import { buildTuiKeymap } from '../keys/use-keymap.js';
import { createTuiI18n, loadTuiCatalogs } from '../locale.js';
import { startTuiTestDaemon, type TuiTestDaemon } from '../test-daemon.test-support.js';
import { setupApiOf } from './api.js';
import { FakeSetupApi, profileOf } from './fake-api.test-support.js';
import type { RoleOption } from './role-pick.js';
import { SetupScreen } from './setup-screen.js';

/**
 * Phase 11c, P17a, acceptance 2e: the Executors screen shows the origin of the roles that a bundle
 * brought. The bundle is the example `tech-docs` (a copy made in the test), installed through the
 * API of a real daemon of this process (in-memory store, clock and vault, no client); the roles the
 * screen lists are what that daemon answers on `/v1/roles` through the same function the TUI uses
 * (`setupApiOf(client).roles`). The rest of the setup is the fake daemon of the other tests of this
 * folder (fake accounts, no login): the screen under test is the list of roles of an Executor at the
 * review (the `P` key). The official roles come with no origin, the roles of the bundle with
 * `(bundle)`; before the install the list has only the official ones.
 */

vi.setConfig({ testTimeout: 60_000 });

let i18n: I18nInstance;
beforeAll(async () => {
  i18n = await createTuiI18n('en', loadTuiCatalogs());
});

const daemons: TuiTestDaemon[] = [];
afterEach(async () => {
  cleanup();
  for (const daemon of daemons.splice(0)) await daemon.dispose();
  await removeTechDocsFolders();
});

const ENTER = '\r';
const DOWN = '\x1b[B';

const keymap = buildTuiKeymap(
  { preset: 'agents', environment: 'auto', overrides: {} },
  { env: {}, platform: 'linux' },
);

const MAIN = 'claude-code/main';
const WORK = 'codex/work';

function model(id: string, extra: Partial<SetupModel> = {}): SetupModel {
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
    ...extra,
  };
}

function catalogOf(profileId: string): SetupModels {
  const base = {
    profileId,
    kind: 'token_plan' as const,
    login: 'logged_in' as const,
    preset: 'balanced' as const,
    reason: null,
    notes: [],
  };
  if (profileId === MAIN) {
    return {
      ...base,
      catalog: 'listed',
      models: [
        model('claude-sonnet-4-5', {
          preset: [{ id: `claude-sonnet@${MAIN}`, effort: null }],
        }),
        model('claude-haiku-4-5'),
      ],
    };
  }
  return {
    ...base,
    catalog: 'listed',
    models: [
      model('gpt-sol', {
        efforts: ['low', 'medium', 'high', 'xhigh'],
        preset: [{ id: `codex-sol-high@${WORK}`, effort: 'high' }],
      }),
      model('gpt-mini'),
    ],
  };
}

function executorOf(id: string, profileId: string, modelId: string, effort: string | null) {
  return {
    id,
    profileId,
    model: modelId,
    alias: id.slice(0, id.indexOf('@')).replace(effort === null ? /$^/ : `-${effort}`, ''),
    effort,
    provider: 'fake',
    source: 'discovered' as const,
    presetExpand: true,
    local: null,
  } satisfies SetupExecutor;
}

/** A fake daemon whose list of roles is the one the real daemon answered. */
function fakeWith(roles: readonly RoleOption[]): FakeSetupApi {
  const api = new FakeSetupApi({
    profiles: [profileOf(MAIN), profileOf(WORK)],
    withAccounts: true,
  });
  if (api.accounts === undefined) throw new Error('the fake has no accounts');
  api.accounts.modelsOf = catalogOf;
  api.planExecutors = [
    executorOf(`codex-sol-high@${WORK}`, WORK, 'gpt-sol', 'high'),
    executorOf(`claude-sonnet@${MAIN}`, MAIN, 'claude-sonnet-4-5', null),
  ];
  api.discovered = [...api.planExecutors];
  return Object.assign(api, { roles: () => Promise.resolve(roles) });
}

interface Mounted {
  frame(): string;
  press(keys: string): Promise<string>;
  seen(text: string): Promise<string>;
}

function mount(api: FakeSetupApi): Mounted {
  const view = render(
    <I18nextProvider i18n={i18n}>
      <SetupScreen
        flow="first_run"
        api={api}
        keymap={keymap}
        executorsLayout="list"
        onClose={() => undefined}
      />
    </I18nextProvider>,
  );
  Object.defineProperty(view.stdout, 'columns', { value: 110, configurable: true });
  Object.defineProperty(view.stdout, 'rows', { value: 40, configurable: true });
  view.stdout.emit('resize');
  const frame = (): string => plain(view.lastFrame() ?? '');
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 25));
  return {
    frame,
    press: async (keys) => {
      view.stdin.write(keys);
      await settle();
      return frame();
    },
    seen: async (text) => {
      const found = await waitFor(
        () => (frame().includes(text) ? frame() : undefined),
        `${text} (last frame: ${frame()})`,
      );
      await settle();
      return found;
    },
  };
}

/** From the first step to the review, with Haiku checked: it enters the plan with no role. */
async function atReview(api: FakeSetupApi): Promise<Mounted> {
  const screen = mount(api);
  await screen.seen('Add an account of a client');
  await screen.press(ENTER);
  await screen.seen('Pick the accounts that take part');
  await screen.press(ENTER);
  await screen.seen('Pick the preset of the roles.');
  await screen.press(ENTER);
  await screen.seen('Check the models that become Executors');
  await screen.press(DOWN);
  await screen.press(' ');
  await screen.press(ENTER);
  await screen.seen('This is what will be written.');
  return screen;
}

/** What the roles are for the screen: the real daemon, asked the way the TUI asks it. */
async function rolesOf(test: TuiTestDaemon): Promise<readonly RoleOption[]> {
  const connected = await test.connector.connect();
  if (connected.kind !== 'online') throw new Error('the test daemon is not reachable');
  try {
    const roles = setupApiOf(connected.daemon.client).roles;
    if (roles === undefined) throw new Error('the setup API has no roles');
    return await roles();
  } finally {
    connected.daemon.close();
  }
}

/** Installs the example the way a person does: the preview, then the hash of the preview. */
async function installTechDocs(test: TuiTestDaemon): Promise<void> {
  const origin = await copyTechDocs();
  const connected = await test.connector.connect();
  if (connected.kind !== 'online') throw new Error('the test daemon is not reachable');
  try {
    const preview = await connected.daemon.client.installBundle({ origin });
    if (preview.status !== 'preview') throw new Error('the install did not stop at the preview');
    const done = await connected.daemon.client.installBundle({
      origin,
      approvedHash: preview.preview.hash,
    });
    if (done.status !== 'installed') throw new Error(`the install did not finish: ${done.status}`);
  } finally {
    connected.daemon.close();
  }
}

async function startDaemon(): Promise<TuiTestDaemon> {
  const clock = new FakeClock();
  const test = await startTuiTestDaemon({
    clock,
    store: new InMemoryStore({ clock }),
    vault: new InMemorySecretVault(),
  });
  daemons.push(test);
  return test;
}

const OFFICIAL = [
  'director',
  'consultant',
  'author',
  'reviewer',
  'scriptwriter',
  'critic',
  'actor',
] as const;

it('lists the official roles with no origin, and the roles of an installed bundle with `(bundle)`', async () => {
  const test = await startDaemon();
  // Before the install: the registry has nothing of the bundle, so the list has only the official roles.
  const before = await atReview(fakeWith(await rolesOf(test)));
  const empty = await before.press('p');
  expect(empty).toContain('Roles of claude-haiku-4-5@claude-code/main');
  for (const role of OFFICIAL) expect(empty).toContain(`[ ] ${role}`);
  expect(empty).not.toContain('tech-docs/writer');
  cleanup();

  await installTechDocs(test);
  const screen = await atReview(fakeWith(await rolesOf(test)));
  const list = await screen.press('p');
  expect(list).toContain('Roles of claude-haiku-4-5@claude-code/main');
  // The role of the bundle is listed by its qualified name, with where it came from.
  expect(list).toContain('[ ] tech-docs/writer  (bundle)');
  expect(list).toContain('[ ] tech-docs/diagrammer  (bundle)');
  // The official roles have no suffix: they are the ones everyone has.
  for (const role of OFFICIAL) {
    expect(list).toContain(`[ ] ${role}`);
    expect(list).not.toContain(`[ ] ${role}  (`);
  }
});
