// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  click,
  createTestSession,
  FakeDaemon,
  fakeScenario,
  keydown,
  mountApp,
  query,
  settle,
  type MountedApp,
} from '../test-support.js';

/**
 * The keymap of the web (P10 of docs/32) in the page: the keys, the palette, the shortcuts tab, the
 * address of the scenario and the scenario actions over the fake daemon. Nothing real runs.
 */

let app: MountedApp | undefined;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

const CTRL = { ctrlKey: true } as const;

/** The key of the physical key `code`, with the modifiers (the page reads `code` for symbols). */
function press(key: string, code: string, modifiers: KeyboardEventInit = CTRL): void {
  keydown({ key, code, ...modifiers });
}

function selectedName(container: HTMLElement): string | undefined {
  return container.querySelector('[data-sec="cen"] .item.on .nm > div')?.textContent;
}

function activeTab(container: HTMLElement): string | null {
  return query(container, '.wtab.on').getAttribute('data-tab');
}

function palette(container: HTMLElement): HTMLElement {
  return query(container, '#ovl');
}

describe('the keys in the window of the desktop (P3 of Phase 13)', () => {
  it('keeps the keymap of the web without `surface=desktop`: Ctrl+Tab does nothing', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    expect(selectedName(container)).toBe('loja-api');
    press('Tab', 'Tab');
    expect(selectedName(container)).toBe('loja-api');
  });

  it('follows the keymap of the desktop with `?surface=desktop`: Ctrl+Tab walks the scenarios', async () => {
    window.history.replaceState(null, '', '/?surface=desktop');
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    expect(selectedName(container)).toBe('loja-api');
    press('Tab', 'Tab');
    expect(selectedName(container)).toBe('relatorio-mensal');
    press('Tab', 'Tab', { ctrlKey: true, shiftKey: true });
    expect(selectedName(container)).toBe('loja-api');
    // The actions of the system (zoom, reload, quit) belong to the menu of the shell, not to the page.
    press('k', 'KeyK');
    const ids = [...container.querySelectorAll<HTMLElement>('#pal-l .pal-i')].map(
      (row) => row.dataset.id ?? '',
    );
    expect(ids).toContain('tabs.open.settings');
    expect(ids.filter((id) => id.startsWith('window.') || id.startsWith('edit.'))).toEqual([]);
    expect(ids).not.toContain('app.quit');
  });

  it('keeps the surface of the session when the address loses the parameter', async () => {
    sessionStorage.setItem('otheater.web.surface', 'desktop');
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    press('Tab', 'Tab');
    expect(selectedName(container)).toBe('relatorio-mensal');
  });
});

describe('the copy of the link of a scenario (Phase 13, P6b)', () => {
  let written: string[] = [];

  beforeEach(() => {
    written = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => {
          written.push(text);
          return Promise.resolve();
        },
      },
    });
  });

  const copy = (): void => {
    press('l', 'KeyL', { ctrlKey: true, altKey: true });
  };

  it('copies the address of the page in the browser', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    copy();
    await settle(() => written.length === 1, 'the link to be copied');
    expect(written[0]).toMatch(/^http.*#\/s\/loja-api$/);
  });

  it('copies the otheater:// link inside the app', async () => {
    window.history.replaceState(null, '', '/?surface=desktop');
    app = await mountApp({ locale: 'pt-BR' });
    copy();
    await settle(() => written.length === 1, 'the link to be copied');
    expect(written).toEqual(['otheater://scenario/loja-api']);
  });

  it('keeps the address of the page inside the app when the daemon says app.deep_link: off', async () => {
    window.history.replaceState(null, '', '/?surface=desktop');
    const daemon = new FakeDaemon();
    daemon.config = { app: { deep_link: 'off' } };
    daemon.head = 5;
    daemon.scenarios = [fakeScenario('loja-api', { name: 'Loja', updatedAt: 3 })];
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const { container } = app;
    await settle(
      () => container.querySelectorAll('[data-sec="cen"] .item .nm > div').length === 1,
      'the scenarios',
    );
    click(query(container, '[data-sec="cen"] .item'));
    // The settings come with the first answer of the daemon: wait for it, then copy.
    await new Promise((resolve) => setTimeout(resolve, 50));
    copy();
    await settle(() => written.length === 1, 'the link to be copied');
    expect(written[0]).toMatch(/^http.*#\/s\/loja-api$/);
  });
});

