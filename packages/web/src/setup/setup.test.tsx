// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import {
  apiError,
  type SetupDetectedProfile,
  type SetupDoneStep,
  type SetupExecutor,
  type SetupModel,
  type SetupModels,
  type SetupPlan,
  type SetupStepSubmission,
  type SetupPrompt,
  type SetupRunView,
  type SetupStepId,
} from '@otheater/protocol';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  click,
  createTestSession,
  FakeDaemon,
  fakeEvent,
  fakeScenario,
  keydown,
  mountApp,
  query,
  settle,
  type FakeRouteCall,
  type MountedApp,
} from '../test-support.js';
import { sampleInspect } from './api.js';

/**
 * The setup assistant and the new-project dialog (P9b of docs/32) in the page: over the example data
 * (`sample`, no daemon) and over a fake daemon (`api`, routes of `/v1/setup/*`, `/v1/folders/inspect`,
 * `/v1/scenarios` and the login). Nothing real runs: no client, no login, no network.
 */

let app: MountedApp | undefined;

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

// ---- helpers ---------------------------------------------------------------------------------------

/** Types into a controlled input the way a person does: the native setter, then the `input` event. */
function typeInto(input: HTMLElement, value: string): void {
  act(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- the setter is called with `.call`
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function pressOn(element: Element, key: string): void {
  act(() => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
}

function buttonWith(root: ParentNode, text: string): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent.trim() === text,
  );
  if (found === undefined) throw new Error(`No button with the text "${text}"`);
  return found;
}

function names(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-sec="cen"] .item .nm > div')].map(
    (node) => node.textContent,
  );
}

function openPalette(): void {
  keydown({ key: 'k', code: 'KeyK', ctrlKey: true });
}

function newProjectKey(): void {
  keydown({ key: 'O', code: 'KeyO', ctrlKey: true, shiftKey: true });
}

function plus(container: HTMLElement): HTMLElement {
  return query(container, '[data-sec="cen"] .sec-h .add');
}

function pathInput(container: HTMLElement): HTMLElement {
  return query(container, '.wiz-path input');
}

/** Types a folder and presses Enter; resolves when the folder was inspected. */
async function chooseFolder(container: HTMLElement, folder: string): Promise<void> {
  typeInto(pathInput(container), folder);
  pressOn(pathInput(container), 'Enter');
  await settle(
    () => container.querySelector('.note.info')?.textContent.includes(folder) === true,
    `the folder ${folder}`,
  );
}

function submitProject(container: HTMLElement): void {
  const form = query(container, '#project-ovl form');
  act(() => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

function currentStep(container: HTMLElement): string {
  return query(container, '#wiz-ovl .pipe .st.cur span').textContent;
}

async function waitForStep(container: HTMLElement, step: string): Promise<void> {
  await settle(
    () => container.querySelector('#wiz-ovl .pipe .st.cur span')?.textContent === step,
    `the step ${step}`,
  );
}

function next(container: HTMLElement): void {
  const button = query(container, '#wiz-next') as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  click(button);
}

// ---- the sample data mode ----------------------------------------------------------------------------

describe('the new project in the sample data mode', () => {
  it('opens from the + of the side bar and lists the folders of the example data', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    expect(container.querySelector('#project-ovl')).toBeNull();
    click(plus(container));
    expect(container.querySelector('#project-ovl')).not.toBeNull();
    const folders = [...container.querySelectorAll('#project-ovl .tree button.tr')].map(
      (node) => node.textContent,
    );
    expect(folders.join(' ')).toContain('/home/dev/projetos/loja-api');
    expect((query(container, '#project-go') as HTMLButtonElement).disabled).toBe(true);
  });

  it('opens with Ctrl+Shift+O, takes the focus, and closes with Esc with no click first (#680)', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    const before = document.activeElement;
    newProjectKey();
    const dialog = query(container, '#project-ovl');
    expect(document.activeElement).toBe(pathInput(container));
    expect(dialog.contains(document.activeElement)).toBe(true);
    const focused = document.activeElement;
    if (focused === null) throw new Error('the dialog has no focus');
    pressOn(focused, 'Escape');
    expect(container.querySelector('#project-ovl')).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it('opens a folder with git: the name is the folder, no git switch, the notice says so', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    click(plus(container));
    await chooseFolder(container, '/home/dev/projetos/loja-api');
    expect((query(container, '#project-ovl .form input') as HTMLInputElement).value).toBe(
      'loja-api',
    );
    expect(container.querySelector('#project-ovl [role="switch"]')).toBeNull();
    expect((query(container, '#project-go') as HTMLButtonElement).disabled).toBe(false);
    submitProject(container);
    await settle(() => container.querySelector('#project-ovl') === null, 'the dialog to close');
    expect(query(container, '.keys-note').textContent).toBe('Projeto loja-api aberto.');
  });

  it('shows the git switch for a folder with no git and lets the person turn it off', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    click(plus(container));
    await chooseFolder(container, '/home/dev/projetos/site-novo');
    expect(query(container, '#project-ovl .kv .badge').textContent).toBe('sem git');
    const toggle = query(container, '#project-ovl [role="switch"]');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  it('says what is wrong with an empty path and keeps the button shut', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    click(plus(container));
    pressOn(pathInput(container), 'Enter');
    expect(query(container, '#project-ovl .note.err').textContent).toBe(
      'Digite o caminho de uma pasta.',
    );
    expect((query(container, '#project-go') as HTMLButtonElement).disabled).toBe(true);
  });

  it('picks a folder from the list and makes a new one inside it', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    click(plus(container));
    const dialog = query(container, '#project-ovl');
    const folder = [...dialog.querySelectorAll('.tree button.tr')].find((node) =>
      node.textContent.endsWith('/home/dev/projetos'),
    );
    if (folder === undefined) throw new Error('No folder in the list');
    click(folder);
    await settle(() => dialog.querySelector('.note.info') !== null, 'the folder');
    click(buttonWith(dialog, '+ Nova pasta aqui'));
    typeInto(query(dialog, 'input[aria-label="Nome da pasta nova"]'), 'loja-nova');
    click(buttonWith(dialog, 'Criar'));
    await settle(
      () => dialog.querySelector('.note.info')?.textContent.includes('loja-nova') === true,
      'the new folder',
    );
    expect((query(dialog, '.form input') as HTMLInputElement).value).toBe('loja-nova');
  });
});

