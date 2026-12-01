// SPDX-License-Identifier: MPL-2.0
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { freemem } from 'node:os';
import { platform } from 'node:process';
import {
  MEMORY_PROBE_PORT_VERSION,
  type Adapter,
  type AdapterImplements,
  type MemoryProbe,
} from '@otheater/core';
import { systemProcessTable, type ProcessTable } from './process-table.js';

/** Identity of the posix memory probe (architecture 5.18, "Versão dos contratos"). */
export const POSIX_MEMORY_PROBE_ADAPTER: Adapter = {
  id: 'posix',
  implements: { port: 'MemoryProbe', range: `^${MEMORY_PROBE_PORT_VERSION}` },
};

const KB_PER_MB = 1024;
const BYTES_PER_MB = KB_PER_MB * KB_PER_MB;

/** Where macOS keeps `vm_stat`; an absolute path, so a `PATH` entry cannot stand in for it. */
const VM_STAT_PATH = '/usr/bin/vm_stat';
const VM_STAT_TIMEOUT_MS = 2000;

/** `MemAvailable` of `/proc/meminfo`, in MB rounded down; `undefined` when the line is missing. */
export function parseMemAvailableMb(text: string): number | undefined {
  const match = /^MemAvailable:\s+(\d+)\s+kB\s*$/m.exec(text);
  return match?.[1] === undefined ? undefined : Math.floor(Number(match[1]) / KB_PER_MB);
}

/**
 * The memory a new process can take on macOS, in MB rounded down, from the output of `vm_stat`:
 * (`Pages free` + `Pages inactive` + `Pages speculative` + `Pages purgeable`) times the page size
 * of the first line ("page size of N bytes"; 16384 on Apple silicon, 4096 on Intel). [N] The
 * inactive, speculative and purgeable pages are the ones the kernel gives back on demand, so they
 * count as headroom; `Pages purgeable` may overlap `Pages inactive`, which can overstate it a
 * little. A missing `Pages inactive`, `Pages speculative` or `Pages purgeable` line counts as 0.
 * `undefined` when the page size or `Pages free` is not there.
 */
export function parseVmStatAvailableMb(text: string): number | undefined {
  const size = /page size of (\d+) bytes/i.exec(text)?.[1];
  if (size === undefined || Number(size) <= 0) return undefined;
  const pages = (name: string): number | undefined => {
    const count = new RegExp(`^${name}:\\s+(\\d+)\\.?\\s*$`, 'm').exec(text)?.[1];
    return count === undefined ? undefined : Number(count);
  };
  const free = pages('Pages free');
  if (free === undefined) return undefined;
  const total =
    free +
    (pages('Pages inactive') ?? 0) +
    (pages('Pages speculative') ?? 0) +
    (pages('Pages purgeable') ?? 0);
  return Math.floor((total * Number(size)) / BYTES_PER_MB);
}

/** Runs `vm_stat` without a shell and gives its output; rejects when it fails or takes too long. */
function runVmStat(): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      VM_STAT_PATH,
      [],
      { env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, timeout: VM_STAT_TIMEOUT_MS },
      (error, stdout) => {
        if (error === null) resolve(stdout);
        else reject(new Error(`vm_stat failed: ${error.message}`));
      },
    );
  });
}

/**
 * The share of a process in `/proc/<pid>/smaps_rollup`, in kB: `Pss` (the proportional share, so a
 * page two processes map counts half in each), or else `Rss`. `undefined` when neither is there.
 */
export function parseSmapsRollupKb(text: string): number | undefined {
  for (const name of ['Pss', 'Rss']) {
    const match = new RegExp(`^${name}:\\s+(\\d+)\\s+kB`, 'm').exec(text);
    if (match?.[1] !== undefined) return Number(match[1]);
  }
  return undefined;
}

