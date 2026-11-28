// SPDX-License-Identifier: MPL-2.0
// Shared by the tests of `run_play` and of the ready workflows only (excluded from the build).
import type { DeliverySettings, HeldDelivery } from '@otheater/core';
import type {
  DeliverHeldResult,
  PlayDeliveries,
  PushHeldResult,
} from '../../../orchestration/play-effects.js';
import type { PlayRunOpen, PlayRunOutcome, PlayRunPort } from './run-play.js';

/** One play the fake knows: what it was opened for and, once it ended, what it left. */
export interface FakePlay {
  readonly playId: string;
  readonly scenarioId: string;
  readonly need: string;
  /** P10f-b: what the step asked (stop before the push, work on top of a pull request). */
  readonly delivery?: DeliverySettings;
  outcome: PlayRunOutcome | undefined;
}

/** What a play that delivered leaves: the branch, a pull request and a summary. */
export function deliveredOutcome(overrides: Partial<PlayRunOutcome> = {}): PlayRunOutcome {
  return {
    state: 'DONE',
    branch: 'otheater/play-x',
    pullRequest: { number: 9, url: 'https://code-host.invalid/pull/9' },
    summary: 'Play ended DONE. Pull request #9: https://code-host.invalid/pull/9',
    ...overrides,
  };
}

/** What a play that stopped before the push leaves (P10f-b): the work is local, nothing was pushed. */
export function heldOutcome(overrides: Partial<PlayRunOutcome> = {}): PlayRunOutcome {
  return {
    state: 'DONE',
    branch: 'otheater/play-x',
    pullRequest: null,
    summary: 'Play ended DONE and stopped before the push: nothing was pushed.',
    held: { head: 'a'.repeat(40), base: 'main', changes: ' a.txt | 1 +' },
    ...overrides,
  };
}

/**
 * A `PlayRunPort` in memory: no orchestration, no client. A play stays open until the test ends it
 * (`finish`, `finishAll`) or until `autoFinish` is set, in which case it ends the moment it opens.
 * The object outlives a runtime, as the store of plays outlives a daemon.
 */
export class FakePlayRunPort implements PlayRunPort {
  readonly plays = new Map<string, FakePlay>();
  /** Every `open` that reached the port, in order. */
  readonly opened: FakePlay[] = [];
  /** When set, `open` refuses with this answer. */
  refuseWith: Extract<PlayRunOpen, { ok: false }> | undefined;
  /** When set, a play ends with this outcome as soon as it opens. */
  autoFinish: PlayRunOutcome | undefined;

  exists(playId: string): Promise<boolean> {
    return Promise.resolve(this.plays.has(playId));
  }

  open(request: {
    readonly playId: string;
    readonly scenarioId: string;
    readonly need: string;
    readonly delivery?: DeliverySettings;
  }): Promise<PlayRunOpen> {
    if (this.refuseWith !== undefined) return Promise.resolve(this.refuseWith);
    const play: FakePlay = { ...request, outcome: this.autoFinish };
    this.plays.set(request.playId, play);
    this.opened.push(play);
    return Promise.resolve({ ok: true });
  }

  outcome(playId: string): Promise<PlayRunOutcome | undefined> {
    return Promise.resolve(this.plays.get(playId)?.outcome);
  }

  /** What `link` recorded, by play. */
  readonly links = new Map<string, { readonly issue: number }>();

  link(playId: string, origin: { readonly issue: number }): Promise<void> {
    this.links.set(playId, origin);
    return Promise.resolve();
  }

  /** Every `cancel` that reached the port, in order. */
  readonly cancelled: { readonly playId: string; readonly reason: string }[] = [];
  /** When set, `cancel` rejects with this message. */
  cancelFails: string | undefined;

  cancel(playId: string, reason: string): Promise<'cancelled' | 'already_final' | 'not_found'> {
    if (this.cancelFails !== undefined) return Promise.reject(new Error(this.cancelFails));
    const play = this.plays.get(playId);
    if (play === undefined) return Promise.resolve('not_found');
    this.cancelled.push({ playId, reason });
    if (play.outcome !== undefined) return Promise.resolve('already_final');
    play.outcome = { state: 'CANCELLED', branch: '', pullRequest: null, summary: reason };
    return Promise.resolve('cancelled');
  }

  /** Ends a play, as the machine would. */
  finish(playId: string, outcome: PlayRunOutcome = deliveredOutcome()): void {
    const play = this.plays.get(playId);
    if (play === undefined) throw new Error(`no such play ${playId}`);
    play.outcome = outcome;
  }

  /** Ends every play that is still open. */
  finishAll(outcome: PlayRunOutcome = deliveredOutcome()): void {
    for (const play of this.plays.values()) play.outcome ??= outcome;
  }
}

/** A play that stopped before the push, with the commit the work started from (P10f-b). */
export function heldWork(overrides: Partial<HeldDelivery> = {}): HeldDelivery {
  return {
    branch: 'otheater/play-x',
    head: 'a'.repeat(40),
    base: 'main',
    demandIds: [],
    partial: false,
    criticWaived: false,
    changes: ' a.txt | 1 +',
    ...overrides,
  };
}

/** A delivery that went out as a pull request (the answer of `Workspace.deliver`). */
export function deliveredPr(number = 11): Extract<DeliverHeldResult, { kind: 'delivered' }> {
  return {
    kind: 'delivered',
    mode: 'pr',
    decision: { mode: 'pr', requestedMode: 'pr', requestedBy: 'producer', downgraded: false },
    branch: 'otheater/play-x',
    base: 'main',
    pushedSha: 'c'.repeat(40),
    pullRequest: { number, url: `https://code-host.invalid/pull/${String(number)}` },
  };
}

/**
 * `PlayDeliveries` in memory (P10f-b): what a held play left, and what the push answers. Every call
 * is written down, so a test sees what left the machine.
 */
export class FakePlayDeliveries implements PlayDeliveries {
  readonly held = new Map<string, HeldDelivery>();
  readonly delivered: string[] = [];
  readonly pushedTo: { readonly playId: string; readonly remoteBranch: string }[] = [];
  /** What `deliverHeld` answers; default a delivered pull request. */
  deliverAnswer: DeliverHeldResult = deliveredPr();
  /** What `pushHeldTo` answers (an `Error` is thrown); default a push of the held head. */
  pushAnswer: PushHeldResult | Error | undefined;

  heldOf(playId: string): Promise<{ readonly held: HeldDelivery } | undefined> {
    const held = this.held.get(playId);
    return Promise.resolve(held === undefined ? undefined : { held });
  }

  deliverHeld(playId: string): Promise<DeliverHeldResult> {
    this.delivered.push(playId);
    return Promise.resolve(this.deliverAnswer);
  }

  pushHeldTo(playId: string, remoteBranch: string): Promise<PushHeldResult> {
    this.pushedTo.push({ playId, remoteBranch });
    if (this.pushAnswer instanceof Error) return Promise.reject(this.pushAnswer);
    return Promise.resolve(
      this.pushAnswer ?? { kind: 'pushed', branch: remoteBranch, sha: 'd'.repeat(40) },
    );
  }
}