describe('the setup assistant in the sample data mode', () => {
  async function openWizard(container: HTMLElement): Promise<void> {
    openPalette();
    click(query(container, '#pal-l [data-id="setup:wizard"]'));
    await settle(() => container.querySelector('#wiz-ovl .cli-row') !== null, 'the assistant');
  }

  it('goes through the five steps and opens the project', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    await openWizard(container);
    const wizard = query(container, '#wiz-ovl');
    // The assistant takes the focus when it opens (#680), so its keys reach it with no click.
    expect(wizard.contains(document.activeElement)).toBe(true);
    expect(currentStep(container)).toBe('Detectar');
    expect([...wizard.querySelectorAll('.cli-row b')].map((node) => node.textContent)).toEqual([
      'Claude Code',
      'Codex',
      'OpenCode',
    ]);
    expect(wizard.textContent).toContain('versão 2.3.0');

    // Contas: shut until one account is logged in.
    next(container);
    expect(currentStep(container)).toBe('Contas');
    expect((query(container, '#wiz-next') as HTMLButtonElement).disabled).toBe(true);
    expect(wizard.textContent).toContain('Faça o login de ao menos uma conta');
    const login = wizard.querySelector('.cli-row button.btn.sm');
    if (login === null) throw new Error('No login button');
    click(login);
    await settle(() => wizard.querySelector('.lgn') !== null, 'the login box');
    typeInto(query(wizard, '.lgn input'), 'code-from-the-page');
    click(buttonWith(wizard, 'Confirmar código'));
    await settle(
      () => !(query(container, '#wiz-next') as HTMLButtonElement).disabled,
      'the account to be ready',
    );
    expect(wizard.textContent).toContain('login válido');

    // Projeto.
    next(container);
    expect(currentStep(container)).toBe('Projeto');
    expect((query(container, '#wiz-next') as HTMLButtonElement).disabled).toBe(true);
    await chooseFolder(container, '/home/dev/projetos/loja-api');
    next(container);
    await waitForStep(container, 'Preset');

    // Preset: the middle one is there from the start.
    const presets = [...wizard.querySelectorAll('.seg button')];
    expect(presets.map((node) => node.textContent)).toEqual([
      'Qualidade',
      'Equilibrado',
      'Econômico',
    ]);
    expect(wizard.querySelector('.seg button.on')?.textContent).toBe('Equilibrado');
    click(buttonWith(wizard, 'Econômico'));
    expect(wizard.querySelector('.seg button.on')?.textContent).toBe('Econômico');
    next(container);
    await waitForStep(container, 'Confirmar');

    // Confirmar.
    expect(wizard.querySelector('.ckl')?.textContent).toContain('/home/dev/projetos/loja-api');
    expect(wizard.querySelector('.ckl')?.textContent).toContain('1 de 3');
    expect(buttonWith(wizard, 'Confirmar e começar').disabled).toBe(false);
    next(container);
    await settle(() => container.querySelector('#wiz-ovl') === null, 'the assistant to close');
    expect(query(container, '.keys-note').textContent).toBe('Projeto loja-api aberto.');
  });

  it('goes back from the preset to the project and from there to the accounts', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    await openWizard(container);
    const wizard = query(container, '#wiz-ovl');
    next(container);
    click(query(wizard, '.cli-row button.btn.sm'));
    await settle(() => wizard.querySelector('.lgn') !== null, 'the login box');
    typeInto(query(wizard, '.lgn input'), 'x');
    click(buttonWith(wizard, 'Confirmar código'));
    await settle(
      () => !(query(container, '#wiz-next') as HTMLButtonElement).disabled,
      'the account',
    );
    next(container);
    await chooseFolder(container, '/home/dev/projetos/loja-api');
    next(container);
    await waitForStep(container, 'Preset');

    click(query(container, '#wiz-back'));
    await waitForStep(container, 'Projeto');
    // The folder is still there.
    expect(wizard.querySelector('.note.info')?.textContent).toContain(
      '/home/dev/projetos/loja-api',
    );
    click(query(container, '#wiz-back'));
    await waitForStep(container, 'Contas');
    expect(wizard.textContent).toContain('login válido');
  });

  /** Opens the assistant and leaves the first two steps with one account logged in; stops at Projeto. */
  async function reachProject(container: HTMLElement): Promise<HTMLElement> {
    await openWizard(container);
    const wizard = query(container, '#wiz-ovl');
    next(container);
    click(query(wizard, '.cli-row button.btn.sm'));
    await settle(() => wizard.querySelector('.lgn') !== null, 'the login box');
    typeInto(query(wizard, '.lgn input'), 'x');
    click(buttonWith(wizard, 'Confirmar código'));
    await settle(
      () => !(query(container, '#wiz-next') as HTMLButtonElement).disabled,
      'the account',
    );
    next(container);
    expect(currentStep(container)).toBe('Projeto');
    return wizard;
  }

  it('skips the project (N442): Continuar stays shut, Pular goes on, nothing is opened', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    const wizard = await reachProject(container);
    // The button is in the footer, secondary, and Continuar does not take an empty path.
    const skip = query(container, '#wiz-skip') as HTMLButtonElement;
    expect(skip.textContent).toBe('Pular');
    expect(skip.className).toBe('btn');
    expect(skip.disabled).toBe(false);
    expect((query(container, '#wiz-next') as HTMLButtonElement).disabled).toBe(true);
    expect(wizard.textContent).toContain('Escolha a pasta do projeto para continuar.');
    // A path typed and not used keeps Continuar shut too.
    typeInto(pathInput(container), '/home/dev/projetos/loja-api');
    expect((query(container, '#wiz-next') as HTMLButtonElement).disabled).toBe(true);

    click(skip);
    await waitForStep(container, 'Preset');
    expect(container.querySelector('#wiz-skip')).toBeNull();
    next(container);
    await waitForStep(container, 'Confirmar');
    expect(wizard.querySelector('.ckl')?.textContent).toContain('sem projeto');
    expect(wizard.querySelector('.ckl')?.textContent).not.toContain('/home/dev');
    next(container);
    await settle(() => container.querySelector('#wiz-ovl') === null, 'the assistant to close');
    expect(query(container, '.keys-note').textContent).toBe(
      'Configuração concluída. Abra um projeto quando quiser.',
    );
  });

  it('brings the project back when the person goes back after skipping and chooses a folder', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    const wizard = await reachProject(container);
    click(query(container, '#wiz-skip'));
    await waitForStep(container, 'Preset');
    click(query(container, '#wiz-back'));
    await waitForStep(container, 'Projeto');
    expect((query(container, '#wiz-next') as HTMLButtonElement).disabled).toBe(true);
    await chooseFolder(container, '/home/dev/projetos/loja-api');
    next(container);
    await waitForStep(container, 'Preset');
    next(container);
    await waitForStep(container, 'Confirmar');
    expect(wizard.querySelector('.ckl')?.textContent).toContain('/home/dev/projetos/loja-api');
    expect(wizard.querySelector('.ckl')?.textContent).not.toContain('sem projeto');
    next(container);
    await settle(() => container.querySelector('#wiz-ovl') === null, 'the assistant to close');
    expect(query(container, '.keys-note').textContent).toBe('Projeto loja-api aberto.');
  });

  it('shows the three modes of the login: terminal, device code and browser code', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    await openWizard(container);
    const wizard = query(container, '#wiz-ovl');
    next(container);
    const buttons = [...wizard.querySelectorAll<HTMLElement>('.cli-row button.btn.sm')];
    expect(buttons.length).toBe(3);

    // opencode: a command for the terminal.
    const opencode = buttons[2];
    if (opencode === undefined) throw new Error('No third account');
    click(opencode);
    await settle(() => wizard.querySelector('.lgn code') !== null, 'the terminal login');
    expect(query(wizard, '.lgn code').textContent).toBe('ot profile exec opencode/zen login');

    // codex: the code to type in the page of the client.
    const codex = [...wizard.querySelectorAll<HTMLElement>('button')].filter(
      (node) => node.textContent.trim() === 'Entrar (login oficial)',
    )[1];
    if (codex === undefined) throw new Error('No codex button');
    click(codex);
    await settle(() => wizard.textContent.includes('WXYZ-1234'), 'the device code');
    expect(wizard.textContent).toContain('Aguardando a confirmação da página oficial');
    // The address is a link only because it is https.
    expect(wizard.querySelector('.lgn a')?.getAttribute('href')).toBe(
      'https://example.invalid/device',
    );

    // The terminal login ends by the person's word.
    click(buttonWith(wizard, 'Já fiz o login'));
    expect(wizard.textContent).toContain('login válido');
  });

  it('asks for the code before sending it', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    await openWizard(container);
    const wizard = query(container, '#wiz-ovl');
    next(container);
    click(query(wizard, '.cli-row button.btn.sm'));
    await settle(() => wizard.querySelector('.lgn input') !== null, 'the login box');
    click(buttonWith(wizard, 'Confirmar código'));
    expect(query(wizard, '.lgn .note.err').textContent).toBe(
      'Cole o código que a página oficial mostrou.',
    );
  });

  it('leaves with Esc at the first step and with the close button', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    await openWizard(container);
    pressOn(query(container, '#wiz-ovl'), 'Escape');
    expect(container.querySelector('#wiz-ovl')).toBeNull();
    await openWizard(container);
    click(query(container, '#wiz-ovl .dlg-h button.ib'));
    expect(container.querySelector('#wiz-ovl')).toBeNull();
  });
});

