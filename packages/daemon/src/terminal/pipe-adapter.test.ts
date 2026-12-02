// SPDX-License-Identifier: MPL-2.0
import { tmpdir } from 'node:os';
import {
  AdapterUnavailable,
  Conflict,
  NotFound,
  type LaunchOptions,
  type TerminalSessionEvent,
  type TerminalSessionInfo,
} from '@otheater/core';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultLauncher } from '../compose.js';
import { describeWithLauncher } from '../launcher-fixture.js';
import { realClock } from '../tools/tools-fixture.js';
import { PipeTerminalSession } from './pipe-adapter.js';

/**
 * The `pipe` adapter with real child processes: the test runs `process.execPath` with a small
 * program, so no shell, no network and no client is involved (plan of Phase 12, P13a).
 */

const adapters: PipeTerminalSession[] = [];

afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.closeAll()));
});

function adapterOf(keepExited?: number): PipeTerminalSession {
  const launcher = defaultLauncher();
  if (launcher === undefined) throw new Error('this platform has no process launcher');
  const adapter = new PipeTerminalSession({
    launcher,
    clock: realClock,
    ...(keepExited === undefined ? {} : { keepExited }),
  });
  adapters.push(adapter);
  return adapter;
}

/** Runs `code` with the node that runs the tests. */
function node(code: string): LaunchOptions {
  return {
    cmd: process.execPath,
    args: ['-e', code],
    cwd: tmpdir(),
    env: {
      ...(process.env.PATH === undefined ? {} : { PATH: process.env.PATH }),
      ...(process.env.SystemRoot === undefined ? {} : { SystemRoot: process.env.SystemRoot }),
    },
  };
}

const SIZE = { cols: 80, rows: 24 };

/** Echoes every chunk of stdin as `echo:<chunk>` and ends when stdin does. */
const ECHO = "process.stdin.on('data', (d) => process.stdout.write('echo:' + d));";

async function exited(adapter: PipeTerminalSession, id: string): Promise<TerminalSessionInfo> {
  return vi.waitFor(
    () => {
      const info = adapter.get(id);
      if (info?.state !== 'exited') throw new Error('still running');
      return info;
    },
    { timeout: 20_000, interval: 25 },
  );
}

