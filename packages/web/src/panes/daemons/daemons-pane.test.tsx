// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FAKE_FINGERPRINT_COLONS,
  FakeDevices,
  type FakeDevice,
} from '../../daemons.test-support.js';
import { TabRegistry } from '../../registry.js';
import {
  click,
  createTestSession,
  FakeDaemon,
  mountApp,
  query,
  settle,
  type MountedApp,
} from '../../test-support.js';
import { DaemonsPane } from '../DaemonsPane.js';

/*
 * The tab Daemons (P18b of Phase 12), in the `sample` data mode over the example of the mockup and in
 * the `api` mode over the fake daemon: the daemon of the page, the pairing code with its time left and
 * the paired devices with the revoke that asks first. The codes here are values of the test.
 */

let app: MountedApp | undefined;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

function registry(): TabRegistry {
  return new TabRegistry([{ id: 'daemons', labelKey: 'tabs.daemons', Pane: DaemonsPane }]);
}

function openTab(mounted: MountedApp): void {
  click(query(mounted.container, '#menu-add .ib'));
  click(query(mounted.container, '#menu-pop [data-open="daemons"]'));
}

function root(): HTMLElement {
  if (app === undefined) throw new Error('The app is not mounted');
  return app.container;
}

function textOf(): string {
  return app?.container.textContent ?? '';
}

function button(label: string): HTMLButtonElement {
  const found = Array.from(app?.container.querySelectorAll('button') ?? []).find(
    (candidate) => candidate.textContent.trim() === label,
  );
  if (found === undefined) throw new Error(`No button "${label}"`);
  return found;
}

function hasButton(label: string): boolean {
  return Array.from(app?.container.querySelectorAll('button') ?? []).some(
    (candidate) => candidate.textContent.trim() === label,
  );
}

function codeText(): string | undefined {
  return app?.container.querySelector('[data-testid="pair-code"]')?.textContent ?? undefined;
}

function badges(): string[] {
  return Array.from(app?.container.querySelectorAll('.badge') ?? []).map(
    (badge) => badge.textContent,
  );
}

const MINUTE = 60_000;

function seedDevices(): FakeDevice[] {
  const now = Date.now();
  return [
    { id: 'd1', name: 'Phone', createdAt: now - 3 * MINUTE, lastSeenAt: now - 3 * MINUTE },
    { id: 'd2', name: 'Tablet', createdAt: now - 3 * MINUTE, lastSeenAt: null },
  ];
}

interface Mounted {
  readonly daemon: FakeDaemon;
  readonly fake: FakeDevices;
}

async function mountApi(
  options: {
    readonly remote?: string;
    readonly devices?: FakeDevice[];
    readonly discovery?: unknown;
  } = {},
): Promise<Mounted> {
  const daemon = new FakeDaemon();
  daemon.config = { api: { remote: options.remote ?? 'vpn' } };
  const fake = new FakeDevices(options.devices ?? seedDevices()).attach(daemon);
  fake.discovery = options.discovery;
  const session = createTestSession(daemon.fetch);
  app = await mountApp({ session, registry: registry(), locale: 'en' });
  openTab(app);
  await settle(() => textOf().includes('Paired devices'), 'the tab');
  // The stream is open before a test pushes an event into it.
  await settle(() => badges().includes('connected'), 'the connection');
  return { daemon, fake };
}

describe('the tab Daemons over the example data', () => {
  async function mountSample(): Promise<void> {
    app = await mountApp({ registry: registry(), locale: 'en' });
    openTab(app);
    await settle(() => textOf().includes('Pair a device'), 'the tab');
  }

  it('shows the three daemons of the mockup, the code with its time and the three devices', async () => {
    await mountSample();
    expect(textOf()).toContain('this computer');
    expect(textOf()).toContain('studio');
    expect(textOf()).toContain('home-server');
    expect(textOf()).toContain('3F:A9:5C:E1:07:B2:9D:44');
    expect(codeText()).toBe('482 913');
    expect(textOf()).toContain('expires in 04:32');
    expect(app?.container.querySelectorAll('[data-device]').length).toBe(3);
    expect(textOf()).toContain('3 devices');
  });

  it('connects, disconnects and pairs a daemon after the fingerprint is checked', async () => {
    await mountSample();
    click(button('Connect'));
    expect(hasButton('Connect')).toBe(false);
    expect(hasButton('Disconnect')).toBe(true);
    click(button('Pair…'));
    expect(textOf()).toContain('Check the fingerprint of');
    expect(textOf()).toContain('51:C7:AA:3E:68:F4:12:9B');
    click(button('Cancel'));
    expect(textOf()).not.toContain('Check the fingerprint of');
    expect(hasButton('Pair…')).toBe(true);
    click(button('Pair…'));
    click(button('Confirm and pair'));
    expect(hasButton('Pair…')).toBe(false);
    expect(
      Array.from(root().querySelectorAll('button')).filter(
        (candidate) => candidate.textContent.trim() === 'Disconnect',
      ),
    ).toHaveLength(2);
  });

  it('makes a new example code that expires in five minutes', async () => {
    await mountSample();
    click(button('Make a new code'));
    expect(codeText()).toMatch(/^\d{3} \d{3}$/);
    expect(textOf()).toContain('expires in 05:00');
  });

  it('asks before it revokes a device, and cancel keeps it', async () => {
    await mountSample();
    click(query(root(), '[data-device="p1"] button'));
    expect(textOf()).toContain('Revoke Phone · browser?');
    click(button('Cancel'));
    expect(textOf()).not.toContain('Revoke Phone · browser?');
    expect(app?.container.querySelectorAll('[data-device]').length).toBe(3);
    click(query(root(), '[data-device="p1"] button'));
    click(button('Yes, revoke'));
    expect(app?.container.querySelectorAll('[data-device]').length).toBe(2);
    expect(textOf()).toContain('2 devices');
  });

  it('writes the tab in the words of the language', async () => {
    app = await mountApp({ registry: registry(), locale: 'pt-BR' });
    openTab(app);
    await settle(() => textOf().includes('Parear um aparelho'), 'the tab');
    expect(textOf()).toContain('Aparelhos pareados');
    expect(textOf()).toContain('servidor-casa');
    expect(textOf()).toContain('expira em 04:32');
    expect(textOf()).toContain('último acesso há 3 min');
  });
});

