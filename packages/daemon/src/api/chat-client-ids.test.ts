// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { ChatClientIds, type ChatClientClaim, type FirstClaim } from './chat-client-ids.js';

function make(
  options: { mode?: 'on' | 'off'; windowMs?: number; max?: number } = {},
  start = 1_000,
) {
  const clock = { value: start };
  const ids = new ChatClientIds({
    mode: options.mode ?? 'on',
    windowMs: options.windowMs ?? 600_000,
    max: options.max ?? 1000,
    now: () => clock.value,
  });
  return { ids, clock };
}

function first(claim: ChatClientClaim | undefined): FirstClaim {
  expect(claim?.kind).toBe('first');
  return claim as FirstClaim;
}

/** Lets the microtasks that are ready run. */
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Starts a claim that may have to wait; `claim` is set when it is answered. */
function pending(
  ids: ChatClientIds,
  scenarioId: string,
  clientId: string,
): { claim?: ChatClientClaim } {
  const holder: { claim?: ChatClientClaim } = {};
  void ids.claim(scenarioId, clientId).then((claim) => {
    holder.claim = claim;
  });
  return holder;
}

describe('the memory of the clientIds of the chat (N461)', () => {
  it('lets the first message of an id go in, and drops a repeat after it was accepted, reported once', async () => {
    const { ids } = make();
    first(await ids.claim('S1', 'c-1')).settle(true);
    expect(await ids.claim('S1', 'c-1')).toEqual({ kind: 'repeat', report: true });
    // The event is for the first repeat only.
    expect(await ids.claim('S1', 'c-1')).toEqual({ kind: 'repeat', report: false });
    expect(await ids.claim('S1', 'c-1')).toEqual({ kind: 'repeat', report: false });
  });

  it('keeps the ids apart by scenario and by id', async () => {
    const { ids } = make();
    first(await ids.claim('S1', 'c-1')).settle(true);
    first(await ids.claim('S2', 'c-1')).settle(true);
    first(await ids.claim('S1', 'c-2')).settle(true);
    expect(ids.size).toBe(3);
    expect((await ids.claim('S2', 'c-1')).kind).toBe('repeat');
  });

  it('makes a repeat that came while the first was in progress wait, and drops it when the first was accepted', async () => {
    const { ids } = make();
    const one = first(await ids.claim('S1', 'c-1'));
    const repeat = pending(ids, 'S1', 'c-1');
    await tick();
    expect(repeat.claim).toBeUndefined();
    one.settle(true);
    await tick();
    expect(repeat.claim).toEqual({ kind: 'repeat', report: true });
  });

  it('lets a repeat try for real when the first one failed, and does not remember the failure', async () => {
    const { ids } = make();
    const one = first(await ids.claim('S1', 'c-1'));
    const repeat = pending(ids, 'S1', 'c-1');
    await tick();
    one.settle(false);
    await tick();
    const two = first(repeat.claim);
    expect(ids.size).toBe(1);
    two.settle(true);
    expect((await ids.claim('S1', 'c-1')).kind).toBe('repeat');
  });

  it('lets one of the repeats of a failed first go in and holds the others for it', async () => {
    const { ids } = make();
    const one = first(await ids.claim('S1', 'c-1'));
    const claims: ChatClientClaim[] = [];
    for (let i = 0; i < 3; i += 1) {
      void ids.claim('S1', 'c-1').then((claim) => claims.push(claim));
    }
    await tick();
    one.settle(false);
    await tick();
    // Exactly one of them is the new first; the other two wait for it.
    expect(claims.map((claim) => claim.kind)).toEqual(['first']);
    first(claims[0]).settle(true);
    await tick();
    expect(claims.map((claim) => claim.kind)).toEqual(['first', 'repeat', 'repeat']);
    expect(claims.filter((claim) => claim.kind === 'repeat' && claim.report)).toHaveLength(1);
  });

  it('counts a failure that settles twice once: a late acceptance after it changes nothing', async () => {
    const { ids } = make();
    const one = first(await ids.claim('S1', 'c-1'));
    one.settle(false);
    one.settle(true);
    expect(ids.size).toBe(0);
    expect((await ids.claim('S1', 'c-1')).kind).toBe('first');
  });

  it('forgets an id after the window, counted from its acceptance', async () => {
    const { ids, clock } = make({ windowMs: 60_000 });
    const one = first(await ids.claim('S1', 'c-1'));
    // Slow to be taken: the window runs from the acceptance, not from the claim.
    clock.value += 50_000;
    one.settle(true);
    clock.value += 50_000;
    expect((await ids.claim('S1', 'c-1')).kind).toBe('repeat');
    clock.value += 10_000;
    expect((await ids.claim('S1', 'c-1')).kind).toBe('first');
    expect(ids.size).toBe(1);
  });

  it('does not drop an id that is still in progress, however long it takes', async () => {
    const { ids, clock } = make({ windowMs: 1000 });
    const one = first(await ids.claim('S1', 'c-1'));
    clock.value += 5000;
    const repeat = pending(ids, 'S1', 'c-1');
    await tick();
    expect(repeat.claim).toBeUndefined();
    one.settle(true);
    await tick();
    expect(repeat.claim?.kind).toBe('repeat');
  });

  it('remembers at most max ids over all the scenarios, the oldest going first', async () => {
    const { ids, clock } = make({ max: 3 });
    for (const [scenario, id] of [
      ['S1', 'a'],
      ['S2', 'b'],
      ['S1', 'c'],
    ] as const) {
      clock.value += 1;
      first(await ids.claim(scenario, id)).settle(true);
    }
    expect(ids.size).toBe(3);
    clock.value += 1;
    first(await ids.claim('S2', 'd')).settle(true);
    expect(ids.size).toBe(3);
    // `a` was the oldest and is gone; the others are still remembered.
    expect((await ids.claim('S1', 'c')).kind).toBe('repeat');
    expect((await ids.claim('S2', 'b')).kind).toBe('repeat');
    expect((await ids.claim('S2', 'd')).kind).toBe('repeat');
    expect((await ids.claim('S1', 'a')).kind).toBe('first');
  });

  it('takes every message in off mode and remembers nothing', async () => {
    const { ids } = make({ mode: 'off' });
    first(await ids.claim('S1', 'c-1')).settle(true);
    first(await ids.claim('S1', 'c-1')).settle(true);
    expect(ids.size).toBe(0);
  });
});