// ---- the api data mode ---------------------------------------------------------------------------------

const RUN_STEPS: readonly SetupStepId[] = ['detect', 'preset', 'executors', 'review'];

function promptOf(
  step: SetupStepId,
  plan: SetupPlan = DEFAULT_PLAN,
  added: readonly SetupDetectedProfile[] = [],
): SetupPrompt {
  switch (step) {
    case 'detect':
      return {
        step: 'detect',
        clients: [{ client: 'claude-code', installed: true }],
        profiles: [
          {
            profileId: 'claude-code/main',
            client: 'claude-code',
            kind: 'token_plan',
            state: 'active',
            hasSecret: false,
            login: 'logged_out',
            usable: false,
          },
          {
            profileId: 'codex/api',
            client: 'codex',
            kind: 'api',
            state: 'active',
            hasSecret: false,
            login: null,
            usable: false,
          },
          ...added,
        ],
      };
    case 'preset':
      return {
        step: 'preset',
        current: 'balanced',
        options: ['quality', 'balanced', 'economical'],
      };
    case 'executors':
      return {
        step: 'executors',
        apiProfiles: [],
        suggestedBudget: { dailyUsd: 5, monthlyUsd: 100 },
      };
    default:
      return { step: 'review', plan };
  }
}

const DEFAULT_PLAN: SetupPlan = {
  flow: 'first_run',
  preset: 'balanced',
  roles: [{ role: 'author', executors: ['claude-code/main'], whenExhausted: 'next' }],
  executors: [],
  budgets: [],
  writes: ['roles.preset'],
  notes: [],
};

/** The routes of the assistant, the folder check, the opening of a scenario and the login, in memory. */
class FakeSetupRoutes {
  step: SetupStepId | undefined;
  finished = false;
  firstRunNeeded = true;
  /** In the order the daemon got them: `start`, `submit:detect`, `scenario`, `confirm`, `login:<id>`, ... */
  readonly calls: string[] = [];
  readonly submitted: unknown[] = [];
  readonly scenarioBodies: unknown[] = [];
  readonly codes: string[] = [];
  /** The plan the review step shows. */
  plan: SetupPlan = DEFAULT_PLAN;
  /** The accounts added from the step Contas (N444): the `detect` prompt lists them from then on. */
  readonly added: SetupDetectedProfile[] = [];
  /** The bodies of `POST /v1/profiles`. */
  readonly profileBodies: unknown[] = [];
  /** What the models of an account are (`GET /v1/setup/models/...`). */
  models: SetupModels | undefined;
  /** The paths of the reads of the models of an account. */
  readonly modelReads: string[] = [];
  /** The bodies the flow `add_account` got, by step. */
  readonly registered: unknown[] = [];

  attach(daemon: FakeDaemon): this {
    daemon.routes.push((call) => this.#answer(daemon, call));
    return this;
  }

  #view(): SetupRunView {
    const step = this.step ?? 'detect';
    return {
      id: 'SR1',
      flow: 'first_run',
      state: this.finished ? 'confirmed' : 'active',
      step,
      steps: [...RUN_STEPS],
      done: [],
      prompt: this.finished ? null : promptOf(step, this.plan, this.added),
      result: this.finished
        ? { preset: 'balanced', executors: [], written: ['roles.preset'] }
        : null,
      createdAt: 0,
      updatedAt: 0,
      finishedAt: this.finished ? 0 : null,
    };
  }

