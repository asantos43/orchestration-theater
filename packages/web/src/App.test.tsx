// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { TAB_IDS } from './defaults.js';
import { click, keydown, mountApp, query, type MountedApp } from './test-support.js';

let app: MountedApp | undefined;

function mounted(): MountedApp {
  if (app === undefined) throw new Error('the app is not mounted');
  return app;
}

beforeEach(async () => {
  // The work panel, the tab and the theme are kept in the browser storage, not in the layout.
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.removeProperty('--chat-w');
  app = await mountApp();
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

function openTabs(): string[] {
  return [...mounted().container.querySelectorAll('.wtab')].map(
    (tab) => tab.getAttribute('data-tab') ?? '',
  );
}

describe('the shell of the mockup', () => {
  it('draws the structure and the ids of app.html', () => {
    const { container } = mounted();
    const root = query(container, '#app');
    expect(root.className).toBe('app');
    for (const selector of [
      'aside.side',
      '.side-top .logo',
      '#side-toggle',
      'section.chat',
      '#resizer.resizer',
      'section.work',
      'nav#wtabs',
      '#menu-add',
      '#work-close',
      '.wbody',
      '#empty',
    ]) {
      expect(container.querySelector(selector), selector).not.toBeNull();
    }
  });

  it('starts with the three tabs of the mockup, the first one showing', () => {
    expect(openTabs()).toEqual(['overview', 'trajectories', 'usage']);
    const { container } = mounted();
    expect(query(container, '.wtab.on').getAttribute('data-tab')).toBe('overview');
    expect(query(container, '.pane.on').getAttribute('data-pane')).toBe('overview');
    expect(query(container, '#empty').className).toBe('empty');
  });

  it('keeps the width of the chat in --chat-w, as the mockup does', () => {
    expect(document.documentElement.style.getPropertyValue('--chat-w')).toBe('480px');
  });
});

describe('the side bar', () => {
  it('retracts with the button and the state goes to the layout store', () => {
    const { container, store } = mounted();
    click(query(container, '#side-toggle'));
    expect(query(container, '#app').classList.contains('side-off')).toBe(true);
    expect(store.layout.sidebarCollapsed).toBe(true);
    click(query(container, '#side-toggle'));
    expect(query(container, '#app').classList.contains('side-off')).toBe(false);
    expect(store.layout.sidebarCollapsed).toBe(false);
  });

  it('retracts with Ctrl+B, and only with the modifier', () => {
    const { container, store } = mounted();
    keydown({ key: 'b' });
    expect(store.layout.sidebarCollapsed).toBe(false);
    keydown({ key: 'b', ctrlKey: true, altKey: true });
    expect(store.layout.sidebarCollapsed).toBe(false);
    keydown({ key: 'b', ctrlKey: true });
    expect(store.layout.sidebarCollapsed).toBe(true);
    expect(query(container, '#app').classList.contains('side-off')).toBe(true);
  });
});

describe('the work panel', () => {
  it('hides and shows with Ctrl+. and hides with Ctrl+\\ only while it is open', () => {
    const { container } = mounted();
    const root = query(container, '#app');
    keydown({ key: '.', ctrlKey: true });
    expect(root.classList.contains('work-off')).toBe(true);
    keydown({ key: '\\', ctrlKey: true });
    expect(root.classList.contains('work-off')).toBe(true);
    keydown({ key: '.', ctrlKey: true });
    expect(root.classList.contains('work-off')).toBe(false);
    keydown({ key: '\\', ctrlKey: true });
    expect(root.classList.contains('work-off')).toBe(true);
  });

  it('hides with the close button of the strip', () => {
    const { container } = mounted();
    click(query(container, '#work-close'));
    expect(query(container, '#app').classList.contains('work-off')).toBe(true);
  });
});

describe('the tabs', () => {
  it('shows the tab that is clicked', () => {
    const { container } = mounted();
    click(query(container, '.wtab[data-tab="usage"]'));
    expect(query(container, '.wtab.on').getAttribute('data-tab')).toBe('usage');
    expect(query(container, '.pane.on').getAttribute('data-pane')).toBe('usage');
  });

  it('closes a tab with its x, passes to the next one and keeps the rest in the layout', () => {
    const { container, store } = mounted();
    click(query(container, '.wtab[data-tab="overview"] .x'));
    expect(openTabs()).toEqual(['trajectories', 'usage']);
    expect(store.layout.openTabs).toEqual(['trajectories', 'usage']);
    expect(query(container, '.wtab.on').getAttribute('data-tab')).toBe('trajectories');
  });

  it('shows the empty state when the last tab closes', () => {
    const { container } = mounted();
    for (const id of ['overview', 'trajectories', 'usage']) {
      click(query(container, `.wtab[data-tab="${id}"] .x`));
    }
    expect(openTabs()).toEqual([]);
    expect(query(container, '#empty').classList.contains('on')).toBe(true);
    expect(container.querySelectorAll('#empty-opts button').length).toBe(TAB_IDS.length);
  });

  it('opens a tab from the menu, makes it the active one and disables the open ones', () => {
    const { container, store } = mounted();
    click(query(container, '#menu-add .ib'));
    expect(query(container, '#menu-add').classList.contains('open')).toBe(true);
    expect(query(container, '#menu-pop [data-open="overview"]').hasAttribute('disabled')).toBe(
      true,
    );
    click(query(container, '#menu-pop [data-open="plugins"]'));
    expect(store.layout.openTabs).toContain('plugins');
    expect(query(container, '.wtab.on').getAttribute('data-tab')).toBe('plugins');
    expect(query(container, '#menu-add').classList.contains('open')).toBe(false);
  });

  it('restores the default tabs', () => {
    const { container, store } = mounted();
    click(query(container, '.wtab[data-tab="overview"] .x'));
    click(query(container, '#menu-add .ib'));
    click(query(container, '#menu-pop [data-reset]'));
    expect(store.layout.openTabs).toEqual(['overview', 'trajectories', 'usage']);
    expect(query(container, '.wtab.on').getAttribute('data-tab')).toBe('overview');
  });

  it('opens the settings on the subscriptions page from the "+" of the side bar', () => {
    const { container } = mounted();
    click(query(container, '.side [data-open="settings"]'));
    expect(query(container, '.wtab.on').getAttribute('data-tab')).toBe('settings');
    expect(query(container, '#subnav button.on').getAttribute('data-sub')).toBe('subscriptions');
  });

  it('changes the page of the settings with the sub navigation', () => {
    const { container } = mounted();
    click(query(container, '.side [data-open="settings"]'));
    click(query(container, '#subnav [data-sub="limits"]'));
    expect(query(container, '#subnav button.on').getAttribute('data-sub')).toBe('limits');
    expect(query(container, '.sub-pane.on').getAttribute('data-subpane')).toBe('limits');
  });
});

describe('the cards', () => {
  it('start with the card of the quota signals collapsed, as the mockup', () => {
    const { container, store } = mounted();
    expect(store.layout.collapsedSections).toContain('usage.signal-sources');
    click(query(container, '.wtab[data-tab="usage"]'));
    const closed = [...container.querySelectorAll('.pane[data-pane="usage"] .card.closed')];
    expect(closed.length).toBe(1);
  });

  it('collapse and expand from the title and the layout remembers it', () => {
    const { container, store } = mounted();
    const card = query(container, '.pane[data-pane="overview"] .card');
    expect(card.classList.contains('closed')).toBe(false);
    click(query(card, 'h3'));
    expect(card.classList.contains('closed')).toBe(true);
    expect(store.layout.collapsedSections.length).toBeGreaterThan(1);
    click(query(card, 'h3'));
    expect(card.classList.contains('closed')).toBe(false);
  });

  it('collapse and expand all with the toolbar of the pane', () => {
    const { container } = mounted();
    const pane = query(container, '.pane[data-pane="overview"]');
    const total = pane.querySelectorAll('.card').length;
    click(query(pane, '[data-cards="close"]'));
    expect(pane.querySelectorAll('.card.closed').length).toBe(total);
    click(query(pane, '[data-cards="open"]'));
    expect(pane.querySelectorAll('.card.closed').length).toBe(0);
  });
});

describe('the theme', () => {
  it('cycles system, light and dark, and sets data-theme on the page', () => {
    const { container } = mounted();
    const button = query(container, '#theme');
    expect(document.documentElement.dataset.theme).toBeUndefined();
    click(button);
    expect(document.documentElement.dataset.theme).toBe('light');
    click(button);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem('otheater.web.theme')).toBe('dark');
    click(button);
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});

describe('the chat resizer', () => {
  it('goes back to 480 px on a double click', () => {
    const { container, store } = mounted();
    act(() => {
      store.setChatWidth(400);
    });
    expect(document.documentElement.style.getPropertyValue('--chat-w')).toBe('400px');
    act(() => {
      query(container, '#resizer').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(store.layout.chatWidth).toBe(480);
    expect(document.documentElement.style.getPropertyValue('--chat-w')).toBe('480px');
  });
});

describe('what the page shows', () => {
  it('has no key of the catalog left raw, in any tab or page of the settings', () => {
    const { container, store } = mounted();
    act(() => {
      store.update({ openTabs: [...TAB_IDS] });
    });
    click(query(container, '.side [data-open="settings"]'));
    const raw =
      /\b(?:brand|tabs|cards|theme|days|clients|efforts|roles|units|sidebar|chat|overview|trajectories|usage|settings|plugins|sample|shortcuts|palette|rename|daemons)\.[A-Za-z0-9-]+/;
    // The tab Workflows names two keys of the configuration on purpose; any other `workflows.*` is a key left raw.
    const rawWorkflows = /(?<![\w.])workflows\.(?!running_on_change\b)[A-Za-z0-9_-]+/;
    // The tooltip of the sample chat's director names the configuration key on purpose, as the mockup does (P21d).
    const keyOnPurpose = /^ui\.chat\.directorFooter: (?:on|off)$/;
    const found: string[] = [];
    const scan = () => {
      // Each text node on its own: the text of the page glued together makes false keys where a
      // sentence that ends in "chat." touches the next element ("src/auth/oauth.ts").
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const text = node.textContent ?? '';
        if (raw.test(text)) found.push(raw.exec(text)?.[0] ?? '');
        if (rawWorkflows.test(text)) found.push(rawWorkflows.exec(text)?.[0] ?? '');
      }
      for (const element of container.querySelectorAll('[title]')) {
        const title = element.getAttribute('title') ?? '';
        if (raw.test(title) && !keyOnPurpose.test(title)) found.push(title);
      }
    };
    for (const sub of ['subscriptions', 'executors', 'roles', 'limits']) {
      click(query(container, `#subnav [data-sub="${sub}"]`));
      scan();
    }
    expect(found).toEqual([]);
  });
});
