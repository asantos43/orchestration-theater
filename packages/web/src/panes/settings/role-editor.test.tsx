// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import type { ApiExecutor, SetupModel, SetupModels } from '@otheater/protocol';
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TabRegistry } from '../../registry.js';
import { click, mountApp, query, settle, type MountedApp } from '../../test-support.js';
import { RoleEditor, type EditorAccount } from './role-editor.js';
import { executorIdOf, itemsOf, resolved, type EditorItem } from './role-editor-model.js';

/*
 * The role editor (N448, issue #630): "+ Adicionar" with an account, a model and two efforts, the
 * effort of an item, remove and reorder. The editor only edits the list it is given, so the harness
 * keeps the list and prints what the edit means (the ids and the Executors to create).
 */

const PROFILE = 'codex/main';

let app: MountedApp | undefined;
let lastItems: readonly EditorItem[] = [];
const readModels = vi.fn<(profileId: string) => void>();

beforeEach(() => {
  localStorage.clear();
  lastItems = [];
  readModels.mockClear();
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
    roles: [],
  };
}

const EXECUTORS = [executor('gpt-a', 'high'), executor('gpt-b', 'medium')];
const ACCOUNTS: readonly EditorAccount[] = [{ profileId: PROFILE, usable: true }];

function Harness() {
  const [items, setItems] = useState<readonly EditorItem[]>(
    itemsOf(
      EXECUTORS.map((one) => one.id),
      EXECUTORS,
    ),
  );
  lastItems = items;
  return (
    <>
      <RoleEditor
        role="author"
        items={items}
        executors={EXECUTORS}
        accounts={ACCOUNTS}
        models={(profileId) => {
          readModels(profileId);
          return Promise.resolve(CATALOG);
        }}
        addAt="end"
        onItems={setItems}
      />
      <output data-testid="meaning">{JSON.stringify(resolved(items))}</output>
    </>
  );
}

async function mountEditor(): Promise<HTMLElement> {
  app = await mountApp({
    registry: new TabRegistry([{ id: 'editor-harness', labelKey: 'tabs.settings', Pane: Harness }]),
    locale: 'en',
  });
  click(query(app.container, '#menu-add .ib'));
  click(query(app.container, '#menu-pop [data-open="editor-harness"]'));
  const root = app.container;
  await settle(() => root.querySelector('.role-editor') !== null, 'the editor');
  return root;
}

function ids(root: HTMLElement): string[] {
  return Array.from(root.querySelectorAll('.role-editor li')).map(
    (item) => item.getAttribute('data-id') ?? '',
  );
}

function pick(select: HTMLSelectElement, value: string): void {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function itemOf(root: HTMLElement, id: string): HTMLElement {
  return query(root, `.role-editor li[data-id="${id}"]`);
}

describe('the role editor', () => {
  it('lists the Executors of the role in order', async () => {
    const root = await mountEditor();
    expect(ids(root)).toEqual(['gpt-a-high@codex/main', 'gpt-b-medium@codex/main']);
  });

  it('adds a model with two efforts: an Executor each, new, at the end', async () => {
    const root = await mountEditor();
    click(query(root, '.re-add'));
    await settle(() => root.querySelector('select.re-model') !== null, 'the models');
    expect(readModels).toHaveBeenCalledWith(PROFILE);
    // The confirmation waits for a model and an effort.
    expect(query(root, '.re-confirm').hasAttribute('disabled')).toBe(true);
    pick(query(root, 'select.re-model') as HTMLSelectElement, 'gpt-c');
    // The model starts on medium; low is added.
    expect(query(root, '.re-efforts-new [data-effort="medium"]').getAttribute('aria-pressed')).toBe(
      'true',
    );
    click(query(root, '.re-efforts-new [data-effort="low"]'));
    click(query(root, '.re-confirm'));
    expect(ids(root)).toEqual([
      'gpt-a-high@codex/main',
      'gpt-b-medium@codex/main',
      'gpt-c-low@codex/main',
      'gpt-c-medium@codex/main',
    ]);
    const meaning = resolved(lastItems);
    expect(meaning.toCreate.map((create) => create.expectedId)).toEqual([
      'gpt-c-low@codex/main',
      'gpt-c-medium@codex/main',
    ]);
    // The panel is closed and the new ones are marked.
    expect(root.querySelector('.re-addpanel')).toBeNull();
    expect(itemOf(root, 'gpt-c-low@codex/main').textContent).toContain('new');
  });

  it('adds an Executor that exists without marking it new', async () => {
    const root = await mountEditor();
    // Remove gpt-a-high, then add gpt-a at high again: the Executor of the daemon is the one used.
    click(query(itemOf(root, 'gpt-a-high@codex/main'), '.re-remove'));
    click(query(root, '.re-add'));
    await settle(() => root.querySelector('select.re-model') !== null, 'the models');
    pick(query(root, 'select.re-model') as HTMLSelectElement, 'gpt-a');
    click(query(root, '.re-efforts-new [data-effort="medium"]'));
    click(query(root, '.re-efforts-new [data-effort="high"]'));
    click(query(root, '.re-confirm'));
    expect(ids(root)).toEqual(['gpt-b-medium@codex/main', 'gpt-a-high@codex/main']);
    expect(resolved(lastItems).toCreate).toEqual([]);
  });

  it('changes the effort of an item to a new Executor with the same name', async () => {
    const root = await mountEditor();
    click(query(itemOf(root, 'gpt-a-high@codex/main'), '[data-effort="low"]'));
    expect(ids(root)).toEqual(['gpt-a-low@codex/main', 'gpt-b-medium@codex/main']);
    expect(resolved(lastItems).toCreate).toEqual([
      {
        profileId: PROFILE,
        model: 'gpt-a',
        effort: 'low',
        expectedId: 'gpt-a-low@codex/main',
      },
    ]);
    const chip = query(itemOf(root, 'gpt-a-low@codex/main'), '[data-effort="low"]');
    expect(chip.getAttribute('aria-pressed')).toBe('true');
  });

  it('removes an item', async () => {
    const root = await mountEditor();
    click(query(itemOf(root, 'gpt-b-medium@codex/main'), '.re-remove'));
    expect(ids(root)).toEqual(['gpt-a-high@codex/main']);
    click(query(itemOf(root, 'gpt-a-high@codex/main'), '.re-remove'));
    expect(root.querySelector('.role-editor li')).toBeNull();
    expect(root.querySelector('.role-editor .faint')?.textContent).toContain('No Executor');
  });

  it('reorders with the buttons and with Alt+Arrow, and not past the ends', async () => {
    const root = await mountEditor();
    expect(query(itemOf(root, 'gpt-a-high@codex/main'), '.re-up').hasAttribute('disabled')).toBe(
      true,
    );
    click(query(itemOf(root, 'gpt-a-high@codex/main'), '.re-down'));
    expect(ids(root)).toEqual(['gpt-b-medium@codex/main', 'gpt-a-high@codex/main']);
    act(() => {
      itemOf(root, 'gpt-a-high@codex/main').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }),
      );
    });
    expect(ids(root)).toEqual(['gpt-a-high@codex/main', 'gpt-b-medium@codex/main']);
  });
});