  #move(delta: number): void {
    const at = RUN_STEPS.indexOf(this.step ?? 'detect');
    this.step = RUN_STEPS[Math.min(RUN_STEPS.length - 1, Math.max(0, at + delta))];
  }

  #answer(daemon: FakeDaemon, { method, url, body }: FakeRouteCall): Response | undefined {
    const path = url.pathname;
    if (method === 'GET' && path === '/v1/setup') {
      return Response.json({
        firstRunNeeded: this.firstRunNeeded,
        flows: [
          {
            flow: 'first_run',
            steps: [...RUN_STEPS],
            active: this.step === undefined ? null : this.#view(),
            lastFinished: null,
          },
        ],
      });
    }
    if (method === 'POST' && path === '/v1/setup/first_run/start') {
      this.calls.push('start');
      this.step = 'detect';
      return Response.json(this.#view());
    }
    if (method === 'POST' && path === '/v1/setup/SR1/step') {
      const submission = body as { step: string };
      this.calls.push(`submit:${submission.step}`);
      this.submitted.push(body);
      this.#move(1);
      return Response.json(this.#view());
    }
    if (method === 'POST' && path === '/v1/setup/SR1/back') {
      this.calls.push('back');
      this.#move(-1);
      return Response.json(this.#view());
    }
    if (method === 'POST' && path === '/v1/setup/SR1/confirm') {
      this.calls.push('confirm');
      this.finished = true;
      return Response.json(this.#view());
    }
    if (method === 'GET' && path === '/v1/setup/models/codex/api') {
      return Response.json({
        profileId: 'codex/api',
        kind: 'api',
        login: null,
        preset: 'balanced',
        catalog: 'listed',
        reason: null,
        models: [
          {
            id: 'gpt-c',
            name: null,
            family: null,
            efforts: [],
            local: false,
            contextWindow: null,
            floating: null,
            preset: [],
            registered: [],
          },
        ],
        notes: [],
      });
    }
    if (method === 'POST' && path === '/v1/folders/inspect') {
      return Response.json(sampleInspect((body as { path: string }).path));
    }
    if (method === 'POST' && path === '/v1/scenarios') {
      this.calls.push('scenario');
      this.scenarioBodies.push(body);
      const made = body as { repo: string; name?: string };
      const scenario = fakeScenario('S-new', {
        name: made.name ?? 'sem-nome',
        folder: made.repo,
        updatedAt: 99,
      });
      daemon.scenarios.push(scenario);
      return Response.json({ scenario, cursor: 0, lastEventId: 0 });
    }
    const extra = this.#answerAccounts({ method, url, body });
    if (extra !== undefined) return extra;
    const login = /^\/v1\/profiles\/([^/]+)\/([^/]+)\/login(\/code|\/cancel)?$/.exec(path);
    if (method === 'POST' && login !== null) {
      const profileId = `${login[1] ?? ''}/${login[2] ?? ''}`;
      if (login[3] === '/code') {
        this.codes.push((body as { code: string }).code);
        return Response.json({ profileId, submitted: true });
      }
      if (login[3] === '/cancel') return Response.json({ profileId, cancelled: true });
      this.calls.push(`login:${profileId}`);
      return Response.json({
        status: 'started',
        profileId,
        mode: 'browser',
        url: 'https://example.invalid/login',
        code: null,
        takesCode: true,
      });
    }
    return undefined;
  }

  /** The routes the step Contas uses (N444): the form, the list of models and the flow `add_account`. */
  #answerAccounts({ method, url, body }: FakeRouteCall): Response | undefined {
    const path = url.pathname;
    if (method === 'POST' && path === '/v1/setup/redetect') {
      return Response.json({ added: [], clients: [{ client: 'claude-code', installed: true }] });
    }
    if (method === 'GET' && path === '/v1/executors') {
      return Response.json({ items: [], nextCursor: null });
    }
    if (method === 'POST' && path === '/v1/profiles') {
      this.calls.push('addProfile');
      this.profileBodies.push(body);
      const made = body as { client: string; name: string; kind: 'token_plan' | 'api' };
      const profileId = `${made.client}/${made.name}`;
      this.added.push({
        profileId,
        client: made.client,
        kind: made.kind,
        state: 'active',
        hasSecret: false,
        login: 'logged_out',
        usable: false,
      });
      return Response.json({
        status: 'added',
        profile: {
          id: profileId,
          client: made.client,
          name: made.name,
          kind: made.kind,
          provider: 'anthropic',
          state: 'active',
          dir: `/profiles/${profileId}`,
          secretRef: null,
          noticeAcceptedAt: null,
          createdAt: 0,
          updatedAt: 0,
          removedAt: null,
        },
        hasSecret: false,
        secretBackend: null,
        login: 'logged_out',
        notice: null,
      });
    }
    if (method === 'GET' && /^\/v1\/setup\/models\/[^/]+\/[^/]+$/.test(path)) {
      // Not in `calls`: the order of `calls` is the one of the run (the tests above compare it).
      this.modelReads.push(path);
      return this.models === undefined
        ? Response.json({ code: 'not_found', message: 'no models' }, { status: 404 })
        : Response.json(this.models);
    }
    if (method === 'POST' && path === '/v1/setup/add_account/start') {
      this.calls.push('add_account:start');
      return Response.json(accountRunView('account', []));
    }
    if (method === 'POST' && path === `/v1/setup/${ACCOUNT_RUN}/step`) {
      const submission = body as SetupStepSubmission;
      this.calls.push(`add_account:${submission.step}`);
      this.registered.push(body);
      if (submission.step === 'account') {
        return Response.json(
          accountRunView('executors', [
            {
              step: 'account',
              input: { profileId: submission.input.profileId },
              output: {
                profile: {
                  profileId: submission.input.profileId,
                  client: 'claude-code',
                  kind: 'token_plan',
                  state: 'active',
                  hasSecret: false,
                  login: 'logged_in',
                  usable: true,
                },
                discovered: [accountExecutor('gpt-a-high', submission.input.profileId, 'high')],
                notes: [],
              },
            },
          ]),
        );
      }
      return Response.json(accountRunView('review', []));
    }
    if (method === 'POST' && path === `/v1/setup/${ACCOUNT_RUN}/confirm`) {
      this.calls.push('add_account:confirm');
      return Response.json({
        ...accountRunView('review', []),
        state: 'confirmed',
        prompt: null,
        result: { preset: null, executors: ['gpt-a-high', 'gpt-a-low'], written: [] },
        finishedAt: 0,
      });
    }
    if (method === 'POST' && path === `/v1/setup/${ACCOUNT_RUN}/cancel`) {
      this.calls.push('add_account:cancel');
      return Response.json({ ...accountRunView('review', []), state: 'cancelled', prompt: null });
    }
    return undefined;
  }
}

const ACCOUNT_RUN = 'SR9';

function accountExecutor(id: string, profileId: string, effort: string): SetupExecutor {
  return {
    id,
    profileId,
    model: 'gpt-a',
    alias: 'gpt-a',
    effort,
    provider: 'anthropic',
    source: 'discovered',
    presetExpand: true,
    local: null,
  };
}

/** A run of the flow `add_account`, as the daemon says it (it must pass the schema of the client). */
function accountRunView(
  step: 'account' | 'executors' | 'review',
  done: SetupDoneStep[],
): SetupRunView {
  const prompts: Record<typeof step, SetupRunView['prompt']> = {
    account: { step: 'account', profiles: [] },
    executors: {
      step: 'executors',
      apiProfiles: [],
      suggestedBudget: { dailyUsd: 5, monthlyUsd: 50 },
    },
    review: {
      step: 'review',
      plan: {
        ...DEFAULT_PLAN,
        flow: 'add_account',
        preset: null,
        executors: [accountExecutor('gpt-a-low', 'claude-code/extra', 'low')],
      },
    },
  };
  return {
    id: ACCOUNT_RUN,
    flow: 'add_account',
    state: 'active',
    step,
    steps: ['account', 'executors', 'review'],
    done,
    prompt: prompts[step],
    result: null,
    createdAt: 0,
    updatedAt: 0,
    finishedAt: null,
  };
}

function accountModel(id: string, extra: Partial<SetupModel> = {}): SetupModel {
  return {
    id,
    name: null,
    family: null,
    efforts: ['low', 'medium', 'high'],
    local: false,
    contextWindow: null,
    floating: null,
    preset: [],
    registered: [],
    ...extra,
  };
}

function modelsOfAccount(profileId: string): SetupModels {
  return {
    profileId,
    kind: 'token_plan',
    login: 'logged_in',
    preset: 'balanced',
    catalog: 'listed',
    reason: null,
    models: [
      accountModel('gpt-a', { preset: [{ id: 'gpt-a-high', effort: 'high' }] }),
      accountModel('gpt-b'),
    ],
    notes: [],
  };
}

function seeded(config: Record<string, unknown> = {}): {
  daemon: FakeDaemon;
  routes: FakeSetupRoutes;
} {
  const daemon = new FakeDaemon();
  daemon.head = 5;
  daemon.scenarios = [fakeScenario('S1', { name: 'Loja', updatedAt: 3 })];
  daemon.config = config;
  const routes = new FakeSetupRoutes().attach(daemon);
  return { daemon, routes };
}

async function idle(ticks: number): Promise<void> {
  for (let tick = 0; tick < ticks; tick += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    });
  }
}

