// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  FakeBangTerminal,
  FakeTerminalSocket,
  terminalInfo,
  type FakeTerminalScript,
} from './fake-terminal.test-support.js';
import {
  BangShell,
  resumableSession,
  type BangEnd,
  type BangShellOptions,
  type BangTexts,
} from './shell.js';

/**
 * The controller of the `!` shell (P13c) with a fake socket and a fake terminal: what it asks of
 * the daemon, what it puts on the screen and how it ends. Nothing real runs.
 */

const TEXTS: BangTexts = {
  header: (info, input) => `HEADER ${info.place} ${info.id} ${input}`,
  resumed: () => 'RESUMED',
  reconnecting: () => 'RECONNECTING',
  reconnected: () => 'RECONNECTED',
  notSent: () => 'NOTSENT',
  exited: (code, signal) => `EXITED ${String(code)} ${String(signal)}`,
  left: (closed) => (closed ? 'LEFT-CLOSED' : 'LEFT-KEPT'),
};

const LEAVE = '\u001d';
const EOF = '\u0004';

function rig(
  script: FakeTerminalScript = {},
  options: Partial<Omit<BangShellOptions, 'socket'>> = {},
): { shell: BangShell; socket: FakeTerminalSocket; screen: FakeBangTerminal } {
  const socket = new FakeTerminalSocket(script);
  const shell = new BangShell({
    socket,
    session: 'close',
    input: 'auto',
    cols: 120,
    rows: 40,
    clientId: 'c-1',
    ...options,
  });
  return { shell, socket, screen: new FakeBangTerminal() };
}

async function ready(
  r: ReturnType<typeof rig>,
): Promise<{ end: Promise<BangEnd>; info: NonNullable<BangShell['info']> }> {
  const opened = await r.shell.open();
  expect(opened.kind).toBe('ready');
  const end = r.shell.attach(r.screen, TEXTS);
  const info = r.shell.info;
  if (info === undefined) throw new Error('no session');
  return { end, info };
}

describe('opening the shell', () => {
  it('asks for a shell with the size of the terminal and the id of this client', async () => {
    const r = rig();
    const opened = await r.shell.open();
    expect(opened).toMatchObject({ kind: 'ready', resumed: false });
    expect(r.socket.started).toBe(true);
    expect(r.socket.sentOf('open')).toEqual([
      { type: 'open', cols: 120, rows: 40, clientId: 'c-1' },
    ]);
  });

  it('does not take an `opened` that answers another client', async () => {
    const r = rig();
    // The daemon is silent: the test plays the answers.
    r.socket.send = (): void => undefined;
    const pending = r.shell.open();
    r.socket.emit({ type: 'opened', terminal: terminalInfo('OTHER'), clientId: 'someone-else' });
    r.socket.emit({ type: 'opened', terminal: terminalInfo('MINE'), clientId: 'c-1' });
    const opened = await pending;
    expect(opened.kind === 'ready' && opened.info.id).toBe('MINE');
  });

  it('reports the refusal of the daemon as text and closes the socket (app.terminal: off)', async () => {
    const r = rig({
      open: { refuse: 'The terminal is off (app.terminal: off)', code: 'forbidden' },
    });
    const opened = await r.shell.open();
    expect(opened).toEqual({
      kind: 'refused',
      message: 'The terminal is off (app.terminal: off)',
      code: 'forbidden',
    });
    expect(r.socket.closed).toBe(true);
    expect(r.screen.written).toEqual([]);
  });

  it('fails when the daemon cannot be reached, without waiting for the retries', async () => {
    const r = rig({ down: true });
    const opened = await r.shell.open();
    expect(opened.kind).toBe('failed');
    expect(r.socket.closed).toBe(true);
  });

  it('fails with the reason of a socket that closes for good', async () => {
    const r = rig();
    r.socket.send = (): void => undefined;
    const pending = r.shell.open();
    r.socket.setState('closed', { attempt: 1 });
    const opened = await pending;
    expect(opened.kind).toBe('failed');
  });
});