/** What the probe reads from the system; tests hand in their own. */
export interface PosixMemoryProbeDeps {
  /** Reads a text file; rejects when it cannot. Default: `fs.readFile` as utf8. */
  readonly readText?: (path: string) => Promise<string>;
  /** The operating system the probe works for. Default: `process.platform`. */
  readonly platform?: NodeJS.Platform;
  /** Free memory in bytes where there is no `/proc` or `vm_stat` (Windows). Default: `os.freemem`. */
  readonly freemem?: () => number;
  /** Runs `vm_stat` on macOS and gives its output; rejects on failure. Default: `/usr/bin/vm_stat`. */
  readonly vmStat?: () => Promise<string>;
  /** The process table `treeMb` walks. Default: the one of the system. */
  readonly table?: ProcessTable;
}

/**
 * The `MemoryProbe` for Linux, macOS and anything with `os.freemem` (architecture 5.9).
 *
 * - Linux: `MemAvailable` of `/proc/meminfo` [V]: the memory a new process can take without
 *   swapping, which counts the reclaimable page cache as free.
 * - macOS: `vm_stat` ([N] not run on a Mac here; the formula is in {@link parseVmStatAvailableMb}).
 *   `os.freemem()` is no good there [N]: libuv counts only the free pages and leaves out the
 *   inactive, speculative and purgeable ones, so it sits below the `min_free_mb` of the RAM
 *   admission and no session gets in. A `vm_stat` that fails or has no page size or `Pages free`
 *   gives `undefined` (the caller warns `admission_ram_unknown`), never a silent `os.freemem()`.
 * - Windows and others: `os.freemem()`, which on Windows is the available physical memory [N].
 * - `treeMb` (Linux only): the sum of `Pss` of `/proc/<pid>/smaps_rollup` over the process and its
 *   descendants. A process the user cannot read is skipped; a tree with no readable process is
 *   `undefined`.
 */
export class PosixMemoryProbe implements MemoryProbe {
  readonly id = POSIX_MEMORY_PROBE_ADAPTER.id;
  readonly implements: AdapterImplements = POSIX_MEMORY_PROBE_ADAPTER.implements;
  readonly #readText: (path: string) => Promise<string>;
  readonly #platform: NodeJS.Platform;
  readonly #freemem: () => number;
  readonly #vmStat: () => Promise<string>;
  readonly #table: ProcessTable;

  constructor(deps: PosixMemoryProbeDeps = {}) {
    this.#readText = deps.readText ?? ((path) => readFile(path, 'utf8'));
    this.#platform = deps.platform ?? platform;
    this.#freemem = deps.freemem ?? freemem;
    this.#vmStat = deps.vmStat ?? runVmStat;
    this.#table = deps.table ?? systemProcessTable();
  }

  async availableMb(): Promise<number | undefined> {
    if (this.#platform === 'linux') {
      try {
        return parseMemAvailableMb(await this.#readText('/proc/meminfo'));
      } catch {
        return undefined;
      }
    }
    if (this.#platform === 'darwin') {
      try {
        return parseVmStatAvailableMb(await this.#vmStat());
      } catch {
        return undefined;
      }
    }
    try {
      const bytes = this.#freemem();
      return Number.isFinite(bytes) ? Math.floor(bytes / BYTES_PER_MB) : undefined;
    } catch {
      return undefined;
    }
  }

  async treeMb(pid: number): Promise<number | undefined> {
    if (this.#platform !== 'linux') return undefined;
    const table = await this.#table();
    if (!table.has(pid)) return undefined;
    const children = new Map<number, number[]>();
    for (const info of table.values()) {
      if (info.zombie) continue;
      const list = children.get(info.ppid) ?? [];
      list.push(info.pid);
      children.set(info.ppid, list);
    }
    const tree: number[] = [];
    const seen = new Set<number>();
    const queue = [pid];
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      if (seen.has(next)) continue;
      seen.add(next);
      tree.push(next);
      queue.push(...(children.get(next) ?? []));
    }
    const parts = await Promise.all(
      tree.map(async (member) => {
        try {
          return parseSmapsRollupKb(await this.#readText(`/proc/${String(member)}/smaps_rollup`));
        } catch {
          return undefined;
        }
      }),
    );
    const readable = parts.filter((part): part is number => part !== undefined);
    if (readable.length === 0) return undefined;
    return Math.round(readable.reduce((sum, kb) => sum + kb, 0) / KB_PER_MB);
  }
}