async function mountApi(daemon: FakeDaemon): Promise<HTMLElement> {
  app = await mountApp({ locale: 'pt-BR', session: createTestSession(daemon.fetch) });
  const { container } = app;
  await settle(() => names(container).includes('Loja'), 'the scenarios');
  await settle(
    () => daemon.requests.some((request) => request.path === '/v1/events'),
    'the stream',
  );
  await settle(
    () => daemon.requests.some((request) => request.path === '/v1/config'),
    'the configuration',
  );
  // The keys are read from the answer: give the page a moment to take them.
  await idle(3);
  return container;
}

function scenarioRequests(daemon: FakeDaemon): readonly Headers[] {
  return daemon.requests
    .filter((request) => request.method === 'POST' && request.path === '/v1/scenarios')
    .map((request) => request.headers);
}

describe('the new project in the api data mode', () => {
  it('opens the folder with an Idempotency-Key and the git start of the default mode', async () => {
    const { daemon, routes } = seeded({ web: { setup: { first_run: 'manual' } } });
    const container = await mountApi(daemon);
    // The folders offered are the ones of the scenarios of the daemon.
    click(plus(container));
    expect(
      [...container.querySelectorAll('#project-ovl .tree button.tr')].map((n) => n.textContent),
    ).toContain('▸/work/S1');

    await chooseFolder(container, '/home/dev/projetos/site-novo');
    submitProject(container);
    await settle(() => names(container).includes('site-novo'), 'the new project');
    expect(container.querySelector('#project-ovl')).toBeNull();
    expect(routes.scenarioBodies).toEqual([
      {
        type: 'project',
        repo: '/home/dev/projetos/site-novo',
        name: 'site-novo',
        init: 'empty_repo',
      },
    ]);
    const headers = scenarioRequests(daemon);
    expect(headers.length).toBe(1);
    expect(headers[0]?.get('idempotency-key')).toMatch(/\S+/);
    expect(query(container, '.keys-note').textContent).toBe('Projeto site-novo aberto.');
  });

  it('sends no init when the person turns the git switch off', async () => {
    const { daemon, routes } = seeded({ web: { setup: { first_run: 'manual' } } });
    const container = await mountApi(daemon);
    newProjectKey();
    await chooseFolder(container, '/home/dev/projetos/site-novo');
    click(query(container, '#project-ovl [role="switch"]'));
    typeInto(query(container, '#project-ovl .form input'), 'Meu site');
    submitProject(container);
    await settle(() => names(container).includes('Meu site'), 'the new project');
    expect(routes.scenarioBodies).toEqual([
      { type: 'project', repo: '/home/dev/projetos/site-novo', name: 'Meu site' },
    ]);
  });

  it('follows web.setup.git_init: never (no switch, nothing started)', async () => {
    const { daemon, routes } = seeded({
      web: { setup: { git_init: 'never', first_run: 'manual' } },
    });
    const container = await mountApi(daemon);
    click(plus(container));
    await chooseFolder(container, '/home/dev/projetos/site-novo');
    expect(container.querySelector('#project-ovl [role="switch"]')).toBeNull();
    expect(query(container, '#project-ovl .kv').textContent).toContain('web.setup.git_init: never');
    submitProject(container);
    await settle(() => routes.scenarioBodies.length === 1, 'the scenario to be asked');
    expect(routes.scenarioBodies[0]).not.toHaveProperty('init');
  });

  it('follows web.setup.git_init: always (no switch, the repository is started)', async () => {
    const { daemon, routes } = seeded({
      web: { setup: { git_init: 'always', first_run: 'manual' } },
    });
    const container = await mountApi(daemon);
    click(plus(container));
    await chooseFolder(container, '/home/dev/projetos/site-novo');
    expect(container.querySelector('#project-ovl [role="switch"]')).toBeNull();
    submitProject(container);
    await settle(() => routes.scenarioBodies.length === 1, 'the scenario to be asked');
    expect(routes.scenarioBodies[0]).toHaveProperty('init', 'empty_repo');
  });

  it('says what the daemon answered when it refuses the project', async () => {
    const { daemon, routes } = seeded({ web: { setup: { first_run: 'manual' } } });
    daemon.routes.unshift((call) =>
      call.method === 'POST' && call.url.pathname === '/v1/scenarios'
        ? Response.json(
            apiError('invalid_input', 'a folder with no git', {
              reason: 'needs_init',
              choices: ['empty_repo', 'empty_commit'],
              state: 'files',
            }),
            { status: 400 },
          )
        : undefined,
    );
    const container = await mountApi(daemon);
    click(plus(container));
    await chooseFolder(container, '/home/dev/projetos/loja-api');
    submitProject(container);
    await settle(
      () => container.querySelector('#project-ovl .dlg-b .note.err') !== null,
      'the error',
    );
    expect(query(container, '#project-ovl .dlg-b .note.err').textContent).toContain(
      'O daemon quer saber o que fazer com esta pasta sem git',
    );
    expect(container.querySelector('#project-ovl')).not.toBeNull();
    expect(routes.scenarioBodies).toEqual([]);
  });
});