describe('the keys in the sample data mode', () => {
  it('opens and closes the palette with Ctrl+K and lists the screens and the commands of the mockup', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    expect(palette(container).classList.contains('on')).toBe(false);
    press('k', 'KeyK');
    expect(palette(container).classList.contains('on')).toBe(true);
    const ids = [...container.querySelectorAll<HTMLElement>('#pal-l .pal-i')].map(
      (row) => row.dataset.id ?? '',
    );
    expect(ids).toContain('tabs.open.settings');
    expect(ids).toContain('layout.toggleSidebar');
    expect(ids).toContain('setup:wizard');
    // The nine "go to" lines would only repeat the scenarios.
    expect(ids.filter((id) => id.startsWith('scenarios.go'))).toEqual([]);
    press('k', 'KeyK');
    expect(palette(container).classList.contains('on')).toBe(false);
  });

  it('opens the palette from the magnifier of the chat head', async () => {
    app = await mountApp({ locale: 'en' });
    const { container } = app;
    click(query(container, '#pal-open'));
    expect(palette(container).classList.contains('on')).toBe(true);
    expect(query(container, '#pal-open').getAttribute('title')).toBe('Command palette (Ctrl+K)');
  });

  it('opens the shortcuts tab with Ctrl+/ and with F1', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    press('/', 'Slash');
    expect(activeTab(container)).toBe('shortcuts');
    click(query(container, '.wtab[data-tab="overview"]'));
    expect(activeTab(container)).toBe('overview');
    keydown({ key: 'F1', code: 'F1' });
    expect(activeTab(container)).toBe('shortcuts');
    expect(container.querySelectorAll('#k-out tr[data-action]').length).toBeGreaterThan(10);
  });

  it('opens the tabs the claude keymap names', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    press(',', 'Comma');
    expect(activeTab(container)).toBe('settings');
    press('F', 'KeyF', { ctrlKey: true, shiftKey: true });
    expect(activeTab(container)).toBe('files');
    press('n', 'KeyN', { ctrlKey: true, altKey: true });
    expect(activeTab(container)).toBe('overview');
  });

  it('walks the scenarios with the next and previous keys and with the numbers, and writes the address', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    expect(selectedName(container)).toBe('loja-api');
    press(']', 'BracketRight', { ctrlKey: true, shiftKey: true });
    expect(selectedName(container)).toBe('relatorio-mensal');
    expect(window.location.hash).toBe('#/s/relatorio-mensal');
    press('[', 'BracketLeft', { ctrlKey: true, shiftKey: true });
    expect(selectedName(container)).toBe('loja-api');
    press('3', 'Digit3');
    expect(selectedName(container)).toBe('app-mobile');
    press('9', 'Digit9');
    expect(selectedName(container)).toBe('app-mobile');
  });

  it('searches the scenarios with Ctrl+Shift+K and goes to the one chosen', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    press('K', 'KeyK', { ctrlKey: true, shiftKey: true });
    const rows = [...container.querySelectorAll<HTMLElement>('#pal-l .pal-i')];
    expect(rows.length).toBe(5);
    expect(rows.every((row) => row.dataset.id?.startsWith('scenario:'))).toBe(true);
    click(query(container, '#pal-l [data-id="scenario:pesquisa-acp"]'));
    expect(selectedName(container)).toBe('pesquisa-acp');
    expect(palette(container).classList.contains('on')).toBe(false);
  });

  it('opens the rename dialog on the selected scenario and closes it with Esc', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    press('r', 'KeyR', { ctrlKey: true, altKey: true });
    const input = query(container, '#rename-name') as HTMLInputElement;
    expect(input.value).toBe('loja-api');
    act(() => {
      query(container, '#rename-ovl').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(container.querySelector('#rename-ovl')).toBeNull();
  });

  it('says there is nothing to reopen when no scenario is archived', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    press('t', 'KeyT', { ctrlKey: true, shiftKey: true });
    expect(query(container, '.keys-note').textContent).toBe(
      'Nenhum cenário arquivado para reabrir.',
    );
  });

  it('does not take Alt+Left while the person types in a box', async () => {
    app = await mountApp({ locale: 'pt-BR' });
    const { container } = app;
    const box = query(container, 'textarea');
    let prevented = false;
    act(() => {
      const event = new KeyboardEvent('keydown', {
        key: 'ArrowLeft',
        code: 'ArrowLeft',
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      box.dispatchEvent(event);
      prevented = event.defaultPrevented;
    });
    expect(prevented).toBe(false);
  });
});

