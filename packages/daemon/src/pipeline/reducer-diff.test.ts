// SPDX-License-Identifier: MPL-2.0
/* eslint-disable */
// TEMPORARY (P10d): differential fuzz between the XState machine and the stage reducers.
import { initialTransition, transition } from 'xstate';
import { describe, expect, it } from 'vitest';
import type { PlayFlowRef } from './context.js';
import { CRITICAL_EXCEPTIONS, MENU_OPTIONS } from './definitions.js';
import type { PlayEffect } from './effects.js';
import type { MachineEvent } from './events.js';
import { playMachine, type PlayDecision } from './machine.js';
import { limitsOf } from './model-fixture.js';
import { canPlay, initialPlay, reducePlay } from './reducer.js';

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEMANDS = ['d1', 'd2', 'd3', 'zz'];

function generate(r: () => number, now: number): MachineEvent {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)] as T;
  const demandId = pick(DEMANDS);
  const bool = () => r() < 0.5;
  const base = { at: now };
  const kinds = [
    () => ({ type: 'START' as const, ...(bool() ? { dispenseCritic: { reason: 'r' } } : {}) }),
    () => ({ type: 'CANCEL' as const }),
    () => ({ type: 'PAUSE' as const, mode: pick(['drain', 'interrupt'] as const) }),
    () => ({ type: 'RESUME' as const }),
    () => ({ type: 'PLAN_SUBMITTED' as const, hasOpenQuestions: r() < 0.3 }),
    () => ({ type: 'QUESTIONS_ANSWERED' as const }),
    () => ({ type: 'PLAN_REVIEWED' as const, approved: r() < 0.75, reason: 'why' }),
    () => {
      const valid = r() < 0.7;
      const ids = DEMANDS.slice(0, 1 + Math.floor(r() * 3));
      return {
        type: 'SCRIPT_VALIDATED' as const,
        valid,
        ...(valid ? { demandIds: ids } : {}),
        ...(valid && bool() ? { keptDemandIds: ids.slice(0, 1) } : {}),
      };
    },
    () => ({ type: 'SCRIPT_REVIEWED' as const, approved: r() < 0.7, reason: 'sr' }),
    () => ({
      type: 'REBASE_CONFLICT' as const,
      demandId,
      mode: pick(['redo', 'script_failure', 'resolve_attempt'] as const),
      files: ['a'],
    }),
    () => ({ type: 'DEMAND_STARTED' as const, demandId, ...(bool() ? { timeoutMin: 5 } : {}) }),
    () => ({ type: 'DEMAND_APPROVED' as const, demandId }),
    () => ({ type: 'ATTEMPT_FAILED' as const, demandId, reason: 'af' }),
    () => ({ type: 'DEMAND_BLOCKED' as const, demandId, reason: 'db' }),
    () => ({ type: 'ACTOR_TIMED_OUT' as const, demandId }),
    () => ({ type: 'ACTOR_CANCELLED' as const, demandId, ...(bool() ? { reason: 'c' } : {}) }),
    () => ({ type: 'ACTOR_REFUSED' as const, demandId }),
    () => ({ type: 'RESUMES_EXCEEDED' as const, demandId }),
    () => ({
      type: 'DEPENDENCY_REDONE' as const,
      demandId,
      dependentIds: ['d2'],
      ...(bool() ? { verified: true } : {}),
    }),
    () => {
      const point = pick([
        'actor_timeout',
        'refusal_or_permission',
        'resumes_exceeded',
        'dependency_redone',
        'classify_critique',
      ] as const);
      const answers = {
        actor_timeout: () => ({ action: pick(['accept_partial', 'reassign']) }),
        refusal_or_permission: () => ({
          action: pick(['reformulate', 'switch_executor', 'ask_producer']),
        }),
        resumes_exceeded: () => ({ action: pick(['handoff', 'fail_attempt', 'ask_producer']) }),
        dependency_redone: () => ({ action: pick(['rebase', 'redo']) }),
        classify_critique: () => {
          const failures = Array.from({ length: 1 + Math.floor(r() * 2) }, () => {
            const kind = pick(['execution', 'script', 'structural', 'critical_exception'] as const);
            return {
              kind,
              ...(kind === 'execution' ? { demandIds: [pick(DEMANDS.slice(0, 3))] } : {}),
              ...(kind === 'critical_exception' ? { exception: pick(CRITICAL_EXCEPTIONS) } : {}),
              ...(bool() ? { note: 'n' } : {}),
            };
          });
          return { failures };
        },
      };
      return {
        type: 'JUDGED' as const,
        point,
        ...(point === 'classify_critique' ? {} : { demandId }),
        answer: answers[point]() as never,
      };
    },
    () => ({ type: 'INTEGRATED' as const, ok: r() < 0.8, reason: 'int' }),
    () => ({ type: 'CRITIQUED' as const, approved: r() < 0.3, reason: 'crit' }),
    () => ({ type: 'SUBMIT_FAILED' as const, ...(bool() ? { demandId } : {}), reason: 'sf' }),
    () => ({
      type: 'BASE_DRIFT' as const,
      mode: pick(['update', 'ask'] as const),
      files: ['f'],
      reason: 'bd',
    }),
    () => ({ type: 'DELIVERY_ASK' as const }),
    () => ({ type: 'DELIVERY_ASK_UNANSWERED' as const, cause: pick(['timeout', 'left'] as const) }),
    () => ({ type: 'DELIVERED' as const }),
    () => ({
      type: 'PRODUCER_CHOSE' as const,
      option: pick(MENU_OPTIONS),
      need: 'new need',
      reason: 'because',
    }),
  ];
  return { ...pick(kinds)(), ...base } as MachineEvent;
}