describe('the setup assistant in the api data mode', () => {
  it('opens by itself when the daemon says a first run is needed', async () => {
    const { daemon } = seeded();
    const container = await mountApi(daemon);
    await settle(() => container.querySelector('#wiz-ovl .cli-row') !== null, 'the assistant');
    expect(currentStep(container)).toBe('Detectar');
    expect(container.querySelector('#wiz-ovl .cli-row b')?.textContent).toBe('claude-code');
  });

  it('does not open by itself with web.setup.first_run: manual', async () => {
    const { daemon } = seeded({ web: { setup: { first_run: 'manual' } } });
    const container = await mountApi(daemon);
    // Let the page settle: the key was read, so the overview would have been asked by now.
    await idle(5);
    expect(daemon.requests.some((request) => request.path === '/v1/setup')).toBe(false);
    expect(container.querySelector('#wiz-ovl')).toBeNull();
    // The palette still opens it.
    openPalette();
    click(query(container, '#pal-l [data-id="setup:wizard"]'));
    await settle(() => container.querySelector('#wiz-ovl .cli-row') !== null, 'the assistant');
  });

  it('does not open when no first run is needed', async () => {
    const { daemon, routes } = seeded();
    routes.firstRunNeeded = false;
    const container = await mountApi(daemon);
    await settle(
      () => daemon.requests.some((request) => request.path === '/v1/setup'),
      'the overview',
    );
    await idle(3);
    expect(container.querySelector('#wiz-ovl')).toBeNull();
  });

  it('goes from the login on the stream to the project, and confirms after the project is open', async () => {
    const { daemon, routes } = seeded();
    const container = await mountApi(daemon);
    await settle(() => container.querySelector('#wiz-ovl .cli-row') !== null, 'the assistant');
    const wizard = query(container, '#wiz-ovl');

    next(container);
    expect(currentStep(container)).toBe('Contas');
    // The API account has no login button: it needs a key in the vault.
    const rows = [...wizard.querySelectorAll('.cli-row')];
    expect(rows.length).toBe(2);
    expect(rows[1]?.querySelector('button')).toBeNull();
    expect(rows[1]?.textContent).toContain('Falta a chave de API no cofre');

    click(query(wizard, '.cli-row button.btn.sm'));
    await settle(() => wizard.querySelector('.lgn input') !== null, 'the login box');
    expect(wizard.querySelector('button')).not.toBeNull();
    // The page is not simulated: no button says the login ended.
    expect(
      [...wizard.querySelectorAll('button')].some((b) => b.textContent.startsWith('Simular')),
    ).toBe(false);
    typeInto(query(wizard, '.lgn input'), 'abc-123');
    click(buttonWith(wizard, 'Confirmar código'));
    await settle(() => routes.codes.length === 1, 'the code');
    expect(routes.codes).toEqual(['abc-123']);
    // Still waiting: only the stream says it worked.
    expect((query(container, '#wiz-next') as HTMLButtonElement).disabled).toBe(true);

    daemon.push(
      fakeEvent(6, 'profile.login.completed', {
        profileId: 'claude-code/main',
        mode: 'browser',
        durationMs: 12,
      }),
    );
    await settle(
      () => !(query(container, '#wiz-next') as HTMLButtonElement).disabled,
      'the login to end',
    );
    expect(wizard.textContent).toContain('login válido');

    next(container);
    await chooseFolder(container, '/home/dev/projetos/site-novo');
    next(container);
    await waitForStep(container, 'Preset');
    click(buttonWith(wizard, 'Qualidade'));
    next(container);
    await waitForStep(container, 'Confirmar');
    expect(wizard.querySelector('.ckl')?.textContent).toContain('com git init');

    next(container);
    await settle(() => container.querySelector('#wiz-ovl') === null, 'the assistant to close');

    // The answers, in order: the project is opened before the run is confirmed.
    expect(routes.calls).toEqual([
      'start',
      'login:claude-code/main',
      'submit:detect',
      'submit:preset',
      'submit:executors',
      'scenario',
      'confirm',
    ]);
    expect(routes.submitted).toEqual([
      { step: 'detect', input: { accounts: ['claude-code/main'] } },
      { step: 'preset', input: { preset: 'quality' } },
      { step: 'executors', input: { executors: [], budgets: [], exclude: [], roles: [] } },
    ]);
    expect(routes.scenarioBodies).toEqual([
      {
        type: 'project',
        repo: '/home/dev/projetos/site-novo',
        name: 'site-novo',
        init: 'empty_repo',
      },
    ]);
    expect(scenarioRequests(daemon)[0]?.get('idempotency-key')).toMatch(/\S+/);
    await settle(() => names(container).includes('site-novo'), 'the new project in the side bar');
  });

  it('says why a login failed and keeps the account shut', async () => {
    const { daemon } = seeded();
    const container = await mountApi(daemon);
    await settle(() => container.querySelector('#wiz-ovl .cli-row') !== null, 'the assistant');
    const wizard = query(container, '#wiz-ovl');
    next(container);
    click(query(wizard, '.cli-row button.btn.sm'));
    await settle(() => wizard.querySelector('.lgn input') !== null, 'the login box');
    daemon.push(
      fakeEvent(6, 'profile.login.failed', {
        profileId: 'claude-code/main',
        mode: 'browser',
        reason: 'refused',
        durationMs: 12,
      }),
    );
    await settle(() => wizard.querySelector('.note.err') !== null, 'the failure');
    expect(query(wizard, '.note.err').textContent).toBe(
      'O login de claude-code/main não deu certo (refused).',
    );
    expect(wizard.querySelector('.lgn')).toBeNull();
    expect((query(container, '#wiz-next') as HTMLButtonElement).disabled).toBe(true);
  });

  it('brings the run back when the person goes back from the preset', async () => {
    const { daemon, routes } = seeded();
    const container = await mountApi(daemon);
    await settle(() => container.querySelector('#wiz-ovl .cli-row') !== null, 'the assistant');
    const wizard = query(container, '#wiz-ovl');
    next(container);
    click(query(wizard, '.cli-row button.btn.sm'));
    await settle(() => wizard.querySelector('.lgn input') !== null, 'the login box');
    daemon.push(
      fakeEvent(6, 'profile.login.completed', {
        profileId: 'claude-code/main',
        mode: 'browser',
        durationMs: 1,
      }),
    );
    await settle(
      () => !(query(container, '#wiz-next') as HTMLButtonElement).disabled,
      'the login to end',
    );
    next(container);
    await chooseFolder(container, '/home/dev/projetos/loja-api');
    next(container);
    await waitForStep(container, 'Preset');
    click(query(container, '#wiz-back'));
    await waitForStep(container, 'Projeto');
    expect(routes.calls.at(-1)).toBe('back');
    expect(routes.step).toBe('detect');
  });

  /** Brings the assistant to the step Projeto with the account logged in on the stream. */
  async function reachProjectApi(daemon: FakeDaemon, container: HTMLElement): Promise<HTMLElement> {
    await settle(() => container.querySelector('#wiz-ovl .cli-row') !== null, 'the assistant');
    const wizard = query(container, '#wiz-ovl');
    next(container);
    click(query(wizard, '.cli-row button.btn.sm'));
    await settle(() => wizard.querySelector('.lgn input') !== null, 'the login box');
    daemon.push(
      fakeEvent(6, 'profile.login.completed', {
        profileId: 'claude-code/main',
        mode: 'browser',
        durationMs: 1,
      }),
    );
    await settle(
      () => !(query(container, '#wiz-next') as HTMLButtonElement).disabled,
      'the login to end',
    );
    next(container);
    expect(currentStep(container)).toBe('Projeto');
    return wizard;
  }

  it('skips the project with web.setup.project: optional: confirms the run and opens nothing', async () => {
    const { daemon, routes } = seeded({ web: { setup: { project: 'optional' } } });
    const container = await mountApi(daemon);
    const wizard = await reachProjectApi(daemon, container);
    expect((query(container, '#wiz-next') as HTMLButtonElement).disabled).toBe(true);
    click(query(container, '#wiz-skip'));
    await waitForStep(container, 'Preset');
    next(container);
    await waitForStep(container, 'Confirmar');
    expect(wizard.querySelector('.ckl')?.textContent).toContain('sem projeto');
    next(container);
    await settle(() => container.querySelector('#wiz-ovl') === null, 'the assistant to close');
    expect(routes.calls).toEqual([
      'start',
      'login:claude-code/main',
      'submit:detect',
      'submit:preset',
      'submit:executors',
      'confirm',
    ]);
    expect(routes.scenarioBodies).toEqual([]);
    expect(query(container, '.keys-note').textContent).toBe(
      'Configuração concluída. Abra um projeto quando quiser.',
    );
  });

  it('shows the review as a table per role and folds the models out of reach (N447)', async () => {
    const { daemon, routes } = seeded({ web: { setup: { project: 'optional' } } });
    routes.plan = {
      flow: 'first_run',
      preset: 'balanced',
      roles: [
        {
          role: 'author',
          executors: ['claude-opus-high@claude-code/main', 'codex-sol-medium@codex/api'],
          whenExhausted: 'next',
        },
        {
          role: 'reviewer',
          executors: ['claude-opus-low@claude-code/main'],
          whenExhausted: 'next',
        },
      ],
      executors: [
        {
          id: 'claude-opus-high@claude-code/main',
          profileId: 'claude-code/main',
          model: 'claude-opus-4-8',
          alias: 'claude-opus',
          effort: 'high',
          provider: 'anthropic',
          source: 'discovered',
          presetExpand: true,
          local: null,
        },
      ],
      budgets: [],
      writes: ['roles.preset'],
      notes: [
        {
          severity: 'warning',
          code: 'no_account',
          role: 'reviewer',
          head: 'codex-sol-high',
          preset: 'balanced',
          reason: 'no_account',
          message: 'English text kept for the log: reviewer, codex-sol-high',
        },
        {
          severity: 'warning',
          code: 'no_account',
          role: 'author',
          head: 'minimax-m2-high',
          preset: 'balanced',
          reason: 'no_account',
          message: 'English text kept for the log: author, minimax-m2-high',
        },
        {
          severity: 'warning',
          code: 'no_account',
          role: 'author',
          head: 'claude-sonnet-medium',
          preset: 'balanced',
          reason: 'expand_off',
          message: 'English text kept for the log: author, claude-sonnet-medium',
        },
        {
          severity: 'warning',
          code: 'effort_not_accepted',
          role: 'author',
          message: 'The effort does not fit this model.',
        },
      ],
    };
    const container = await mountApi(daemon);
    const wizard = await reachProjectApi(daemon, container);
    click(query(container, '#wiz-skip'));
    await waitForStep(container, 'Preset');
    next(container);
    await waitForStep(container, 'Confirmar');

    // One table, a body per role, in the order of the plan.
    const bodies = [...wizard.querySelectorAll('table.rev-roles tbody')];
    expect(bodies.map((body) => body.getAttribute('data-role'))).toEqual(['author', 'reviewer']);
    expect(
      [...wizard.querySelectorAll('table.rev-roles thead th')].map((cell) => cell.textContent),
    ).toEqual(['Papel', 'Executor', 'Modelo', 'Esforço', 'Conta']);
    const rows = [...(bodies[0]?.querySelectorAll('tr') ?? [])];
    expect(rows).toHaveLength(2);
    // The role is the first cell of the first row only; the others: client, model, effort, account.
    const first = [...(rows[0]?.querySelectorAll('td') ?? [])].map((cell) => cell.textContent);
    expect(first).toHaveLength(5);
    expect(first.slice(1)).toEqual(['Claude Code', 'claude-opus', 'alto', 'main']);
    const second = [...(rows[1]?.querySelectorAll('td') ?? [])].map((cell) => cell.textContent);
    expect(second).toEqual(['Codex', 'codex-sol', 'médio', 'api']);

    // The models out of reach: folded, with the count, grouped by role, in Portuguese.
    const out = query(wizard, 'details.rev-out') as HTMLDetailsElement;
    expect(out.open).toBe(false);
    expect(query(out, 'summary').textContent).toBe('Fora do alcance (3)');
    expect(out.textContent).toContain('cadastrar uma conta do provedor');
    expect(out.textContent).toContain('preset_expand: false');
    const groups = [...out.querySelectorAll('.rev-out-role')];
    expect(groups.map((group) => group.getAttribute('data-role'))).toEqual(['author', 'reviewer']);
    expect([...(groups[0]?.querySelectorAll('li') ?? [])].map((li) => li.textContent)).toEqual([
      'minimax-m2 · alto',
      'claude-sonnet · médioexpansão desligada',
    ]);
    expect([...(groups[1]?.querySelectorAll('li') ?? [])].map((li) => li.textContent)).toEqual([
      'codex-sol · alto',
    ]);
    // The raw English text of the models never shows; the other note stays as it came, in one box.
    expect(wizard.textContent).not.toContain('English text kept for the log');
    const boxes = [...wizard.querySelectorAll('.note.warn')];
    expect(boxes).toHaveLength(1);
    expect(boxes[0]?.textContent).toBe('The effort does not fit this model.');
  });

  it('edits a role on the page Confirmar and writes it only on Confirmar (N448)', async () => {
    const { daemon, routes } = seeded({
      web: { setup: { project: 'optional' }, roles: { add_accounts: 'all' } },
    });
    routes.plan = {
      ...DEFAULT_PLAN,
      roles: [
        { role: 'author', executors: ['claude-opus-high@claude-code/main'], whenExhausted: 'next' },
      ],
      executors: [
        {
          id: 'claude-opus-high@claude-code/main',
          profileId: 'claude-code/main',
          model: 'claude-opus-4-8',
          alias: 'claude-opus',
          effort: 'high',
          provider: 'anthropic',
          source: 'discovered',
          presetExpand: true,
          local: null,
        },
      ],
    };
    const container = await mountApi(daemon);
    const wizard = await reachProjectApi(daemon, container);
    click(query(container, '#wiz-skip'));
    await waitForStep(container, 'Preset');
    next(container);
    await waitForStep(container, 'Confirmar');

    const callsBeforeEdit = [...routes.calls];
    const author = query(wizard, 'tbody[data-role="author"]');
    click(query(author, '.rev-edit'));
    click(query(author, '.re-add'));
    await settle(() => author.querySelector('select.re-account') !== null, 'the accounts');
    const account = query(author, 'select.re-account') as HTMLSelectElement;
    act(() => {
      account.value = 'codex/api';
      account.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle(() => author.querySelector('select.re-model') !== null, 'the models');
    const model = query(author, 'select.re-model') as HTMLSelectElement;
    act(() => {
      model.value = 'gpt-c';
      model.dispatchEvent(new Event('change', { bubbles: true }));
    });
    click(query(author, '.re-confirm'));
    expect(query(author, '.badge.warn').textContent).toBe('editado');
    expect([...author.querySelectorAll('.re-id')].map((one) => one.textContent)).toEqual([
      'claude-opus-high@claude-code/main',
      'gpt-c-medium@codex/api',
    ]);
    // Nothing went to the daemon with the edit: the plan is still the one of the review.
    expect(routes.calls).toEqual(callsBeforeEdit);

    next(container);
    await settle(() => container.querySelector('#wiz-ovl') === null, 'the assistant to close');
    expect(routes.calls.slice(-3)).toEqual(['back', 'submit:executors', 'confirm']);
    expect(routes.submitted.at(-1)).toEqual({
      step: 'executors',
      input: {
        executors: [
          { profileId: 'codex/api', model: 'gpt-c', effort: 'medium', presetExpand: false },
        ],
        budgets: [],
        exclude: [],
        roles: [],
        roleLists: [
          {
            role: 'author',
            executors: [{ executorId: 'claude-opus-high@claude-code/main' }, { request: 0 }],
          },
        ],
      },
    });
  });

  it('has no Pular with web.setup.project: required, and the step stays as it was', async () => {
    const { daemon, routes } = seeded({ web: { setup: { project: 'required' } } });
    const container = await mountApi(daemon);
    const wizard = await reachProjectApi(daemon, container);
    expect(container.querySelector('#wiz-skip')).toBeNull();
    expect((query(container, '#wiz-next') as HTMLButtonElement).disabled).toBe(true);
    expect(wizard.textContent).toContain('Escolha a pasta do projeto para continuar.');
    await chooseFolder(container, '/home/dev/projetos/loja-api');
    next(container);
    await waitForStep(container, 'Preset');
    next(container);
    await waitForStep(container, 'Confirmar');
    expect(wizard.querySelector('.ckl')?.textContent).not.toContain('sem projeto');
    next(container);
    await settle(() => container.querySelector('#wiz-ovl') === null, 'the assistant to close');
    expect(routes.calls.slice(-2)).toEqual(['scenario', 'confirm']);
    expect(query(container, '.keys-note').textContent).toBe('Projeto loja-api aberto.');
  });
});

// ---- the step Contas: the account is added inside the assistant (N444, issue #628) -----------------------

describe('the step Contas registers the account inside the assistant (N444)', () => {
  const NEW_ACCOUNT = 'claude-code/extra';

  async function reachAccounts(container: HTMLElement): Promise<HTMLElement> {
    await settle(() => container.querySelector('#wiz-ovl .cli-row') !== null, 'the assistant');
    next(container);
    await waitForStep(container, 'Contas');
    return query(container, '#wiz-ovl');
  }

  /** Opens the form, writes the name and sends it: the account is added and its login starts. */
  async function addAccount(wizard: HTMLElement, routes: FakeSetupRoutes): Promise<void> {
    click(buttonWith(wizard, 'Nova assinatura'));
    await settle(() => wizard.querySelector('.form input[type="text"]') !== null, 'the form');
    typeInto(query(wizard, '.form input[type="text"]'), 'extra');
    click(buttonWith(wizard, 'Adicionar conta'));
    await settle(() => routes.profileBodies.length === 1, 'the account to be sent');
  }

  it('creates the subscription in the step, with the modal still open, and shows the new account', async () => {
    const { daemon, routes } = seeded();
    const container = await mountApi(daemon);
    const wizard = await reachAccounts(container);
    expect(wizard.querySelectorAll('.cli-row')).toHaveLength(2);

    await addAccount(wizard, routes);
    expect(routes.profileBodies[0]).toMatchObject({
      client: 'claude-code',
      name: 'extra',
      kind: 'token_plan',
    });
    // The detection is read again: the new account is in the list, and the assistant did not close.
    await settle(() => wizard.textContent.includes(NEW_ACCOUNT), 'the new account');
    expect(wizard.querySelectorAll('.cli-row')).toHaveLength(3);
    expect(container.querySelector('#wiz-ovl')).not.toBeNull();
    expect(currentStep(container)).toBe('Contas');
    // The form is closed and the login of the new account is open, in its row.
    expect(wizard.querySelector('.form')).toBeNull();
    await settle(() => wizard.querySelector('.lgn') !== null, 'the login box');
    expect(routes.calls).toContain(`login:${NEW_ACCOUNT}`);
  });

  it('logs in, opens the list of models with the efforts of the preset and saves two efforts', async () => {
    const { daemon, routes } = seeded();
    routes.models = modelsOfAccount(NEW_ACCOUNT);
    const container = await mountApi(daemon);
    const wizard = await reachAccounts(container);
    await addAccount(wizard, routes);
    await settle(() => wizard.querySelector('.lgn') !== null, 'the login box');
    // The list does not open before the login ends.
    expect(wizard.querySelector('.modelpick')).toBeNull();

    daemon.push(
      fakeEvent(6, 'profile.login.completed', {
        profileId: NEW_ACCOUNT,
        mode: 'browser',
        durationMs: 12,
      }),
    );
    await settle(() => wizard.querySelector('.modelpick') !== null, 'the list of models');
    expect(wizard.querySelector('.lgn')).toBeNull();
    expect(routes.modelReads).toHaveLength(1);
    // The account is ready now: the step can go on, and the modal is still open.
    expect((query(container, '#wiz-next') as HTMLButtonElement).disabled).toBe(false);

    const rowOf = (id: string): HTMLElement => {
      const row = [...wizard.querySelectorAll<HTMLElement>('.modelpick .mp-row')].find(
        (one) => one.querySelector('label b')?.textContent === id,
      );
      if (row === undefined) throw new Error(`No row for ${id}`);
      return row;
    };
    const chips = (id: string): { text: string; on: boolean }[] =>
      [...rowOf(id).querySelectorAll('.mp-efforts button')].map((chip) => ({
        text: chip.textContent.trim(),
        on: chip.getAttribute('aria-pressed') === 'true',
      }));
    // The model of the preset starts checked, with the effort of the preset marked.
    expect(chips('gpt-a')).toEqual([
      { text: 'baixo', on: false },
      { text: 'médio', on: false },
      { text: 'alto', on: true },
    ]);
    // Another effort is marked: more than one makes more than one Executor.
    click(buttonWith(rowOf('gpt-a'), 'baixo'));
    expect(chips('gpt-a').map((chip) => chip.on)).toEqual([true, false, true]);

    click(buttonWith(wizard, 'Gravar como Executores'));
    try {
      await settle(
        () => routes.calls.includes('add_account:confirm'),
        'the Executors to be written',
      );
    } catch (error) {
      throw new Error(
        `${String(error)} [calls: ${routes.calls.join(',')}] [page: ${wizard.textContent.slice(-500)}]`,
        { cause: error },
      );
    }
    const executorsStep = routes.registered.find(
      (body) => (body as { step: string }).step === 'executors',
    ) as { input: { executors: { profileId: string; model: string; effort?: string }[] } };
    expect(executorsStep.input.executors).toEqual([
      expect.objectContaining({ profileId: NEW_ACCOUNT, model: 'gpt-a', effort: 'low' }),
    ]);
    // The list closes, the modal stays open at the same step and the new account stays in the list.
    await settle(() => wizard.querySelector('.modelpick') === null, 'the list to close');
    expect(container.querySelector('#wiz-ovl')).not.toBeNull();
    expect(currentStep(container)).toBe('Contas');
    expect(wizard.textContent).toContain(NEW_ACCOUNT);
    expect(wizard.textContent).toContain('login válido');
  });

  it('keeps the Settings tab as a secondary option and says that the assistant closes', async () => {
    const { daemon } = seeded();
    const container = await mountApi(daemon);
    const wizard = await reachAccounts(container);
    expect(wizard.textContent).toContain('Abrir as Configurações fecha este assistente');
    expect(buttonWith(wizard, 'Abrir as Configurações')).toBeDefined();
  });
});