describe('ui.chat.bangSession', () => {
  const sessions = [
    terminalInfo('OLD', { startedAt: 10 }),
    terminalInfo('NEW', { startedAt: 30 }),
    terminalInfo('GONE', { startedAt: 50, state: 'exited', exitCode: 0 }),
    terminalInfo('ACTOR', { startedAt: 60, origin: 'actor' }),
  ];

  it('picks the newest Producer shell that still runs', () => {
    expect(resumableSession(sessions)?.id).toBe('NEW');
    expect(resumableSession([])).toBeUndefined();
  });

  it('close: always opens a new shell, even with one running', async () => {
    const r = rig({ sessions }, { session: 'close' });
    const opened = await r.shell.open();
    expect(opened).toMatchObject({ kind: 'ready', resumed: false });
    expect(r.socket.sentOf('attach')).toEqual([]);
    expect(r.socket.sentOf('open')).toHaveLength(1);
  });

  it('keep: attaches to the shell that runs and says so on the screen', async () => {
    const r = rig({ sessions }, { session: 'keep' });
    const opened = await r.shell.open();
    expect(opened).toMatchObject({ kind: 'ready', resumed: true });
    expect(r.socket.sentOf('attach')).toEqual([{ type: 'attach', terminalId: 'NEW' }]);
    expect(r.socket.sentOf('open')).toEqual([]);
    void r.shell.attach(r.screen, TEXTS);
    expect(r.screen.screen()).toContain('RESUMED');
  });

  it('keep: opens a new shell when none runs', async () => {
    const r = rig({ sessions: sessions.slice(2, 3) }, { session: 'keep' });
    const opened = await r.shell.open();
    expect(opened).toMatchObject({ kind: 'ready', resumed: false });
    expect(r.socket.sentOf('open')).toHaveLength(1);
  });

  it('keep: a session that vanished before the attach is a refusal, not a hang', async () => {
    const r = rig({ sessions }, { session: 'keep' });
    // The daemon lists NEW but answers the attach with `not_found`.
    r.socket.send = (frame) => {
      if (frame.type === 'attach') {
        r.socket.emit({
          type: 'error',
          terminalId: frame.terminalId,
          error: { code: 'not_found', message: 'gone' },
        });
      }
    };
    const opened = await r.shell.open();
    expect(opened).toMatchObject({ kind: 'refused', message: 'gone' });
  });
});

describe('the screen of the shell', () => {
  it('starts with the header, then writes what the shell prints', async () => {
    const r = rig();
    const { end, info } = await ready(r);
    r.socket.print(info.id, 0, 'hello\r\n');
    expect(r.screen.screen()).toBe('HEADER sandbox T1 raw\r\nhello\r\n');
    r.screen.type(LEAVE);
    await end;
  });

  it('writes the output that arrived before the screen was ready, in order', async () => {
    const r = rig();
    const opened = await r.shell.open();
    expect(opened.kind).toBe('ready');
    r.socket.print('T1', 0, 'one ');
    r.socket.print('T1', 4, 'two');
    expect(r.screen.written).toEqual([]);
    const end = r.shell.attach(r.screen, TEXTS);
    expect(r.screen.screen()).toBe('HEADER sandbox T1 raw\r\none two');
    r.screen.type(LEAVE);
    await end;
  });

  it('does not write twice what the replay of the buffer sends again', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.socket.print('T1', 0, 'abc');
    r.socket.print('T1', 0, 'abcdef');
    r.socket.print('T1', 0, 'abc');
    expect(r.screen.screen()).toBe('HEADER sandbox T1 raw\r\nabcdef');
    r.screen.type(LEAVE);
    await end;
  });

  it('ignores the output of another session', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.socket.print('OTHER', 0, 'not mine');
    expect(r.screen.screen()).not.toContain('not mine');
    r.screen.type(LEAVE);
    await end;
  });

  it('turns a bare newline into a new line when the session has no pseudo-terminal', async () => {
    const r = rig({ open: terminalInfo('P1', { pty: false }) });
    const { end } = await ready(r);
    r.socket.print('P1', 0, 'a\nb\r\nc\n');
    expect(r.screen.screen()).toBe('HEADER sandbox P1 line\r\na\r\nb\r\nc\r\n');
    r.screen.type(LEAVE);
    await end;
  });

  it('leaves the output of a pseudo-terminal as it came', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.socket.print('T1', 0, 'a\nb');
    expect(r.screen.screen()).toBe('HEADER sandbox T1 raw\r\na\nb');
    r.screen.type(LEAVE);
    await end;
  });
});

