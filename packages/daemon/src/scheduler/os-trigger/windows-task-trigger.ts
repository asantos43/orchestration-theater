// SPDX-License-Identifier: MPL-2.0
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  OS_TRIGGER_ID_PATTERN,
  OsTriggerError,
  type OsTrigger,
  type OsTriggerInfo,
  type OsTriggerSetResult,
  type OsTriggerSpec,
} from '@otheater/core';
import type { CommandResult, CommandRunner } from '../../service/command-runner.js';
import { escapeXml } from '../../service/launchd.js';
import { definitionFingerprint, encodeTaskXml, taskAction } from '../../service/windows-task.js';
import { utcIsoText } from './time.js';

/** What names the tasks of the product's triggers: `otheater-run-<id>`. */
export const TASK_TRIGGER_PREFIX = 'otheater-run-';

const MARK = '[def:]';

/**
 * The XML of the task of a trigger (schema 1.4). Pure. A single `TimeTrigger` at an absolute
 * moment (`StartBoundary`, in UTC with the `Z`), `WakeToRun` so the computer leaves sleep for it,
 * `StartWhenAvailable` so a moment that passed with the machine off runs at the next start. It
 * runs as the user, at the token of the logon, with no elevation; with `spec.logon` (Phase 10b, P4:
 * the daemon is the boot service) it logs the user on by itself, `LogonType` `S4U`: no password and
 * no interactive session, so the task rings with nobody logged on (and it has no network
 * credentials, as every S4U task). The fingerprint of the definition
 * is in the description (see `definitionFingerprint`): the task is rewritten only when it changes.
 * [N] `StartBoundary` with a `Z` and `conhost.exe --headless` are not confirmed on a real Windows.
 */
export function renderTaskTriggerXml(spec: OsTriggerSpec, name: string): string {
  const body = taskTriggerXmlBody(spec, name);
  return body.replace(MARK, `[def:${definitionFingerprint(body)}]`);
}

function taskTriggerXmlBody(spec: OsTriggerSpec, name: string): string {
  const action = taskAction(spec.command, 'hidden');
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo>',
    `    <Description>OTheater wake-up trigger (${escapeXml(spec.id)}) ${MARK}</Description>`,
    `    <URI>\\${escapeXml(name)}</URI>`,
    '  </RegistrationInfo>',
    '  <Triggers>',
    '    <TimeTrigger>',
    `      <StartBoundary>${utcIsoText(spec.at)}</StartBoundary>`,
    '      <Enabled>true</Enabled>',
    '    </TimeTrigger>',
    '  </Triggers>',
    '  <Principals>',
    '    <Principal id="Author">',
    ...(spec.logon === undefined ? [] : [`      <UserId>${escapeXml(spec.logon.userId)}</UserId>`]),
    `      <LogonType>${spec.logon === undefined ? 'InteractiveToken' : 'S4U'}</LogonType>`,
    '      <RunLevel>LeastPrivilege</RunLevel>',
    '    </Principal>',
    '  </Principals>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <AllowHardTerminate>true</AllowHardTerminate>',
    '    <StartWhenAvailable>true</StartWhenAvailable>',
    '    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>',
    '    <AllowStartOnDemand>true</AllowStartOnDemand>',
    '    <WakeToRun>true</WakeToRun>',
    '    <Enabled>true</Enabled>',
    '    <Hidden>false</Hidden>',
    '    <ExecutionTimeLimit>PT1H</ExecutionTimeLimit>',
    '    <Priority>7</Priority>',
    '  </Settings>',
    '  <Actions Context="Author">',
    '    <Exec>',
    `      <Command>${escapeXml(action.command)}</Command>`,
    `      <Arguments>${escapeXml(action.args)}</Arguments>`,
    '    </Exec>',
    '  </Actions>',
    '</Task>',
    '',
  ].join('\n');
}

/**
 * Whether what `schtasks.exe` printed says the user may not do it. [N] The text is in the language
 * of Windows: the English and Portuguese forms and the code `0x80070005` are what is known.
 */
export function isDenied(text: string): boolean {
  return /access is denied|acesso negado|0x80070005|requires elevation|requer eleva/i.test(text);
}

export interface WindowsTaskTriggerDeps {
  readonly run: CommandRunner;
  /** Where the XML is written for the `/Create` (and removed after). */
  readonly tmpDir: string;
  /** Default {@link TASK_TRIGGER_PREFIX}; the real tests give their own, never the product's. */
  readonly prefix?: string | undefined;
}

/** A trigger as a task of the Windows Task Scheduler (`schtasks.exe`), in the root folder. */
export class WindowsTaskTrigger implements OsTrigger {
  readonly kind = 'task' as const;
  readonly #deps: WindowsTaskTriggerDeps;
  readonly #prefix: string;

  constructor(deps: WindowsTaskTriggerDeps) {
    this.#deps = deps;
    this.#prefix = deps.prefix ?? TASK_TRIGGER_PREFIX;
  }

  async set(spec: OsTriggerSpec): Promise<OsTriggerSetResult> {
    const name = `${this.#prefix}${spec.id}`;
    const xml = renderTaskTriggerXml(spec, name);
    const mark = /\[def:[0-9a-f]{16}\]/.exec(xml)?.[0];
    const current = await this.#schtasks(['/Query', '/TN', name, '/XML']);
    if (mark !== undefined && current.code === 0 && current.stdout.includes(mark)) {
      return { changed: false, location: name };
    }
    await mkdir(this.#deps.tmpDir, { recursive: true });
    const file = join(this.#deps.tmpDir, `otheater-trigger-${randomUUID()}.xml`);
    await writeFile(file, encodeTaskXml(xml), { mode: 0o600 });
    try {
      this.#must(
        await this.#schtasks(['/Create', '/TN', name, '/XML', file, '/F']),
        'schtasks /Create',
      );
    } finally {
      await rm(file, { force: true });
    }
    return { changed: true, location: name };
  }

  async remove(id: string): Promise<void> {
    const name = `${this.#prefix}${id}`;
    if ((await this.#schtasks(['/Query', '/TN', name])).code !== 0) return;
    this.#must(await this.#schtasks(['/Delete', '/TN', name, '/F']), 'schtasks /Delete');
  }

  async list(): Promise<readonly OsTriggerInfo[]> {
    // `/FO CSV /NH`: the first column is the task name (`\name`), whatever the language of Windows.
    const result = await this.#schtasks(['/Query', '/FO', 'CSV', '/NH']);
    this.#must(result, 'schtasks /Query');
    const found = new Map<string, OsTriggerInfo>();
    for (const line of result.stdout.split(/\r?\n/)) {
      const name = /^"\\?([^"]*)"/.exec(line)?.[1];
      if (!name?.startsWith(this.#prefix)) continue;
      const id = name.slice(this.#prefix.length);
      if (OS_TRIGGER_ID_PATTERN.test(id)) found.set(id, { id });
    }
    return [...found.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  #schtasks(args: readonly string[]): Promise<CommandResult> {
    return this.#deps.run('schtasks.exe', args);
  }

  #must(result: CommandResult, what: string): void {
    if (result.code === 0) return;
    const detail = (result.stderr || result.stdout).trim();
    const code =
      result.spawnFailed === true ? 'unavailable' : isDenied(detail) ? 'denied' : 'command_failed';
    throw new OsTriggerError(code, `${what} failed`, detail);
  }
}
