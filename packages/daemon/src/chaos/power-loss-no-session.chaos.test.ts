// SPDX-License-Identifier: MPL-2.0
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { disposeTestGitIsolation } from '@otheater/sdk';
import {
  assertHarnessBuilt,
  ChaosRig,
  ChaosSlicer,
  resolveSeed,
  SeededRandom,
  type RunReport,
} from './harness.js';
import { assertInvariants } from './invariants.js';
import {
  crashDaemon,
  killTree,
  recentEvents,
  restartDaemon,
  startDaemon,
  verdictAfter,
  SCENARIO_LINE,
} from './scenario-a-fixture.js';
import {
  chooseCredential,
  MECHANISM,
  NO_SESSION_CHILD_SCRIPT,
  vaultEvents,
  type Credential,
  type NoSessionReport,
} from './no-session-fixture.js';

/**
 * Chaos A, power loss with nobody logged on (Phase 10b, P6a; docs/31, P6): the power goes (level i
 * of `power-loss.chaos.test.ts`: every process of the run dies by `SIGKILL`) and the machine boots
 * as a service does, with the environment of P1 (`spikes/no-session`, `nosession`): `HOME`, `PATH`,
 * `USER` and `LANG` and nothing else, so no `DBUS_SESSION_BUS_ADDRESS`, `XDG_RUNTIME_DIR` or
 * `DISPLAY`; a session of its own (`setsid`); stdin from `/dev/null` (see `noSessionEnv` and
 * `ChaosRig` in `harness.ts`; the child reports what it saw of itself, and the cases check it).
 *
 * - the daemon opens the vault by the credential of the service (`vault.unlock: service_credential`)
 *   with no prompt: `vault.unlocked` carries the mechanism of the path (see below), and the
 *   reconciliation then resumes the play, with I1 to I8;
 * - a schedule that fell due while the power was off runs once on the boot (the case of
 *   `daemon-killed.chaos.test.ts`, Phase 9b);
 * - without the credential, or with one that does not open the vault, the boot writes
 *   `daemon.notice` `vault_credential_missing` or `vault_credential_failed` and then `vault_locked`,
 *   and goes on: it does not hang waiting for a prompt that no one can answer.
 *
 * The path of the credential ([proposta], `OT_CHAOS_CREDENTIAL=auto|real|fake`, see
 * `chooseCredential`): the real `systemd-creds` (P3a, mechanism `systemd-creds`, key `user`, no
 * root) when the machine can seal and open it with no session, else the fake source of the tests
 * (mechanism `fake`). The log of the run says which one was used and why. Linux only.
 */

beforeAll(assertHarnessBuilt);
afterAll(disposeTestGitIsolation);

const SEED = resolveSeed(process.env, 20_261_201);
/** The cases of this file that the shard of the CI runs (`OT_CHAOS_SHARD`; all of them when unset). */
const slicer = new ChaosSlicer();
const MINUTE = 60_000;
const STEP_MS = 150_000;

/** The named points of the kill ([proposta]: a subset of `power-loss.chaos.test.ts`, one per kind). */
const POINTS: readonly string[] = [
  'effects.after_intend:open_pr',
  'effects.after_execute:open_pr',
  'effects.after_resolve:open_pr',
  'store.before_commit#4',
];
const RANGE_MS = 12_000;

const NOTES = {
  missing: ['vault_credential_missing', 'vault_locked'],
  failed: ['vault_credential_failed', 'vault_locked'],
};

type Report = RunReport & NoSessionReport;