describe('ui.chat.bangInput', () => {
  it('auto: raw for a session with a pseudo-terminal, line editing for one without', async () => {
    const withPty = rig();
    const a = await ready(withPty);
    expect(withPty.screen.screen()).toContain('raw');
    withPty.screen.type(LEAVE);
    await a.end;
    const without = rig({ open: terminalInfo('P1', { pty: false }) });
    const b = await ready(without);
    expect(without.screen.screen()).toContain('line');
    without.screen.type(LEAVE);
    await b.end;
  });

  it('raw: every chunk of keys goes to the shell as it came', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.screen.type('ls');
    r.screen.type('\u001b[A');
    r.screen.type('\r');
    expect(r.socket.typed()).toBe('ls\u001b[A\r');
    expect(r.screen.screen()).toBe('HEADER sandbox T1 raw\r\n');
    r.screen.type(LEAVE);
    await end;
  });

  it('raw: ^D goes to the shell (it is the shell that exits)', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.screen.type(EOF);
    expect(r.socket.typed()).toBe(EOF);
    r.screen.type(LEAVE);
    await end;
  });

  it('line: the line is edited here, echoed, and sent whole with a newline', async () => {
    const r = rig({ open: terminalInfo('P1', { pty: false }) });
    const { end } = await ready(r);
    r.screen.type('lsx');
    r.screen.type('\u007f');
    expect(r.socket.typed()).toBe('');
    r.screen.type('\r');
    expect(r.socket.typed()).toBe('ls\n');
    expect(r.screen.screen()).toBe('HEADER sandbox P1 line\r\nlsx\b \b\r\n');
    r.screen.type(LEAVE);
    await end;
  });

  it('line: ^D on an empty line leaves; on a line with text it is dropped', async () => {
    const r = rig({ open: terminalInfo('P1', { pty: false }) });
    const { end } = await ready(r);
    r.screen.type('ab');
    r.screen.type(EOF);
    expect(r.socket.typed()).toBe('');
    r.screen.type('\u0015');
    r.screen.type(EOF);
    await expect(end).resolves.toMatchObject({ kind: 'left' });
  });

  it('line mode can be forced on a session with a pseudo-terminal', async () => {
    const r = rig({}, { input: 'line' });
    const { end } = await ready(r);
    r.screen.type('x\r');
    expect(r.socket.typed()).toBe('x\n');
    r.screen.type(LEAVE);
    await end;
  });
});

describe('the first command (ui.chat.bang: interactive with !cmd)', () => {
  it('types the command as the first line of a raw session', async () => {
    const r = rig({}, { first: 'git status' });
    const { end } = await ready(r);
    expect(r.socket.typed()).toBe('git status\n');
    expect(r.screen.screen()).toBe('HEADER sandbox T1 raw\r\n');
    r.screen.type(LEAVE);
    await end;
  });

  it('shows the command itself when the session does not echo', async () => {
    const r = rig({ open: terminalInfo('P1', { pty: false }) }, { first: 'ls' });
    const { end } = await ready(r);
    expect(r.socket.typed()).toBe('ls\n');
    expect(r.screen.screen()).toBe('HEADER sandbox P1 line\r\nls\r\n');
    r.screen.type(LEAVE);
    await end;
  });
});

describe('leaving', () => {
  it('close: ^] ends the shell, gives the keyboard back and closes the socket', async () => {
    const r = rig();
    const { end } = await ready(r);
    expect(r.screen.hasKeyboard).toBe(true);
    r.screen.type(LEAVE);
    await expect(end).resolves.toEqual({ kind: 'left', closed: true, detached: false });
    expect(r.socket.sentOf('close')).toEqual([{ type: 'close', terminalId: 'T1' }]);
    expect(r.socket.sentOf('detach')).toEqual([]);
    expect(r.screen.hasKeyboard).toBe(false);
    expect(r.screen.releases).toBe(1);
    expect(r.socket.closed).toBe(true);
    expect(r.screen.screen()).toContain('LEFT-CLOSED');
    expect(r.socket.typed()).toBe('');
  });

  it('keep: ^] only detaches, and the shell is left to the daemon', async () => {
    const r = rig({}, { session: 'keep' });
    const { end } = await ready(r);
    r.screen.type(LEAVE);
    await expect(end).resolves.toEqual({ kind: 'left', closed: false, detached: true });
    expect(r.socket.sentOf('detach')).toEqual([{ type: 'detach', terminalId: 'T1' }]);
    expect(r.socket.sentOf('close')).toEqual([]);
    expect(r.screen.screen()).toContain('LEFT-KEPT');
  });

  it('says it did not close the shell when the connection was down', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.socket.failSend = new Error('not open');
    r.screen.type(LEAVE);
    await expect(end).resolves.toEqual({ kind: 'left', closed: false, detached: false });
    expect(r.socket.closed).toBe(true);
  });

  it('ignores the keys after the end', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.screen.type(LEAVE);
    await end;
    r.screen.type('late');
    expect(r.socket.typed()).toBe('');
  });
});