describeWithLauncher('PipeTerminalSession', { timeout: 60_000 }, () => {
  it('has no pseudo-terminal and no resize', () => {
    expect(adapterOf().capabilities()).toEqual({ pty: false, resize: false });
  });

  it('runs a program, keeps its output with offsets and reports the exit', async () => {
    const adapter = adapterOf();
    const events: TerminalSessionEvent[] = [];
    const opened = await adapter.open({
      owner: 'S1',
      label: 'shell',
      launch: node(
        "process.stdout.write('hello '); process.stderr.write('world'); process.exit(3);",
      ),
      size: SIZE,
      bufferBytes: 1024,
      listener: (event) => events.push(event),
    });
    expect(opened).toMatchObject({ owner: 'S1', label: 'shell', pty: false, state: 'running' });
    const info = await exited(adapter, opened.id);
    expect(info).toMatchObject({ exitCode: 3, endReason: 'exited', signal: null });
    const read = adapter.read(opened.id);
    // stdout and stderr merge in the order they arrive: both are there.
    expect(read.text).toContain('hello');
    expect(read.text).toContain('world');
    expect(read.startOffset).toBe(0);
    expect(read.endOffset).toBe(info.outputBytes);
    expect(info.droppedBytes).toBe(0);
    const outputs = events.filter((event) => event.kind === 'output');
    expect(outputs.map((event) => event.data).join('')).toBe(read.text);
    // `exit` is the last event, and it comes once.
    expect(events.filter((event) => event.kind === 'exit')).toHaveLength(1);
    expect(events.at(-1)?.kind).toBe('exit');
  });

  it('writes to stdin and the program answers; resize is accepted and applies nothing', async () => {
    const adapter = adapterOf();
    const { id } = await adapter.open({
      owner: 'S1',
      label: 'shell',
      launch: node(ECHO),
      size: SIZE,
      bufferBytes: 1024,
    });
    await adapter.write(id, 'one\n');
    await vi.waitFor(
      () => {
        expect(adapter.read(id).text).toContain('echo:one');
      },
      {
        timeout: 20_000,
      },
    );
    expect(await adapter.resize(id, { cols: 120, rows: 40 })).toEqual({
      cols: 120,
      rows: 40,
      applied: false,
    });
    expect(adapter.get(id)).toMatchObject({ cols: 120, rows: 40 });
  });

  it('subscribe hears what comes next and never replays; the offsets line up with read', async () => {
    const adapter = adapterOf();
    const { id } = await adapter.open({
      owner: 'S1',
      label: 'shell',
      launch: node(ECHO),
      size: SIZE,
      bufferBytes: 1024,
    });
    await adapter.write(id, 'a\n');
    await vi.waitFor(
      () => {
        expect(adapter.read(id).text).toContain('echo:a');
      },
      { timeout: 20_000 },
    );
    const before = adapter.read(id);
    const heard: { offset: number; data: string }[] = [];
    const stop = adapter.subscribe(id, (event) => {
      if (event.kind === 'output') heard.push({ offset: event.offset, data: event.data });
    });
    await adapter.write(id, 'b\n');
    await vi.waitFor(
      () => {
        expect(heard.length).toBeGreaterThan(0);
      },
      { timeout: 20_000 },
    );
    expect(heard[0]?.offset).toBe(before.endOffset);
    expect(heard.map((part) => part.data).join('')).toContain('echo:b');
    stop();
    const count = heard.length;
    await adapter.write(id, 'c\n');
    await vi.waitFor(
      () => {
        expect(adapter.read(id).text).toContain('echo:c');
      },
      { timeout: 20_000 },
    );
    expect(heard).toHaveLength(count);
  });

  it('keeps only the end of a long output, says buffer_cut once and counts what it dropped', async () => {
    const adapter = adapterOf();
    const events: TerminalSessionEvent[] = [];
    const { id } = await adapter.open({
      owner: 'S1',
      label: 'shell',
      launch: node(
        "for (let i = 0; i < 20; i++) process.stdout.write('line-' + String(i).padStart(2, '0') + '\\n');",
      ),
      size: SIZE,
      bufferBytes: 40,
      listener: (event) => events.push(event),
    });
    const info = await exited(adapter, id);
    expect(info.outputBytes).toBe(20 * 8);
    expect(info.droppedBytes).toBeGreaterThan(0);
    const read = adapter.read(id);
    expect(read.startOffset).toBe(info.droppedBytes);
    expect(read.endOffset).toBe(info.outputBytes);
    expect(read.text).toContain('line-19');
    expect(read.text).not.toContain('line-00');
    expect(events.filter((event) => event.kind === 'buffer_cut')).toHaveLength(1);
  });

  it('read with maxBytes returns the end of the buffer and says it was cut', async () => {
    const adapter = adapterOf();
    const { id } = await adapter.open({
      owner: 'S1',
      label: 'shell',
      launch: node("process.stdout.write('0123456789');"),
      size: SIZE,
      bufferBytes: 1024,
    });
    await exited(adapter, id);
    expect(adapter.read(id, { maxBytes: 4 })).toEqual({
      text: '6789',
      startOffset: 6,
      endOffset: 10,
      truncated: true,
    });
    expect(adapter.read(id, { maxBytes: 100 }).truncated).toBe(false);
  });

  it('does not split a multibyte character that arrives in two chunks', async () => {
    const adapter = adapterOf();
    const { id } = await adapter.open({
      owner: 'S1',
      label: 'shell',
      launch: node(
        "const b = Buffer.from('ação'); process.stdout.write(b.subarray(0, 2)); setTimeout(() => process.stdout.write(b.subarray(2)), 100);",
      ),
      size: SIZE,
      bufferBytes: 1024,
    });
    const info = await exited(adapter, id);
    expect(adapter.read(id).text).toBe('ação');
    expect(info.outputBytes).toBe(Buffer.byteLength('ação'));
  });

  it('close ends a program that would not end, with the reason of the call', async () => {
    const adapter = adapterOf();
    const { id } = await adapter.open({
      owner: 'S1',
      label: 'shell',
      launch: node('setInterval(() => undefined, 1000);'),
      size: SIZE,
      bufferBytes: 1024,
    });
    const info = await adapter.close(id, 'timeout');
    expect(info).toMatchObject({ state: 'exited', endReason: 'timeout' });
    // Closing an ended session answers with the same info.
    expect((await adapter.close(id)).endReason).toBe('timeout');
  });

  it('write to an ended session is a Conflict, and an unknown id is a NotFound', async () => {
    const adapter = adapterOf();
    const { id } = await adapter.open({
      owner: 'S1',
      label: 'shell',
      launch: node('process.exit(0);'),
      size: SIZE,
      bufferBytes: 1024,
    });
    await exited(adapter, id);
    await expect(adapter.write(id, 'x')).rejects.toBeInstanceOf(Conflict);
    await expect(adapter.write('nope', 'x')).rejects.toBeInstanceOf(NotFound);
    expect(() => adapter.read('nope')).toThrow(NotFound);
    expect(() => adapter.subscribe('nope', () => undefined)).toThrow(NotFound);
    expect(adapter.get('nope')).toBeUndefined();
  });

  it('lists by owner and keeps only the last ended sessions (keepExited)', async () => {
    const adapter = adapterOf(1);
    const ids: string[] = [];
    for (const owner of ['S1', 'S1', 'S2']) {
      const { id } = await adapter.open({
        owner,
        label: 'shell',
        launch: node('process.exit(0);'),
        size: SIZE,
        bufferBytes: 1024,
      });
      ids.push(id);
      await exited(adapter, id);
    }
    // The oldest ended session was dropped; one is kept.
    await vi.waitFor(
      () => {
        expect(adapter.list()).toHaveLength(1);
      },
      { timeout: 20_000 },
    );
    expect(adapter.list({ owner: 'S2' }).map((info) => info.id)).toEqual([ids[2]]);
    expect(adapter.list({ owner: 'S1' })).toEqual([]);
  });

  it('closeAll ends every running session with daemon_stop and never rejects', async () => {
    const adapter = adapterOf();
    const ids: string[] = [];
    for (const owner of ['S1', 'S2']) {
      ids.push(
        (
          await adapter.open({
            owner,
            label: 'shell',
            launch: node('setInterval(() => undefined, 1000);'),
            size: SIZE,
            bufferBytes: 1024,
          })
        ).id,
      );
    }
    await adapter.closeAll();
    for (const id of ids) {
      expect(adapter.get(id)).toMatchObject({ state: 'exited', endReason: 'daemon_stop' });
    }
  });

  it('a program that cannot start is an AdapterUnavailable, or a session that ends with an error', async () => {
    const adapter = adapterOf();
    const result: TerminalSessionInfo | Error = await adapter
      .open({
        owner: 'S1',
        label: 'shell',
        launch: { cmd: 'definitely-not-a-program-p13a', args: [], cwd: tmpdir(), env: {} },
        size: SIZE,
        bufferBytes: 1024,
      })
      .catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))));
    if (result instanceof Error) {
      expect(result).toBeInstanceOf(AdapterUnavailable);
    } else {
      expect((await exited(adapter, result.id)).exitCode).not.toBe(0);
    }
  });
});