describe.skipIf(process.platform !== 'linux')(
  'chaos A, power loss with nobody logged on',
  { timeout: 10 * MINUTE },
  () => {
    let credential: Credential;
    beforeAll(() => {
      credential = chooseCredential();
    });

    /** A run whose children boot with no session and the credential of the chosen path. */
    function newRig(): Promise<ChaosRig> {
      return ChaosRig.create({
        script: NO_SESSION_CHILD_SCRIPT,
        session: 'none',
        env: credential.env,
      });
    }

    /** What the boot with nobody logged on must look like to the child itself. */
    function expectNoSession(report: Report): void {
      expect(report.noSession.sessionVariables).toEqual([]);
      expect(report.noSession.sessionLeader).toBe(true);
      expect(report.noSession.stdin).toBe('/dev/null');
    }

    /** One more `vault.unlocked` with the mechanism of the path, no notice, a vault that is open. */
    function expectUnlockedOnBoot(rig: ChaosRig, report: Report, before: readonly string[]): void {
      const events = vaultEvents(rig.storePath);
      expect(events.unlocked.length, recentEvents(rig.storePath)).toBe(before.length + 1);
      expect(new Set(events.unlocked)).toEqual(new Set([MECHANISM[credential.path]]));
      expect(events.notices, recentEvents(rig.storePath)).toEqual([]);
      expect(report.vaultLocked).toBe(false);
      expectNoSession(report);
    }

    function unlockedBefore(rig: ChaosRig): readonly string[] {
      return vaultEvents(rig.storePath).unlocked;
    }

    describe('the power goes and the boot has no session', () => {
      it.each(slicer.take(POINTS))('killed at %s', async (point) => {
        const rig = await newRig();
        try {
          await credential.seal(rig);
          const killed = await crashDaemon(rig, { mode: 'first', point, wholeTree: true });
          expect(killed.crash?.point).toBe(point.split(/[:#]/)[0]);
          const before = unlockedBefore(rig);
          const report = (await restartDaemon(rig)) as Report;
          verdictAfter(rig, [killed], report);
          expectUnlockedOnBoot(rig, report, before);
        } finally {
          await rig.dispose();
        }
      });

      it.runIf(slicer.has())('killed at a random instant', async () => {
        const delayMs = new SeededRandom(SEED).int(0, RANGE_MS);
        const rig = await newRig();
        try {
          await credential.seal(rig);
          const killed = await crashDaemon(rig, { mode: 'first', delayMs, wholeTree: true });
          const before = unlockedBefore(rig);
          const report = (await restartDaemon(rig)) as Report;
          try {
            verdictAfter(rig, [killed], report, { atLeastOneBoot: false });
            expectUnlockedOnBoot(rig, report, before);
          } catch (error) {
            throw new Error(
              `killed ${String(delayMs)} ms after STARTED (OT_CHAOS_SEED=${String(SEED)}): ${String(error)}`,
              { cause: error },
            );
          }
        } finally {
          await rig.dispose();
        }
      });
    });

    describe('a schedule that fell due while the power was off', () => {
      it.runIf(slicer.has())('runs once on the boot with no session', async () => {
        const rig = await newRig();
        const clock = { OT_CHILD_REAL_CLOCK: '1', OT_CHILD_INSTALL_NOTE: '1' };
        const keepGoing = { ...clock, OT_CHILD_NO_WAIT: '1' };
        try {
          await credential.seal(rig);
          // The first daemon only opens a chat: it gives the schedule a scenario to run in.
          const first = startDaemon(rig, 'chat', undefined, clock);
          const { scenarioId } = (await first.line(SCENARIO_LINE, STEP_MS)) as {
            scenarioId: string;
          };
          // The power goes (everything dies); a schedule for an instant a little ahead is written to
          // the store; the instant passes while the machine is off.
          first.process.kill('SIGKILL');
          await first.exited;
          killTree(rig);
          const killed = { census: rig.census() };
          const instant = Date.now() + 3_000;
          const db = new DatabaseSync(rig.storePath);
          try {
            db.prepare(
              "INSERT INTO schedules (id, seq, target, kind, params, timezone, state, rules, next_fire_at, created_at, updated_at) VALUES ('SCH1', 1, 'scheduled-note', 'once', ?, 'UTC', 'active', ?, ?, ?, ?)",
            ).run(
              JSON.stringify({ at: instant }),
              JSON.stringify({ scenario: scenarioId }),
              instant,
              Date.now(),
              Date.now(),
            );
          } finally {
            db.close();
          }
          while (Date.now() < instant + 500) {
            await new Promise((resolve) => setTimeout(resolve, 50));
          }

          // The boot fires the moment once: one run, one play, one `schedule.fired`, and the vault
          // was opened by the credential on the way.
          const before = unlockedBefore(rig);
          const report = (await restartDaemon(rig, keepGoing)) as Report;
          const afterBoot = scheduledState(rig.storePath);
          expect(afterBoot.schedules).toEqual([{ id: 'SCH1', state: 'completed' }]);
          expect(afterBoot.runs).toHaveLength(1);
          expect(afterBoot.runs[0]?.scheduled_for).toBe(instant);
          expect(afterBoot.fired, recentEvents(rig.storePath)).toBe(1);
          expect(afterBoot.plays).toEqual([afterBoot.runs[0]?.workflow_run_id]);
          expectUnlockedOnBoot(rig, report, before);

          // ... and one more boot does not run it again.
          const again = (await restartDaemon(rig, keepGoing)) as Report;
          const afterSecond = scheduledState(rig.storePath);
          expect(afterSecond.runs.map((run) => run.id)).toEqual(
            afterBoot.runs.map((run) => run.id),
          );
          expect(afterSecond.runs[0]?.state).toBe('finished');
          expect(afterSecond.fired).toBe(1);
          expect(afterSecond.plays).toEqual(afterBoot.plays);
          expectNoSession(again);

          // I1 to I8 (see the same case of `daemon-killed.chaos.test.ts`).
          assertInvariants(
            rig.evaluate({
              census: killed.census,
              report: again,
              boots: again.recovered.length,
              explainedStates: [
                'DONE',
                ...report.plays.map((play) => play.state),
                ...again.plays.map((play) => play.state),
              ],
            }),
          );
        } finally {
          await rig.dispose();
        }
      });
    });

    describe('the credential of the service is not there to open the vault', () => {
      it.runIf(slicer.has())(
        'without a credential the boot says so, stays locked and does not hang',
        async () => {
          const rig = await newRig();
          try {
            const started = Date.now();
            const report = (await restartDaemon(rig)) as Report;
            const events = vaultEvents(rig.storePath);
            expect(events.notices, recentEvents(rig.storePath)).toEqual(NOTES.missing);
            expect(events.unlocked).toEqual([]);
            expect(report.vaultLocked).toBe(true);
            expectNoSession(report);
            // It came to a report and exited by itself, not by the timeout of the test.
            expect(Date.now() - started).toBeLessThan(STEP_MS);
          } finally {
            await rig.dispose();
          }
        },
      );

      it.runIf(slicer.has())(
        'with a credential that does not open the vault the boot says so, stays locked and does not hang',
        async () => {
          const rig = await newRig();
          try {
            // A boot with the right credential makes the vault; then the credential is spoiled.
            await credential.seal(rig);
            const good = (await restartDaemon(rig)) as Report;
            expect(good.vaultLocked).toBe(false);
            expect(vaultEvents(rig.storePath).unlocked).toEqual([MECHANISM[credential.path]]);
            credential.corrupt(rig);
            const started = Date.now();
            const report = (await restartDaemon(rig)) as Report;
            const events = vaultEvents(rig.storePath);
            expect(events.notices, recentEvents(rig.storePath)).toEqual(NOTES.failed);
            expect(events.unlocked).toEqual([MECHANISM[credential.path]]);
            expect(report.vaultLocked).toBe(true);
            expectNoSession(report);
            expect(Date.now() - started).toBeLessThan(STEP_MS);
          } finally {
            await rig.dispose();
          }
        },
      );
    });
  },
);

/** What the agenda and the runs of the store say (the schedule case reads it after each boot). */
function scheduledState(storePath: string): {
  schedules: { id: string; state: string }[];
  runs: { id: string; scheduled_for: number; state: string; workflow_run_id: string | null }[];
  fired: number;
  plays: string[];
} {
  const db = new DatabaseSync(storePath);
  try {
    return {
      schedules: db.prepare('SELECT id, state FROM schedules ORDER BY seq').all() as {
        id: string;
        state: string;
      }[],
      runs: db
        .prepare('SELECT id, scheduled_for, state, workflow_run_id FROM schedule_runs ORDER BY seq')
        .all() as {
        id: string;
        scheduled_for: number;
        state: string;
        workflow_run_id: string | null;
      }[],
      fired: (
        db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'schedule.fired'").get() as {
          n: number;
        }
      ).n,
      plays: (db.prepare('SELECT id FROM plays ORDER BY id').all() as { id: string }[]).map(
        (row) => row.id,
      ),
    };
  } finally {
    db.close();
  }
}