describe('the end of the shell', () => {
  it('returns the exit code, with a note, when the shell exits', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.socket.print('T1', 0, 'bye\r\n');
    r.socket.emit({ type: 'exit', terminalId: 'T1', exitCode: 3, signal: null });
    await expect(end).resolves.toEqual({ kind: 'exited', exitCode: 3, signal: null });
    expect(r.screen.screen()).toContain('bye\r\n');
    expect(r.screen.screen()).toContain('EXITED 3 null');
    expect(r.screen.hasKeyboard).toBe(false);
    expect(r.socket.closed).toBe(true);
    // The shell is gone: nothing is sent to close it.
    expect(r.socket.sentOf('close')).toEqual([]);
  });

  it('returns the signal that ended it', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.socket.emit({ type: 'exit', terminalId: 'T1', exitCode: null, signal: 'SIGKILL' });
    await expect(end).resolves.toEqual({ kind: 'exited', exitCode: null, signal: 'SIGKILL' });
  });

  it('keeps an exit that came before the screen was ready', async () => {
    const r = rig();
    await r.shell.open();
    r.socket.print('T1', 0, 'fast\r\n');
    r.socket.emit({ type: 'exit', terminalId: 'T1', exitCode: 0, signal: null });
    const end = await r.shell.attach(r.screen, TEXTS);
    expect(end).toEqual({ kind: 'exited', exitCode: 0, signal: null });
    expect(r.screen.screen()).toContain('fast\r\n');
    expect(r.screen.takes).toBe(0);
  });

  it('ends with the message of an error frame of the session', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.socket.emit({
      type: 'error',
      terminalId: 'T1',
      error: { code: 'not_found', message: 'the session is gone' },
    });
    await expect(end).resolves.toEqual({ kind: 'error', message: 'the session is gone' });
    expect(r.screen.hasKeyboard).toBe(false);
  });

  it('ends as lost when the connection closes for good', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.socket.setState('closed', { attempt: 4 });
    const result = await end;
    expect(result.kind).toBe('lost');
    expect(r.screen.hasKeyboard).toBe(false);
  });

  it('abort() frees the keyboard and the socket without a word', async () => {
    const r = rig();
    await ready(r);
    r.shell.abort();
    expect(r.screen.hasKeyboard).toBe(false);
    expect(r.socket.closed).toBe(true);
  });
});

describe('a drop of the connection during the shell', () => {
  it('says so once, says when it is back, and goes on', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.socket.setState('retrying', { attempt: 1, delayMs: 1000 });
    r.socket.setState('connecting', { attempt: 1 });
    r.socket.setState('retrying', { attempt: 2, delayMs: 2000 });
    r.socket.setState('open', { attempt: 0 });
    const screen = r.screen.screen();
    expect(screen.match(/RECONNECTING/gu)).toHaveLength(1);
    expect(screen.match(/RECONNECTED/gu)).toHaveLength(1);
    expect(r.screen.hasKeyboard).toBe(true);
    r.screen.type(LEAVE);
    await end;
  });

  it('does not send what was typed while the connection was down', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.socket.setState('retrying', { attempt: 1, delayMs: 1000 });
    r.socket.failSend = new Error('not open');
    r.screen.type('ls\r');
    expect(r.socket.typed()).toBe('');
    expect(r.screen.screen()).toContain('NOTSENT');
    r.socket.failSend = undefined;
    r.socket.setState('open', { attempt: 0 });
    r.screen.type('pwd\r');
    expect(r.socket.typed()).toBe('pwd\r');
    r.screen.type(LEAVE);
    await end;
  });
});

describe('the size of the terminal', () => {
  it('tells the shell when the terminal is resized', async () => {
    const r = rig();
    const { end } = await ready(r);
    r.screen.resizeTo(90, 20);
    expect(r.socket.sentOf('resize')).toEqual([
      { type: 'resize', terminalId: 'T1', cols: 90, rows: 20 },
    ]);
    r.screen.type(LEAVE);
    await end;
    r.screen.resizeTo(70, 10);
    expect(r.socket.sentOf('resize')).toHaveLength(1);
  });
});
