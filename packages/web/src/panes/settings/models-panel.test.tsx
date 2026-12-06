// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import { ApiRequestError, type SettingsApi } from '@otheater/client';
import type {
  ApiExecutor,
  ChangeExecutorEffortResult,
  SetupModel,
  SetupModels,
  SetupRunView,
} from '@otheater/protocol';
import { useCallback, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { useApiClient } from '../../api-context.js';
import { useShell } from '../../context.js';
import { TabRegistry } from '../../registry.js';
import {
  click,
  createTestSession,
  FakeDaemon,
  fakeEvent,
  fakeProfile,
  fakeQuota,
  mountApp,
  query,
  settle,
  type MountedApp,
} from '../../test-support.js';
import { SettingsPane } from '../SettingsPane.js';
import type { PageTools, Tone } from './actions.js';
import { LiveExecutors } from './executors.js';
import { LiveSubscriptions } from './subscriptions.js';
import type { SettingsData } from './use-settings.js';

/*
 * The list of models of an account in the web (issue #619): it opens when a login ends as
 * `ui.settingsTab.modelsAfterLogin` says, and on demand with the button Models; the checked models are
 * written through the flow `add_account`; the page of the Executors says how to create one. The daemon
 * is a fake of the routes of the assistant, so what the page asks of it is what the test reads; the
 * stream of events is the fake daemon's, as in the app.
 */

const PROFILE = 'codex/main';
const NO_EXECUTORS_TEXT =
  'No Executor. In Subscriptions, use Models on an account to choose the models.';

let app: MountedApp | undefined;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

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

function modelsOf(extra: Partial<SetupModels> = {}): SetupModels {
  return {
    profileId: PROFILE,
    kind: 'token_plan',
    login: 'logged_in',
    preset: 'balanced',
    catalog: 'listed',
    reason: null,
    models: [
      model('gpt-a', { preset: [{ id: 'gpt-a-high', effort: 'high' }] }),
      model('gpt-b', { floating: 'account' }),
      model('gpt-c', { registered: ['gpt-c-high'] }),
    ],
    notes: [],
    ...extra,
  };
}

function executorOf(profileId: string): ApiExecutor {
  return {
    id: 'gpt-c-high',
    profileId,
    client: 'codex',
    profile: 'main',
    model: 'gpt-c',
    effort: 'high',
    provider: 'openai',
    validity: 'valid',
    invalidReason: null,
    configured: true,
    roles: [],
  };
}

interface Fixture {
  readonly daemon: FakeDaemon;
  readonly calls: string[];
  readonly bodies: unknown[];
  readonly reload: Mock<() => void>;
  /** What the page asked the route of the effort: the id and the new effort. */
  readonly efforts: [string, string][];
  readonly readModels: Mock<(profileId: string) => void>;
}

interface Options {
  readonly models?: SetupModels;
  readonly executors?: readonly ApiExecutor[];
  readonly config?: Record<string, unknown>;
  readonly startError?: Error;
  readonly effortResult?: ChangeExecutorEffortResult;
  readonly effortError?: Error;
}

let fixture: Fixture;
let options: Options = {};

function run(prompt: SetupRunView['prompt']): SetupRunView {
  return { id: 'run-1', done: [], prompt, result: null } as unknown as SetupRunView;
}

function accountRun(): SetupRunView {
  return {
    id: 'run-1',
    prompt: null,
    done: [
      {
        step: 'account',
        input: { profileId: PROFILE },
        output: {
          profile: { profileId: PROFILE },
          discovered: [{ id: 'gpt-a-high', profileId: PROFILE, model: 'gpt-a', effort: 'high' }],
          notes: [],
        },
      },
    ],
  } as unknown as SetupRunView;
}

function fakeApi(
  calls: string[],
  bodies: unknown[],
  readModels: Fixture['readModels'],
): SettingsApi {
  const api = {
    startLogin: () => {
      calls.push('login');
      return Promise.resolve({
        status: 'started',
        profileId: PROFILE,
        mode: 'browser',
        url: 'https://login.example.test/',
        code: null,
        takesCode: false,
      });
    },
    cancelLogin: () => Promise.resolve(),
    changeExecutorEffort: (executorId: string, effort: string) => {
      fixture.efforts.push([executorId, effort]);
      return options.effortError === undefined
        ? Promise.resolve(
            options.effortResult ?? {
              from: executorId,
              to: `gpt-c-${effort}`,
              effort,
              roles: [],
              merged: false,
            },
          )
        : Promise.reject(options.effortError);
    },
    clients: () => Promise.resolve([]),
    setup: {
      models: (profileId: string) => {
        readModels(profileId);
        return Promise.resolve(options.models ?? modelsOf());
      },
      start: () => {
        calls.push('start');
        return options.startError === undefined
          ? Promise.resolve({ id: 'run-1' } as SetupRunView)
          : Promise.reject(options.startError);
      },
      submit: (_runId: string, body: { step: string }) => {
        calls.push(`submit:${body.step}`);
        bodies.push(body);
        return Promise.resolve(
          body.step === 'account'
            ? accountRun()
            : run({ step: 'review', plan: { executors: [{ id: 'gpt-b' }] } } as never),
        );
      },
      confirm: () => {
        calls.push('confirm');
        return Promise.resolve({
          id: 'run-1',
          result: { executors: ['gpt-b', 'gpt-a-high'] },
        } as unknown as SetupRunView);
      },
      cancel: () => {
        calls.push('cancel');
        return Promise.resolve({} as SetupRunView);
      },
    },
  };
  return api as unknown as SettingsApi;
}

/** The Subscriptions and the Executors pages over the fake of the routes, with the tools of the tab. */
function Harness() {
  const client = useApiClient();
  const shell = useShell();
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
  if (client === undefined) throw new Error('The test mounts the api mode');
  const data = {
    profiles: [fakeProfile(fakeQuota(PROFILE))],
    executors: options.executors ?? [],
    roles: {},
    config: { config: options.config ?? {}, redactedPaths: [] },
  } as unknown as SettingsData;
  const tools: PageTools = {
    api: fakeApi(fixture.calls, fixture.bodies, fixture.readModels),
    client,
    say,
    act,
    busy,
    reload: fixture.reload,
  };
  return (
    <>
      <p data-testid="sub">{shell.settingsSub}</p>
      <button
        data-testid="to-limits"
        onClick={() => {
          shell.setSettingsSub('limits');
        }}
      />
      {message === undefined ? null : (
        <p className={`note ${message.tone}`} role="status">
          {message.text}
        </p>
      )}
      <LiveSubscriptions data={data} tools={tools} />
      <LiveExecutors executors={data.executors} tools={tools} />
    </>
  );
}

function openTab(mounted: MountedApp, id: string): void {
  click(query(mounted.container, '#menu-add .ib'));
  click(query(mounted.container, `#menu-pop [data-open="${id}"]`));
}

function root(): HTMLElement {
  if (app === undefined) throw new Error('The app is not mounted');
  return app.container;
}

function textOf(): string {
  return root().textContent;
}

function status(): string {
  return root().querySelector('[role="status"]')?.textContent ?? '';
}

function badges(): string[] {
  return Array.from(root().querySelectorAll('.badge')).map((badge) => badge.textContent);
}

function buttonLabelled(label: string): HTMLButtonElement | undefined {
  return Array.from(root().querySelectorAll('button')).find(
    (candidate) => candidate.textContent.trim() === label,
  );
}

function button(label: string): HTMLButtonElement {
  const found = buttonLabelled(label);
  if (found === undefined) throw new Error(`No button "${label}"`);
  return found;
}

/** The chip of an effort of a model of the list: its label is the effort. */
function chip(modelId: string, effort: string): HTMLButtonElement {
  const row = Array.from(root().querySelectorAll('.modelpick .mp-row')).find(
    (candidate) => candidate.querySelector('label b')?.textContent === modelId,
  );
  const found = Array.from(row?.querySelectorAll('.mp-efforts button') ?? []).find(
    (candidate) => candidate.textContent.trim() === effort,
  );
  if (found === undefined) throw new Error(`No chip ${effort} for ${modelId}`);
  return found as HTMLButtonElement;
}

function chipsOf(modelId: string): string[] {
  return ['low', 'medium', 'high'].filter(
    (effort) => chip(modelId, effort).getAttribute('aria-pressed') === 'true',
  );
}

function boxOf(modelId: string): HTMLInputElement {
  const label = Array.from(root().querySelectorAll('.modelpick label')).find(
    (candidate) => candidate.querySelector('b')?.textContent === modelId,
  );
  const input = label?.querySelector('input');
  if (input === null || input === undefined) throw new Error(`No box for ${modelId}`);
  return input;
}

async function mountHarness(next: Options = {}): Promise<FakeDaemon> {
  options = next;
  const daemon = new FakeDaemon();
  fixture = {
    daemon,
    calls: [],
    bodies: [],
    reload: vi.fn(),
    efforts: [],
    readModels: vi.fn(),
  };
  const registry = new TabRegistry([
    { id: 'models-harness', labelKey: 'tabs.settings', Pane: Harness },
  ]);
  app = await mountApp({
    session: createTestSession(daemon.fetch),
    registry,
    locale: 'en',
  });
  openTab(app, 'models-harness');
  await settle(() => textOf().includes('Log in again'), 'the page');
  // The stream is open before a test pushes an event into it.
  await settle(
    () => daemon.requests.some((request) => request.path === '/v1/events'),
    'the connection',
  );
  return daemon;
}

/** Starts the login of the account and lets the stream say how it ended. */
async function loginEnds(daemon: FakeDaemon, type: string, payload = {}): Promise<void> {
  click(button('Log in again'));
  await settle(() => fixture.calls.includes('login'), 'the login');
  await settle(() => textOf().includes('Sign in: codex/main'), 'the panel');
  daemon.push(fakeEvent(1, type, { profileId: PROFILE, ...payload }));
}

describe('the list of models after a login', () => {
  it('opens when the login of an account with no Executor ends (`empty`, the default)', async () => {
    const daemon = await mountHarness();
    await loginEnds(daemon, 'profile.login.completed');
    await settle(() => textOf().includes('Models of codex/main'), 'the list');
    expect(fixture.readModels).toHaveBeenCalledWith(PROFILE);
    // One box per model: the preset's checked, the registered one off and unchecked.
    expect(boxOf('gpt-a').checked).toBe(true);
    expect(boxOf('gpt-b').checked).toBe(false);
    expect(boxOf('gpt-c').disabled).toBe(true);
    expect(boxOf('gpt-c').checked).toBe(false);
    // The tags: in the preset, floating (account alias), already an Executor.
    expect(badges()).toEqual(
      expect.arrayContaining(['in the preset', 'floating', 'already an Executor']),
    );
    expect(button('Save as Executors')).toBeDefined();
    expect(button('Not now')).toBeDefined();
  });

  it('does not open for an account that already has an Executor (`empty`)', async () => {
    const daemon = await mountHarness({ executors: [executorOf(PROFILE)] });
    await loginEnds(daemon, 'profile.login.completed');
    await settle(() => status() !== '', 'the message of the login');
    expect(fixture.readModels).not.toHaveBeenCalled();
    expect(textOf()).not.toContain('Models of codex/main');
  });

  it('opens for an account that already has an Executor when `always` says so', async () => {
    const daemon = await mountHarness({
      executors: [executorOf(PROFILE)],
      config: { ui: { settingsTab: { modelsAfterLogin: 'always' } } },
    });
    await loginEnds(daemon, 'profile.login.completed');
    await settle(() => textOf().includes('Models of codex/main'), 'the list');
  });

  it('never opens when the login failed, and says why it failed', async () => {
    const daemon = await mountHarness();
    await loginEnds(daemon, 'profile.login.failed', { reason: 'error' });
    await settle(() => status() !== '', 'the message of the login');
    expect(fixture.readModels).not.toHaveBeenCalled();
    expect(textOf()).not.toContain('Models of codex/main');
  });

  it('says nothing but the login when the models cannot be listed (`allRegistered` after a login)', async () => {
    const daemon = await mountHarness({
      models: modelsOf({ models: [model('gpt-c', { registered: ['gpt-c-high'] })] }),
    });
    await loginEnds(daemon, 'profile.login.completed');
    await settle(() => fixture.readModels.mock.calls.length > 0, 'the read');
    expect(textOf()).not.toContain('Models of codex/main');
    expect(status()).not.toContain('every listed model');
  });
});

describe('saving the checked models', () => {
  it('writes them as Executors through start, account, executors and confirm', async () => {
    const daemon = await mountHarness();
    await loginEnds(daemon, 'profile.login.completed');
    await settle(() => textOf().includes('Models of codex/main'), 'the list');
    click(boxOf('gpt-b'));
    expect(boxOf('gpt-b').checked).toBe(true);
    click(button('Save as Executors'));
    await settle(() => fixture.calls.includes('confirm'), 'the confirmation');
    expect(fixture.calls).toEqual([
      'login',
      'start',
      'submit:account',
      'submit:executors',
      'confirm',
    ]);
    // gpt-a is the preset's (it needs no request); gpt-b is asked for.
    expect(fixture.bodies).toEqual([
      { step: 'account', input: { profileId: PROFILE } },
      {
        step: 'executors',
        input: { executors: [{ profileId: PROFILE, model: 'gpt-b' }], exclude: [], budgets: [] },
      },
    ]);
    await settle(() => status().includes('2 Executors written'), 'the message');
    expect(status()).toContain('codex/main: 2 Executors written (gpt-b, gpt-a-high).');
    expect(textOf()).not.toContain('Models of codex/main');
    expect(fixture.reload).toHaveBeenCalledTimes(1);
  });

  it('writes nothing when no model is checked, and closes the list', async () => {
    const daemon = await mountHarness();
    await loginEnds(daemon, 'profile.login.completed');
    await settle(() => textOf().includes('Models of codex/main'), 'the list');
    click(boxOf('gpt-a'));
    click(button('Save as Executors'));
    await settle(() => !textOf().includes('Models of codex/main'), 'the list to close');
    expect(status()).toContain('no model checked');
    expect(fixture.calls).toEqual(['login']);
  });

  it('keeps the list open and says so when a run of the assistant is open (`busy`)', async () => {
    const startError = new ApiRequestError({
      status: 409,
      body: { code: 'conflict', message: 'a run is open' },
    });
    const daemon = await mountHarness({ startError });
    await loginEnds(daemon, 'profile.login.completed');
    await settle(() => textOf().includes('Models of codex/main'), 'the list');
    click(button('Save as Executors'));
    await settle(() => status().includes('account run is open'), 'the message');
    expect(status()).toContain('Ctrl+K › Setup assistant');
    expect(textOf()).toContain('Models of codex/main');
    expect(fixture.calls).toEqual(['login', 'start']);
    expect(fixture.reload).not.toHaveBeenCalled();
  });

  it('closes the list with "Not now" and writes nothing', async () => {
    const daemon = await mountHarness();
    await loginEnds(daemon, 'profile.login.completed');
    await settle(() => textOf().includes('Models of codex/main'), 'the list');
    click(button('Not now'));
    expect(textOf()).not.toContain('Models of codex/main');
    expect(status()).toContain('the list was left');
    expect(fixture.calls).toEqual(['login']);
  });
});

describe('the button Models of an account', () => {
  it('opens the list of the account on demand', async () => {
    await mountHarness({ executors: [executorOf(PROFILE)] });
    click(button('Models'));
    await settle(() => textOf().includes('Models of codex/main'), 'the list');
    expect(fixture.readModels).toHaveBeenCalledWith(PROFILE);
  });

  it('says the client lists no models (`noCatalog`)', async () => {
    await mountHarness({ models: modelsOf({ catalog: 'none', models: [] }) });
    click(button('Models'));
    await settle(() => status() !== '', 'the message');
    expect(status()).toContain('does not list its models');
    expect(status()).toContain('Ctrl+K › Setup assistant');
    expect(textOf()).not.toContain('Models of codex/main');
  });

  it('says every listed model is already an Executor (`allRegistered`)', async () => {
    await mountHarness({
      models: modelsOf({ models: [model('gpt-c', { registered: ['gpt-c-high'] })] }),
    });
    click(button('Models'));
    await settle(() => status() !== '', 'the message');
    expect(status()).toBe('codex/main: every listed model is already an Executor.');
  });

  it('says the account is logged out', async () => {
    await mountHarness({ models: modelsOf({ login: 'logged_out' }) });
    click(button('Models'));
    await settle(() => status() !== '', 'the message');
    expect(status()).toContain('is not logged in yet');
  });
});

describe('the page of the Executors with none', () => {
  it('says how to create one, and the button goes to the Subscriptions', async () => {
    await mountHarness();
    expect(textOf()).toContain(NO_EXECUTORS_TEXT);
    click(query(root(), '[data-testid="to-limits"]'));
    expect(query(root(), '[data-testid="sub"]').textContent).toBe('limits');
    click(button('Go to Subscriptions'));
    expect(query(root(), '[data-testid="sub"]').textContent).toBe('subscriptions');
  });

  it('shows the table, and no hint, once there is an Executor', async () => {
    await mountHarness({ executors: [executorOf(PROFILE)] });
    expect(textOf()).not.toContain(NO_EXECUTORS_TEXT);
    expect(buttonLabelled('Go to Subscriptions')).toBeUndefined();
    expect(textOf()).toContain('gpt-c-high');
  });
});

describe('the page of the Settings in the `sample` mode', () => {
  it('keeps the example pages of the mockup, with no list of models and no hint', async () => {
    app = await mountApp({
      registry: new TabRegistry([
        { id: 'settings', labelKey: 'tabs.settings', Pane: SettingsPane },
      ]),
      locale: 'en',
    });
    openTab(app, 'settings');
    await settle(() => root().querySelector('[data-sub="executors"]') !== null, 'the page');
    expect(buttonLabelled('Models')).toBeUndefined();
    click(query(root(), '[data-sub="executors"]'));
    await settle(() => root().querySelector('[data-subpane="executors"]') !== null, 'the page');
    expect(textOf()).not.toContain(NO_EXECUTORS_TEXT);
    expect(buttonLabelled('Go to Subscriptions')).toBeUndefined();
  });
});

describe('the efforts of the models of the list (N446)', () => {
  it('starts each checked model on the effort of the preset, and shows no chips for an unchecked one', async () => {
    const daemon = await mountHarness();
    await loginEnds(daemon, 'profile.login.completed');
    await settle(() => textOf().includes('Models of codex/main'), 'the list');
    expect(chipsOf('gpt-a')).toEqual(['high']);
    expect(root().querySelectorAll('.modelpick .mp-row')).toHaveLength(3);
    // gpt-b is not checked and gpt-c is already an Executor: no chips.
    expect(() => chip('gpt-b', 'low')).toThrow();
    expect(() => chip('gpt-c', 'low')).toThrow();
    click(boxOf('gpt-b'));
    // The catalog lists no effort for it and suggests none: no chip is on, the daemon decides.
    expect(chipsOf('gpt-b')).toEqual([]);
  });

  it('starts a model the preset does not name on `high` when ui.setup.effortStart says so (N449)', async () => {
    const daemon = await mountHarness({ config: { ui: { setup: { effortStart: 'high' } } } });
    await loginEnds(daemon, 'profile.login.completed');
    await settle(() => textOf().includes('Models of codex/main'), 'the list');
    expect(chipsOf('gpt-a')).toEqual(['high']);
    click(boxOf('gpt-b'));
    // Without the key, the catalog lists no effort for gpt-b and no chip is on; with it, `high`.
    expect(chipsOf('gpt-b')).toEqual(['high']);
  });

  it('keeps the effort of the preset for the model it names, whatever ui.setup.effortStart says (N449)', async () => {
    const daemon = await mountHarness({ config: { ui: { setup: { effortStart: 'medium' } } } });
    await loginEnds(daemon, 'profile.login.completed');
    await settle(() => textOf().includes('Models of codex/main'), 'the list');
    expect(chipsOf('gpt-a')).toEqual(['high']);
    click(boxOf('gpt-b'));
    expect(chipsOf('gpt-b')).toEqual(['medium']);
  });

  it('writes one Executor per effort checked, and takes the preset one out when it is not kept', async () => {
    const daemon = await mountHarness();
    await loginEnds(daemon, 'profile.login.completed');
    await settle(() => textOf().includes('Models of codex/main'), 'the list');
    click(chip('gpt-a', 'low'));
    click(chip('gpt-a', 'medium'));
    expect(chipsOf('gpt-a')).toEqual(['low', 'medium', 'high']);
    click(chip('gpt-a', 'high'));
    expect(chipsOf('gpt-a')).toEqual(['low', 'medium']);
    click(button('Save as Executors'));
    await settle(() => fixture.calls.includes('confirm'), 'the confirmation');
    expect(fixture.bodies[1]).toEqual({
      step: 'executors',
      input: {
        executors: [
          { profileId: PROFILE, model: 'gpt-a', effort: 'low', alias: 'gpt-a' },
          { profileId: PROFILE, model: 'gpt-a', effort: 'medium', alias: 'gpt-a' },
        ],
        exclude: ['gpt-a-high'],
        budgets: [],
      },
    });
  });

  it('keeps the last effort of a model on', async () => {
    const daemon = await mountHarness();
    await loginEnds(daemon, 'profile.login.completed');
    await settle(() => textOf().includes('Models of codex/main'), 'the list');
    click(chip('gpt-a', 'high'));
    expect(chipsOf('gpt-a')).toEqual(['high']);
  });
});

describe('the effort of an Executor in the page of the Executors (N446)', () => {
  const CONFIRM = 'Switch gpt-c-high to low? The Executor changes its id in the roles.';

  function selectOf(): HTMLSelectElement {
    return query(root(), 'select[aria-label="Effort of gpt-c-high"]') as HTMLSelectElement;
  }

  function pick(effort: string): void {
    const select = selectOf();
    select.value = effort;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  it('asks to confirm, calls the route and says the new id in the message bar', async () => {
    await mountHarness({ executors: [executorOf(PROFILE)] });
    expect(selectOf().value).toBe('high');
    pick('low');
    await settle(() => textOf().includes(CONFIRM), 'the confirmation');
    // Nothing is called before the answer.
    expect(fixture.efforts).toEqual([]);
    click(button('Yes'));
    await settle(() => status().includes('gpt-c-low'), 'the message');
    expect(fixture.efforts).toEqual([['gpt-c-high', 'low']]);
    expect(status()).toBe(
      'gpt-c-high is now gpt-c-low (effort low), in the same place in the roles.',
    );
    expect(fixture.reload).toHaveBeenCalledTimes(1);
    expect(textOf()).not.toContain(CONFIRM);
  });

  it('leaves everything as it is when the confirmation is cancelled', async () => {
    await mountHarness({ executors: [executorOf(PROFILE)] });
    pick('low');
    await settle(() => textOf().includes(CONFIRM), 'the confirmation');
    click(button('Cancel'));
    expect(textOf()).not.toContain(CONFIRM);
    expect(fixture.efforts).toEqual([]);
    expect(selectOf().value).toBe('high');
  });

  it('says the roles use the Executor that already existed (`merged`)', async () => {
    await mountHarness({
      executors: [executorOf(PROFILE)],
      effortResult: {
        from: 'gpt-c-high',
        to: 'gpt-c-low',
        effort: 'low',
        roles: [],
        merged: true,
      },
    });
    pick('low');
    await settle(() => textOf().includes(CONFIRM), 'the confirmation');
    click(button('Yes'));
    await settle(() => status().includes('already existed'), 'the message');
    expect(status()).toBe(
      'gpt-c-low already existed: the roles now use it, and gpt-c-high was removed.',
    );
  });

  it('says why the route refused, and does not reload', async () => {
    await mountHarness({
      executors: [executorOf(PROFILE)],
      effortError: new ApiRequestError({
        status: 409,
        body: { code: 'conflict', message: 'a scenario is running' },
      }),
    });
    pick('low');
    await settle(() => textOf().includes(CONFIRM), 'the confirmation');
    click(button('Yes'));
    await settle(() => status().includes('Could not change'), 'the message');
    expect(status()).toContain('Could not change the effort of gpt-c-high');
    expect(status()).toContain('a scenario is running');
    expect(fixture.reload).not.toHaveBeenCalled();
  });
});
