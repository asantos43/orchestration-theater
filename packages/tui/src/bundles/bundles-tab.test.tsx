// SPDX-License-Identifier: MPL-2.0
import { ApiRequestError } from '@otheater/client';
import type {
  ApiBundlePreview,
  ApiEventEnvelope,
  ApiInstalledBundle,
  ApiPlugin,
  ApiPluginDetail,
  InstallBundleResult,
} from '@otheater/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupApps, renderApp, type RenderedApp } from '../ink.test-support.js';
import { fakeOnline, seedStores, type FakeOnline } from '../layout.test-support.js';
import type { BundlesApi } from './api.js';
import { createBundlesTab } from './bundles-tab.js';

/**
 * The tab Bundles over a fake API (P14 of Phase 11c): fake bundles, no daemon and no files. What
 * the screen asks of the daemon is recorded, so a test says what was sent, with which hash, and in
 * which order. The real routes are tested in `bundles-tab.integration.test.tsx`.
 */

afterEach(cleanupApps);

const F8 = '\x1b[19~';
const ESC = '\x1b';
const HASH = `sha256:${'a'.repeat(64)}`;
const NEXT_HASH = `sha256:${'b'.repeat(64)}`;
const PLUGIN_HASH = 'c'.repeat(64);

function requestError(code: string, status: number, message: string): ApiRequestError {
  return new ApiRequestError({ status, body: { code, message } } as never, {
    routeId: 'installBundle',
  });
}