describe('the tab Daemons over the fake daemon', () => {
  it('lists the paired devices with the last access, and counts them', async () => {
    await mountApi();
    expect(textOf()).toContain('2 devices');
    expect(textOf()).toContain('Phone');
    expect(textOf()).toContain('last access 3 min ago');
    expect(textOf()).toContain('Tablet');
    expect(textOf()).toContain('last access never');
  });

  it('shows the daemon of the page: its address and the state of the connection', async () => {
    await mountApi();
    expect(textOf()).toContain('127.0.0.1:7777');
    await settle(() => textOf().includes('Remote access on:'), 'the configuration');
    expect(textOf()).toContain('api.remote: vpn');
  });

  it('makes a code and shows the digits, the time left, the address and the fingerprint', async () => {
    const { fake } = await mountApi();
    expect(textOf()).toContain('No code open');
    click(button('Make a code'));
    await settle(() => codeText() !== undefined, 'the code');
    expect(codeText()).toBe('482 913');
    expect(textOf()).toMatch(/expires in 0[45]:\d\d/);
    expect(textOf()).toContain('https://100.64.0.1:7421');
    expect(textOf()).toContain(FAKE_FINGERPRINT_COLONS);
    expect(fake.issued).toBe(1);
    // The fingerprint reaches the table of the daemons as well.
    expect(app?.container.querySelectorAll('td.mono')[0]?.textContent).toBe(
      FAKE_FINGERPRINT_COLONS,
    );
    expect(button('Make a new code')).toBeDefined();
  });

  it('asks for another code and shows the new digits', async () => {
    const { fake } = await mountApi();
    click(button('Make a code'));
    await settle(() => codeText() === '482 913', 'the first code');
    click(button('Make a new code'));
    await settle(() => codeText() === '135 790', 'the second code');
    expect(fake.issued).toBe(2);
  });

  it('keeps the code and the token out of the browser storage and out of the layout', async () => {
    await mountApi();
    click(button('Make a code'));
    await settle(() => codeText() !== undefined, 'the code');
    const kept: string[] = [JSON.stringify(app?.store.layout)];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null) kept.push(key, localStorage.getItem(key) ?? '');
    }
    for (const value of kept) {
      expect(value).not.toContain('482913');
      expect(value).not.toContain('482 913');
      expect(value).not.toContain('ab'.repeat(32));
    }
  });

  it('takes the code off the screen when it expires, and says so', async () => {
    const { fake } = await mountApi();
    fake.ttlMs = 150;
    click(button('Make a code'));
    await settle(() => codeText() !== undefined, 'the code');
    await settle(() => codeText() === undefined, 'the expiry', 3_000);
    expect(textOf()).toContain('The code expired. Make another one.');
    expect(textOf()).toContain('No code open');
  });

  it('takes the code off the screen when a device pairs with it, and lists the device', async () => {
    const { daemon, fake } = await mountApi();
    click(button('Make a code'));
    await settle(() => codeText() !== undefined, 'the code');
    fake.devices.push({ id: 'd3', name: 'Laptop', createdAt: Date.now(), lastSeenAt: Date.now() });
    daemon.push(fake.pairedEvent(1, 'd3'));
    await settle(() => codeText() === undefined, 'the used code');
    expect(textOf()).toContain('The code was used');
    await settle(() => textOf().includes('Laptop'), 'the new device');
    expect(textOf()).toContain('3 devices');
  });

  it('says the remote access is not running when the daemon has no code to give', async () => {
    const { fake } = await mountApi();
    fake.running = false;
    click(button('Make a code'));
    await settle(
      () => textOf().includes('Remote access is not running on this daemon'),
      'the note',
    );
    expect(codeText()).toBeUndefined();
  });

  it('turns the button off when the configuration has the remote access off', async () => {
    await mountApi({ remote: 'off' });
    await settle(() => textOf().includes('Remote access is off'), 'the note');
    expect(button('Make a code').disabled).toBe(true);
  });

  it("says the proxy certificate is not the daemon's when the mode is the proxy", async () => {
    const { fake } = await mountApi({ remote: 'proxy' });
    fake.mode = 'proxy';
    fake.fingerprint = null;
    fake.url = 'https://ot.example.test';
    click(button('Make a code'));
    await settle(() => codeText() !== undefined, 'the code');
    expect(textOf()).toContain('https://ot.example.test');
    expect(textOf()).toContain('the proxy certificate');
  });

  it('asks before it revokes, sends nothing on cancel and removes the device on yes', async () => {
    const { fake } = await mountApi();
    click(query(root(), '[data-device="d1"] button'));
    expect(textOf()).toContain('Revoke Phone?');
    click(button('Cancel'));
    expect(textOf()).not.toContain('Revoke Phone?');
    expect(fake.revoked).toEqual([]);
    click(query(root(), '[data-device="d1"] button'));
    click(button('Yes, revoke'));
    await settle(() => fake.revoked.length === 1, 'the revoke');
    expect(fake.revoked).toEqual(['d1']);
    await settle(
      () => textOf().includes('1 device') && !textOf().includes('2 devices'),
      'the list',
    );
    expect(app?.container.querySelector('[data-device="d1"]')).toBeNull();
    expect(textOf()).toContain('Phone was revoked.');
  });

  it("shows the daemon's refusal when the device is already gone", async () => {
    const { fake } = await mountApi();
    fake.devices = fake.devices.filter((device) => device.id !== 'd1');
    click(query(root(), '[data-device="d1"] button'));
    click(button('Yes, revoke'));
    await settle(() => textOf().includes('no such device'), 'the refusal');
    expect(fake.revoked).toEqual([]);
  });

  it('reads the list again when the daemon tells a device was revoked from elsewhere', async () => {
    const { daemon, fake } = await mountApi();
    fake.devices = fake.devices.filter((device) => device.id !== 'd2');
    daemon.push(fake.revokedEvent(1, 'd2'));
    await settle(() => !textOf().includes('Tablet'), 'the list');
    expect(textOf()).toContain('1 device');
  });

  it('lists the daemons the discovery found on the tailnet, with the fingerprint', async () => {
    await mountApi({
      discovery: {
        mode: 'tailnet',
        state: 'ok',
        reason: null,
        lastScanAt: 1,
        nodes: 2,
        daemons: [
          {
            daemonId: '22222222-2222-4222-8222-222222222222',
            version: '1.0.0',
            host: 'studio-node',
            address: '100.64.0.2',
            port: 7443,
            fingerprint: 'ab'.repeat(32),
            owner: 'same_user',
            foundAt: 1,
            seenAt: 1,
          },
        ],
      },
    });
    await settle(() => textOf().includes('Daemons found on the tailnet'), 'the tailnet card');
    expect(textOf()).toContain('studio-node');
    expect(textOf()).toContain('100.64.0.2:7443');
    expect(textOf()).toContain(FAKE_FINGERPRINT_COLONS);
  });

  it('says so when the discovery is unavailable, and shows no card when it is off', async () => {
    await mountApi({
      discovery: {
        mode: 'tailnet',
        state: 'unavailable',
        reason: 'no_socket',
        lastScanAt: 1,
        nodes: 0,
        daemons: [],
      },
    });
    await settle(() => textOf().includes('reason: no_socket'), 'the warning');
    expect(textOf()).not.toContain('Daemons found on the tailnet');
    app?.unmount();
    app = undefined;
    await mountApi({
      discovery: {
        mode: 'off',
        state: 'off',
        reason: null,
        lastScanAt: null,
        nodes: 0,
        daemons: [],
      },
    });
    expect(textOf()).not.toContain('Daemons found on the tailnet');
    expect(textOf()).not.toContain('reason:');
  });

  it('warns when the daemon fell back to the loopback', async () => {
    const { daemon, fake } = await mountApi();
    daemon.push(fake.degradedEvent(1, 'no_interface'));
    await settle(() => textOf().includes('there is no VPN interface'), 'the warning');
  });

  it('opens from the daemon line of the side bar', async () => {
    const daemon = new FakeDaemon();
    new FakeDevices(seedDevices()).attach(daemon);
    const session = createTestSession(daemon.fetch);
    app = await mountApp({ session, registry: registry(), locale: 'en' });
    click(query(app.container, '.side .daemon[data-open="daemons"]'));
    await settle(() => textOf().includes('Paired devices'), 'the tab');
  });
});
