// SPDX-License-Identifier: MPL-2.0
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, posix } from 'node:path';
import {
  OS_TRIGGER_ID_PATTERN,
  OsTriggerError,
  type OsTrigger,
  type OsTriggerInfo,
  type OsTriggerSetResult,
  type OsTriggerSpec,
} from '@otheater/core';
import type { CommandResult, CommandRunner } from '../../service/command-runner.js';
import { escapeXml, launchAgentPath, readOrUndefined } from '../../service/launchd.js';
import { localTimeZone, zonedMinute } from './time.js';

/** What names the LaunchAgents of the product's triggers: `com.otheater.run.<id>`. */
export const LAUNCHD_TRIGGER_PREFIX = 'com.otheater.run.';

/**
 * The plist of a trigger. Pure. launchd has no year: `StartCalendarInterval` holds the month, day,
 * hour and minute of the moment on the wall clock of `timeZone` (the time zone of the machine), and
 * it would ring again a year later, so the reconcile service rewrites it as soon as the next moment
 * changes. [N] launchd does not wake a sleeping Mac for a LaunchAgent (the job runs at the next
 * wake, like `Persistent=true`); the real wake is a `pmset schedule`, which needs root and is out
 * of this product.
 */
export function renderLaunchdTriggerPlist(
  spec: OsTriggerSpec,
  label: string,
  timeZone: string = localTimeZone(),
): string {
  const str = (value: string): string => `<string>${escapeXml(value)}</string>`;
  const when = zonedMinute(spec.at, timeZone);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<!-- Written by OTheater (the wake-up trigger of the scheduler). It is rewritten when the next moment changes. -->',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  ${str(label)}`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    ...[spec.command.command, ...spec.command.args].map((word) => `    ${str(word)}`),
    '  </array>',
    '  <key>RunAtLoad</key>',
    '  <false/>',
    '  <key>StartCalendarInterval</key>',
    '  <dict>',
    '    <key>Month</key>',
    `    <integer>${String(when.month)}</integer>`,
    '    <key>Day</key>',
    `    <integer>${String(when.day)}</integer>`,
    '    <key>Hour</key>',
    `    <integer>${String(when.hour)}</integer>`,
    '    <key>Minute</key>',
    `    <integer>${String(when.minute)}</integer>`,
    '  </dict>',
  ];
  if (spec.path !== undefined) {
    lines.push(
      '  <key>EnvironmentVariables</key>',
      '  <dict>',
      '    <key>PATH</key>',
      `    ${str(spec.path)}`,
      '  </dict>',
    );
  }
  lines.push('</dict>', '</plist>', '');
  return lines.join('\n');
}

export interface LaunchdTriggerDeps {
  readonly home: string;
  /** The numeric user id (`process.getuid()`): the agent lives in the domain `gui/<uid>`. */
  readonly uid: number;
  readonly run: CommandRunner;
  /** Default {@link LAUNCHD_TRIGGER_PREFIX}; the real tests give their own, never the product's. */
  readonly prefix?: string | undefined;
  /** IANA time zone of the machine; the default is the one the runtime reads. Tests give one. */
  readonly timeZone?: string | undefined;
}

/** A trigger as a LaunchAgent loaded by `launchctl bootstrap gui/<uid>`. */
export class LaunchdTrigger implements OsTrigger {
  readonly kind = 'launchd' as const;
  readonly #deps: LaunchdTriggerDeps;
  readonly #prefix: string;
  readonly #domain: string;

  constructor(deps: LaunchdTriggerDeps) {
    this.#deps = deps;
    this.#prefix = deps.prefix ?? LAUNCHD_TRIGGER_PREFIX;
    this.#domain = `gui/${String(deps.uid)}`;
  }

  async set(spec: OsTriggerSpec): Promise<OsTriggerSetResult> {
    const label = `${this.#prefix}${spec.id}`;
    const file = launchAgentPath(this.#deps.home, label);
    const plist = renderLaunchdTriggerPlist(spec, label, this.#deps.timeZone);
    const target = `${this.#domain}/${label}`;
    const unchanged = (await readOrUndefined(file)) === plist;
    if (unchanged && (await this.#ctl(['print', target])).code === 0) {
      return { changed: false, location: file };
    }
    await mkdir(dirname(file), { recursive: true });
    // A loaded job keeps its old definition: take it out first (not an error if it is not there).
    await this.#ctl(['bootout', target]);
    if (!unchanged) await writeFile(file, plist, { mode: 0o644 });
    this.#must(await this.#ctl(['bootstrap', this.#domain, file]), 'launchctl bootstrap');
    return { changed: true, location: file };
  }

  async remove(id: string): Promise<void> {
    const label = `${this.#prefix}${id}`;
    const file = launchAgentPath(this.#deps.home, label);
    if ((await readOrUndefined(file)) === undefined) return;
    await this.#ctl(['bootout', `${this.#domain}/${label}`]);
    await rm(file, { force: true });
  }

  async list(): Promise<readonly OsTriggerInfo[]> {
    let names: string[];
    try {
      names = await readdir(posix.dirname(launchAgentPath(this.#deps.home, 'x')));
    } catch {
      return [];
    }
    const found: OsTriggerInfo[] = [];
    for (const file of names.sort()) {
      if (!file.startsWith(this.#prefix) || !file.endsWith('.plist')) continue;
      const id = file.slice(this.#prefix.length, -'.plist'.length);
      if (OS_TRIGGER_ID_PATTERN.test(id)) found.push({ id });
    }
    return found;
  }

  #ctl(args: readonly string[]): Promise<CommandResult> {
    return this.#deps.run('launchctl', args);
  }

  #must(result: CommandResult, what: string): void {
    if (result.code === 0) return;
    throw new OsTriggerError(
      result.spawnFailed === true ? 'unavailable' : 'command_failed',
      `${what} failed`,
      (result.stderr || result.stdout).trim(),
    );
  }
}