const FLOWS: (PlayFlowRef | undefined)[] = [
  undefined,
  { id: 'f1', version: 1, hash: 'h', skip: ['plan_review'] },
  { id: 'f2', version: 1, hash: 'h', skip: ['critique'] },
  { id: 'f3', version: 1, hash: 'h', skip: ['plan_review', 'critique'] },
];

describe('differential: XState machine vs stage reducers', () => {
  it('agrees on every step of 6000 random plays', () => {
    let steps = 0;
    const reached = new Set<string>();
    const pairs = new Set<string>();
    for (let seed = 1; seed <= 6000; seed++) {
      const r = rng(seed);
      const limits = limitsOf((['economical', 'moderate', 'persistent'] as const)[seed % 3]!);
      const flow = FLOWS[seed % FLOWS.length];
      const input = { playId: 'p1', need: 'n', limits, flow };
      let [old] = initialTransition(playMachine, input);
      let mine = initialPlay(input);
      let now = 1_000_000;
      // a guided prefix makes the deep states reachable
      const length = 30 + Math.floor(r() * 120);
      for (let i = 0; i < length; i++) {
        now += Math.floor(r() * 5000);
        let event = generate(r, now);
        for (let k = 0; k < 40; k++) {
          const dull =
            event.type === 'CANCEL' ? r() < 0.97 : event.type === 'PAUSE' ? r() < 0.8 : false;
          if (!dull && (r() < 0.1 || old.can(event))) break;
          event = generate(r, now);
        }
        const oldCan = old.can(event);
        expect(canPlay(mine, event), `can ${event.type} @${mine.value} seed ${seed}`).toBe(oldCan);
        const step = reducePlay(mine, event);
        if (!oldCan) {
          expect(step).toBeUndefined();
          continue;
        }
        const [next, actions] = transition(playMachine, old, event);
        const effects: PlayEffect[] = [];
        const decisions: PlayDecision[] = [];
        for (const action of actions) {
          const params = action.params as
            { effects?: PlayEffect[]; decision?: PlayDecision } | undefined;
          if (action.type === 'emit' && params?.effects !== undefined)
            effects.push(...params.effects);
          if (action.type === 'record' && params?.decision !== undefined)
            decisions.push(params.decision);
        }
        const where = `seed ${seed} step ${i} ${old.value} + ${event.type}`;
        expect(step, where).toBeDefined();
        expect(step!.snapshot.value, where).toBe(next.value);
        expect(step!.snapshot.status, where).toBe(next.status);
        expect(step!.snapshot.context, where).toEqual(next.context);
        expect(step!.effects, where).toEqual(effects);
        expect(step!.decisions, where).toEqual(decisions);
        old = next;
        mine = step!.snapshot;
        reached.add(`${step!.from}>${mine.value}`);
        pairs.add(`${step!.from}+${event.type}`);
        steps++;
        if (mine.status === 'done') break;
      }
    }
    console.log(
      `fuzz: ${String(steps)} steps, ${String(reached.size)} distinct transitions, ${String(pairs.size)} state+event pairs`,
    );
    console.log([...reached].sort().join(' '));
    expect(steps).toBeGreaterThan(1000);
  }, 120_000);
});
