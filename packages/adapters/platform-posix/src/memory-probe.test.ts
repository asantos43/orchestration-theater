// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  parseMemAvailableMb,
  parseSmapsRollupKb,
  parseVmStatAvailableMb,
  PosixMemoryProbe,
  POSIX_MEMORY_PROBE_ADAPTER,
} from './memory-probe.js';
import type { ProcessInfo } from './process-table.js';

const meminfo = (kb: number): string =>
  `MemTotal:       16000000 kB\nMemFree:          500000 kB\nMemAvailable:   ${String(kb)} kB\nBuffers:           10 kB\n`;

const row = (pid: number, ppid: number, zombie = false): ProcessInfo => ({
  pid,
  ppid,
  pgid: pid,
  zombie,
  start: '1',
});

const smaps = (pssKb: number): string =>
  `Rss:  ${String(pssKb * 2)} kB\nPss:  ${String(pssKb)} kB\n`;

describe('parseMemAvailableMb', () => {
  it('reads MemAvailable in MB, rounded down', () => {
    expect(parseMemAvailableMb(meminfo(2_097_151))).toBe(2047);
    expect(parseMemAvailableMb(meminfo(2_097_152))).toBe(2048);
  });

  it('is undefined when the line is missing', () => {
    expect(parseMemAvailableMb('MemTotal: 1 kB\n')).toBeUndefined();
    expect(parseMemAvailableMb('')).toBeUndefined();
  });
});

const vmStat = (pageSize: number, purgeable: string | undefined): string =>
  [
    `Mach Virtual Memory Statistics: (page size of ${String(pageSize)} bytes)`,
    'Pages free:                               10000.',
    'Pages active:                            200000.',
    'Pages inactive:                          190000.',
    'Pages speculative:                         5000.',
    'Pages throttled:                              0.',
    'Pages wired down:                         90000.',
    ...(purgeable === undefined ? [] : [`Pages purgeable:                          ${purgeable}.`]),
    '"Translation faults":                 123456789.',
    'Pages copy-on-write:                    1234567.',
    '',
  ].join('\n');

describe('parseVmStatAvailableMb', () => {
  it('sums free, inactive, speculative and purgeable pages (Apple silicon, 16 KiB pages)', () => {
    // (10000 + 190000 + 5000 + 3000) * 16384 / 1 MiB = 3250 MB
    expect(parseVmStatAvailableMb(vmStat(16_384, '3000'))).toBe(3250);
  });

  it('works with 4 KiB pages and without the purgeable line (Intel)', () => {
    // (10000 + 190000 + 5000) * 4096 / 1 MiB = 800.78 MB, rounded down
    expect(parseVmStatAvailableMb(vmStat(4096, undefined))).toBe(800);
  });

  it('is undefined without the page size or without Pages free', () => {
    expect(parseVmStatAvailableMb('')).toBeUndefined();
    expect(parseVmStatAvailableMb('Pages free: 10.\n')).toBeUndefined();
    expect(
      parseVmStatAvailableMb('Mach Virtual Memory Statistics: (page size of 4096 bytes)\n'),
    ).toBeUndefined();
    expect(parseVmStatAvailableMb('nonsense')).toBeUndefined();
  });
});

describe('parseSmapsRollupKb', () => {
  it('prefers Pss, falls back to Rss', () => {
    expect(parseSmapsRollupKb('Rss: 200 kB\nPss: 90 kB\n')).toBe(90);
    expect(parseSmapsRollupKb('Rss: 200 kB\n')).toBe(200);
    expect(parseSmapsRollupKb('nothing')).toBeUndefined();
  });
});

describe('PosixMemoryProbe', () => {
  it('declares the port it implements', () => {
    expect(new PosixMemoryProbe().implements).toEqual(POSIX_MEMORY_PROBE_ADAPTER.implements);
    expect(POSIX_MEMORY_PROBE_ADAPTER.implements.port).toBe('MemoryProbe');
  });

  it('reads MemAvailable on Linux and never rejects when the file is unreadable', async () => {
    const ok = new PosixMemoryProbe({
      platform: 'linux',
      readText: (path) => {
        expect(path).toBe('/proc/meminfo');
        return Promise.resolve(meminfo(4_194_304));
      },
    });
    expect(await ok.availableMb()).toBe(4096);
    const broken = new PosixMemoryProbe({
      platform: 'linux',
      readText: () => Promise.reject(new Error('EACCES')),
    });
    expect(await broken.availableMb()).toBeUndefined();
  });

  it('uses os.freemem on Windows, where there is no /proc nor vm_stat', async () => {
    const probe = new PosixMemoryProbe({
      platform: 'win32',
      freemem: () => 3 * 1024 * 1024 * 1024,
    });
    expect(await probe.availableMb()).toBe(3072);
    expect(await probe.treeMb(1)).toBeUndefined();
  });

  it('reads vm_stat on macOS and not os.freemem', async () => {
    const probe = new PosixMemoryProbe({
      platform: 'darwin',
      freemem: () => 100 * 1024 * 1024,
      vmStat: () => Promise.resolve(vmStat(16_384, '3000')),
    });
    expect(await probe.availableMb()).toBe(3250);
    expect(await probe.treeMb(1)).toBeUndefined();
  });

  it('is undefined on macOS when vm_stat fails or is unreadable, with no fallback to freemem', async () => {
    const freemem = (): number => 8 * 1024 * 1024 * 1024;
    const failing = new PosixMemoryProbe({
      platform: 'darwin',
      freemem,
      vmStat: () => Promise.reject(new Error('ENOENT')),
    });
    expect(await failing.availableMb()).toBeUndefined();
    const throwing = new PosixMemoryProbe({
      platform: 'darwin',
      freemem,
      vmStat: () => {
        throw new Error('boom');
      },
    });
    expect(await throwing.availableMb()).toBeUndefined();
    const garbage = new PosixMemoryProbe({
      platform: 'darwin',
      freemem,
      vmStat: () => Promise.resolve('garbage'),
    });
    expect(await garbage.availableMb()).toBeUndefined();
  });

  it('sums the Pss of the process and its descendants only', async () => {
    const files = new Map([
      ['/proc/10/smaps_rollup', smaps(100 * 1024)],
      ['/proc/11/smaps_rollup', smaps(50 * 1024)],
      ['/proc/12/smaps_rollup', smaps(25 * 1024)],
      ['/proc/99/smaps_rollup', smaps(999 * 1024)],
    ]);
    const probe = new PosixMemoryProbe({
      platform: 'linux',
      table: () =>
        Promise.resolve(
          new Map([
            [10, row(10, 1)],
            [11, row(11, 10)],
            [12, row(12, 11)],
            [13, row(13, 10, true)], // zombie: ignored
            [99, row(99, 1)], // not below 10
          ]),
        ),
      readText: (path) => {
        const text = files.get(path);
        return text === undefined ? Promise.reject(new Error('ENOENT')) : Promise.resolve(text);
      },
    });
    expect(await probe.treeMb(10)).toBe(175);
    expect(await probe.treeMb(12)).toBe(25);
  });

  it('is undefined for a pid that is not there or a tree nobody can read', async () => {
    const probe = new PosixMemoryProbe({
      platform: 'linux',
      table: () => Promise.resolve(new Map([[10, row(10, 1)]])),
      readText: () => Promise.reject(new Error('EACCES')),
    });
    expect(await probe.treeMb(404)).toBeUndefined();
    expect(await probe.treeMb(10)).toBeUndefined();
  });
});