function installedBundle(
  id: string,
  overrides: Partial<ApiInstalledBundle> = {},
): ApiInstalledBundle {
  return {
    id,
    version: '1.0.0',
    hash: HASH,
    origin: { kind: 'file', path: `/bundles/${id}` },
    sections: { workflows: [`${id}-flow@1.0.0`] },
    enabled: true,
    signature: 'verified',
    signer: 'acme-key',
    confirmedUnsigned: false,
    permissions: [],
    installedAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function previewOf(overrides: Partial<ApiBundlePreview> = {}): ApiBundlePreview {
  return {
    bundleId: 'fresh',
    version: '1.0.0',
    description: 'A fresh bundle',
    requires: null,
    origin: { kind: 'file', path: '/bundles/fresh' },
    hash: NEXT_HASH,
    sections: [
      {
        name: 'workflows',
        items: [{ ref: 'fresh-flow@1.0.0', path: 'workflows/flow.yaml', description: null }],
      },
    ],
    permissions: { tools: [], plugins: [], effects: [], publicWrites: [] },
    newPermissions: [],
    previousVersion: null,
    signature: { state: 'verified', signer: 'acme-key', detail: '' },
    outcome: { kind: 'ready', confirm: [] },
    ...overrides,
  };
}

function pluginOf(id: string, projects: ApiPlugin['projects'] = []): ApiPlugin {
  return {
    id,
    version: '1.0.0',
    origin: 'bundle:with-plugins',
    description: null,
    manifestHash: PLUGIN_HASH,
    problem: null,
    projects,
  };
}

class FakeBundlesApi implements BundlesApi {
  bundles: ApiInstalledBundle[] = [];
  pluginList: ApiPlugin[] = [];
  /** What `preview` answers for an origin; by default `fresh`. */
  previews = new Map<string, ApiBundlePreview>();
  previewError: Error | undefined;
  installError: Error | undefined;
  removeError: Error | undefined;
  /** The hash the daemon sees when `install` comes: a hash that moved is a 409. */
  currentHash: string | undefined;
  calls: string[] = [];
  installs: { origin: string; approvedHash: string }[] = [];
  removed: string[] = [];
  enabled: { plugin: string; project: string; hash: string }[] = [];
  disabled: { plugin: string; project: string }[] = [];
  languages: (string | undefined)[] = [];

  list(): Promise<readonly ApiInstalledBundle[]> {
    this.calls.push('list');
    return Promise.resolve(this.bundles);
  }
  preview(origin: string): Promise<InstallBundleResult> {
    this.calls.push(`preview ${origin}`);
    if (this.previewError !== undefined) return Promise.reject(this.previewError);
    return Promise.resolve({
      status: 'preview',
      preview: this.previews.get(origin) ?? previewOf({ origin: { kind: 'file', path: origin } }),
      saved: [],
    });
  }
  install(origin: string, approvedHash: string): Promise<InstallBundleResult> {
    this.calls.push(`install ${origin}`);
    if (this.installError !== undefined) return Promise.reject(this.installError);
    if (this.currentHash !== undefined && this.currentHash !== approvedHash) {
      return Promise.reject(requestError('conflict', 409, 'the bundle changed since the preview'));
    }
    this.installs.push({ origin, approvedHash });
    const preview =
      this.previews.get(origin) ?? previewOf({ origin: { kind: 'file', path: origin } });
    const before = this.bundles.find((bundle) => bundle.id === preview.bundleId);
    const next = installedBundle(preview.bundleId, {
      version: preview.version,
      hash: preview.hash,
      origin: preview.origin,
      sections: Object.fromEntries(
        preview.sections.map((section) => [section.name, section.items.map((item) => item.ref)]),
      ),
      signature: preview.signature.state,
      confirmedUnsigned: preview.outcome.kind === 'ready' && preview.outcome.confirm.length > 0,
    });
    this.bundles = [...this.bundles.filter((bundle) => bundle.id !== next.id), next].sort((a, b) =>
      a.id.localeCompare(b.id),
    );
    return Promise.resolve({
      status: before === undefined ? 'installed' : 'updated',
      preview: { ...preview, previousVersion: before?.version ?? null },
      saved: [],
    });
  }
  remove(bundleId: string): Promise<string> {
    this.calls.push(`remove ${bundleId}`);
    if (this.removeError !== undefined) return Promise.reject(this.removeError);
    this.removed.push(bundleId);
    this.bundles = this.bundles.filter((bundle) => bundle.id !== bundleId);
    return Promise.resolve(bundleId);
  }
  turnOn(bundleId: string): Promise<ApiInstalledBundle> {
    this.calls.push(`turnOn ${bundleId}`);
    return Promise.resolve(this.set(bundleId, true));
  }
  turnOff(bundleId: string): Promise<ApiInstalledBundle> {
    this.calls.push(`turnOff ${bundleId}`);
    return Promise.resolve(this.set(bundleId, false));
  }
  private set(bundleId: string, enabled: boolean): ApiInstalledBundle {
    const found = this.bundles.find((bundle) => bundle.id === bundleId);
    if (found === undefined) throw new Error('no bundle');
    const next = { ...found, enabled };
    this.bundles = this.bundles.map((bundle) => (bundle.id === bundleId ? next : bundle));
    return next;
  }
  plugins(): Promise<readonly ApiPlugin[]> {
    this.calls.push('plugins');
    return Promise.resolve(this.pluginList);
  }
  pluginDetail(pluginId: string, language: string | undefined): Promise<ApiPluginDetail> {
    this.calls.push(`detail ${pluginId}`);
    this.languages.push(language);
    const found = this.pluginList.find((plugin) => plugin.id === pluginId);
    if (found === undefined) return Promise.reject(requestError('not_found', 404, 'no plugin'));
    return Promise.resolve({
      ...found,
      currentManifestHash: PLUGIN_HASH,
      manifest: {} as never,
      summary: { secrets: [] } as never,
      activation: [`Runs the program: node ${found.id}.js`, 'Writes nothing outside its folder.'],
    });
  }
  enableInProject(pluginId: string, project: string, manifestHash: string): Promise<void> {
    this.enabled.push({ plugin: pluginId, project, hash: manifestHash });
    this.pluginList = this.pluginList.map((plugin) =>
      plugin.id === pluginId
        ? {
            ...plugin,
            projects: [
              ...plugin.projects.filter((entry) => entry.project !== project),
              { project, state: 'active' as const },
            ],
          }
        : plugin,
    );
    return Promise.resolve();
  }
  disableInProject(pluginId: string, project: string): Promise<void> {
    this.disabled.push({ plugin: pluginId, project });
    this.pluginList = this.pluginList.map((plugin) =>
      plugin.id === pluginId
        ? { ...plugin, projects: plugin.projects.filter((entry) => entry.project !== project) }
        : plugin,
    );
    return Promise.resolve();
  }
}

let eventId = 0;
function emit(online: FakeOnline, type: string, payload: Record<string, unknown>): void {
  eventId += 1;
  const events = online.stores.events.getState().events;
  online.stores.events.setState({
    events: [
      ...events,
      { id: eventId + 9000, type, payload, timestamp: 1 } as unknown as ApiEventEnvelope,
    ],
  } as never);
}

interface Opened {
  readonly app: RenderedApp;
  readonly online: FakeOnline;
  /** The id of the project the side bar has selected, and the name it shows. */
  readonly project: string;
  readonly projectName: string;
}

async function waitUntil(check: () => boolean, ms = 3000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('timeout waiting for the condition');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function key(app: RenderedApp, sequence: string): Promise<string> {
  app.press(sequence);
  return app.settle();
}

/** Types a text one character at a time, the way the keyboard does. */
async function typeText(app: RenderedApp, text: string): Promise<void> {
  for (const char of text) await key(app, char);
}

/** Opens the app on the tab Bundles with the fake API; `build` gets the id of the selected project. */
async function open(
  api: FakeBundlesApi,
  build: (project: string) => void,
  wait: string,
): Promise<Opened> {
  const online = fakeOnline();
  const { scenarios } = seedStores(online.stores);
  const first = scenarios[0];
  if (first === undefined) throw new Error('no scenario was seeded');
  build(first.id);
  const app = await renderApp({
    connector: online.connector,
    size: { columns: 260, rows: 60 },
    tabContent: { bundles: createBundlesTab({ api }) },
  });
  await app.waitForText('SCENARIOS');
  app.press(F8);
  await app.waitForText(wait);
  return { app, online, project: first.id, projectName: first.name };
}

function standard(api: FakeBundlesApi, project: string): void {
  api.bundles = [
    installedBundle('acme'),
    installedBundle('edge', {
      origin: {
        kind: 'git',
        url: 'https://example.test/edge.git',
        ref: 'v2',
        commit: 'f'.repeat(40),
      },
      signature: 'absent',
      signer: null,
      confirmedUnsigned: true,
      enabled: false,
    }),
    installedBundle('with-plugins', {
      sections: { workflows: ['w@1.0.0'], plugins: ['notes@1.0.0'] },
    }),
    installedBundle('quiet', { sections: { workflows: ['q@1.0.0'] } }),
  ];
  api.pluginList = [pluginOf('notes', [{ project, state: 'active' }])];
}

/** Whether the text has an escape or a bell: what a bundle could try to send to the terminal. */
function hasControl(text: string): boolean {
  return text.includes('\u001b') || text.includes('\u0007');
}

/** The cursor goes down `times` bundles. */
async function down(app: RenderedApp, times: number): Promise<void> {
  for (let n = 0; n < times; n += 1) await key(app, 'j');
}

describe('the tab Bundles', () => {
  it('lists the bundles with version, origin, signature and state, and the details of the one under the cursor', async () => {
    const api = new FakeBundlesApi();
    const { app } = await open(
      api,
      (project) => {
        standard(api, project);
      },
      'acme',
    );
    const frame = app.frame();
    expect(frame).toContain('Installed');
    expect(frame).toMatch(/acme\s+1\.0\.0\s+folder\s+signed\s+on/);
    expect(frame).toMatch(/edge\s+1\.0\.0\s+git\s+unsigned\s+off/);
    expect(frame).toContain('Origin: /bundles/acme');
    expect(frame).toContain('Signature: signed (key acme-key)');
    await key(app, 'j');
    const second = app.frame();
    expect(second).toContain('Origin: git:https://example.test/edge.git#v2');
    expect(second).toContain('You approved it without a verified signature.');
    // `k` goes back.
    await key(app, 'k');
    expect(app.frame()).toContain('Origin: /bundles/acme');
  });

  it('says there is nothing installed and how to install, and reads again on R', async () => {
    const api = new FakeBundlesApi();
    const { app } = await open(api, () => undefined, 'No bundle installed');
    expect(app.frame()).toMatch(/Press I to install one/);
    const reads = api.calls.filter((call) => call === 'list').length;
    api.bundles = [installedBundle('late')];
    await key(app, 'r');
    await app.waitForText('late');
    expect(api.calls.filter((call) => call === 'list').length).toBeGreaterThan(reads);
  });

  it('installs a bundle with no signature only after the full preview and a typed y, with the hash that was shown', async () => {
    const api = new FakeBundlesApi();
    api.previews.set(
      '/bundles/fresh',
      previewOf({
        description: 'Reviews pull requests',
        permissions: { tools: ['shell'], plugins: [], effects: [], publicWrites: ['git push'] },
        newPermissions: ['tool:shell'],
        signature: { state: 'absent', signer: null, detail: 'no signature file' },
        outcome: { kind: 'ready', confirm: ['unsigned', 'new_permissions'] },
      }),
    );
    const { app } = await open(api, () => undefined, 'No bundle installed');
    await key(app, 'i');
    await app.waitForText('Install a bundle. Origin');
    await typeText(app, '/bundles/fresh');
    expect(app.frame()).toContain('/bundles/fresh');
    await key(app, '\r');
    await app.waitForText('Install fresh 1.0.0?');
    const frame = app.frame();
    expect(frame).toContain('Reviews pull requests');
    expect(frame).toContain('Origin: /bundles/fresh');
    expect(frame).toContain('Tools: shell');
    expect(frame).toContain('Writes in public places: git push');
    expect(frame).toContain('New permissions, not approved before: tool:shell');
    expect(frame).toContain('It has no verified signature');
    expect(frame).toContain('It asks for permissions you had not approved before');
    expect(frame).toContain('fresh-flow@1.0.0');
    expect(frame).toContain('Read the warnings below.');
    // The preview saved nothing, and Enter is not enough when there are warnings.
    expect(api.installs).toEqual([]);
    await key(app, '\r');
    expect(api.installs).toEqual([]);
    expect(app.frame()).toContain('Install fresh 1.0.0?');
    await key(app, 'y');
    await waitUntil(() => api.installs.length === 1);
    expect(api.installs).toEqual([{ origin: '/bundles/fresh', approvedHash: NEXT_HASH }]);
    await app.waitForText('fresh 1.0.0 installed.');
    await waitUntil(() => /fresh\s+1\.0\.0\s+folder\s+unsigned/.test(app.frame()));
  });

  it('approves a verified bundle that asks for nothing new with Enter, and y does nothing', async () => {
    const api = new FakeBundlesApi();
    const { app } = await open(api, () => undefined, 'No bundle installed');
    await key(app, 'i');
    await typeText(app, '/bundles/fresh');
    await key(app, '\r');
    await app.waitForText('Install fresh 1.0.0?');
    expect(app.frame()).toContain('Enter approves and installs it');
    expect(app.frame()).toContain('It asks for no permission.');
    await key(app, 'y');
    expect(api.installs).toEqual([]);
    await key(app, '\r');
    await waitUntil(() => api.installs.length === 1);
    await app.waitForText('fresh 1.0.0 installed.');
  });

  it('shows a refused bundle with the reason, and there is nothing to approve', async () => {
    const api = new FakeBundlesApi();
    api.previews.set(
      '/bundles/fresh',
      previewOf({
        outcome: { kind: 'refused', reason: 'invalid', detail: 'sections.mcp: unknown section' },
      }),
    );
    const { app } = await open(api, () => undefined, 'No bundle installed');
    await key(app, 'i');
    await typeText(app, '/bundles/fresh');
    await key(app, '\r');
    await app.waitForText('There is nothing to approve');
    expect(app.frame()).toContain('Refused (invalid bundle): sections.mcp: unknown section');
    await key(app, '\r');
    await key(app, 'y');
    expect(api.installs).toEqual([]);
    await key(app, ESC);
    await waitUntil(() => !app.frame().includes('There is nothing to approve'));
    expect(api.installs).toEqual([]);
  });

  it('scrolls a long preview so a small terminal never hides what is below', async () => {
    const api = new FakeBundlesApi();
    api.previews.set(
      '/bundles/fresh',
      previewOf({
        sections: [
          {
            name: 'workflows',
            items: Array.from({ length: 6 }, (_, index) => ({
              ref: `flow${String(index)}@1.0.0`,
              path: `workflows/flow${String(index)}.yaml`,
              description: null,
            })),
          },
        ],
      }),
    );
    const { app } = await open(api, () => undefined, 'No bundle installed');
    await key(app, 'i');
    await typeText(app, '/bundles/fresh');
    await key(app, '\r');
    await app.waitForText('Install fresh 1.0.0?');
    expect(app.frame()).toContain('Bundle fresh 1.0.0');
    await key(app, '\x1b[6~');
    expect(app.frame()).not.toContain('Bundle fresh 1.0.0');
    expect(app.frame()).toContain('Install fresh 1.0.0?');
    await key(app, '\x1b[5~');
    expect(app.frame()).toContain('Bundle fresh 1.0.0');
  });

  it('keeps the line as it was typed when the origin cannot be read, and Esc cancels the install', async () => {
    const api = new FakeBundlesApi();
    api.previewError = requestError(
      'invalid_request',
      400,
      'there is no bundle.yaml in that folder',
    );
    const { app } = await open(api, () => undefined, 'No bundle installed');
    await key(app, 'i');
    await typeText(app, '/nowhere');
    await key(app, '\r');
    await app.waitForText('there is no bundle.yaml in that folder');
    expect(app.frame()).toContain('Install a bundle. Origin');
    expect(app.frame()).toContain('/nowhere');
    await key(app, ESC);
    await waitUntil(() => !app.frame().includes('Install a bundle. Origin'));
    expect(api.installs).toEqual([]);
  });

  it('says why an install was refused when the bundle moved between the preview and the approval', async () => {
    const api = new FakeBundlesApi();
    const { app } = await open(api, () => undefined, 'No bundle installed');
    await key(app, 'i');
    await typeText(app, '/bundles/fresh');
    await key(app, '\r');
    await app.waitForText('Install fresh 1.0.0?');
    api.currentHash = `sha256:${'d'.repeat(64)}`;
    await key(app, '\r');
    await app.waitForText('the bundle changed since the preview');
    expect(api.installs).toEqual([]);
    expect(app.frame()).toContain('No bundle installed');
  });

  it('updates from the origin it was installed from, with what changed before the full preview', async () => {
    const api = new FakeBundlesApi();
    api.bundles = [installedBundle('acme')];
    api.previews.set(
      '/bundles/acme',
      previewOf({
        bundleId: 'acme',
        version: '1.1.0',
        origin: { kind: 'file', path: '/bundles/acme' },
        sections: [
          {
            name: 'workflows',
            items: [{ ref: 'acme-flow@1.1.0', path: 'workflows/flow.yaml', description: null }],
          },
        ],
      }),
    );
    const { app } = await open(api, () => undefined, 'acme');
    await key(app, 'u');
    await app.waitForText('Update acme from 1.0.0 to 1.1.0?');
    expect(api.calls).toContain('preview /bundles/acme');
    const frame = app.frame();
    expect(frame).toContain('+ acme-flow@1.1.0');
    expect(frame).toContain('- acme-flow@1.0.0');
    expect(frame).toContain('No new permission.');
    expect(frame).toContain('Bundle acme 1.1.0');
    await key(app, '\r');
    await waitUntil(() => api.installs.length === 1);
    expect(api.installs).toEqual([{ origin: '/bundles/acme', approvedHash: NEXT_HASH }]);
    await app.waitForText('acme updated from 1.0.0 to 1.1.0.');
    await waitUntil(() => /acme\s+1\.1\.0\s+folder/.test(app.frame()));
  });

  it('says nothing changes when the origin still holds the version that is installed', async () => {
    const api = new FakeBundlesApi();
    api.bundles = [installedBundle('acme')];
    api.previews.set(
      '/bundles/acme',
      previewOf({ bundleId: 'acme', version: '1.0.0', hash: HASH }),
    );
    const { app } = await open(api, () => undefined, 'acme');
    await key(app, 'u');
    await app.waitForText('Same version and same content as the one installed');
  });

  it('turns the plugins of a bundle on in the project only after the card of what they ask for, with the hash that was shown', async () => {
    const api = new FakeBundlesApi();
    const { app, project, projectName } = await open(
      api,
      () => {
        api.bundles = [installedBundle('with-plugins', { sections: { plugins: ['notes@1.0.0'] } })];
        api.pluginList = [pluginOf('notes')];
      },
      'with-plugins',
    );
    expect(app.frame()).toContain(`In ${projectName}: off.`);
    await key(app, 'e');
    await app.waitForText('Turn on the plugins of with-plugins in');
    expect(app.frame()).toContain('Plugin notes 1.0.0');
    expect(app.frame()).toContain('Runs the program: node notes.js');
    expect(api.enabled).toEqual([]);
    await key(app, '\r');
    await waitUntil(() => api.enabled.length === 1);
    expect(api.enabled).toEqual([{ plugin: 'notes', project, hash: PLUGIN_HASH }]);
    await app.waitForText('The plugins of with-plugins are on in');
    await waitUntil(() => app.frame().includes(`In ${projectName}: on.`));
  });

  it('cancels the card of a turn on with Esc and sends nothing', async () => {
    const api = new FakeBundlesApi();
    const { app } = await open(
      api,
      () => {
        api.bundles = [installedBundle('with-plugins', { sections: { plugins: ['notes@1.0.0'] } })];
        api.pluginList = [pluginOf('notes')];
      },
      'with-plugins',
    );
    await key(app, 'e');
    await app.waitForText('Turn on the plugins of with-plugins in');
    await key(app, ESC);
    await waitUntil(() => !app.frame().includes('Turn on the plugins of with-plugins in'));
    expect(api.enabled).toEqual([]);
  });

  it('turns the plugins off in the project after the question, and any key but y cancels it', async () => {
    const api = new FakeBundlesApi();
    const { app, project, projectName } = await open(
      api,
      (p) => {
        standard(api, p);
      },
      'with-plugins',
    );
    await down(app, 2);
    expect(app.frame()).toContain(`In ${projectName}: on.`);
    await key(app, 'd');
    await app.waitForText('Turn the plugins of with-plugins off in');
    await key(app, 'n');
    await waitUntil(() => !app.frame().includes('Turn the plugins of with-plugins off in'));
    expect(api.disabled).toEqual([]);
    await key(app, 'd');
    await app.waitForText('Turn the plugins of with-plugins off in');
    await key(app, 'y');
    await waitUntil(() => api.disabled.length === 1);
    expect(api.disabled).toEqual([{ plugin: 'notes', project }]);
    await app.waitForText('The plugins of with-plugins are off in');
  });

  it('says what to do when the bundle brought no plugin, or when its plugins are already in the state asked', async () => {
    const api = new FakeBundlesApi();
    const { app } = await open(
      api,
      (p) => {
        standard(api, p);
      },
      'acme',
    );
    await key(app, 'e');
    await app.waitForText('acme brought no plugin to turn on per project');
    expect(app.frame()).toContain('O turns the whole bundle');
    await down(app, 2);
    await key(app, 'e');
    await app.waitForText('The plugins of with-plugins are already on in this project');
    expect(api.enabled).toEqual([]);
  });

  it('turns the whole bundle off and on, with the question only for the turn off', async () => {
    const api = new FakeBundlesApi();
    api.bundles = [installedBundle('acme')];
    const { app } = await open(api, () => undefined, 'acme');
    await key(app, 'o');
    await app.waitForText('acme is already on.');
    await key(app, 'f');
    await app.waitForText('Turn acme off in every project?');
    await key(app, 'n');
    await waitUntil(() => !app.frame().includes('Turn acme off in every project?'));
    expect(api.calls).not.toContain('turnOff acme');
    await key(app, 'f');
    await key(app, 'y');
    await waitUntil(() => api.calls.includes('turnOff acme'));
    await app.waitForText('acme is off.');
    await waitUntil(() => /acme\s+1\.0\.0\s+folder\s+signed\s+off/.test(app.frame()));
    await key(app, 'f');
    await app.waitForText('acme is already off.');
    await key(app, 'o');
    await waitUntil(() => api.calls.includes('turnOn acme'));
    await app.waitForText('acme is on.');
  });

  it('removes a bundle only after the question, and shows the 409 of a bundle that is still on', async () => {
    const api = new FakeBundlesApi();
    api.bundles = [installedBundle('acme')];
    const { app } = await open(api, () => undefined, 'acme');
    await key(app, 'x');
    await app.waitForText('Remove acme and everything it brought?');
    await key(app, 'n');
    await waitUntil(() => !app.frame().includes('Remove acme and everything'));
    expect(api.removed).toEqual([]);
    api.removeError = requestError('conflict', 409, 'acme is on: turn it off first');
    await key(app, 'x');
    await key(app, 'y');
    await app.waitForText('acme is on: turn it off first');
    expect(api.removed).toEqual([]);
    expect(app.frame()).toMatch(/acme\s+1\.0\.0/);
    api.removeError = undefined;
    await key(app, 'x');
    await key(app, 'y');
    await waitUntil(() => api.removed.length === 1);
    await app.waitForText('acme removed.');
    await waitUntil(() => app.frame().includes('No bundle installed'));
  });

  it('reads the list again when an event says a bundle came, changed or went, and when a plugin is turned on', async () => {
    const api = new FakeBundlesApi();
    api.bundles = [installedBundle('acme')];
    const { app, online } = await open(api, () => undefined, 'acme');
    api.bundles = [installedBundle('acme'), installedBundle('zeta')];
    emit(online, 'bundle.installed', { bundleId: 'zeta' });
    await app.waitForText('zeta');
    const reads = api.calls.filter((call) => call === 'plugins').length;
    emit(online, 'plugin.enabled', { plugin: 'notes' });
    await waitUntil(() => api.calls.filter((call) => call === 'plugins').length > reads);
    api.bundles = [installedBundle('zeta')];
    emit(online, 'bundle.removed', { bundleId: 'acme' });
    await waitUntil(() => !/acme\s+1\.0\.0/.test(app.frame()));
    expect(app.frame()).toContain('zeta');
  });

  it('cleans what a bundle says: no escape sequence or control character reaches the terminal', async () => {
    const api = new FakeBundlesApi();
    api.bundles = [
      installedBundle('ev\u001b[31mil', {
        sections: { 'work\u001b]0;x\u0007flows': ['a\u001b[2Jb@1.0.0'] },
      }),
    ];
    const { app } = await open(api, () => undefined, 'evil');
    expect(app.frame()).toContain('Brought (workflows): ab@1.0.0');
    expect(hasControl(app.frame())).toBe(false);
    api.previews.set(
      '/bundles/fresh',
      previewOf({ description: 'one\ntwo\u001b[2Jthree', bundleId: 'bad\u0007id' }),
    );
    await key(app, 'i');
    await typeText(app, '/bundles/fresh');
    await key(app, '\r');
    await app.waitForText('Install badid 1.0.0?');
    expect(app.frame()).toContain('one twothree');
    expect(hasControl(app.frame())).toBe(false);
  });
});
