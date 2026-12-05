// SPDX-License-Identifier: MPL-2.0
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { createSetupLauncher, type SetupLaunch, type SpawnFn } from './launcher.js';
import { outerScript } from './script.js';

const LAUNCH: SetupLaunch = {
  setupFile: 'C:\\data\\updates\\staging\\0.6.0\\setup.exe',
  sha256: 'b'.repeat(64),
  args: ['/VERYSILENT', '/ALLUSERS'],
  version: '0.6.0',
  from: '0.5.0',
  resultFile: 'C:\\data\\updates\\setup\\result.json',
  abandonedFile: 'C:\\data\\updates\\setup\\abandoned',
  restartExe: undefined,
};

class FakeChild extends EventEmitter {
  readonly unref = vi.fn();
  readonly kill = vi.fn();
}

interface Spawned {
  command: string;
  args: readonly string[];
  options: unknown;
}

function fakeSpawn(child: FakeChild, spawned: Spawned[]): SpawnFn {
  return ((command: string, args: readonly string[], options: unknown) => {
    spawned.push({ command, args, options });
    return child;
  }) as unknown as SpawnFn;
}

describe('createSetupLauncher', () => {
  it('starts a detached, hidden powershell with the outer script, and answers when it started', async () => {
    const child = new FakeChild();
    const spawned: Spawned[] = [];
    const launcher = createSetupLauncher(fakeSpawn(child, spawned));
    const pending = launcher(LAUNCH);
    child.emit('spawn');
    const handle = await pending;
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.command).toBe('powershell.exe');
    expect(spawned[0]?.options).toMatchObject({
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    const args = spawned[0]?.args ?? [];
    const encoded = args[args.indexOf('-EncodedCommand') + 1] ?? '';
    expect(Buffer.from(encoded, 'base64').toString('utf16le')).toBe(outerScript(LAUNCH));
    expect(child.unref).toHaveBeenCalledOnce();

    handle.cancel();
    expect(child.kill).toHaveBeenCalledOnce();
  });

  it('cancel does not throw when the script ended already', async () => {
    const child = new FakeChild();
    child.kill.mockImplementation(() => {
      throw new Error('gone');
    });
    const pending = createSetupLauncher(fakeSpawn(child, []))(LAUNCH);
    child.emit('spawn');
    const handle = await pending;
    expect(() => {
      handle.cancel();
    }).not.toThrow();
  });

  it('rejects when powershell cannot be started', async () => {
    const child = new FakeChild();
    const pending = createSetupLauncher(fakeSpawn(child, []))(LAUNCH);
    child.emit(
      'error',
      Object.assign(new Error('spawn powershell.exe ENOENT'), { code: 'ENOENT' }),
    );
    await expect(pending).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects when spawn itself throws', async () => {
    const throwing = (): never => {
      throw new Error('no spawn');
    };
    const launcher = createSetupLauncher(throwing);
    await expect(launcher(LAUNCH)).rejects.toThrow('no spawn');
  });
});
