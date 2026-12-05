// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it } from 'vitest';
import type { UiChatSettings, UiSettings } from '@otheater/client';
import {
  cleanupApps,
  renderApp,
  TEST_UI_SETTINGS,
  waitFor,
  type RenderedApp,
} from '../ink.test-support.js';
import { fakeOnline, seedStores, type FakeOnline } from '../layout.test-support.js';
import {
  FakeBangTerminal,
  FakeTerminalServer,
  terminalInfo,
  type FakeTerminalScript,
} from '../terminal-shell/fake-terminal.test-support.js';
import type { FakeChatSocket } from './fake-socket.test-support.js';

/**
 * The `!` of the chat in an interactive shell (P13c): the whole TUI over `ink-testing-library`,
 * with a fake daemon for the chat and for the terminal socket, and a fake terminal that stands for
 * the real stdin and stdout while Ink is suspended. What the daemon does with the shell is the job
 * of the daemon's own tests (P13a); here it is what the TUI asks and what it shows.
 */

afterEach(cleanupApps);

const SIZE = { columns: 140, rows: 42 };
const ENTER = '\r';
const LEAVE = '\u001d';

interface Rig {
  readonly app: RenderedApp;
  readonly online: FakeOnline;
  readonly terminals: FakeTerminalServer;
  readonly screen: FakeBangTerminal;
  readonly chat: () => FakeChatSocket;
}

async function open(
  script: FakeTerminalScript = {},
  chat: Partial<UiChatSettings> = {},
): Promise<Rig> {
  const terminals = new FakeTerminalServer(script);
  const online = fakeOnline({ terminal: terminals });
  seedStores(online.stores);
  const screen = new FakeBangTerminal();
  const settings: UiSettings = { ...TEST_UI_SETTINGS, chat: { ...TEST_UI_SETTINGS.chat, ...chat } };
  const app = await renderApp({
    connector: online.connector,
    size: SIZE,
    settings,
    bangTerminal: screen,
  });
  await app.waitForText('127.0.0.1');
  await waitFor(() => (online.chat.sockets.size > 0 ? true : undefined), 'a chat socket');
  const chatSocket = (): FakeChatSocket => {
    const [first] = [...online.chat.sockets.keys()];
    const found = first === undefined ? undefined : online.chat.latest(first);
    if (found === undefined) throw new Error('the chat has no socket yet');
    return found;
  };
  return { app, online, terminals, screen, chat: chatSocket };
}

