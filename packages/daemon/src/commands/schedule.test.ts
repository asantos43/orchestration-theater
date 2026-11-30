// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-unsafe-member-access -- the answers of the API are read as loose JSON */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiClient } from '@otheater/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRigs, makeRig, type Rig } from '../api/routes/schedules.test-support.js';
import { main } from '../cli.js';
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE } from '../commands.js';
import { createTranslator } from '../i18n.js';
import {
  formatSpan,
  isScheduleAction,
  runScheduleCommand,
  SCHEDULE_ACTIONS,
  type ScheduleAction,
  type ScheduleOptions,
} from './schedule.js';

/**
 * `ot schedule` (Phase 9b, P10) against the real routes of the schedules, through the client of
 * `@otheater/client`: what each action sends, what it prints, and the exit code. No network beyond
 * the loopback, no executor, no real client.
 */

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'otsched-'));
});
afterEach(async () => {
  await closeRigs();
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const NO_OPTIONS: ScheduleOptions = { json: false, yes: false, paused: false };

interface Run {
  readonly code: number;
  readonly out: string[];
  readonly err: string[];
  readonly asked: string[];
}

async function schedule(
  rig: Rig,
  action: ScheduleAction,
  args: readonly string[],
  options: Partial<ScheduleOptions> = {},
  extra: { answer?: boolean; locale?: 'en' | 'pt-BR' } = {},
): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const asked: string[] = [];
  const code = await runScheduleCommand(
    {
      dataDir: folder,
      t: await createTranslator(extra.locale ?? 'en'),
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    },
    {
      client: new ApiClient({ url: rig.server.url, token: rig.token }),
      machineZone: () => 'UTC',
      ...(extra.answer === undefined
        ? {}
        : {
            confirm: (question: string) => {
              asked.push(question);
              return Promise.resolve(extra.answer === true);
            },
          }),
    },
    action,
    args,
    { ...NO_OPTIONS, ...options },
  );
  return { code, out, err, asked };
}

const cronOptions = { cron: '0 9 * * *', scenario: 'S1', tz: 'America/Sao_Paulo' } as const;

async function count(rig: Rig): Promise<number> {
  return (await rig.call('GET', '/v1/schedules')).json.items.length as number;
}

describe('the actions', () => {
  it('knows the seven actions (list, add, show, pause, resume, rm, run)', () => {
    expect([...SCHEDULE_ACTIONS].sort()).toEqual('add list pause resume rm run show'.split(' '));
    expect(isScheduleAction('rm')).toBe(true);
    expect(isScheduleAction('delete')).toBe(false);
  });

  it('writes a span the way the plan says it (1h30m)', () => {
    expect(formatSpan(5_400_000)).toBe('1h30m');
    expect(formatSpan(0)).toBe('0s');
    expect(formatSpan(86_400_000)).toBe('1d');
  });
});

describe('ot schedule add', () => {
  it('shows the draft and writes nothing when nobody can confirm', async () => {
    const rig = await makeRig();
    const run = await schedule(rig, 'add', ['nightly'], cronOptions);
    expect(run.code).toBe(EXIT_USAGE);
    expect(run.out[0]).toBe('Draft of the schedule (nothing was saved yet):');
    expect(run.out.join('\n')).toContain('cron 0 9 * * *');
    expect(run.err[0]).toMatch(/^Nobody can confirm here/u);
    expect(await count(rig)).toBe(0);
  });

  it('asks, and does not write when the answer is no', async () => {
    const rig = await makeRig();
    const run = await schedule(rig, 'add', ['nightly'], cronOptions, { answer: false });
    expect(run.code).toBe(EXIT_OK);
    expect(run.asked).toEqual(['Save this schedule?']);
    expect(run.out.at(-1)).toBe('Not saved.');
    expect(await count(rig)).toBe(0);
  });

  it('saves when the answer is yes, and says the id and the next moment', async () => {
    const rig = await makeRig();
    const run = await schedule(rig, 'add', ['nightly'], cronOptions, { answer: true });
    expect(run.code).toBe(EXIT_OK);
    expect(run.out.at(-1)).toMatch(
      /^Saved SCH1\. Next: 2026-05-11 09:00 \(America\/Sao_Paulo\)\.$/u,
    );
    expect(await count(rig)).toBe(1);
    expect(rig.wake).toHaveBeenCalledTimes(1);
  });

  it('saves with --yes and asks nothing', async () => {
    const rig = await makeRig();
    const run = await schedule(rig, 'add', ['nightly'], { ...cronOptions, yes: true });
    expect(run.code).toBe(EXIT_OK);
    expect(run.asked).toEqual([]);
    expect(await count(rig)).toBe(1);
  });

  it('prints only the draft as JSON with --json and no --yes, and saves with both', async () => {
    const rig = await makeRig();
    const draft = await schedule(rig, 'add', ['nightly'], { ...cronOptions, json: true });
    expect(draft.code).toBe(EXIT_OK);
    expect(JSON.parse(draft.out.join('\n'))).toMatchObject({ confirmed: false });
    expect(await count(rig)).toBe(0);
    const saved = await schedule(rig, 'add', ['nightly'], {
      ...cronOptions,
      json: true,
      yes: true,
    });
    expect(JSON.parse(saved.out.join('\n'))).toMatchObject({
      confirmed: true,
      schedule: { id: 'SCH1' },
    });
    expect(await count(rig)).toBe(1);
  });

  it('takes a wall time of --at in --tz, once', async () => {
    const rig = await makeRig();
    const run = await schedule(rig, 'add', ['nightly'], {
      at: '2026-05-10 15:00',
      scenario: 'S1',
      tz: 'America/Sao_Paulo',
      yes: true,
    });
    expect(run.code).toBe(EXIT_OK);
    expect(run.out.join('\n')).toContain('once, at 2026-05-10 15:00');
    const one = await rig.call('GET', '/v1/schedules/SCH1');
    expect(one.json.schedule.trigger).toEqual({
      kind: 'once',
      at: Date.parse('2026-05-10T18:00:00Z'),
    });
  });

  it('takes an instant with an offset in --at', async () => {
    const rig = await makeRig();
    const run = await schedule(rig, 'add', ['nightly'], {
      at: '2026-05-10T15:00:00-03:00',
      scenario: 'S1',
      tz: 'America/Sao_Paulo',
      yes: true,
    });
    expect(run.code).toBe(EXIT_OK);
    const one = await rig.call('GET', '/v1/schedules/SCH1');
    expect(one.json.schedule.trigger.at).toBe(Date.parse('2026-05-10T18:00:00Z'));
  });

  it('takes --every and the rules as options, and keeps them', async () => {
    const rig = await makeRig();
    const run = await schedule(rig, 'add', ['nightly'], {
      every: '90m',
      scenario: 'S1',
      tz: 'UTC',
      input: '{"issue":7}',
      range: '^1.0.0',
      overlap: 'queue',
      missedMode: 'skip',
      missedWindow: '2h',
      maxDelay: 'unlimited',
      osTrigger: 'off',
      paused: true,
      yes: true,
    });
    // The fake library resolves any range for `nightly`.
    expect(run.code).toBe(EXIT_OK);
    expect(run.out.join('\n')).toContain('every 1h30m after each run ends');
    const one = await rig.call('GET', '/v1/schedules/SCH1');
    expect(one.json.schedule).toMatchObject({
      state: 'paused',
      trigger: { kind: 'interval', everyMs: 5_400_000 },
      rules: {
        scenario: 'S1',
        inputs: { issue: 7 },
        version_range: '^1.0.0',
        overlap: 'queue',
        missed_mode: 'skip',
        missed_window: '2h',
        quota_max_delay: 'unlimited',
        os_trigger: 'off',
      },
    });
  });

  it('takes --after-reset with --wait and --window', async () => {
    const rig = await makeRig();
    const run = await schedule(rig, 'add', ['nightly'], {
      afterReset: 'P1',
      wait: '5m',
      window: '5h',
      scenario: 'S1',
      tz: 'UTC',
      yes: true,
    });
    expect(run.code).toBe(EXIT_OK);
    const one = await rig.call('GET', '/v1/schedules/SCH1');
    expect(one.json.schedule.trigger).toEqual({
      kind: 'after_reset',
      profileId: 'P1',
      window: '5h',
      delayMs: 300_000,
    });
  });

  it('says the zone of the machine when --tz is left out', async () => {
    const rig = await makeRig();
    const run = await schedule(rig, 'add', ['nightly'], {
      cron: '0 9 * * *',
      scenario: 'S1',
      yes: true,
    });
    expect(run.code).toBe(EXIT_OK);
    expect(run.out.join('\n')).toContain(
      'The time zone is the one of this machine (UTC); use --tz to choose another.',
    );
  });

  it('is a wrong usage for a bad option, before it looks for the daemon', async () => {
    const rig = await makeRig();
    const wrong = async (options: Partial<ScheduleOptions>, message: string): Promise<void> => {
      const run = await schedule(rig, 'add', ['nightly'], { scenario: 'S1', ...options });
      expect(run.code, message).toBe(EXIT_USAGE);
      expect(run.err[0]).toBe(message);
    };
    await wrong(
      {},
      'Option --cron: give exactly one trigger: --cron, --at, --every or --after-reset',
    );
    await wrong(
      { cron: '0 9 * * *', every: '1h' },
      'Option --cron: give exactly one trigger: --cron, --at, --every or --after-reset',
    );
    await wrong({ cron: '0 9 * * *', scenario: undefined }, 'Option --scenario: a value is needed');
    await wrong(
      { at: 'tomorrow' },
      'Option --at: use YYYY-MM-DD HH:MM (in --tz) or an instant with an offset, such as 2026-12-01T09:00:00-03:00',
    );
    await wrong({ every: 'often' }, 'Option --every: use a duration such as 30m, 2h or 1d');
    await wrong(
      { cron: '0 9 * * *', tz: 'Mars/Olympus' },
      'Option --tz: not a time zone the system knows (use an IANA name, such as America/Sao_Paulo)',
    );
    await wrong({ cron: '0 9 * * *', input: '[1]' }, 'Option --input: a JSON object is needed');
    await wrong(
      { cron: '0 9 * * *', overlap: 'both' },
      'Option --overlap: use one of: skip, queue, replace',
    );
    await wrong(
      { cron: '0 9 * * *', maxDelay: 'never' },
      'Option --max-delay: use a duration such as 30m, 2h or 1d',
    );
    expect(await count(rig)).toBe(0);
  });

  it('prints what the daemon refused: an unknown workflow', async () => {
    const rig = await makeRig();
    const run = await schedule(rig, 'add', ['ghost'], { ...cronOptions, yes: true });
    expect(run.code).toBe(EXIT_FAILED);
    expect(run.err[0]).toMatch(/^The daemon refused \(invalid_input\): /u);
    expect(run.err[0]).toContain('ghost');
    expect(await count(rig)).toBe(0);
  });

  it('is a wrong usage without exactly one workflow', async () => {
    const rig = await makeRig();
    const run = await schedule(rig, 'add', [], cronOptions);
    expect(run.code).toBe(EXIT_USAGE);
    expect(run.err[0]).toBe(
      'Wrong arguments for "ot schedule add". Use: ot schedule add <workflow>',
    );
  });
});

describe('the other actions', () => {
  async function saved(rig: Rig): Promise<void> {
    await schedule(rig, 'add', ['nightly'], { ...cronOptions, yes: true });
  }

  it('lists the schedules, and says when there are none', async () => {
    const rig = await makeRig();
    expect((await schedule(rig, 'list', [])).out).toEqual(['No schedules.']);
    await saved(rig);
    const run = await schedule(rig, 'list', []);
    expect(run.code).toBe(EXIT_OK);
    expect(run.out).toHaveLength(1);
    expect(run.out[0]).toContain('SCH1');
    expect(run.out[0]).toContain('active');
    expect(run.out[0]).toContain('nightly');
    expect(run.out[0]).toContain('cron 0 9 * * *');
    expect(run.out[0]).toContain('next: 2026-05-11 09:00');
    const json = await schedule(rig, 'list', [], { json: true });
    expect(JSON.parse(json.out.join('\n')).items).toHaveLength(1);
  });

  it('filters the list by state and by workflow', async () => {
    const rig = await makeRig();
    await saved(rig);
    expect((await schedule(rig, 'list', [], { state: 'paused' })).out).toEqual(['No schedules.']);
    expect((await schedule(rig, 'list', [], { target: 'other' })).out).toEqual(['No schedules.']);
    expect(
      (await schedule(rig, 'list', [], { state: 'active', target: 'nightly' })).out,
    ).toHaveLength(1);
    const bad = await schedule(rig, 'list', [], { state: 'sleeping' });
    expect(bad.code).toBe(EXIT_USAGE);
    expect(bad.err[0]).toBe('Option --state: use one of: active, paused, completed');
  });

  it('shows one schedule, in any case of the id', async () => {
    const rig = await makeRig();
    await saved(rig);
    const run = await schedule(rig, 'show', ['sch1']);
    expect(run.code).toBe(EXIT_OK);
    expect(run.out[0]).toBe('Schedule SCH1:');
    expect(run.out.join('\n')).toContain('Scenario:   S1');
    expect(run.out.join('\n')).toContain('Time zone:  America/Sao_Paulo');
    const missing = await schedule(rig, 'show', ['SCH9']);
    expect(missing.code).toBe(EXIT_FAILED);
    expect(missing.err[0]).toMatch(/^The daemon refused \(not_found\)/u);
  });

  it('pauses and resumes', async () => {
    const rig = await makeRig();
    await saved(rig);
    expect((await schedule(rig, 'pause', ['SCH1'])).out).toEqual(['Paused SCH1.']);
    expect((await schedule(rig, 'list', [], { state: 'paused' })).out).toHaveLength(1);
    const resumed = await schedule(rig, 'resume', ['SCH1']);
    expect(resumed.out[0]).toMatch(/^Resumed SCH1\. Next: 2026-05-11 09:00/u);
    expect((await schedule(rig, 'pause', ['SCH9'])).code).toBe(EXIT_FAILED);
  });

  it('removes with --yes, asks otherwise, and keeps it when the answer is no', async () => {
    const rig = await makeRig();
    await saved(rig);
    const kept = await schedule(rig, 'rm', ['SCH1'], {}, { answer: false });
    expect(kept.asked).toEqual(['Remove SCH1 and the history of its moments?']);
    expect(kept.out).toEqual(['Kept SCH1.']);
    expect(await count(rig)).toBe(1);
    const removed = await schedule(rig, 'rm', ['SCH1'], {}, { answer: true });
    expect(removed.out).toEqual(['Removed SCH1.']);
    expect(await count(rig)).toBe(0);
    await saved(rig);
    const yes = await schedule(rig, 'rm', ['SCH1'], { yes: true }, { answer: false });
    expect(yes.asked).toEqual([]);
    expect(yes.out).toEqual(['Removed SCH1.']);
  });

  it('removes with no terminal to ask (a script), and says not found for an unknown id', async () => {
    const rig = await makeRig();
    await saved(rig);
    expect((await schedule(rig, 'rm', ['SCH1'])).code).toBe(EXIT_OK);
    expect((await schedule(rig, 'rm', ['SCH1'])).code).toBe(EXIT_FAILED);
  });

  it('fires a schedule now', async () => {
    const rig = await makeRig();
    await saved(rig);
    const run = await schedule(rig, 'run', ['sch1']);
    expect(run.code).toBe(EXIT_OK);
    expect(run.out).toEqual(['SCH1: 1 run started.']);
    expect(rig.fire).toHaveBeenCalledWith('SCH1');
    const json = await schedule(rig, 'run', ['SCH1'], { json: true });
    expect(JSON.parse(json.out.join('\n'))).toEqual({ schedule: 'SCH1', started: 1 });
    expect((await schedule(rig, 'run', ['SCH404'])).code).toBe(EXIT_FAILED);
  });

  it('is a wrong usage on the wrong number of arguments', async () => {
    const rig = await makeRig();
    const list = await schedule(rig, 'list', ['x']);
    expect(list.code).toBe(EXIT_USAGE);
    expect(list.err[0]).toBe('Wrong arguments for "ot schedule list". Use: ot schedule list ');
    const show = await schedule(rig, 'show', []);
    expect(show.err[0]).toBe('Wrong arguments for "ot schedule show". Use: ot schedule show <id>');
  });

  it('speaks Portuguese when the locale says so', async () => {
    const rig = await makeRig();
    const run = await schedule(
      rig,
      'add',
      ['nightly'],
      { ...cronOptions, yes: true },
      { locale: 'pt-BR' },
    );
    expect(run.out[0]).toBe('Rascunho da agenda (nada foi salvo ainda):');
    expect(run.out.at(-1)).toMatch(/^Salvou SCH1\. Próximo: /u);
    expect((await schedule(rig, 'list', [], {}, { locale: 'pt-BR' })).out[0]).toContain('ativa');
  });
});

describe('ot schedule through main()', () => {
  async function ot(argv: readonly string[]): Promise<Omit<Run, 'asked'>> {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main([...argv, '--data-dir', join(folder, 'data')], {
      env: { PATH: '/nowhere' },
      platform: 'linux',
      homedir: join(folder, 'home'),
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      systemLocale: 'en',
      version: '0.0.0-test',
    });
    return { code, out, err };
  }

  it('is a wrong usage without an action, or with an unknown one', async () => {
    const missing = await ot(['schedule']);
    expect(missing.code).toBe(EXIT_USAGE);
    expect(missing.err[0]).toMatch(/^Missing action for "ot schedule"/u);
    const unknown = await ot(['schedule', 'delete']);
    expect(unknown.code).toBe(EXIT_USAGE);
    expect(unknown.err[0]).toMatch(/^Unknown action "delete" for "ot schedule"/u);
  });

  it('is a wrong usage on a bad option, before it looks for the daemon', async () => {
    const run = await ot(['schedule', 'add', 'nightly', '--cron', '0 9 * * *']);
    expect(run.code).toBe(EXIT_USAGE);
    expect(run.err[0]).toBe('Option --scenario: a value is needed');
  });

  it('says there is no daemon when none runs on the data folder, and exits 1', async () => {
    const run = await ot(['schedule', 'list']);
    expect(run.code).toBe(EXIT_FAILED);
    expect(run.err[0]).toMatch(/^No daemon is running/u);
  });

  it('shows the help of the command', async () => {
    const run = await ot(['schedule', '--help']);
    expect(run.code).toBe(EXIT_OK);
    expect(run.out.join('\n')).toContain('ot schedule <action>');
  });
});