describe('the shortcuts tab', () => {
  it('shows the claude keymap and changes the preset, keeping it in the configuration', async () => {
    const daemon = new FakeDaemon();
    daemon.scenarios = [fakeScenario('S1', { name: 'Loja' })];
    app = await mountApp({ locale: 'pt-BR', session: createTestSession(daemon.fetch) });
    const { container } = app;
    await settle(
      () => container.querySelectorAll('[data-sec="cen"] .item').length === 1,
      'scenarios',
    );
    press('/', 'Slash');
    expect(query(container, '.seg button.on').getAttribute('data-preset')).toBe('claude');
    click(query(container, '.seg [data-preset="agents"]'));
    expect(query(container, '.seg button.on').getAttribute('data-preset')).toBe('agents');
    await settle(() => daemon.configEdits.length === 1, 'the configuration to be written');
    expect(daemon.configEdits[0]?.set).toEqual([
      { path: ['app', 'keymap', 'preset'], value: 'agents' },
    ]);
  });

  it('reads the preset the daemon has', async () => {
    const daemon = new FakeDaemon();
    daemon.config = { app: { keymap: { preset: 'classic', overrides: {} } } };
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const { container } = app;
    press('/', 'Slash');
    await settle(
      () => container.querySelector('.seg button.on')?.getAttribute('data-preset') === 'classic',
      'the preset of the daemon',
    );
  });
});

describe('the scenario actions over the daemon', () => {
  function populated(): FakeDaemon {
    const daemon = new FakeDaemon();
    daemon.head = 5;
    daemon.scenarios = [
      fakeScenario('S1', { name: 'Loja', updatedAt: 3 }),
      fakeScenario('S2', { name: 'Relatorio', updatedAt: 2 }),
      fakeScenario('S3', { name: 'Guardado', state: 'archived', updatedAt: 1 }),
    ];
    return daemon;
  }

  async function mounted(daemon: FakeDaemon): Promise<HTMLElement> {
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const { container } = app;
    await settle(
      () => container.querySelectorAll('[data-sec="cen"] .item .nm > div').length === 2,
      'the scenarios',
    );
    click(query(container, '[data-sec="cen"] .item'));
    expect(selectedName(container)).toBe('Loja');
    return container;
  }

  it('archives the selected scenario and moves to the one next to it', async () => {
    const daemon = populated();
    const container = await mounted(daemon);
    press('a', 'KeyA', { ctrlKey: true, altKey: true });
    await settle(() => selectedName(container) === 'Relatorio', 'the neighbour to be selected');
    expect(daemon.updates).toEqual([{ id: 'S1', state: 'archived' }]);
    expect(
      [...container.querySelectorAll('[data-sec="cen"] .item .nm > div')].map((n) => n.textContent),
    ).toEqual(['Relatorio']);
    const headers = daemon.requests.find((request) => request.method === 'PATCH')?.headers;
    expect(headers?.get('idempotency-key')).toBeTruthy();
  });

  it('reopens the scenario archived last', async () => {
    const daemon = populated();
    const container = await mounted(daemon);
    press('t', 'KeyT', { ctrlKey: true, shiftKey: true });
    await settle(() => selectedName(container) === 'Guardado', 'the scenario to come back');
    expect(daemon.updates).toEqual([{ id: 'S3', state: 'active' }]);
  });

  it('renames the selected scenario from the dialog', async () => {
    const daemon = populated();
    const container = await mounted(daemon);
    press('r', 'KeyR', { ctrlKey: true, altKey: true });
    const input = query(container, '#rename-name') as HTMLInputElement;
    expect(input.value).toBe('Loja');
    act(() => {
      // The setter of the prototype, so React sees the change.
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'Loja nova');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    click(query(container, '#rename-go'));
    await settle(() => container.querySelector('#rename-ovl') === null, 'the dialog to close');
    expect(daemon.updates).toEqual([{ id: 'S1', name: 'Loja nova' }]);
    await settle(() => selectedName(container) === 'Loja nova', 'the new name');
  });

  it('follows an address typed by hand and keeps the choice made after its own write', async () => {
    const daemon = populated();
    const container = await mounted(daemon);
    window.location.hash = '#/s/S2';
    await settle(() => selectedName(container) === 'Relatorio', 'the scenario of the new address');
    click(query(container, '[data-sec="cen"] .item'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(selectedName(container)).toBe('Loja');
    expect(window.location.hash).toBe('#/s/S1');
  });

  it('reads the scenario from the address the page was opened with', async () => {
    const daemon = populated();
    window.history.replaceState(null, '', '/#/s/S2');
    app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
    const { container } = app;
    await settle(() => selectedName(container) === 'Relatorio', 'the scenario of the address');
    expect(window.location.hash).toBe('#/s/S2');
  });
});