/** Types text into the box, one write per character so no key is taken as a paste. */
async function typeText(app: RenderedApp, text: string): Promise<void> {
  for (const char of text) {
    app.press(char);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  await app.settle();
}

/** Types a `!` line and sends it. */
async function sendBang(rig: Rig, text: string): Promise<void> {
  await typeText(rig.app, text);
  rig.app.press(ENTER);
}

/** Waits until the shell has the screen: the keyboard is the shell's. */
async function shellOnScreen(rig: Rig): Promise<void> {
  await waitFor(() => (rig.screen.hasKeyboard ? true : undefined), 'the shell has the keyboard');
}

describe('a bare ! (ui.chat.bang: auto, the default)', () => {
  it('opens the shell of the daemon, hands it the terminal and takes it back on ^]', async () => {
    const rig = await open();
    await sendBang(rig, '!');
    await shellOnScreen(rig);
    const socket = rig.terminals.latest();
    expect(socket?.sentOf('open')).toEqual([
      { type: 'open', cols: 100, rows: 30, clientId: expect.any(String) as string },
    ]);
    expect(rig.screen.screen()).toContain('ot ! · shell under the sandbox');
    socket?.print('T1', 0, 'user@host:~$ ');
    expect(rig.screen.screen()).toContain('user@host:~$ ');

    rig.screen.type('echo hi\r');
    expect(socket?.typed()).toBe('echo hi\r');
    rig.screen.type(LEAVE);
    await waitFor(() => (rig.screen.hasKeyboard ? undefined : true), 'the keyboard is back');
    expect(socket?.sentOf('close')).toEqual([{ type: 'close', terminalId: 'T1' }]);
    expect(socket?.closed).toBe(true);
    await rig.app.waitForText('! shell closed.');
    // The chat was not asked to run anything: the line did not go through `ShellCommandService`.
    expect(rig.chat().sentOf('message')).toEqual([]);
  });

  it('goes back to the chat as it was: the box takes keys again', async () => {
    const rig = await open();
    await sendBang(rig, '!');
    await shellOnScreen(rig);
    rig.screen.type(LEAVE);
    await rig.app.waitForText('! shell closed.');
    await typeText(rig.app, 'next message');
    rig.app.press(ENTER);
    await waitFor(
      () => (rig.chat().sentOf('message').length > 0 ? true : undefined),
      'the message went to the Director',
    );
    expect(rig.chat().sentOf('message')).toEqual([{ type: 'message', text: 'next message' }]);
  });

  it('says how the shell ended when it exits by itself', async () => {
    const rig = await open();
    await sendBang(rig, '!');
    await shellOnScreen(rig);
    const socket = rig.terminals.latest();
    socket?.print('T1', 0, 'exit\r\n');
    socket?.emit({ type: 'exit', terminalId: 'T1', exitCode: 2, signal: null });
    await rig.app.waitForText('! shell ended (exit 2).');
    expect(rig.screen.hasKeyboard).toBe(false);
    expect(rig.screen.screen()).toContain('shell ended (exit 2) · back to the TUI');
    expect(socket?.closed).toBe(true);
  });

  it('keeps the line a command: !ls still runs in one line, with no terminal socket', async () => {
    const rig = await open();
    await sendBang(rig, '!ls -la');
    await waitFor(
      () => (rig.chat().sentOf('message').length > 0 ? true : undefined),
      'the line went to the chat',
    );
    expect(rig.chat().sentOf('message')).toEqual([
      { type: 'message', text: '!ls -la', clientId: expect.any(String) as string },
    ]);
    expect(rig.terminals.sockets).toEqual([]);
    expect(rig.screen.takes).toBe(0);
  });
});

describe('ui.chat.bang', () => {
  it('interactive: !cmd opens the shell and types the command as its first line', async () => {
    const rig = await open({}, { bang: 'interactive' });
    await sendBang(rig, '!git status');
    await shellOnScreen(rig);
    const socket = rig.terminals.latest();
    await waitFor(() => (socket?.typed() === 'git status\n' ? true : undefined), 'first line');
    expect(rig.chat().sentOf('message')).toEqual([]);
    rig.screen.type(LEAVE);
    await rig.app.waitForText('! shell closed.');
  });

  it('line: a bare ! is the old one-line command (refused as empty), with no terminal socket', async () => {
    const rig = await open({}, { bang: 'line' });
    await sendBang(rig, '!');
    await rig.app.waitForText('the ! command is empty');
    expect(rig.terminals.sockets).toEqual([]);
    expect(rig.screen.takes).toBe(0);
  });
});

describe('the refusals of the daemon (app.terminal)', () => {
  it('shows the refusal as a note of the chat and never gives up the screen (app.terminal: off)', async () => {
    const rig = await open({
      open: { refuse: 'The terminal is off (app.terminal: off)', code: 'forbidden' },
    });
    await sendBang(rig, '!');
    const frame = await rig.app.waitForText('The ! shell was refused');
    expect(frame).toContain('The terminal is off');
    expect(rig.screen.takes).toBe(0);
    expect(rig.screen.written).toEqual([]);
    expect(rig.terminals.latest()?.closed).toBe(true);
  });

  it('says the shell could not start when the daemon cannot be reached', async () => {
    const rig = await open({ down: true });
    await sendBang(rig, '!');
    await rig.app.waitForText('The ! shell could not start');
    expect(rig.screen.takes).toBe(0);
    expect(rig.terminals.latest()?.closed).toBe(true);
  });
});

describe('ui.chat.bangSession: keep', () => {
  it('leaves the shell running on ^] and picks it up on the next !', async () => {
    const running = terminalInfo('T9', { startedAt: 5 });
    const rig = await open({ sessions: [running] }, { bangSession: 'keep' });
    await sendBang(rig, '!');
    await shellOnScreen(rig);
    const first = rig.terminals.latest();
    expect(first?.sentOf('attach')).toEqual([{ type: 'attach', terminalId: 'T9' }]);
    expect(first?.sentOf('open')).toEqual([]);
    expect(rig.screen.screen()).toContain('shell kept from before');
    rig.screen.type(LEAVE);
    await rig.app.waitForText('! shell left running');
    expect(first?.sentOf('detach')).toEqual([{ type: 'detach', terminalId: 'T9' }]);
    expect(first?.sentOf('close')).toEqual([]);

    await sendBang(rig, '!');
    await waitFor(() => (rig.terminals.sockets.length === 2 ? true : undefined), 'second socket');
    await waitFor(() => (rig.screen.takes === 2 ? true : undefined), 'second take');
    expect(rig.terminals.latest()?.sentOf('attach')).toEqual([
      { type: 'attach', terminalId: 'T9' },
    ]);
    rig.screen.type(LEAVE);
    await waitFor(() => (rig.screen.releases === 2 ? true : undefined), 'second release');
  });
});

describe('ui.chat.bangInput', () => {
  it('line: edits the line in the TUI for a shell with no terminal (the pipe adapter)', async () => {
    const rig = await open({ open: terminalInfo('P1', { pty: false, place: 'host' }) });
    await sendBang(rig, '!');
    await shellOnScreen(rig);
    const socket = rig.terminals.latest();
    expect(rig.screen.screen()).toContain('shell on the host');
    expect(rig.screen.screen()).toContain('line editing here');
    rig.screen.type('pwd');
    rig.screen.type('\r');
    expect(socket?.typed()).toBe('pwd\n');
    socket?.print('P1', 0, '/work\n');
    expect(rig.screen.screen()).toContain('/work\r\n');
    rig.screen.type(LEAVE);
    await rig.app.waitForText('! shell closed.');
  });
});
